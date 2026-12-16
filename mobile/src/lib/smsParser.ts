import { normalizeGhanaPhone } from './phone.ts';

/**
 * Reads MTN MoMo and Telecel Cash messages (spec §2.5, §3.9). Built from the formats found on
 * the owner's phone (Phase 8a survey: 766 MTN messages in 119 wordings, 739 Telecel in 90).
 *
 * Pure: text in, fields out. Rules are tried in order; the first that matches wins. Messages
 * that aren't money moving (promos, OTPs, loan status, failures, balance enquiries, and
 * "echo" messages that repeat a payment already reported by another SMS) are `not_money`, so
 * nothing is ever counted twice.
 */

/** Bump when rules change: rows parsed by an older version are re-parsed (spec §2.5). */
export const PARSER_VERSION = 1;

/** What kind of money movement it was, used to suggest a category or a transfer in Review. */
export type SmsHint =
  | 'transfer' // person to person (sent or received)
  | 'merchant' // paid a business or bill
  | 'airtime'
  | 'bundle'
  | 'cash_out' // withdrew cash at an agent
  | 'cash_in' // deposited cash at an agent
  | 'bank' // to or from a bank
  | 'other_network' // to or from another network's wallet
  | 'loan' // loan money received
  | 'loan_repay' // loan or overdraft repaid
  | 'interest';

export type SmsParsed = {
  status: 'parsed';
  direction: 'in' | 'out';
  /** Pesewas. */
  amount: number;
  fee: number;
  elevy: number;
  /** Wallet balance after, when the message says (MTN: Current Balance, never Available). */
  balanceAfter: number | null;
  counterparty: string | null;
  counterpartyNumber: string | null;
  /** 'mtn' | 'telecel' | 'at' | a bank name in lower case (e.g. 'gcb bank'), when stated. */
  counterpartyNetwork: string | null;
  reference: string | null;
  providerTxnId: string | null;
  /** From the text when it has a date and time, else null (use when it arrived). */
  occurredAt: number | null;
  hint: SmsHint;
  /**
   * False when the format never states its charge although one is taken (Telecel withdrawals:
   * found by the Phase 8a balance check, 62 of 85 off by a fee-sized amount). The fee is then
   * worked out from the balance when the message is added (spec §3.9).
   */
  feeStated: boolean;
};

/** `secret`: an OTP or PIN message, whose text must not be kept (spec §2.5). */
export type SmsParseResult = SmsParsed | { status: 'not_money'; secret?: boolean } | { status: 'unrecognised' };

// ---------- small readers ----------

const AMT = String.raw`(\d[\d,]*(?:\.\d+)?)`;

/** "1,234.50" → 123450 pesewas, or null when there's no readable number. */
export function amountOrNull(text: string | undefined | null): number | null {
  if (!text) return null;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** "1,234.50" → 123450 pesewas. "-" or missing → 0. */
export function cedisToPesewas(text: string | undefined | null): number {
  if (!text) return 0;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

const pick = (body: string, re: RegExp): string | undefined => re.exec(body)?.[1];

/** Acronyms kept in capitals. Not "any short word": Yaw, Ama and Abu are names. */
const ACRONYMS = new Set(['MTN', 'GCB', 'CBG', 'ECG', 'GWCL', 'DSTV', 'GOTV', 'KFC', 'ATM', 'SSNIT', 'NHIS', 'GRA', 'UBA', 'ADB', 'NIB', 'FBN', 'GTB']);

/** "AKOSUA  MENSAH" → "Akosua Mensah", "MTN BUNDLE" → "MTN Bundle". */
export function titleCase(name: string | undefined | null): string | null {
  if (!name) return null;
  const clean = name.replace(/\s+/g, ' ').replace(/^[\s.,-]+|[\s.,-]+$/g, '');
  if (!clean) return null;
  return clean
    .split(' ')
    .map((w) =>
      ACRONYMS.has(w.toUpperCase()) || /\d/.test(w)
        ? w.toUpperCase()
        : w.toLowerCase().replace(/(^|[-'])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase()), // Owusu-Ansah
    )
    .join(' ');
}

const NETWORKS: [RegExp, string][] = [
  [/MTN MOBILE MONEY|\bMTN\b/i, 'mtn'],
  [/VODAFONE|TELECEL/i, 'telecel'],
  [/AIRTELTIGO|\bAT MONEY\b/i, 'at'],
];

function networkOf(text: string | undefined): string | null {
  if (!text) return null;
  for (const [re, name] of NETWORKS) if (re.test(text)) return name;
  return null;
}

/**
 * The network or bank MTN appends to a received payment's reference, e.g.
 * "NAME ,0201234567,123 from VODAFONE" or "NAME ,1234xxxx5678,GIPS Transfer from GCB Bank".
 * Only this system tail counts, never words the sender typed (case-sensitive on purpose).
 */
function referenceTail(reference: string | null): { network: string | null; phone: string | null } {
  if (!reference) return { network: null, phone: null };
  const tail = /,[^,]*\bfrom (VODAFONE|AIRTELTIGO|TELECEL|[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)? Bank)\s*$/.exec(reference)?.[1];
  const network = !tail ? null : / Bank$/.test(tail) ? tail.toLowerCase() : networkOf(tail);
  const phone = /^[^,]+,\s*(0\d{9}|233\d{9})\s*,/.exec(reference)?.[1] ?? null;
  return { network, phone: phone ? normalizeGhanaPhone(phone) : null };
}

/**
 * Dates as these messages write them: "2026-12-04 09:21:41", "04/12/2026 14:03", ISO
 * "2026-12-04T09:21:41.123Z". Day first for slashes (Ghana). Null if absent or nonsense.
 */
export function parseSmsDate(body: string): number | null {
  const iso = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/.exec(body)?.[1];
  if (iso) {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? t : null;
  }
  const m =
    /(\d{4})-(\d{1,2})-(\d{1,2})[ ,]*(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?/i.exec(body) ??
    null;
  const s = m
    ? { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], se: +(m[6] ?? 0), ap: m[7] }
    : (() => {
        const x = /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})[ ,]*(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?/i.exec(body);
        if (!x) return null;
        const y = +x[3] < 100 ? 2000 + +x[3] : +x[3];
        return { y, mo: +x[2], d: +x[1], h: +x[4], mi: +x[5], se: +(x[6] ?? 0), ap: x[7] };
      })();
  if (!s) return null;
  let h = s.h;
  if (s.ap) h = (h % 12) + (/p/i.test(s.ap) ? 12 : 0);
  if (s.mo < 1 || s.mo > 12 || s.d < 1 || s.d > 31 || h > 23 || s.mi > 59) return null;
  const t = new Date(s.y, s.mo - 1, s.d, h, s.mi, s.se).getTime();
  return Number.isFinite(t) ? t : null;
}

type Fields = Omit<SmsParsed, 'status' | 'occurredAt' | 'feeStated'> & { occurredAt?: number | null; feeStated?: boolean };

function done(body: string, f: Fields): SmsParsed {
  return { status: 'parsed', ...f, occurredAt: f.occurredAt === undefined ? parseSmsDate(body) : f.occurredAt, feeStated: f.feeStated ?? true };
}

const base = (direction: 'in' | 'out', hint: SmsHint): Fields => ({
  direction,
  amount: 0,
  fee: 0,
  elevy: 0,
  balanceAfter: null,
  counterparty: null,
  counterpartyNumber: null,
  counterpartyNetwork: null,
  reference: null,
  providerTxnId: null,
  hint,
});

const ref = (body: string): string | null => {
  const r = pick(body, /\b(?:Reference|Ref):\s*([^.]*?)\s*(?:\.\s|\.$|$)/i)?.trim();
  return r && r !== '-' ? r : null;
};

// ---------- not money ----------

/** Checked before the payment rules: these can look like payments but never are. */
const HARD_NOT_MONEY: { re: RegExp; secret?: boolean }[] = [
  { re: /^<#>|\bThis OTP\b|^Your (?:OTP|verification code)/i, secret: true },
  { re: /^Transaction failed\b/i }, // "… bundle purchase request … balance is GHS …" must not count
  { re: /\bhas failed at\b/i },
];

/** Checked only when no payment rule matched: notices, and echoes of a payment another SMS reports. */
const ECHOES: RegExp[] = [
  /wallet balance is GHS/i, // balance enquiry
  /You have received airtime of/i, // airtime, not money
  /^Date: .*Transaction ID: .*Status:/i, // statement
  /successfully purchased GHS .* Airtime from/i, // MTN vendor receipt after "Your payment … to MTN AIRTIME"
  /^Payout of .* for loan id/i, // repeats "You have received … from XTRACASH"
  /^Your repayment of .* for loan id/i, // repeats "You have transferred … to XTRACASH"
  /loan (?:with id .* has been closed|application|repayment status)/i,
  /requested link to account|preapproval|credential .* revoked/i,
  /bundle purchase request .* has been received/i, // without a balance: still pending
];

/**
 * Promos and notices: a real payment message always carries a transaction ID (6+ digits) or
 * states a balance figure. Promos mention "wallet", "loan", "transaction" but never both.
 */
const looksLikePromo = (body: string) =>
  !/\d{6,}/.test(body) && !/balance[^.]{0,40}?GHS\s*\d|balance[^.]{0,40}?\d[\d,]*(?:\.\d+)?\s*GHS/i.test(body);

// ---------- MTN ----------

function parseMtn(b: string): SmsParseResult {
  const balanceCurrent = amountOrNull(pick(b, new RegExp(String.raw`Current Balance:?\s*GHS\s*${AMT}`, 'i')));
  const balanceNew =
    pick(b, new RegExp(String.raw`new balance:?\s*GHS\s*${AMT}`, 'i')) ??
    pick(b, new RegExp(String.raw`new balance:?\s*${AMT}\s*GHS`, 'i'));
  const balance = /Current Balance/i.test(b) ? balanceCurrent : amountOrNull(balanceNew);
  const txn =
    pick(b, /Financial Transaction Id:?\s*(\d{6,})/i) ?? pick(b, /Transaction Id:?\s*(\d{6,})/i) ?? null;
  const feeCharged = cedisToPesewas(pick(b, new RegExp(String.raw`Fee (?:charged|was):?\s*GHS\s*${AMT}`, 'i')) ?? pick(b, new RegExp(String.raw`TRANSACTION FEE(?: IS)?:?\s*${AMT}`, 'i')) ?? pick(b, new RegExp(String.raw`Fee was\s*${AMT}\s*GHS`, 'i')));
  const tax = cedisToPesewas(pick(b, new RegExp(String.raw`Tax (?:charged|was):?\s*(?:GHS\s*)?${AMT}`, 'i')));

  // "Payment made for GHS X to NAME[.] Current Balance …" (person to person, out)
  let m = new RegExp(String.raw`^Payment made for GHS\s*${AMT} to (.+?)\s*\.?\s*Current Balance`, 'i').exec(b);
  if (m) {
    const who = m[2];
    const phone = /(0\d{9}|233\d{9})\s*$/.exec(who)?.[1];
    return done(b, {
      ...base('out', 'transfer'),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      elevy: tax,
      balanceAfter: balance,
      counterparty: titleCase(phone ? who.replace(phone, '') : who),
      counterpartyNumber: phone ? normalizeGhanaPhone(phone) : null,
      reference: ref(b),
      providerTxnId: txn,
    });
  }

  // "Payment for GHS X to MERCHANT .Current Balance: …" (merchant, bills, bundles, loan account)
  m = new RegExp(String.raw`^Payment for GHS\s*${AMT} to (.+?)\s*\.?\s*(?:Current )?Balance`, 'i').exec(b);
  if (m) {
    const to = m[2];
    const hint: SmsHint = /BUNDLE/i.test(to) ? 'bundle' : /Loan Account/i.test(to) ? 'loan_repay' : 'merchant';
    return done(b, {
      ...base('out', hint),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      elevy: tax,
      balanceAfter: amountOrNull(pick(b, new RegExp(String.raw`Balance:?\s*GHS\s*${AMT}`, 'i'))),
      counterparty: titleCase(to),
      providerTxnId: txn,
    });
  }

  // "Payment received for GHS X from NAME Current Balance …"
  m = new RegExp(String.raw`^Payment received for GHS\s*${AMT} from (.+?)\s*Current Balance`, 'i').exec(b);
  if (m) {
    const from = m[2];
    const reference = ref(b);
    const { network, phone } = referenceTail(reference);
    const hint: SmsHint = /^Loan Account$/i.test(from)
      ? 'loan'
      : /^Interest Payments$/i.test(from)
        ? 'interest'
        : network && network !== 'mtn'
          ? network.endsWith('bank')
            ? 'bank'
            : 'other_network'
          : 'transfer';
    return done(b, {
      ...base('in', hint),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      balanceAfter: balance,
      counterparty: titleCase(from),
      counterpartyNumber: phone,
      counterpartyNetwork: network,
      reference,
      providerTxnId: txn,
    });
  }

  // "Cash Out made for GHS X to AGENT. Current Balance: GHS B …"
  m = new RegExp(String.raw`^Cash Out made for GHS\s*${AMT} to (.+?)\s*\.?\s*Current Balance`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('out', 'cash_out'),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      balanceAfter: balance,
      counterparty: titleCase(m[2].replace(/\.\(.*?\)$/, '')),
      providerTxnId: txn,
    });
  }

  // "Cash In received for GHS X from AGENT. Current Balance GHS B …"
  m = new RegExp(String.raw`^Cash In received for GHS\s*${AMT} from (.+?)\.\s*Current Balance`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('in', 'cash_in'),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      balanceAfter: amountOrNull(pick(b, new RegExp(String.raw`Current Balance:?\s*GHS\s*${AMT}`, 'i'))),
      counterparty: titleCase(m[2]),
      providerTxnId: txn,
    });
  }

  // "Your payment of GHS X to TARGET has been completed at DATE …"
  m = new RegExp(String.raw`^Your payment of GHS\s*${AMT} to (.+?) has been completed`, 'i').exec(b);
  if (m) {
    const to = m[2].trim();
    const reference = ref(b);
    const hint: SmsHint = /AIRTIME/i.test(to)
      ? 'airtime'
      : /TELECEL PUSH|VODAFONE/i.test(to)
        ? 'other_network'
        : /BANKPUSH/i.test(to)
          ? 'bank'
          : 'merchant';
    const refParts = (reference ?? '').split(',').map((x) => x.trim());
    const refPhone = refParts.find((x) => /^(0\d{9}|233\d{9})$/.test(x));
    return done(b, {
      ...base('out', hint),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      elevy: tax,
      balanceAfter: balance,
      // For pushes the person is in the reference ("NAME,PHONE,…"), not the target.
      counterparty: hint === 'other_network' || hint === 'bank' ? titleCase(refParts[0] || null) : titleCase(to),
      counterpartyNumber: refPhone ? normalizeGhanaPhone(refPhone) : null,
      counterpartyNetwork: hint === 'other_network' ? 'telecel' : null,
      reference,
      providerTxnId: txn,
    });
  }

  // "You have transferred GHS X to NAME from your mobile money account …"
  m = new RegExp(String.raw`^You have transferred (?:GHS\s*)?${AMT}(?:\s*GHS)? to (.+?)\s*\.?\s*(?:\(.*?\)\s*)?from your mobile money account`, 'i').exec(b);
  if (m) {
    const to = m[2];
    return done(b, {
      ...base('out', /XTRACASH/i.test(to) ? 'loan_repay' : 'transfer'),
      amount: cedisToPesewas(m[1]),
      balanceAfter: balance,
      counterparty: titleCase(to),
      providerTxnId: txn,
    });
  }

  // "You have received X GHS from SENDER . on your mobile money account …"
  m = new RegExp(String.raw`^You have received ${AMT} GHS from (.+?)\s*\.?\s*on your mobile money account`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('in', /XTRACASH/i.test(m[2]) ? 'loan' : 'transfer'),
      amount: cedisToPesewas(m[1]),
      balanceAfter: balance,
      counterparty: titleCase(m[2]),
      providerTxnId: txn,
    });
  }

  // "Cash transfer recieved: You have received X GHS in a cash transfer …"
  m = new RegExp(String.raw`You have received ${AMT} GHS in a cash transfer`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('in', 'cash_in'), amount: cedisToPesewas(m[1]), fee: feeCharged, balanceAfter: balance, providerTxnId: txn });
  }

  // "Y'ello. You have Paid GHS X to Merchant N …"
  m = new RegExp(String.raw`You have Paid GHS\s*${AMT} to (.+?) on your mobile money account`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('out', 'merchant'),
      amount: cedisToPesewas(m[1]),
      fee: feeCharged,
      balanceAfter: balance,
      counterparty: titleCase(m[2]),
      providerTxnId: txn,
    });
  }

  // "… NAME has sent GHS X to your account (FRI:…) through operation TRANSFER …" (banks, lenders)
  // The sender starts after the last sentence break ("…/NAME. Stanbic Bank ova has sent …").
  m = new RegExp(String.raw`(?:^|\.\s+)([A-Z][A-Za-z &'-]*?) has sent GHS\s*${AMT} to your account`).exec(b);
  if (m) {
    const from = m[1].trim();
    return done(b, {
      ...base('in', /bank/i.test(from) ? 'bank' : 'transfer'),
      amount: cedisToPesewas(m[2]),
      counterparty: titleCase(from),
      counterpartyNetwork: /bank/i.test(from) ? from.toLowerCase() : null,
      providerTxnId: txn,
    });
  }

  // MoMo Boost / XtraBalance draw: the overdraft puts money into the wallet to cover a payment
  // (the payment SMS reports the payment; the repayment SMS later reports the money going back).
  m =
    new RegExp(String.raw`^You have used ${AMT} GHS on FRI:\S+ with access fee ${AMT} GHS.*?from (MoMo ?Boost|XtraBalance)`, 'i').exec(b) ??
    new RegExp(String.raw`^GHS\s*${AMT} has been used on FRI:\S+ with access fee GHS\s*${AMT}.*?from (MoMo ?Boost|XtraBalance)`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('in', 'loan'), amount: cedisToPesewas(m[1]), counterparty: 'MoMo Boost', providerTxnId: txn });
  }

  // "An amount X GHS has been repaid from your account …" (overdraft repaid, access fee included)
  m = new RegExp(String.raw`^An amount ${AMT} GHS has been repaid from your account`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('out', 'loan_repay'), amount: cedisToPesewas(m[1]), counterparty: 'MoMo Boost', providerTxnId: txn });
  }

  // "Partial/Final debt collection of X GHS for loan id … to XTRACASH …"
  m = new RegExp(String.raw`debt collection of ${AMT} GHS for loan id .*? to (\S+)`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('out', 'loan_repay'), amount: cedisToPesewas(m[1]), counterparty: titleCase(m[2]), providerTxnId: txn });
  }

  return { status: 'unrecognised' };
}

// ---------- Telecel ----------

function parseTelecel(b: string): SmsParseResult {
  const txn = pick(b, /^(\d{8,})\s+Confirmed/i) ?? null;
  const balanceText =
    pick(b, new RegExp(String.raw`Telecel Cash balance is GHS\s*${AMT}`, 'i')) ??
    pick(b, new RegExp(String.raw`Your balance is GHS\s*${AMT}`, 'i')) ??
    pick(b, new RegExp(String.raw`account balance is now GHS\s*${AMT}`, 'i'));
  const balance = amountOrNull(balanceText);
  const fee = cedisToPesewas(pick(b, new RegExp(String.raw`You were charged GHS\s*${AMT}`, 'i')));
  const elevy = cedisToPesewas(pick(b, new RegExp(String.raw`E-levy charge is GHS\s*${AMT}`, 'i')));

  // "You bought GHS X of airtime for PHONE …"
  let m = new RegExp(String.raw`You bought GHS\s*${AMT} of airtime for (\S+)`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('out', 'airtime'),
      amount: cedisToPesewas(m[1]),
      balanceAfter: balance,
      counterpartyNumber: normalizeGhanaPhone(m[2]),
      providerTxnId: txn,
    });
  }

  // "GHS X sent to PHONE[ -] NAME [on MTN MOBILE MONEY] on DATE …"
  m = new RegExp(String.raw`GHS\s*${AMT} sent to (\S+)\s*-?\s*(.+?) on (?:(MTN MOBILE MONEY|AIRTELTIGO MONEY|AT MONEY|[A-Z][A-Z ]+?) on )?\d`, 'i').exec(b);
  if (m) {
    const bank = m[4] && /BANK/i.test(m[4]) ? m[4].trim().toLowerCase() : null;
    const network = bank ?? (m[4] ? networkOf(m[4]) : 'telecel');
    return done(b, {
      ...base('out', bank ? 'bank' : network && network !== 'telecel' ? 'other_network' : 'transfer'),
      amount: cedisToPesewas(m[1]),
      fee,
      elevy,
      balanceAfter: balance,
      counterparty: titleCase(m[3]),
      counterpartyNumber: normalizeGhanaPhone(m[2]),
      counterpartyNetwork: network,
      reference: ref(b),
      providerTxnId: txn,
    });
  }

  // "GHS X paid to CODE - NAME on DATE …" (merchant / airtime purchase)
  m = new RegExp(String.raw`GHS\s*${AMT} paid to \S+\s*-\s*(.+?) on \d`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('out', /Airtime/i.test(m[2]) ? 'airtime' : 'merchant'),
      amount: cedisToPesewas(m[1]),
      fee,
      elevy,
      balanceAfter: balance,
      counterparty: titleCase(m[2]),
      reference: ref(b),
      providerTxnId: txn,
    });
  }

  // "You have withdrawn GHS X from AGENT - NAME on DATE …"
  m = new RegExp(String.raw`You have withdrawn GHS\s*${AMT} from \S+\s*-\s*(.+?)\s*\.?\s*on \d`, 'i').exec(b);
  if (m) {
    // The fee is taken but never mentioned in this format.
    return done(b, { ...base('out', 'cash_out'), amount: cedisToPesewas(m[1]), fee, balanceAfter: balance, counterparty: titleCase(m[2]), providerTxnId: txn, feeStated: false });
  }

  // "Your bundle purchase request of GHS X … Your new Telecel Cash balance is GHS B."
  // (The request carries the balance after; treat it as the purchase.)
  m = new RegExp(String.raw`bundle purchase request of GHS\s*${AMT}`, 'i').exec(b);
  if (m && balance != null) {
    return done(b, { ...base('out', 'bundle'), amount: cedisToPesewas(m[1]), balanceAfter: balance, counterparty: 'Telecel bundle', providerTxnId: txn });
  }

  // "You have received GHS X from MTN MOBILE MONEY with transaction reference: Transfer From: NAME on …"
  m = new RegExp(String.raw`You have received GHS\s*${AMT} from (MTN MOBILE MONEY|AIRTELTIGO MONEY|AT MONEY) with transaction reference: Transfer From:\s*(.+?) on \d`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('in', 'other_network'),
      amount: cedisToPesewas(m[1]),
      balanceAfter: balance,
      counterparty: titleCase(m[3]),
      counterpartyNetwork: networkOf(m[2]),
      reference: ref(b),
      providerTxnId: txn,
    });
  }

  // "You have received GHS X from ********1234-NAME on …" (from a bank account)
  m = new RegExp(String.raw`You have received GHS\s*${AMT} from \*+\d*-(.+?) on \d`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('in', 'bank'),
      amount: cedisToPesewas(m[1]),
      balanceAfter: balance,
      counterparty: titleCase(m[2]),
      counterpartyNetwork: 'bank',
      reference: ref(b),
      providerTxnId: txn,
    });
  }

  // "You have received GHS X from PHONE - NAME on …"
  m = new RegExp(String.raw`You have received GHS\s*${AMT} from (\d{9,12})\s*-\s*(.+?) on \d`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('in', 'transfer'),
      amount: cedisToPesewas(m[1]),
      balanceAfter: balance,
      counterparty: titleCase(m[3]),
      counterpartyNumber: normalizeGhanaPhone(m[2]),
      counterpartyNetwork: 'telecel',
      reference: ref(b),
      providerTxnId: txn,
    });
  }

  // "You have received GHS X Ready Loan, from CBG … Your Loan Processing Fee:GHS F"
  m = new RegExp(String.raw`You have received GHS\s*${AMT} Ready Loan`, 'i').exec(b);
  if (m) {
    return done(b, {
      ...base('in', 'loan'),
      amount: cedisToPesewas(m[1]),
      // The processing fee isn't taken now: it's part of the later "paid off" amount.
      balanceAfter: balance,
      counterparty: 'Ready Loan',
      providerTxnId: txn,
    });
  }

  // "You have received GHS X as payment from NAME on …"
  m = new RegExp(String.raw`You have received GHS\s*${AMT} as payment from (.+?) on \d`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('in', 'transfer'), amount: cedisToPesewas(m[1]), balanceAfter: balance, counterparty: titleCase(m[2]), providerTxnId: txn });
  }

  // "On DATE at TIME, a deposit of GHS X was made to your account from NAME."
  m = new RegExp(String.raw`a deposit of GHS\s*${AMT} was made to your account from (.+?)\s*\.`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('in', 'cash_in'), amount: cedisToPesewas(m[1]), balanceAfter: balance, counterparty: titleCase(m[2]), providerTxnId: txn });
  }

  // "You have paid off GHS X … Loan … from CBG" / "You have paid your GHS X Ready Loan default charge"
  m = new RegExp(String.raw`You have paid (?:off|your) GHS\s*${AMT}`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('out', 'loan_repay'), amount: cedisToPesewas(m[1]), balanceAfter: balance, counterparty: 'Ready Loan', providerTxnId: txn });
  }

  // "You have purchased ITEM from NAME (Shortcode N) for GHS X. Your account balance is now GHS B."
  m = new RegExp(String.raw`You have purchased .+? from (.+?) \(Shortcode \d+\) for GHS\s*${AMT}`, 'i').exec(b);
  if (m) {
    return done(b, { ...base('out', 'merchant'), amount: cedisToPesewas(m[2]), balanceAfter: balance, counterparty: titleCase(m[1]), providerTxnId: txn });
  }

  return { status: 'unrecognised' };
}

// ---------- GCB app notifications ----------

/**
 * GCB app notifications (docs/plans/gcb-notifications.md §6). Seen on the owner's phone:
 *   "Dear NAME, GHS 20.00 was debited from your account 101*******123 and credited to MTN Mobile
 *    Money number, 0241234567, AMA MENSAH. Transaction ID: T2612…, Date: 15-Dec-2026. No staff of
 *    GCB will call you for your OTP, PIN or Password details. Stay safe!"
 * and the same with "Telecel Cash number". The date has no time, so `occurredAt` is null and the
 * time the notification arrived is used (a midnight time would put a same-day payment before
 * the account was added).
 */
function parseGcb(b: string): SmsParseResult {
  const m = new RegExp(
    String.raw`GHS\s*${AMT} was debited from your account [\dX*]+ and credited to (.+?) number,?\s*(\+?\d[\d ]{8,14}\d),?\s*(.+?)\.\s*Transaction ID:\s*([A-Z0-9][A-Z0-9/-]*)(?=[\s,.;]|$)`,
    'i',
  ).exec(b);
  // A cut-short ID would clash with another payment's (the unique ID rule drops it silently).
  if (m && m[5].length >= 4) {
    const network = networkOf(m[2]);
    return done(b, {
      ...base('out', network ? 'other_network' : 'bank'),
      amount: cedisToPesewas(m[1]),
      counterparty: titleCase(m[4]),
      counterpartyNumber: normalizeGhanaPhone(m[3].replace(/\s+/g, '')),
      counterpartyNetwork: network,
      providerTxnId: m[5],
      occurredAt: null,
    });
  }
  // A one-time code: keep no text, even when it names an amount ("Your OTP for GHS 500.00 … is …").
  if (gcbCode(b)) return { status: 'not_money', secret: true };
  // No amount: a notice or promotion. With an amount: a payment format not known yet.
  return GCB_AMOUNT.test(b) ? { status: 'unrecognised' } : { status: 'not_money' };
}

const GCB_AMOUNT = /\bGH(?:S|C|¢)\s*:?\s*\d|\d\s*GH(?:S|C|¢)(?![A-Z])/i;

/**
 * Whether a GCB notification carries a one-time code. Every GCB alert ends with a safety line
 * mentioning "OTP, PIN or Password", and dates, amounts and masked account numbers have 4+
 * digits too, so those are taken out before looking for a code next to an OTP word.
 */
function gcbCode(b: string): boolean {
  const core = b
    .replace(/No staff of GCB[^.!]*[.!]?/gi, ' ')
    .replace(/\b(?:never|do not|don'?t) share[^.!]*[.!]?/gi, ' ');
  if (!/\b(?:OTP|one[- ]time (?:password|pin|code)|verification code|security code|auth(?:entication|ori[sz]ation) code|token)\b/i.test(core)) return false;
  const rest = core
    .replace(/\b\d{1,2}[-/ ](?:[A-Za-z]{3,9}|\d{1,2})[-/ ]\d{2,4}\b/g, ' ') // dates
    .replace(/\d[\dX*]*[*X]+[\dX*]*/gi, ' ') // masked account numbers
    .replace(/\d[\d,]*\.\d+/g, ' ') // amounts with pesewas
    .replace(/GH(?:S|C|¢)\s*:?\s*[\d,]+/gi, ' '); // whole-cedi amounts
  return /\b\d{4,8}\b/.test(rest);
}

/** Read one message. `provider` comes from the sender (allow-list) or, for GCB, the app. */
export function parseSms(provider: 'mtn' | 'telecel' | 'gcb', body: string): SmsParseResult {
  const b = body.replace(/\s+/g, ' ').trim();
  if (!b) return { status: 'not_money' };
  if (provider === 'gcb') {
    const g = parseGcb(b);
    return g.status === 'parsed' && g.amount <= 0 ? { status: 'unrecognised' } : g;
  }
  const hard = HARD_NOT_MONEY.find((x) => x.re.test(b));
  if (hard) return { status: 'not_money', ...(hard.secret ? { secret: true } : {}) };
  // Payment rules first, so a real payment that also says "never share your OTP" still counts.
  const r = provider === 'mtn' ? parseMtn(b) : parseTelecel(b);
  if (r.status === 'parsed' && r.amount > 0) return r;
  if (ECHOES.some((re) => re.test(b)) || looksLikePromo(b)) return { status: 'not_money' };
  return { status: 'unrecognised' };
}

/**
 * Self-check for the parser: walking one wallet's messages in time order, each stated balance
 * should equal the previous one ± this amount (and − fees on money out). Returns how many
 * neighbouring pairs agree, and the indexes of the ones that don't. Gaps (a message missing,
 * an overdraft draw) show up as mismatches too, so this is a health signal, not proof.
 */
export type ChainPair = {
  /** Index into the input. */
  i: number;
  ok: boolean;
  /**
   * Stated balance below the expected one by a fee-sized amount (≤ 3% of the payment, or
   * ≤ GH₵2): the message didn't mention a charge that was taken.
   */
  hiddenCharge: boolean;
};

export function balanceChain(items: { parsed: SmsParsed; at: number }[]): { checked: number; agree: number; mismatches: number[]; pairs: ChainPair[] } {
  // All messages in time order. Ones that state no balance (e.g. an overdraft repayment) still
  // move the running balance until the next stated one.
  const ordered = items.map((x, i) => ({ ...x, i })).sort((a, b) => a.at - b.at);
  const pairs: ChainPair[] = [];
  let running: number | null = null;
  for (const x of ordered) {
    const p = x.parsed;
    const change = p.direction === 'in' ? p.amount - p.fee : -(p.amount + p.fee + p.elevy);
    if (p.balanceAfter == null) {
      if (running != null) running += change;
      continue;
    }
    if (running != null) {
      const missing = running + change - p.balanceAfter; // > 0: more left the wallet than the text says
      const ok = Math.abs(missing) <= 1;
      pairs.push({ i: x.i, ok, hiddenCharge: !ok && missing > 0 && missing <= Math.max(200, p.amount * 0.03) });
    }
    running = p.balanceAfter;
  }
  return {
    checked: pairs.length,
    agree: pairs.filter((x) => x.ok).length,
    mismatches: pairs.filter((x) => !x.ok).map((x) => x.i),
    pairs,
  };
}
