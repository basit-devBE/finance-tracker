import { PARSER_VERSION, parseSms } from '../lib/smsParser.ts';
import { providerForSender, smsFingerprint } from '../lib/smsSenders.ts';
import type { BindValue, Db } from './db.ts';
import { markInboxChanged } from './smsInbox.ts';

/** A message as captured from the phone (live receiver or inbox scan). */
export type CapturedSms = { address: string; body: string; date: number; simSlot?: number | null };

export type CapturedProvider = 'mtn' | 'telecel' | 'gcb';

/** A GCB app notification from the native listener's queue. */
export type CapturedBankAlert = { text: string; when: number };

/** What a GCB app notification is stored as (`sender`); shown in Review. Not the package name. */
export const GCB_APP_SENDER = 'GCB app';

/**
 * The parser fields for a message, as stored (spec §2.5). `not_money` is never offered in
 * Review. Its text is kept (a later parser may read it after all) except for OTP/PIN messages,
 * which keep none.
 */
function parsedColumns(provider: CapturedProvider, body: string, receivedAt: number) {
  const r = parseSms(provider, body);
  if (r.status !== 'parsed') {
    return {
      body: r.status === 'not_money' && r.secret ? null : body,
      parse_status: r.status,
      review_status: r.status === 'not_money' ? 'ignored' : 'pending',
      direction: null, amount: null, fee: null, elevy: null, balance_after: null,
      counterparty: null, counterparty_number: null, counterparty_network: null,
      reference: null, provider_txn_id: null, occurred_at: receivedAt,
    };
  }
  // A date in the text more than 2 days from arrival is a misread; trust the arrival time.
  const occurred = r.occurredAt != null && Math.abs(r.occurredAt - receivedAt) < 2 * 86_400_000 ? r.occurredAt : receivedAt;
  return {
    body,
    parse_status: 'parsed',
    review_status: 'pending',
    direction: r.direction, amount: r.amount, fee: r.fee, elevy: r.elevy, balance_after: r.balanceAfter,
    counterparty: r.counterparty, counterparty_number: r.counterpartyNumber, counterparty_network: r.counterpartyNetwork,
    reference: r.reference, provider_txn_id: r.providerTxnId, occurred_at: occurred,
  };
}

const PARSED_COLS = [
  'body', 'parse_status', 'review_status', 'direction', 'amount', 'fee', 'elevy', 'balance_after',
  'counterparty', 'counterparty_number', 'counterparty_network', 'reference', 'provider_txn_id', 'occurred_at',
] as const;

/** Same sender + text within this long is one message seen twice (spec §2.5). */
export const DUPLICATE_WINDOW_MS = 36 * 60 * 60 * 1000;

/**
 * Save captured messages, skipping anything not allow-listed and anything already stored
 * (same fingerprint). Returns how many were new.
 */
export async function saveCapturedSms(db: Db, messages: CapturedSms[], now: number = Date.now()): Promise<number> {
  if (!messages.length) return 0;
  return db.transaction(async (tx) => {
    let added = 0;
    for (const m of messages) {
      const provider = providerForSender(m.address);
      if (!provider || !m.body) continue;
      const slot = m.simSlot === 0 || m.simSlot === 1 ? m.simSlot : null;
      // The live receiver and the inbox scan can report the same message with different times
      // (and so different days, near midnight). Same sender and text within 36 hours = same message.
      const twin = await tx.first<{ id: number }>(
        'SELECT id FROM sms_messages WHERE provider = ? AND body = ? AND ABS(received_at - ?) < ?',
        [provider, m.body, Math.round(m.date), DUPLICATE_WINDOW_MS],
      );
      if (twin) continue;
      const receivedAt = Math.round(m.date);
      const cols = parsedColumns(provider, m.body, receivedAt);
      // OR IGNORE: same fingerprint, or the same provider transaction ID already stored (spec §2.5).
      const { changes } = await tx.run(
        `INSERT OR IGNORE INTO sms_messages
           (sender, received_at, sim_slot, fingerprint, provider, parser_version, created_at, ${PARSED_COLS.join(', ')})
         VALUES (?, ?, ?, ?, ?, ?, ?, ${PARSED_COLS.map(() => '?').join(', ')})`,
        [
          m.address, receivedAt, slot, smsFingerprint(m.address, m.body, m.date), provider, PARSER_VERSION, now,
          ...PARSED_COLS.map((k) => cols[k] as BindValue),
        ],
      );
      added += changes;
    }
    if (added) markInboxChanged();
    return added;
  });
}

/**
 * Save GCB app notifications (plan §4.1, §5): provider 'gcb', channel 'notification', no SIM.
 * Same repeat rules as SMS: same text within 36 hours, the fingerprint, and the unique GCB
 * transaction ID. Returns how many were new.
 */
export async function saveBankAlerts(db: Db, alerts: CapturedBankAlert[], now: number = Date.now()): Promise<number> {
  if (!alerts.length) return 0;
  return db.transaction(async (tx) => {
    let added = 0;
    for (const a of alerts) {
      const text = a.text.trim();
      if (!text) continue;
      const receivedAt = Math.round(a.when);
      const twin = await tx.first<{ id: number }>(
        "SELECT id FROM sms_messages WHERE provider = 'gcb' AND body = ? AND ABS(received_at - ?) < ?",
        [text, receivedAt, DUPLICATE_WINDOW_MS],
      );
      if (twin) continue;
      const cols = parsedColumns('gcb', text, receivedAt);
      const { changes } = await tx.run(
        `INSERT OR IGNORE INTO sms_messages
           (sender, received_at, sim_slot, fingerprint, provider, channel, parser_version, created_at, ${PARSED_COLS.join(', ')})
         VALUES (?, ?, NULL, ?, 'gcb', 'notification', ?, ?, ${PARSED_COLS.map(() => '?').join(', ')})`,
        [
          GCB_APP_SENDER, receivedAt, smsFingerprint(GCB_APP_SENDER, text, receivedAt), PARSER_VERSION, now,
          ...PARSED_COLS.map((k) => cols[k] as BindValue),
        ],
      );
      added += changes;
    }
    if (added) markInboxChanged();
    return added;
  });
}

/** Whether an entry was made from a GCB app notification (not just matched by one later). */
export async function madeFromNotification(db: Db, transactionId: number): Promise<boolean> {
  const row = await db.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sms_messages WHERE transaction_id = ? AND channel = 'notification' AND review_status = 'added'",
    [transactionId],
  );
  return (row?.n ?? 0) > 0;
}

export type SmsStats = { total: number; bySim: { simSlot: number | null; n: number }[]; latest: { id: number; sender: string; body: string | null; received_at: number; sim_slot: number | null }[] };

/** For the Settings screen: how much has been captured, per SIM, and the newest few. */
export async function smsStats(db: Db): Promise<SmsStats> {
  const [total, bySim, latest] = await Promise.all([
    // SMS only: GCB app notifications have their own screen and no SIM.
    db.first<{ n: number }>("SELECT COUNT(*) AS n FROM sms_messages WHERE channel = 'sms'"),
    db.all<{ simSlot: number | null; n: number }>("SELECT sim_slot AS simSlot, COUNT(*) AS n FROM sms_messages WHERE channel = 'sms' GROUP BY sim_slot ORDER BY sim_slot"),
    db.all<SmsStats['latest'][number]>("SELECT id, sender, body, received_at, sim_slot FROM sms_messages WHERE channel = 'sms' ORDER BY received_at DESC, id DESC LIMIT 5"),
  ]);
  return { total: total?.n ?? 0, bySim, latest };
}

/**
 * Re-read messages saved by an older parser (spec §2.5): rows still waiting (`pending`) and
 * rows the parser set aside as not money. Rows turned into entries, and messages the user
 * chose to ignore, are left alone. If the transaction ID a
 * re-read finds belongs to another message, the row becomes `duplicate` (spec §3.9 step 2).
 */
export async function reparseOldSms(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx.all<{ id: number; provider: CapturedProvider; body: string | null; received_at: number }>(
      `SELECT id, provider, body, received_at FROM sms_messages
       WHERE parser_version < ? AND body IS NOT NULL AND transaction_id IS NULL
         -- Waiting, or set aside by the parser as not money. Never one the user chose to ignore.
         AND (review_status = 'pending' OR (review_status = 'ignored' AND parse_status = 'not_money'))
       ORDER BY received_at, id`,
      [PARSER_VERSION],
    );
    for (const r of rows) {
      const cols = parsedColumns(r.provider, r.body!, r.received_at);
      const clash =
        cols.provider_txn_id != null &&
        (await tx.first<{ id: number }>(
          'SELECT id FROM sms_messages WHERE provider = ? AND provider_txn_id = ? AND id != ?',
          [r.provider, cols.provider_txn_id, r.id],
        ));
      const values = { ...cols, ...(clash ? { provider_txn_id: null, review_status: 'duplicate' } : {}) };
      await tx.run(
        `UPDATE sms_messages SET parser_version = ?, ${PARSED_COLS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [PARSER_VERSION, ...PARSED_COLS.map((k) => values[k] as BindValue), r.id],
      );
    }
    return rows.length;
  });
}
