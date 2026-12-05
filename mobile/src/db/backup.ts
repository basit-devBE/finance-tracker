import { getRandomBytes } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { backupDatabaseAsync, deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { backupFileName, backupKind, decryptBackup, encryptBackup } from '../lib/backupCrypto.ts';
import { expoDb } from './expoDb.ts';
import { NewerDatabaseError, openAndMigrate } from './migrate.ts';
import { LATEST_SCHEMA_VERSION } from './schema.ts';

/**
 * Backup and restore (spec §3.12) on the phone. The backup is a consistent snapshot of the
 * whole database (`serializeAsync`, which includes anything still in the WAL), optionally
 * encrypted with the owner's passphrase.
 */

/** Write a backup to the app's cache, ready to share (Drive, Files, …). Delete it after sharing. */
export async function makeBackupFile(sqlite: SQLiteDatabase, passphrase?: string): Promise<File> {
  const snapshot = await sqlite.serializeAsync();
  const data = passphrase ? await encryptBackup(snapshot, passphrase, getRandomBytes) : snapshot;
  const file = new File(Paths.cache, backupFileName(new Date()));
  if (file.exists) file.delete();
  file.create();
  await file.write(data);
  return file;
}

export class BackupFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupFileError';
  }
}

/** Read a picked file: plain, encrypted (needs a passphrase), or not a backup at all. */
export async function inspectBackupFile(uri: string): Promise<{ bytes: Uint8Array; encrypted: boolean }> {
  const bytes = await new File(uri).bytes();
  const kind = backupKind(bytes);
  if (kind === 'unknown') throw new BackupFileError('That file isn’t a Finance Tracker backup.');
  return { bytes, encrypted: kind === 'encrypted' };
}

export type BackupSummary = { accounts: number; transactions: number; newest: number | null };

/**
 * Check a backup without touching the real data: decrypt, open in memory, integrity check,
 * version guard (refuse newer), migrate older ones. Returns the opened copy and a summary for
 * the confirmation ("3 accounts, 214 transactions, newest 4 Dec").
 */
export async function prepareRestore(bytes: Uint8Array, passphrase?: string): Promise<{ restored: SQLiteDatabase; summary: BackupSummary }> {
  const plain = backupKind(bytes) === 'encrypted' ? await decryptBackup(bytes, passphrase ?? '') : bytes;
  let restored: SQLiteDatabase;
  try {
    restored = await deserializeDatabaseAsync(plain);
  } catch {
    throw new BackupFileError('That backup file is damaged and can’t be opened.');
  }
  try {
    const check = await restored.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
    if (check?.integrity_check !== 'ok') throw new BackupFileError('That backup file is damaged and can’t be restored.');
    const version = (await restored.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
    if (version > LATEST_SCHEMA_VERSION) throw new NewerDatabaseError(version);
    if (version < 1) throw new BackupFileError('That file has no Finance Tracker data in it.');
    await openAndMigrate(expoDb(restored));
    const [accounts, transactions, newest] = await Promise.all([
      restored.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM accounts'),
      restored.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions WHERE parent_id IS NULL'),
      restored.getFirstAsync<{ t: number | null }>('SELECT MAX(occurred_at) AS t FROM transactions'),
    ]);
    return { restored, summary: { accounts: accounts?.n ?? 0, transactions: transactions?.n ?? 0, newest: newest?.t ?? null } };
  } catch (e) {
    await restored.closeAsync().catch(() => undefined);
    throw e;
  }
}

/**
 * Replace everything on the phone with the prepared backup. A copy of the current data is kept
 * in memory first; if copying the backup in fails part-way, that copy is put back. The app must
 * reload afterwards (every screen holds old data).
 */
export async function applyRestore(sqlite: SQLiteDatabase, restored: SQLiteDatabase): Promise<void> {
  const safety = await sqlite.serializeAsync();
  try {
    await backupDatabaseAsync({ sourceDatabase: restored, destDatabase: sqlite });
  } catch (e) {
    const previous = await deserializeDatabaseAsync(safety);
    try {
      await backupDatabaseAsync({ sourceDatabase: previous, destDatabase: sqlite });
    } finally {
      await previous.closeAsync().catch(() => undefined);
    }
    throw e;
  } finally {
    await restored.closeAsync().catch(() => undefined);
  }
}
