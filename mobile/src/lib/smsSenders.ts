import type { Provider } from '../db/types.ts';

/**
 * Allow-list of payment sender IDs (spec §2.5). Only these are ever read or kept; every other
 * SMS is dropped by the native receiver before it reaches the app. Compared after normalising
 * (lower case, letters and digits only), so "T-CASH" and "TCash" match.
 *
 * Confirmed on the owner's phone (Phase 7, Settings → Read payment SMS → senders):
 * MTN MoMo texts come from "MobileMoney"; Telecel Cash from "T-CASH" (older ones "T Cash",
 * which normalises to the same). "MTN", "MTNGhana", "Telecel", "Telecel-FBB" are promos and
 * network notices and stay ignored.
 */
export const SMS_SENDERS: Record<'mtn' | 'telecel', string[]> = {
  mtn: ['MobileMoney'],
  telecel: ['T-CASH'],
};

export const normalizeSender = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export const ALL_SENDERS = [...SMS_SENDERS.mtn, ...SMS_SENDERS.telecel];

/** Which provider a sender belongs to, or null if it isn't allow-listed. */
export function providerForSender(sender: string): Extract<Provider, 'mtn' | 'telecel'> | null {
  const n = normalizeSender(sender);
  if (SMS_SENDERS.mtn.some((s) => normalizeSender(s) === n)) return 'mtn';
  if (SMS_SENDERS.telecel.some((s) => normalizeSender(s) === n)) return 'telecel';
  return null;
}

/**
 * Spec §2.5 fingerprint: sender + body + local day of arrival, hashed. No exact time, because
 * the live receiver and the inbox scan report slightly different times for the same message.
 * cyrb53 (53-bit, non-cryptographic): collisions are astronomically unlikely at this volume.
 */
export function smsFingerprint(sender: string, body: string, receivedAt: number): string {
  const d = new Date(receivedAt);
  const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  return `v1:${cyrb53(`${normalizeSender(sender)}\u0000${body}\u0000${day}`)}`;
}

function cyrb53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
