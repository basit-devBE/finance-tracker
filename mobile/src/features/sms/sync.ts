import { PermissionsAndroid, Platform } from 'react-native';

import type { Db } from '@/db/db';
import { saveCapturedSms, type CapturedSms } from '@/db/sms';
import { getSetting, setSetting } from '@/db/settings';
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

/**
 * Pick up new payment SMS: the receiver's queue plus a catch-up scan of the inbox since last
 * time. Safe to call often (app start, coming back to the app, a new SMS); calls overlap into
 * one run. Returns how many new messages were saved, or 0 when SMS reading is off.
 */
export function syncSms(db: Db): Promise<number> {
  running ??= (async () => {
    try {
      if (!smsAvailable || !SmsReader) return 0;
      if ((await getSetting(db, 'sms_enabled')) !== '1') return 0;
      if (!(await smsPermissionGranted())) return 0;
      await SmsReader.setAllowList(ALL_SENDERS);

      const last = Number(await getSetting(db, 'sms_last_scan_at'));
      const since = Number.isFinite(last) && last > 0 ? last - OVERLAP_MS : await firstScanFrom(db);
      const startedAt = Date.now();
      const [queued, inbox] = await Promise.all([SmsReader.drainQueue(), SmsReader.readInbox(since, SCAN_LIMIT)]);
      const messages: CapturedSms[] = [...queued, ...inbox].map((m) => ({
        address: m.address,
        body: m.body,
        date: m.date,
        simSlot: m.simSlot ?? null,
      }));
      const added = await saveCapturedSms(db, messages);
      // A full page means there may be more: continue from the newest one next time.
      const newest = inbox.length >= SCAN_LIMIT ? Math.max(...inbox.map((m) => m.date)) : startedAt;
      await setSetting(db, 'sms_last_scan_at', String(Math.round(newest)));
      return added;
    } catch (e) {
      console.error('SMS sync failed', e);
      return 0;
    } finally {
      running = null;
    }
  })();
  return running;
}
