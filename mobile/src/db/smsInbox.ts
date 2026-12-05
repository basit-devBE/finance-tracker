import { formatCedis } from '../lib/money.ts';
import { normalizeGhanaPhone } from '../lib/phone.ts';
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
  provider: 'mtn' | 'telecel';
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
};

export type Suggestion = { kind: TxKind; categoryId: number | null; toAccountId: number | null; fromAccountId: number | null };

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
  /** "Looks like you already added this": a hand-entered entry on the same account, day and amount. */
  match: { id: number; label: string } | null;
  /** A transfer to or from one of the user's own accounts. */
  selfTransfer: boolean;
  suggestion: Suggestion;
};

export type Unreadable = { sms: SmsRow; accountId: number | null };

const DAY = 86_400_000;

// ---------- routing (step 2) ----------

type Routed = { kind: 'account'; account: Account } | { kind: 'ask'; candidates: Account[] } | { kind: 'none' };

/**
 * Spec §3.9 step 2: drop wallets set to another SIM; one set to this SIM wins; else the only
 * one left; else the one whose balance fits the message; else ask. None left → no account.
 */
export async function routeSms(db: Db, sms: SmsRow, providerAccounts: Account[]): Promise<Routed> {
  let left = providerAccounts;
  if (sms.sim_slot != null) {
    left = left.filter((a) => a.sim_slot == null || a.sim_slot === sms.sim_slot);
    const exact = left.find((a) => a.sim_slot === sms.sim_slot);
    if (exact) return { kind: 'account', account: exact };
  }
  if (left.length === 0) return { kind: 'none' };
  if (left.length === 1) return { kind: 'account', account: left[0] };
  if (sms.balance_after != null && sms.amount != null && sms.occurred_at != null) {
    const change = sms.direction === 'in' ? sms.amount - (sms.fee ?? 0) : -(sms.amount + (sms.fee ?? 0) + (sms.elevy ?? 0));
    const fits: Account[] = [];
    for (const a of left) {
      const before = await accountBalance(db, a.id, sms.occurred_at - 1);
      if (Math.abs(before + change - sms.balance_after) <= 1) fits.push(a);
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
  if (parsed.feeStated || sms.balance_after == null || sms.amount == null || sms.occurred_at == null) return sms.fee ?? 0;
  const before = await accountBalance(db, accountId, sms.occurred_at - 1);
  const fee = before - sms.amount - sms.balance_after - (sms.fee ?? 0) - (sms.elevy ?? 0);
  return fee > 0 && fee <= Math.max(200, sms.amount * 0.03) ? (sms.fee ?? 0) + fee : (sms.fee ?? 0);
}

/** Keys a counterparty is remembered by (spec §2.6b): its number, its name, its bank/network. */
function counterpartyKeys(sms: SmsRow): string[] {
  const keys: string[] = [];
  if (sms.counterparty_number) keys.push(sms.counterparty_number);
  if (sms.counterparty) keys.push(sms.counterparty.toLowerCase());
  if (sms.counterparty_network && sms.counterparty_network.endsWith('bank')) keys.push(sms.counterparty_network);
  return keys;
}

/** Spec §3.9 step 3: the user's own account on the other side, if this is a transfer to/from yourself. */
async function ownCounterparty(db: Db, sms: SmsRow, accounts: Account[], thisAccount: number): Promise<number | null> {
  const others = accounts.filter((a) => a.id !== thisAccount);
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
    const learnt = await db.first<{ account_id: number }>('SELECT account_id FROM counterparty_accounts WHERE counterparty_key = ?', [key]);
    if (learnt && others.some((a) => a.id === learnt.account_id)) return learnt.account_id;
  }
  // The owner's own name on another network ("sent to … - KWAME ASANTE on MTN") → that network's
  // wallet, if there's exactly one.
  const owner = (await getSetting(db, 'owner_name'))?.toLowerCase().replace(/\s+/g, ' ').trim();
  if (owner && name && owner === name) {
    const net = sms.counterparty_network;
    const sameNet = others.filter((a) => (net === 'mtn' || net === 'telecel' || net === 'at' ? a.provider === net : net?.endsWith('bank') ? a.kind === 'bank' : false));
    if (sameNet.length === 1) return sameNet[0].id;
  }
  // A bank named in the message ("GIPS Transfer from GCB Bank") and exactly one account at that bank.
  if (sms.counterparty_network === 'gcb bank') {
    const gcb = others.filter((a) => a.provider === 'gcb');
    if (gcb.length === 1) return gcb[0].id;
  }
  return null;
}

/** The other half of a transfer already recorded (from the other wallet's SMS or by hand). */
async function otherHalf(db: Db, sms: SmsRow, accountId: number): Promise<Transaction | null> {
  if (sms.amount == null || sms.occurred_at == null) return null;
  const side = sms.direction === 'out' ? 'account_id' : 'to_account_id';
  const d = new Date(sms.occurred_at);
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime();
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return db.first<Transaction>(
    `SELECT t.* FROM transactions t
     WHERE t.kind = 'transfer' AND t.parent_id IS NULL AND t.${side} = ? AND t.amount = ?
       AND t.occurred_at >= ? AND t.occurred_at < ?
       AND NOT EXISTS (SELECT 1 FROM sms_messages s WHERE s.transaction_id = t.id AND s.direction = ?)
     ORDER BY ABS(t.occurred_at - ?) LIMIT 1`,
    [accountId, sms.amount, from, to, sms.direction, sms.occurred_at],
  );
}

/** Spec §3.9 step 4: a hand-entered entry of the same shape, account, day and amount, not yet linked. */
async function manualMatch(db: Db, sms: SmsRow, accountId: number): Promise<(Transaction & { category_name: string | null }) | null> {
  if (sms.amount == null || sms.occurred_at == null) return null;
  const d = new Date(sms.occurred_at);
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const shape =
    sms.direction === 'out'
      ? `((t.kind = 'expense' AND t.account_id = ?) OR (t.kind = 'transfer' AND t.account_id = ?))`
      : `((t.kind = 'income' AND t.account_id = ?) OR (t.kind = 'transfer' AND t.to_account_id = ?))`;
  return db.first<Transaction & { category_name: string | null }>(
    `SELECT t.*, c.name AS category_name FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.source = 'manual' AND t.parent_id IS NULL AND ${shape} AND t.amount = ?
       AND t.occurred_at >= ? AND t.occurred_at < ?
       AND NOT EXISTS (SELECT 1 FROM sms_messages s WHERE s.transaction_id = t.id)
     ORDER BY ABS(t.occurred_at - ?) LIMIT 1`,
    [accountId, accountId, sms.amount, from, from + DAY, sms.occurred_at],
  );
}

/** Category to suggest: what the user chose for this payee before, else by kind of payment. */
async function suggestCategory(db: Db, sms: SmsRow, hint: SmsHint, kind: 'expense' | 'income', categories: Category[]): Promise<number | null> {
  if (sms.counterparty) {
    const rule = await db.first<{ category_id: number }>(
      'SELECT category_id FROM payee_rules WHERE payee_key = ? AND kind = ?',
      [sms.counterparty.trim().toLowerCase(), kind],
    );
    if (rule && categories.some((c) => c.id === rule.category_id)) return rule.category_id;
  }
  const byKey = (key: string) => categories.find((c) => c.system_key === key && c.kind === kind)?.id ?? null;
  const byName = (name: string) => categories.find((c) => c.name === name && c.kind === kind)?.id ?? null;
  if (kind === 'expense') {
    if (hint === 'airtime' || hint === 'bundle') return byName('Airtime & data') ?? byKey('sending');
    if (hint === 'loan_repay') return byName('Bills') ?? byKey('sending');
    if (hint === 'merchant') return byName('Shopping') ?? byKey('sending');
    return byKey('sending');
  }
  if (hint === 'interest' || hint === 'loan') return byName('Other income') ?? byKey('received');
  return byKey('received');
}

// ---------- the inbox ----------

/**
 * Run the automatic steps over waiting messages, then return what Review should show.
 * Automatic: no wallet for it → `no_account`; dated before its account was added → `ignored`
 * (already in the opening balance); the other half of a transfer already recorded → `matched`.
 */
export async function loadInbox(db: Db): Promise<{ items: InboxItem[]; unreadable: Unreadable[]; noAccount: number }> {
  const [accounts, categories] = await Promise.all([
    db.all<Account>('SELECT * FROM accounts WHERE archived_at IS NULL ORDER BY sort_order, id'),
    db.all<Category>('SELECT * FROM categories WHERE archived_at IS NULL AND hidden = 0 ORDER BY kind, sort_order, id'),
  ]);
  // Messages waiting, plus no_account ones (a wallet may have been added since).
  const rows = await db.all<SmsRow>(
    `SELECT * FROM sms_messages
     WHERE review_status IN ('pending', 'no_account') AND parse_status IN ('parsed', 'unrecognised')
     ORDER BY COALESCE(occurred_at, received_at), id`,
  );
  const items: InboxItem[] = [];
  const unreadable: Unreadable[] = [];
  let noAccount = 0;

  for (const sms of rows) {
    const providerAccounts = accounts.filter((a) => a.kind === 'momo' && a.provider === sms.provider);
    const routed = await routeSms(db, sms, providerAccounts);
    const setStatus = (status: string) => db.transaction((tx) => tx.run('UPDATE sms_messages SET review_status = ? WHERE id = ?', [status, sms.id]));

    if (routed.kind === 'none') {
      if (sms.review_status !== 'no_account') await setStatus('no_account');
      noAccount++;
      continue;
    }
    if (sms.review_status === 'no_account') await setStatus('pending');
    const accountId = routed.kind === 'account' ? routed.account.id : null;
    const account = routed.kind === 'account' ? routed.account : null;
    const when = sms.occurred_at ?? sms.received_at;

    // Already in the opening balance (spec §3.9 step 1 note).
    if (account && when < account.opening_at) {
      await setStatus('ignored');
      continue;
    }

    if (sms.parse_status === 'unrecognised') {
      unreadable.push({ sms, accountId });
      continue;
    }
    const parsed = reparse(sms);
    if (!parsed || sms.amount == null || sms.direction == null) {
      unreadable.push({ sms, accountId });
      continue;
    }

    let selfOther: number | null = null;
    if (accountId != null) {
      // Step 3: the other half of a transfer already recorded → link it, nothing to review.
      const half = await otherHalf(db, sms, accountId);
      if (half) {
        await linkSmsToTransaction(db, sms.id, half.id, sms.direction === 'out');
        continue;
      }
      selfOther = await ownCounterparty(db, sms, accounts, accountId);
    }

    const fee = accountId != null ? await workedOutFee(db, sms, parsed, accountId) : (sms.fee ?? 0);
    const elevy = sms.elevy ?? 0;
    const match = accountId != null ? await manualMatch(db, sms, accountId) : null;

    let suggestion: Suggestion;
    if (selfOther != null || parsed.hint === 'cash_out' || parsed.hint === 'cash_in') {
      // Cash out/in moves money between the wallet and cash in hand: a transfer if there's a Cash account.
      const cash = accounts.find((a) => a.kind === 'cash');
      const other = selfOther ?? (cash ? cash.id : null);
      if (other != null) {
        suggestion =
          sms.direction === 'out'
            ? { kind: 'transfer', categoryId: null, fromAccountId: accountId, toAccountId: other }
            : { kind: 'transfer', categoryId: null, fromAccountId: other, toAccountId: accountId };
      } else {
        const kind = sms.direction === 'out' ? 'expense' : 'income';
        suggestion = { kind, categoryId: await suggestCategory(db, sms, parsed.hint, kind, categories), fromAccountId: accountId, toAccountId: null };
      }
    } else {
      const kind = sms.direction === 'out' ? 'expense' : 'income';
      suggestion = { kind, categoryId: await suggestCategory(db, sms, parsed.hint, kind, categories), fromAccountId: accountId, toAccountId: null };
    }

    items.push({
      sms,
      parsed,
      accountId,
      candidates: routed.kind === 'ask' ? routed.candidates : account ? [account] : [],
      fee,
      elevy,
      match: match
        ? { id: match.id, label: match.note || match.payee || `${match.category_name ?? (match.kind === 'transfer' ? 'Transfer' : 'Entry')} · ${formatCedis(match.amount)}` }
        : null,
      selfTransfer: selfOther != null,
      suggestion,
    });
  }
  const autoAdded = await autoAddFromInbox(db, items);
  return { items: items.filter((i) => !autoAdded.has(i.sms.id)), unreadable, noAccount };
}

/** How many messages are waiting for the user (the Home/Activity card). */
export async function inboxCount(db: Db): Promise<number> {
  const { items, unreadable } = await loadInbox(db);
  return items.length + unreadable.length;
}

// ---------- actions ----------

/** Link a message to an existing transaction (spec §3.9 steps 3 and 4: "Same one"). */
async function linkSmsToTransaction(db: Db, smsId: number, transactionId: number, addFees: boolean) {
  await db.transaction(async (tx) => {
    const sms = await tx.first<SmsRow>('SELECT * FROM sms_messages WHERE id = ?', [smsId]);
    const t = await tx.first<Transaction & { fees: number }>(
      'SELECT t.*, (SELECT COUNT(*) FROM transactions f WHERE f.parent_id = t.id) AS fees FROM transactions t WHERE t.id = ?',
      [transactionId],
    );
    if (!sms || !t) return;
    await tx.run("UPDATE sms_messages SET review_status = 'matched', transaction_id = ? WHERE id = ?", [transactionId, smsId]);
    const patch: Parameters<typeof updateTransaction>[2] = {};
    // The message's exact time is better than a hand-entered one (step 4).
    if (t.source === 'manual' && sms.occurred_at != null) patch.occurredAt = sms.occurred_at;
    // Its fees, if the entry had none (only the side money left from carries them).
    if (addFees && t.fees === 0 && ((sms.fee ?? 0) > 0 || (sms.elevy ?? 0) > 0)) {
      patch.fee = sms.fee ?? 0;
      patch.elevy = sms.elevy ?? 0;
    }
    if (Object.keys(patch).length) await updateTransaction(tx, transactionId, patch);
  });
}

/** "Same one": this message is the entry the user already added. */
export function sameAsExisting(db: Db, smsId: number, transactionId: number, direction: 'in' | 'out') {
  return linkSmsToTransaction(db, smsId, transactionId, direction === 'out');
}

export type AddChoice = {
  accountId: number;
  kind: TxKind;
  categoryId: number | null;
  /** Transfers: the user's other account. */
  otherAccountId?: number | null;
  fee: number;
  elevy: number;
};

/** "Add it": create the entry from the message (spec §3.9 step 7). Remembers self-transfers (§2.6b). */
export async function addFromSms(db: Db, smsId: number, choice: AddChoice): Promise<number> {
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
      note: sms.reference && sms.reference.length <= 60 && !/,/.test(sms.reference) ? sms.reference : null,
      source: 'sms',
      // Fees sit on the account the money left from; a transfer in carries none of this side's.
      fee: transfer && !out ? 0 : choice.fee,
      elevy: transfer && !out ? 0 : choice.elevy,
    });
    await tx.run("UPDATE sms_messages SET review_status = 'added', transaction_id = ? WHERE id = ?", [created.id, smsId]);
    if (transfer && choice.otherAccountId != null) {
      for (const key of counterpartyKeys(sms)) {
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
     ORDER BY at DESC, s.id DESC LIMIT 1`,
    [account.opening_at, accountId, accountId, accountId],
  );
  if (!row) return null;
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
export async function fixBalanceFromSms(db: Db, accountId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const check = await balanceCheck(tx, accountId);
    if (!check || check.diff === 0) return;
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
        note: 'Balance fixed to match SMS',
      },
      Date.now(),
      { allowHidden: true },
    );
  });
}

// ---------- auto-add (spec §3.9 step 8) ----------

/**
 * If "Add payments automatically" is on: add the messages that need no decision. Only ones that
 * arrived after SMS reading was switched on, with a known account and category, that aren't a
 * transfer to yourself or a match for something added by hand, and whose fee is known.
 */
export async function autoAddFromInbox(db: Db, items: InboxItem[]): Promise<Set<number>> {
  const added = new Set<number>();
  if ((await getSetting(db, 'sms_auto_add')) !== '1') return added;
  const since = Number(await getSetting(db, 'sms_enabled_at'));
  if (!Number.isFinite(since) || since <= 0) return added;
  for (const i of items) {
    if (i.sms.received_at < since || i.accountId == null || i.match || i.selfTransfer) continue;
    if (i.suggestion.kind === 'transfer' || i.suggestion.categoryId == null) continue;
    if (!i.parsed.feeStated && i.fee === (i.sms.fee ?? 0)) continue; // hidden fee couldn't be worked out
    await addFromSms(db, i.sms.id, { accountId: i.accountId, kind: i.suggestion.kind, categoryId: i.suggestion.categoryId, fee: i.fee, elevy: i.elevy });
    added.add(i.sms.id);
  }
  return added;
}
