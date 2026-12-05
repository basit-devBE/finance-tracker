import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * Backup files (spec §3.12). Either the plain SQLite database, or, when the owner sets a
 * passphrase, that database encrypted:
 *
 *   "FTBK" | version 1 | PBKDF2 iterations (4 bytes, big-endian) | salt (16) | nonce (12) | AES-256-GCM ciphertext+tag
 *
 * GCM's tag means a wrong passphrase or a damaged file is detected, never silently restored.
 */

const MAGIC = [0x46, 0x54, 0x42, 0x4b]; // "FTBK"
const VERSION = 1;
export const PBKDF2_ITERATIONS = 100_000;
const SQLITE_HEADER = 'SQLite format 3\u0000';

export type BackupKind = 'plain' | 'encrypted' | 'unknown';

export function backupKind(bytes: Uint8Array): BackupKind {
  if (bytes.length >= 4 && MAGIC.every((b, i) => bytes[i] === b)) return 'encrypted';
  if (bytes.length >= 16 && String.fromCharCode(...bytes.subarray(0, 16)) === SQLITE_HEADER) return 'plain';
  return 'unknown';
}

const deriveKey = (passphrase: string, salt: Uint8Array, iterations: number) =>
  pbkdf2Async(sha256, new TextEncoder().encode(passphrase.normalize('NFC')), salt, { c: iterations, dkLen: 32 });

/** `random(n)` must be cryptographically secure (expo-crypto on the phone, node:crypto in tests). */
export async function encryptBackup(
  plain: Uint8Array,
  passphrase: string,
  random: (n: number) => Uint8Array,
  iterations = PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  const salt = random(16);
  const nonce = random(12);
  const key = await deriveKey(passphrase, salt, iterations);
  const sealed = gcm(key, nonce).encrypt(plain);
  const out = new Uint8Array(4 + 1 + 4 + 16 + 12 + sealed.length);
  out.set(MAGIC, 0);
  out[4] = VERSION;
  new DataView(out.buffer).setUint32(5, iterations);
  out.set(salt, 9);
  out.set(nonce, 25);
  out.set(sealed, 37);
  return out;
}

export class BackupPassphraseError extends Error {
  constructor() {
    super('That passphrase doesn’t open this backup (or the file is damaged).');
    this.name = 'BackupPassphraseError';
  }
}

export async function decryptBackup(file: Uint8Array, passphrase: string): Promise<Uint8Array> {
  if (backupKind(file) !== 'encrypted' || file[4] !== VERSION || file.length < 37 + 16) throw new BackupPassphraseError();
  const iterations = new DataView(file.buffer, file.byteOffset).getUint32(5);
  // From an untrusted file: refuse silly costs (pure-JS PBKDF2 at 1M is already several seconds).
  if (iterations < 10_000 || iterations > 1_000_000) throw new BackupPassphraseError();
  const key = await deriveKey(passphrase, file.subarray(9, 25), iterations);
  try {
    return gcm(key, file.subarray(25, 37)).decrypt(file.subarray(37));
  } catch {
    throw new BackupPassphraseError();
  }
}

/** "finance-tracker-2026-12-05.ftbackup": dated, and the same name whether encrypted or not. */
export function backupFileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `finance-tracker-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.ftbackup`;
}

/**
 * The live database runs in WAL mode, and a snapshot of it says so in its header (bytes 18 and
 * 19 = 2). SQLite's in-memory engine can't open a WAL image ("unable to open database file"),
 * so images are marked as normal rollback-journal databases (1). Safe: the snapshot already
 * holds everything; the flag only says how to open it.
 */
export function asRollbackJournal(image: Uint8Array): Uint8Array {
  const copy = image.slice();
  if (copy.length > 19) {
    copy[18] = 1;
    copy[19] = 1;
  }
  return copy;
}

