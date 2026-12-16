import { formatCedis } from '../lib/money.ts';
import { normalizeGhanaPhone } from '../lib/phone.ts';
import { categoryFromReference, noteFromReference } from '../lib/referenceCategory.ts';
import { parseSms, type SmsHint, type SmsParsed } from '../lib/smsParser.ts';
import { accountBalance } from './balances.ts';
import type { Db } from './db.ts';
import { getSetting } from './settings.ts';
import { createTransaction, updateTransaction } from './transactions.ts';
import type { Account, Category, Transaction, TxKind } from './types.ts';

/**
 * The SMS inbox (spec §3.9, steps 2–8): which account a message belongs to, what happens to it
 * automatically, what Review suggests, and the actions Review offers.
 *
 * Nothing about routing is stored: it's worked out from the current accounts each time, so
 * adding a wallet or setting its SIM re-sorts waiting messages by itself.
 */

export type SmsRow = {
  id: number;
  sender: string;
  body: string | null;
  received_at: number;
  sim_slot: number | null;
  provider: 'mtn' | 'telecel' | 'gcb';
  /** 'notification' for GCB app notifications. */
  channel: 'sms' | 'notification';
  parse_status: 'parsed' | 'unrecognised' | 'not_money';
  direction: 'in' | 'out' | null;
  amount: number | null;
  fee: number | null;
  elevy: number | null;
  balance_after: number | null;
  counterparty: string | null;
  counterparty_number: string | null;
  counterparty_network: string | null;
  reference: string | null;
  provider_txn_id: string | null;
  occurred_at: number | null;
  review_status: string;
  transaction_id: number | null;
  created_at: number;
};

/** Why Review suggests a category: the reference, what was used for this person before, or the kind of payment. */
export type SuggestionWhy = { by: 'reference'; word: string } | { by: 'payee'; payee: string } | { by: 'kind' };

export type Suggestion = {
  kind: TxKind;
  categoryId: number | null;
  toAccountId: number | null;
  fromAccountId: number | null;
  /** Null for transfers. */
  why: SuggestionWhy | null;
};

export type InboxItem = {
  sms: SmsRow;
  parsed: SmsParsed;
  /** The account it belongs to, or null when Review must ask ("Which MTN account was this?"). */
  accountId: number | null;
  /** Wallets on this network it could be (for the question). */
  candidates: Account[];
  /** Fee to record: as stated, or worked out from the balance when the format hides it. */
  fee: number;
  elevy: number;
  /**
   * "Looks like you already added this": a hand-entered entry on the same account, day and amount.
   * With `asTransfer`: the other half of your own transfer, saved earlier as income or spending
   * on the other account; "Same one" turns it into this transfer.
   */
  match: { id: number; label: string; asTransfer?: { fromAccountId: number; toAccountId: number } } | null;
  /** A transfer to or from one of the user's own accounts. */
  selfTransfer: boolean;
  suggestion: Suggestion;
};

export type Unreadable = { sms: SmsRow; accountId: number | null };

const DAY = 86_400_000;
// ---------- routing (step 2) ----------

type Routed = { kind: 'account'; account: Account } | { kind: 'ask'; candidates: Account[] } | { kind: 'none' };

/** Change to the wallet a message describes, fees included. */
const changeOf = (sms: SmsRow) =>
  sms.direction === 'in' ? (sms.amount ?? 0) - (sms.fee ?? 0) : -((sms.amount ?? 0) + (sms.fee ?? 0) + (sms.elevy ?? 0));

/** A hidden charge is at most this much (spec §3.9 step 6). */
const feeSized = (amount: number) => Math.max(200, amount * 0.03);

/**
 * Spec §3.9 step 2: drop wallets set to another SIM; one set to this SIM wins; else the only
 * one left; else the one whose balance fits the message (allowing a fee-sized gap when the
 * format hides its fee); else ask. None left → no account.
 */
export async function routeSms(db: Db, sms: SmsRow, providerAccounts: Account[], feeStated = true): Promise<Routed> {
  let left = providerAccounts;
  if (sms.sim_slot != null) {
    left = left.filter((a) => a.sim_slot == null || a.sim_slot === sms.sim_slot);
    const exact = left.find((a) => a.sim_slot === sms.sim_slot);
    if (exact) return { kind: 'account', account: exact };
  }
  if (left.length === 0) return { kind: 'none' };
  if (left.length === 1) return { kind: 'account', account: left[0] };
  if (sms.balance_after != null && sms.amount != null && sms.occurred_at != null) {
    const fits: Account[] = [];
    for (const a of left) {
      const before = await accountBalance(db, a.id, sms.occurred_at - 1);
      const missing = before + changeOf(sms) - sms.balance_after; // > 0: more left than the text says
      if (Math.abs(missing) <= 1 || (!feeStated && missing > 0 && missing <= feeSized(sms.amount))) fits.push(a);
    }
    if (fits.length === 1) return { kind: 'account', account: fits[0] };
  }
  return { kind: 'ask', candidates: left };
}

// ---------- helpers ----------

const reparse = (sms: SmsRow): SmsParsed | null => {
  if (!sms.body) return null;
  const r = parseSms(sms.provider, sms.body);
  return r.status === 'parsed' ? r : null;
};

/** Spec §3.9 step 6: a hidden charge, worked out from the balance; only if fee-sized. */
async function workedOutFee(db: Db, sms: SmsRow, parsed: SmsParsed, accountId: number): Promise<number> {
  const stated = sms.fee ?? 0;
  if (parsed.feeStated || sms.balance_after == null || sms.amount == null || sms.occurred_at == null) return stated;
  const before = await accountBalance(db, accountId, sms.occurred_at - 1);
  const hidden = before + changeOf(sms) - sms.balance_after;
  return hidden > 0 && hidden <= feeSized(sms.amount) ? stated + hidden : stated;
}

/** Keys a counterparty is remembered by (spec §2.6b): its number, its name, its bank. */
function counterpartyKeys(sms: SmsRow): string[] {
  const keys: string[] = [];
  if (sms.counterparty_number) keys.push(sms.counterparty_number);
  if (sms.counterparty) keys.push(sms.counterparty.toLowerCase());
  if (sms.counterparty_network && sms.counterparty_network.endsWith('bank')) keys.push(sms.counterparty_network);
  return keys;
}

/** Read once per inbox run, not once per message. */
type Context = {
  accounts: Account[];
  categories: Category[];
  owner: string | null;
  learnt: Map<string, number>;
};

async function loadContext(db: Db): Promise<Context> {
  const [accounts, categories, owner, learnt] = await Promise.all([
    db.all<Account>('SELECT * FROM accounts WHERE archived_at IS NULL ORDER BY sort_order, id'),
    db.all<Category>('SELECT * FROM categories WHERE archived_at IS NULL AND hidden = 0 ORDER BY kind, sort_order, id'),
    getSetting(db, 'owner_name'),
    db.all<{ counterparty_key: string; account_id: number }>('SELECT counterparty_key, account_id FROM counterparty_accounts'),
  ]);
  return {
    accounts,
    categories,
    owner: owner?.toLowerCase().replace(/\s+/g, ' ').trim() || null,
    learnt: new Map(learnt.map((r) => [r.counterparty_key, r.account_id])),
  };
}

/**
 * The accounts a message can belong to: the active ones of its provider. MoMo wallets for MTN
 * and Telecel; the GCB account(s) for GCB app notifications.
 */
function accountsFor(ctx: Context, sms: SmsRow): Account[] {
  return ctx.accounts.filter((a) => a.provider === sms.provider && (sms.provider === 'gcb' ? a.kind === 'bank' : a.kind === 'momo'));
}

/** Spec §3.9 step 3: the user's own account on the other side, if this is a transfer to/from yourself. */
function ownCounterparty(sms: SmsRow, ctx: Context, thisAccount: number, hint: SmsHint | null = null): number | null {
  const others = ctx.accounts.filter((a) => a.id !== thisAccount);
  const number = sms.counterparty_number ? normalizeGhanaPhone(sms.counterparty_number) : null;
  if (number) {
    const byPhone = others.find((a) => a.phone_number === number);
    if (byPhone) return byPhone.id;
  }
  const name = sms.counterparty?.toLowerCase().replace(/\s+/g, ' ').trim();
  if (name) {
    const byHolder = others.find((a) => a.holder_name && a.holder_name.toLowerCase().replace(/\s+/g, ' ').trim() === name);
    if (byHolder) return byHolder.id;
  }
  for (const key of counterpartyKeys(sms)) {
    // The owner's own name says nothing about which account (it's on every self-transfer).
    if (ctx.owner && key.replace(/\s+/g, ' ').trim() === ctx.owner) continue;
    const learnt = ctx.learnt.get(key);
    if (learnt != null && others.some((a) => a.id === learnt)) return learnt;
  }
  // The owner's own name on another network → that network's wallet, if there's exactly one.
  // A bank transfer that names no bank (Telecel's "Ref: GIPS Transfer") → the only bank account.
  if (ctx.owner && name && ctx.owner === name) {
    const net = sms.counterparty_network;
    const bank = net?.endsWith('bank') || (net == null && hint === 'bank');
    const sameNet = others.filter((a) =>
      net === 'mtn' || net === 'telecel' || net === 'at' ? a.provider === net : bank ? a.kind === 'bank' : false,
    );
    if (sameNet.length === 1) return sameNet[0].id;
  }
  // "GIPS Transfer from GCB Bank" and exactly one GCB account.
  if (sms.counterparty_network === 'gcb bank') {
    const gcb = others.filter((a) => a.provider === 'gcb');
    if (gcb.length === 1) return gcb[0].id;
  }
  return null;
}

/** Day bounds around a time: the previous, same and next calendar day (transfers can cross midnight). */
function aroundDay(t: number): [number, number] {
  const d = new Date(t);
  return [new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime(), new Date(d.getFullYear(), d.getMonth(), d.getDate() + 2).getTime()];
}

/**
 * A transfer already recorded, with this account on the side this message describes, the same
 * amount, around the same time, and no message linked on this side yet. `otherAccount` narrows
 * it to transfers whose other side is that account.
 */
async function otherHalf(db: Db, sms: SmsRow, accountId: number, otherAccount: number | null): Promise<Transaction | null> {
  if (sms.amount == null || sms.occurred_at == null) return null;
  const out = sms.direction === 'out';
  const [from, to] = aroundDay(sms.occurred_at);
  return db.first<Transaction>(
    `SELECT t.* FROM transactions t
     WHERE t.kind = 'transfer' AND t.parent_id IS NULL AND t.${out ? 'account_id' : 'to_account_id'} = ? AND t.amount = ?
       AND (? IS NULL OR t.${out ? 'to_account_id' : 'account_id'} = ?)
       AND t.occurred_at >= ? AND t.occurred_at < ?
       AND NOT EXISTS (SELECT 1 FROM sms_messages s WHERE s.transaction_id = t.id AND s.direction = ?)
     ORDER BY ABS(t.occurred_at - ?), t.id LIMIT 1`,
    [accountId, sms.amount, otherAccount, otherAccount, from, to, sms.direction, sms.occurred_at],
  );
}

/**
 * The other half of a transfer to yourself, saved as income (or spending) on the other account
 * from that account's own message: e.g. MTN's "received from GCB Bank" SMS added as income
 * before the GCB notification came. Same amount, around the same time. Only ever offered.
 */
async function savedAsOtherKind(db: Db, ctx: Context, sms: SmsRow, accountId: number, otherAccount: number): Promise<Transaction | null> {
  if (sms.amount == null || sms.occurred_at == null) return null;
  const [from, to] = aroundDay(sms.occurred_at);
  const found = await db.all<Transaction & { sms_id: number }>(
    `SELECT t.*, s.id AS sms_id FROM transactions t JOIN sms_messages s ON s.transaction_id = t.id AND s.direction = ?
     WHERE t.kind = ? AND t.parent_id IS NULL AND t.account_id = ? AND t.amount = ?
       AND t.occurred_at >= ? AND t.occurred_at < ?
       AND NOT EXISTS (SELECT 1 FROM sms_messages o WHERE o.transaction_id = t.id AND o.direction = ?)
     ORDER BY ABS(t.occurred_at - ?), t.id`,
    [sms.direction === 'out' ? 'in' : 'out', sms.direction === 'out' ? 'income' : 'expense', otherAccount, sms.amount, from, to, sms.direction, sms.occurred_at],
  );
  for (const t of found) {
    // Only when that message itself names this account as yours (e.g. "… from GCB Bank" with
    // your name): a friend's GHS 50 the same day is never offered.
    const other = await db.first<SmsRow>('SELECT * FROM sms_messages WHERE id = ?', [t.sms_id]);
    if (!other) continue;
    const p = other.body && other.provider ? parseSms(other.provider, other.body) : null;
    if (ownCounterparty(other, ctx, otherAccount, p?.status === 'parsed' ? p.hint : null) === accountId) return t;
  }
  return null;
}

/**
 * Spec §3.9 step 4: an entry of the same shape, account, day and amount with no message linked.
 * Hand-entered ones, and transfers recorded from the other wallet's SMS (when this message
 * didn't look like a transfer to yourself, Review asks rather than linking). Never adjustments.
 */
async function possibleMatch(db: Db, sms: SmsRow, accountId: number): Promise<(Transaction & { category_name: string | null }) | null> {
  if (sms.amount == null || sms.occurred_at == null) return null;
  const d = new Date(sms.occurred_at);
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const shape =
    sms.direction === 'out'
      ? `((t.kind = 'expense' AND t.account_id = ? AND t.source = 'manual') OR (t.kind = 'transfer' AND t.account_id = ?))`
      : `((t.kind = 'income' AND t.account_id = ? AND t.source = 'manual') OR (t.kind = 'transfer' AND t.to_account_id = ?))`;
  return db.first<Transaction & { category_name: string | null }>(
    `SELECT t.*, c.name AS category_name FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.parent_id IS NULL AND ${shape} AND t.amount = ? AND COALESCE(c.hidden, 0) = 0
       AND t.occurred_at >= ? AND t.occurred_at < ?
       AND NOT EXISTS (SELECT 1 FROM sms_messages s WHERE s.transaction_id = t.id AND s.direction = ?)
     ORDER BY ABS(t.occurred_at - ?), t.id LIMIT 1`,
    [accountId, accountId, sms.amount, from - DAY, from + 2 * DAY, sms.direction, sms.occurred_at],
  );
}

/**
 * Category to suggest (spec §3.9): what the reference says it was for ("food", "trotro"), else
 * what the user chose for this person before, else by kind of payment. The reference comes
 * first because one person can be paid for different things.
 */
async function suggestCategory(
  db: Db,
  sms: SmsRow,
  hint: SmsHint,
  kind: 'expense' | 'income',
  categories: Category[],
): Promise<{ categoryId: number | null; why: SuggestionWhy }> {
  const fromRef = categoryFromReference(sms.reference, kind, categories);
  if (fromRef) return { categoryId: fromRef.categoryId, why: { by: 'reference', word: fromRef.word } };
  if (sms.counterparty) {
    const rule = await db.first<{ category_id: number }>(
      'SELECT category_id FROM payee_rules WHERE payee_key = ? AND kind = ?',
      [sms.counterparty.trim().toLowerCase(), kind],
    );
    if (rule && categories.some((c) => c.id === rule.category_id))
      return { categoryId: rule.category_id, why: { by: 'payee', payee: sms.counterparty.trim() } };
  }
  const byKey = (key: string) => categories.find((c) => c.system_key === key && c.kind === kind)?.id ?? null;
  const byName = (name: string) => categories.find((c) => c.name === name && c.kind === kind)?.id ?? null;
  let categoryId: number | null;
  if (kind === 'expense') {
    if (hint === 'airtime' || hint === 'bundle') categoryId = byName('Airtime & data') ?? byKey('sending');
    else if (hint === 'loan_repay') categoryId = byName('Bills') ?? byKey('sending');
    else if (hint === 'merchant') categoryId = byName('Shopping') ?? byKey('sending');
    else categoryId = byKey('sending');
  } else if (hint === 'interest' || hint === 'loan') categoryId = byName('Other income') ?? byKey('received');
  else categoryId = byKey('received');
  return { categoryId, why: { by: 'kind' } };
}

// ---------- evaluating one message ----------

type Evaluated = { kind: 'item'; item: InboxItem } | { kind: 'linked' };

/**
 * Everything Review needs for one message on a given account (or none yet). Links it
 * automatically only when it's clearly the other half of your own transfer (step 3).
 */
async function evaluate(
  db: Db,
  ctx: Context,
  sms: SmsRow,
  parsed: SmsParsed,
  accountId: number | null,
  candidates: Account[],
  autoLink = true,
): Promise<Evaluated> {
  let selfOther: number | null = null;
  let fee = sms.fee ?? 0;
  let match: InboxItem['match'] = null;
  if (accountId != null) {
    selfOther = ownCounterparty(sms, ctx, accountId, parsed.hint);
    fee = await workedOutFee(db, sms, parsed, accountId);
    let half: Transaction | null = null;
    if (selfOther != null) {
      half = await otherHalf(db, sms, accountId, selfOther);
      if (half && autoLink) {
        const linked = await linkSmsToTransaction(db, sms.id, half.id, sms.direction === 'out' ? fee : 0, sms.elevy ?? 0);
        if (linked) return { kind: 'linked' };
      }
    }
    // When not linking by itself (a wallet the user just picked), the transfer half is offered
    // as "Same one?" so a mistaken tap can't link anything.
    const m = half ? { ...half, category_name: null } : await possibleMatch(db, sms, accountId);
    if (m) {
      match = {
        id: m.id,
        label: m.note || m.payee || `${m.category_name ?? (m.kind === 'transfer' ? 'Transfer' : 'Entry')} · ${formatCedis(m.amount)}`,
      };
    } else if (selfOther != null) {
      const w = await savedAsOtherKind(db, ctx, sms, accountId, selfOther);
      if (w) {
        const account = ctx.accounts.find((a) => a.id === selfOther);
        match = {
          id: w.id,
          label: [w.payee ?? (w.kind === 'income' ? 'Money in' : 'Money out'), account?.name ?? 'your other account', formatCedis(w.amount)].join(' · '),
          asTransfer: sms.direction === 'out' ? { fromAccountId: accountId, toAccountId: selfOther } : { fromAccountId: selfOther, toAccountId: accountId },
        };
      }
    }
  }

  let suggestion: Suggestion;
  const cash = ctx.accounts.find((a) => a.kind === 'cash' && a.id !== accountId);
  const other = selfOther ?? (parsed.hint === 'cash_out' || parsed.hint === 'cash_in' ? (cash?.id ?? null) : null);
  if (other != null) {
    suggestion =
      sms.direction === 'out'
        ? { kind: 'transfer', categoryId: null, fromAccountId: accountId, toAccountId: other, why: null }
        : { kind: 'transfer', categoryId: null, fromAccountId: other, toAccountId: accountId, why: null };
  } else {
    const kind = sms.direction === 'out' ? 'expense' : 'income';
    const { categoryId, why } = await suggestCategory(db, sms, parsed.hint, kind, ctx.categories);
    suggestion = { kind, categoryId, fromAccountId: accountId, toAccountId: null, why };
  }
  return {
    kind: 'item',
    item: { sms, parsed, accountId, candidates, fee, elevy: sms.elevy ?? 0, match, selfTransfer: selfOther != null, suggestion },
  };
}

/**
 * Review: the user picked the wallet for a message the app couldn't place. Re-run the
 * account-specific checks (transfer halves, matches, hidden fee) for that wallet.
 */
export async function evaluateForAccount(db: Db, smsId: number, accountId: number): Promise<InboxItem | null> {
  const ctx = await loadContext(db);
  const sms = await db.first<SmsRow>("SELECT * FROM sms_messages WHERE id = ? AND review_status = 'pending'", [smsId]);
  if (!sms) return null;
  const parsed = reparse(sms);
  if (!parsed) return null;
  const candidates = accountsFor(ctx, sms);
  const r = await evaluate(db, ctx, sms, parsed, accountId, candidates, false);
  return r.kind === 'item' ? r.item : null;
}

// ---------- the inbox ----------

type InboxResult = { items: InboxItem[]; unreadable: Unreadable[]; noAccount: number };

/** Bumped on every change that affects the inbox (new message, add, link, ignore). */
let writeSeq = 0;
export function markInboxChanged() {
  writeSeq++;
}
let running: { p: Promise<InboxResult>; seq: number } | null = null;

/**
 * Run the automatic steps over waiting messages, then return what Review should show.
 * Automatic: no wallet for it → `no_account`; dated before its account (or every possible
 * account) was added → `ignored`; clearly the other half of your own transfer → `matched`.
 * One run at a time: overlapping calls (Review focus, a sync) share it.
 */
export function loadInbox(db: Db): Promise<InboxResult> {
  // Join a run that started after the last change; otherwise start a fresh one after it, so a
  // caller never gets results from before a write it made (or saw).
  if (running && running.seq === writeSeq) return running.p;
  const seq = writeSeq;
  const before = running?.p ?? Promise.resolve();
  const p: Promise<InboxResult> = before
    .catch(() => undefined)
    .then(() => runInbox(db))
    .finally(() => {
      if (running?.p === p) running = null;
    });
  running = { p, seq };
  return p;
}

async function runInbox(db: Db): Promise<InboxResult> {
  const ctx = await loadContext(db);
  const rows = await db.all<SmsRow>(
    `SELECT * FROM sms_messages
     WHERE review_status IN ('pending', 'no_account') AND parse_status IN ('parsed', 'unrecognised')
     ORDER BY COALESCE(occurred_at, received_at), id`,
  );
  const items: InboxItem[] = [];
  const unreadable: Unreadable[] = [];
  let noAccount = 0;

  for (const sms of rows) {
    const providerAccounts = accountsFor(ctx, sms);
    const parsed = sms.parse_status === 'parsed' ? reparse(sms) : null;
    const routed = await routeSms(db, sms, providerAccounts, parsed?.feeStated ?? true);
    // Only from a state the app set itself: never overrides what the user just did.
    const setStatus = (status: string) =>
      db.transaction((tx) =>
        tx.run("UPDATE sms_messages SET review_status = ? WHERE id = ? AND review_status IN ('pending', 'no_account')", [status, sms.id]),
      );

    if (routed.kind === 'none') {
      if (sms.review_status !== 'no_account') await setStatus('no_account');
      noAccount++;
      continue;
    }
    if (sms.review_status === 'no_account') await setStatus('pending');
    const accountId = routed.kind === 'account' ? routed.account.id : null;
    const candidates = routed.kind === 'ask' ? routed.candidates : [routed.account];
    const when = sms.occurred_at ?? sms.received_at;

    // Already in the opening balance: before its account, or before every account it could be.
    if (candidates.every((a) => when < a.opening_at)) {
      await setStatus('ignored');
      continue;
    }

    if (!parsed || sms.amount == null || sms.direction == null) {
      unreadable.push({ sms, accountId });
      continue;
    }
    const r = await evaluate(db, ctx, sms, parsed, accountId, candidates);
    if (r.kind === 'item') items.push(r.item);
  }
  await followSmsBalances(db);
  return { items, unreadable, noAccount };
}

/**
 * How many messages are waiting (the Home/Activity card). A cheap count, not a full inbox run:
 * routing and the automatic steps happen in Review and after each sync.
 */
export async function inboxCount(db: Db): Promise<number> {
  const row = await db.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sms_messages WHERE review_status = 'pending' AND parse_status IN ('parsed', 'unrecognised')",
  );
  return row?.n ?? 0;
}

// ---------- actions ----------

/**
 * Link a message to an existing transaction (steps 3 and 4: "Same one"). Only a message still
 * waiting can be linked; returns false if it was already handled. Adds the message's fees if
 * the entry had none (only on the side the money left from).
 */
async function linkSmsToTransaction(
  db: Db,
  smsId: number,
  transactionId: number,
  fee: number,
  elevy: number,
  asTransfer?: { fromAccountId: number; toAccountId: number },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const sms = await tx.first<SmsRow>('SELECT * FROM sms_messages WHERE id = ?', [smsId]);
    const t = await tx.first<Transaction & { fees: number }>(
      'SELECT t.*, (SELECT COUNT(*) FROM transactions f WHERE f.parent_id = t.id) AS fees FROM transactions t WHERE t.id = ?',
      [transactionId],
    );
    if (!sms || !t) return false;
    const { changes } = await tx.run(
      "UPDATE sms_messages SET review_status = 'matched', transaction_id = ? WHERE id = ? AND review_status = 'pending'",
      [transactionId, smsId],
    );
    if (!changes) return false;
    markInboxChanged();
    const patch: Parameters<typeof updateTransaction>[2] = {};
    if (asTransfer && t.kind !== 'transfer') {
      // The earlier half was saved as income/spending: it becomes the transfer (one entry).
      patch.kind = 'transfer';
      patch.accountId = asTransfer.fromAccountId;
      patch.toAccountId = asTransfer.toAccountId;
      patch.categoryId = null;
    }
    if (t.source === 'manual' && sms.occurred_at != null) patch.occurredAt = sms.occurred_at;
    if (t.fees === 0 && (fee > 0 || elevy > 0)) {
      patch.fee = fee;
      patch.elevy = elevy;
    }
    if (Object.keys(patch).length) await updateTransaction(tx, transactionId, patch);
    return true;
  });
}

/**
 * "Same one": this message is the entry the user already added. Fee as shown on the card.
 * `asTransfer` (from the card's match) turns that entry into the transfer between your accounts.
 */
export async function sameAsExisting(
  db: Db,
  smsId: number,
  transactionId: number,
  direction: 'in' | 'out',
  fee: number,
  elevy: number,
  asTransfer?: { fromAccountId: number; toAccountId: number },
) {
  const ok = await linkSmsToTransaction(db, smsId, transactionId, direction === 'out' ? fee : 0, direction === 'out' ? elevy : 0, asTransfer);
  if (!ok) throw new Error('This message was already handled.');
  await followSmsBalances(db);
}

export type AddChoice = {
  accountId: number;
  kind: TxKind;
  categoryId: number | null;
  /** Transfers: the user's other account. */
  otherAccountId?: number | null;
  fee: number;
  elevy: number;
  /**
   * Remember this category for the person (default true). False when the category came from
   * the reference and wasn't changed: "food" this time says nothing about the person.
   */
  learnPayee?: boolean;
};

/** "Add it": create the entry from the message (spec §3.9 step 7). Remembers self-transfers (§2.6b). */
export async function addFromSms(db: Db, smsId: number, choice: AddChoice): Promise<number> {
  // A transfer whose other half was just recorded (e.g. both halves added from Review in one
  // go): this message is that transfer, not a second one.
  if (choice.kind === 'transfer' && choice.otherAccountId != null) {
    const sms = await db.first<SmsRow>('SELECT * FROM sms_messages WHERE id = ?', [smsId]);
    const half = sms ? await otherHalf(db, sms, choice.accountId, choice.otherAccountId) : null;
    if (sms && half) {
      const out = sms.direction === 'out';
      if (await linkSmsToTransaction(db, smsId, half.id, out ? choice.fee : 0, out ? choice.elevy : 0)) {
        await followSmsBalances(db);
        return half.id;
      }
    }
  }
  const id = await addFromSmsOnly(db, smsId, choice);
  await followSmsBalances(db);
  return id;
}

async function addFromSmsOnly(db: Db, smsId: number, choice: AddChoice): Promise<number> {
  return db.transaction(async (tx) => {
    const sms = await tx.first<SmsRow>('SELECT * FROM sms_messages WHERE id = ?', [smsId]);
    if (!sms || sms.amount == null || sms.direction == null) throw new Error('This message can’t be added.');
    if (sms.review_status !== 'pending') throw new Error('This message was already handled.');
    const transfer = choice.kind === 'transfer';
    const out = sms.direction === 'out';
    const created = await createTransaction(tx, {
      kind: choice.kind,
      amount: sms.amount,
      accountId: transfer && !out ? choice.otherAccountId! : choice.accountId,
      toAccountId: transfer ? (out ? choice.otherAccountId! : choice.accountId) : null,
      categoryId: transfer ? null : choice.categoryId,
      occurredAt: sms.occurred_at ?? sms.received_at,
      payee: sms.counterparty,
      note: noteFromReference(sms.reference),
      learnPayee: choice.learnPayee ?? true,
      source: 'sms',
      // Fees sit on the account the money left from; a transfer in carries none of this side's.
      fee: transfer && !out ? 0 : choice.fee,
      elevy: transfer && !out ? 0 : choice.elevy,
    });
    await tx.run("UPDATE sms_messages SET review_status = 'added', transaction_id = ? WHERE id = ?", [created.id, smsId]);
    markInboxChanged();
    if (transfer && choice.otherAccountId != null) {
      const owner = (await getSetting(tx, 'owner_name'))?.toLowerCase().replace(/\s+/g, ' ').trim();
      for (const key of counterpartyKeys(sms)) {
        if (owner && key.replace(/\s+/g, ' ').trim() === owner) continue;
        await tx.run(
          `INSERT INTO counterparty_accounts (counterparty_key, account_id) VALUES (?, ?)
           ON CONFLICT(counterparty_key) DO UPDATE SET account_id = excluded.account_id`,
          [key, choice.otherAccountId],
        );
      }
    }
    return created.id;
  });
}

export async function ignoreSms(db: Db, smsId: number): Promise<void> {
  markInboxChanged();
  await db.transaction((tx) =>
    tx.run("UPDATE sms_messages SET review_status = 'ignored' WHERE id = ? AND review_status IN ('pending', 'no_account')", [smsId]),
  );
}

// ---------- balance check (spec §3.10) ----------

export type BalanceCheck = { accountId: number; smsBalance: number; appBalance: number; diff: number; at: number; smsId: number };

/**
 * The newest added/matched message for this account that states a balance (and is dated on or
 * after the account's start), compared with the app's balance at that moment. Null if there's
 * nothing to compare. `diff` > 0: the SMS says there's more than the app thinks.
 */
export async function balanceCheck(db: Db, accountId: number): Promise<BalanceCheck | null> {
  const account = await db.first<Account>('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (!account) return null;
  const row = await db.first<{ id: number; balance_after: number; at: number }>(
    `SELECT s.id, s.balance_after, COALESCE(s.occurred_at, s.received_at) AS at
     FROM sms_messages s JOIN transactions t ON t.id = s.transaction_id
     WHERE s.review_status IN ('added', 'matched') AND s.balance_after IS NOT NULL
       AND COALESCE(s.occurred_at, s.received_at) >= ?
       AND ((s.direction = 'out' AND t.account_id = ?)
         OR (s.direction = 'in' AND ((t.kind = 'income' AND t.account_id = ?) OR (t.kind = 'transfer' AND t.to_account_id = ?))))
     ORDER BY at DESC, t.created_at DESC, s.id DESC LIMIT 1`,
    [account.opening_at, accountId, accountId, accountId],
  );
  if (!row) return null;
  // Messages still waiting in Review aren't in the balance yet (spec §3.10): don't compare (or
  // offer a fix) while any on this wallet's network is dated at or before the checked one.
  if (account.provider) {
    // Only messages this wallet could own: same network, waiting, on its SIM (or SIM unknown),
    // and dated after it was added. A line the user doesn't track (no_account) never blocks it.
    const waiting = await db.first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sms_messages
       WHERE provider = ? AND review_status = 'pending' AND parse_status = 'parsed'
         AND (sim_slot IS NULL OR ? IS NULL OR sim_slot = ?)
         AND COALESCE(occurred_at, received_at) >= ? AND COALESCE(occurred_at, received_at) <= ?`,
      [account.provider, account.sim_slot, account.sim_slot, account.opening_at, row.at],
    );
    if ((waiting?.n ?? 0) > 0) return null;
  }
  const appBalance = await accountBalance(db, accountId, row.at);
  return { accountId, smsBalance: row.balance_after, appBalance, diff: row.balance_after - appBalance, at: row.at, smsId: row.id };
}

/** Balance checks for every active account that has one and differs (for Home and Settings). */
export async function balanceDifferences(db: Db): Promise<Map<number, BalanceCheck>> {
  const accounts = await db.all<{ id: number }>('SELECT id FROM accounts WHERE archived_at IS NULL');
  const out = new Map<number, BalanceCheck>();
  for (const a of accounts) {
    const check = await balanceCheck(db, a.id);
    if (check && check.diff !== 0) out.set(a.id, check);
  }
  return out;
}

/**
 * "Fix it": an adjustment at the message's time (or the account's start, if later) so the app's
 * balance matches what the SMS says (spec §3.10). Hidden adjustment categories: never in totals.
 */
export async function fixBalanceFromSms(db: Db, accountId: number): Promise<number> {
  return db.transaction(async (tx) => {
    const check = await balanceCheck(tx, accountId);
    if (!check || check.diff === 0) return 0;
    const account = (await tx.first<Account>('SELECT * FROM accounts WHERE id = ?', [accountId]))!;
    const key = check.diff > 0 ? 'adjustment_in' : 'adjustment_out';
    const cat = await tx.first<{ id: number }>('SELECT id FROM categories WHERE system_key = ?', [key]);
    if (!cat) throw new Error('Adjustment category missing');
    await createTransaction(
      tx,
      {
        kind: check.diff > 0 ? 'income' : 'expense',
        amount: Math.abs(check.diff),
        accountId,
        categoryId: cat.id,
        occurredAt: Math.max(check.at, account.opening_at),
        note: `Balance updated to match your ${account.provider === 'telecel' ? 'Telecel Cash' : account.provider === 'mtn' ? 'MTN MoMo' : 'wallet'} SMS`,
      },
      Date.now(),
      { allowHidden: true },
    );
    return check.diff;
  });
}

/**
 * The owner's choice (2026-12-05): wallet balances follow the balance stated in SMS
 * automatically. For every wallet whose newest added/matched message disagrees with the app,
 * add the correcting adjustment (never counted as spending). Skips a wallet while an earlier
 * message for it waits in Review (balanceCheck returns null), so nothing is counted twice.
 * Returns the corrections made, by account.
 */
export async function followSmsBalances(db: Db): Promise<Map<number, number>> {
  const wallets = await db.all<{ id: number }>("SELECT id FROM accounts WHERE archived_at IS NULL AND kind = 'momo'");
  const fixed = new Map<number, number>();
  for (const w of wallets) {
    const diff = await fixBalanceFromSms(db, w.id);
    if (diff) fixed.set(w.id, diff);
  }
  return fixed;
}


// ---------- auto-add (spec §3.9 step 8) ----------

/** A message saved within this long of arriving came from the live receiver, not a catch-up scan. */
const LIVE_WINDOW_MS = 15 * 60 * 1000;

/**
 * If "Add payments automatically" is on: add the messages that need no decision. Only ones
 * that arrived live (saved within minutes of arriving, so never found by a scan) after the
 * switch was turned on, with a known account and category, that aren't a transfer to yourself
 * or a possible repeat, and whose fee is known. Called only after a sync.
 */
export async function autoAddFromInbox(db: Db): Promise<number> {
  if ((await getSetting(db, 'sms_auto_add')) !== '1') return 0;
  const since = Number(await getSetting(db, 'sms_auto_add_at'));
  if (!Number.isFinite(since) || since <= 0) return 0;
  const { items } = await loadInbox(db);
  let added = 0;
  for (const i of items) {
    const created = i.sms.created_at;
    if (i.sms.received_at < since || created - i.sms.received_at > LIVE_WINDOW_MS) continue;
    if (i.accountId == null || i.match || i.selfTransfer) continue;
    if (i.suggestion.kind === 'transfer' || i.suggestion.categoryId == null) continue;
    if (!i.parsed.feeStated && i.fee === (i.sms.fee ?? 0)) continue; // hidden fee couldn't be worked out
    try {
      await addFromSms(db, i.sms.id, {
        accountId: i.accountId,
        kind: i.suggestion.kind,
        categoryId: i.suggestion.categoryId,
        fee: i.fee,
        elevy: i.elevy,
        learnPayee: i.suggestion.why?.by !== 'reference',
      });
      added++;
    } catch {
      // Handled meanwhile (e.g. added in Review): skip.
    }
  }
  return added;
}
