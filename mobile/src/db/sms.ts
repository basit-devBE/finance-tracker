import { providerForSender, smsFingerprint } from '../lib/smsSenders.ts';
import type { Db } from './db.ts';

/** A message as captured from the phone (live receiver or inbox scan). */
export type CapturedSms = { address: string; body: string; date: number; simSlot?: number | null };

/**
 * Phase 7 stores raw messages only. `parser_version = 0` + `unrecognised` means "not parsed
 * yet": the Phase 8 parser picks up every row below its version (spec §2.5 parser_version).
 */
export const CAPTURE_PARSER_VERSION = 0;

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
      const { changes } = await tx.run(
        `INSERT OR IGNORE INTO sms_messages
           (sender, body, received_at, sim_slot, fingerprint, provider, parser_version, parse_status,
            review_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'unrecognised', 'pending', ?)`,
        [m.address, m.body, Math.round(m.date), slot, smsFingerprint(m.address, m.body, m.date), provider, CAPTURE_PARSER_VERSION, now],
      );
      added += changes;
    }
    return added;
  });
}

export type SmsStats = { total: number; bySim: { simSlot: number | null; n: number }[]; latest: { id: number; sender: string; body: string | null; received_at: number; sim_slot: number | null }[] };

/** For the Settings screen: how much has been captured, per SIM, and the newest few. */
export async function smsStats(db: Db): Promise<SmsStats> {
  const [total, bySim, latest] = await Promise.all([
    db.first<{ n: number }>('SELECT COUNT(*) AS n FROM sms_messages'),
    db.all<{ simSlot: number | null; n: number }>('SELECT sim_slot AS simSlot, COUNT(*) AS n FROM sms_messages GROUP BY sim_slot ORDER BY sim_slot'),
    db.all<SmsStats['latest'][number]>('SELECT id, sender, body, received_at, sim_slot FROM sms_messages ORDER BY received_at DESC, id DESC LIMIT 5'),
  ]);
  return { total: total?.n ?? 0, bySim, latest };
}
