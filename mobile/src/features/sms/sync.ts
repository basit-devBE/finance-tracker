import { PermissionsAndroid, Platform } from 'react-native';

import type { Db } from '@/db/db';
import { reparseOldSms, saveCapturedSms, type CapturedSms } from '@/db/sms';
import { autoAddFromInbox, loadInbox } from '@/db/smsInbox';
import { getSetting, setSetting } from '@/db/settings';
import { refreshNotifications } from '@/features/notifications/notifications';
import { ALL_SENDERS } from '@/lib/smsSenders';
import { SmsReader } from '../../../modules/sms-reader';

/** Seconds of overlap on each scan, so a message landing mid-scan is never missed (repeats are dropped). */
const OVERLAP_MS = 10 * 60 * 1000;
const SCAN_LIMIT = 2000;

/** SMS reading exists only in the full app build on Android (not Expo Go, not web). */
export const smsAvailable = Platform.OS === 'android' && SmsReader != null;

export async function smsPermissionGranted(): Promise<boolean> {
  if (!smsAvailable) return false;
  const [read, receive] = await Promise.all([
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS),
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS),
  ]);
  return read && receive;
}

/**
 * Ask for SMS (and phone-state, for the SIM) permission. Returns 'granted', 'denied', or
 * 'blocked' (Android won't show the dialog again; the user must allow it in App info).
 */
export async function requestSmsPermission(): Promise<'granted' | 'denied' | 'blocked'> {
  if (!smsAvailable) return 'denied';
  const P = PermissionsAndroid.PERMISSIONS;
  const res = await PermissionsAndroid.requestMultiple([P.READ_SMS, P.RECEIVE_SMS, P.READ_PHONE_STATE]);
  const sms = [res[P.READ_SMS], res[P.RECEIVE_SMS]];
  if (sms.every((r) => r === PermissionsAndroid.RESULTS.GRANTED)) return 'granted';
  if (sms.some((r) => r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)) return 'blocked';
  return 'denied';
}

/** Turn SMS reading on: remember when (auto-add never applies to older messages, spec §2.7). */
export async function enableSms(db: Db, now: number = Date.now()): Promise<void> {
  await setSetting(db, 'sms_enabled', '1');
  if (!(await getSetting(db, 'sms_enabled_at'))) await setSetting(db, 'sms_enabled_at', String(now));
}

export async function disableSms(db: Db): Promise<void> {
  await setSetting(db, 'sms_enabled', '0');
  // Empty allow-list: the receiver stops keeping anything while reading is off.
  await SmsReader?.setAllowList([]);
}

/**
 * Where the first scan starts: when the first account was added. Older payments are already in
 * the opening balances the user typed (spec §3.2), so they'd only be noise.
 */
async function firstScanFrom(db: Db): Promise<number> {
  const row = await db.first<{ t: number | null }>('SELECT MIN(opening_at) AS t FROM accounts');
  return row?.t ?? Date.now();
}

let running: Promise<number> | null = null;
/** A sync was asked for while one was running (e.g. an SMS arrived mid-scan): run once more. */
let again = false;

/**
 * Pick up new payment SMS: the receiver's queue plus a catch-up scan of the inbox since last
 * time. Safe to call often (app start, coming back to the app, a new SMS); calls overlap into
 * one run. Returns how many new messages were saved, or 0 when SMS reading is off.
 */
export function syncSms(db: Db): Promise<number> {
  if (running) {
    again = true;
    return running;
  }
  const run = (async () => {
    await null; // always async, so `running` is set before the body can finish
    try {
      if (!smsAvailable || !SmsReader) return 0;
      if ((await getSetting(db, 'sms_enabled')) !== '1') {
        if (__DEV__) console.log('[sms] sync skipped: SMS reading is off');
        return 0;
      }
      if (!(await smsPermissionGranted())) {
        if (__DEV__) console.log('[sms] sync skipped: SMS permission not granted');
        return 0;
      }
      // Messages saved by an older parser get re-read first (cheap when there are none).
      const reread = await reparseOldSms(db);
      if (__DEV__ && reread) console.log(`[sms] re-read ${reread} saved messages with the new parser`);
      await SmsReader.setAllowList(ALL_SENDERS);

      const last = Number(await getSetting(db, 'sms_last_scan_at'));
      const since = Number.isFinite(last) && last > 0 ? last - OVERLAP_MS : await firstScanFrom(db);
      const startedAt = Date.now();
      const [queued, inbox] = await Promise.all([SmsReader.peekQueue(), SmsReader.readInbox(since, SCAN_LIMIT)]);
      const messages: CapturedSms[] = [...queued, ...inbox].map((m) => ({
        address: m.address,
        body: m.body,
        date: m.date,
        simSlot: m.simSlot ?? null,
      }));
      const added = await saveCapturedSms(db, messages);
      // Only now drop them from the native queue: if saving failed they're still there.
      await SmsReader.ackQueue(queued.length);
      if (__DEV__) {
        // Counts and SIMs only: message text never goes to logs.
        const perSim = messages.reduce<Record<string, number>>((acc, m) => {
          const k = m.simSlot == null ? 'unknown' : `SIM ${m.simSlot + 1}`;
          acc[k] = (acc[k] ?? 0) + 1;
          return acc;
        }, {});
        console.log(`[sms] sync: queued ${queued.length}, inbox ${inbox.length}, new ${added}, from ${new Date(since).toISOString()}`, perSim);
      }
      // A full page means there may be more: continue from the newest one next time.
      const newest = inbox.length >= SCAN_LIMIT ? Math.max(...inbox.map((m) => m.date)) : startedAt;
      await setSetting(db, 'sms_last_scan_at', String(Math.round(newest)));
      // Run the inbox's automatic steps now (link transfer halves, auto-add if it's on).
      if (added || reread) {
        // One inbox run: the automatic steps, then auto-add (if on) on its result.
        const auto = await autoAddFromInbox(db);
        if (auto === 0 && (await getSetting(db, 'sms_auto_add')) !== '1') await loadInbox(db);
        if (__DEV__ && auto) console.log(`[sms] auto-added ${auto}`);
      }
      return added;
    } catch (e) {
      console.error('SMS sync failed', e);
      return 0;
    }
  })();
  running = run;
  void run.finally(() => {
    running = null;
    if (again) {
      again = false;
      void syncSms(db);
    } else {
      // Only the last run of a merged chain rebuilds the reminders, once everything is saved,
      // so "messages to review" always has the final count.
      void refreshNotifications(db);
    }
  });
  return run;
}

/**
 * DEVELOPMENT ONLY: read the last `days` of payment SMS regardless of when accounts were added,
 * to check capture and SIM tagging on real messages without making a payment. Doesn't move
 * `sms_last_scan_at`. Returns per-SIM counts of what was read (no message text).
 */
export async function devLookBack(db: Db, days: number): Promise<{ read: number; added: number; perSim: Record<string, number> }> {
  if (!smsAvailable || !SmsReader || !(await smsPermissionGranted())) return { read: 0, added: 0, perSim: {} };
  await SmsReader.setAllowList(ALL_SENDERS);
  const inbox = await SmsReader.readInbox(Date.now() - days * 86_400_000, SCAN_LIMIT);
  const added = await saveCapturedSms(
    db,
    inbox.map((m) => ({ address: m.address, body: m.body, date: m.date, simSlot: m.simSlot ?? null })),
  );
  const perSim: Record<string, number> = {};
  for (const m of inbox) {
    const k = `${m.address} · ${m.simSlot == null ? 'SIM unknown' : `SIM ${m.simSlot + 1}`}`;
    perSim[k] = (perSim[k] ?? 0) + 1;
  }
  if (__DEV__) console.log(`[sms] look back ${days} days: read ${inbox.length}, new ${added}`, perSim);
  return { read: inbox.length, added, perSim };
}
