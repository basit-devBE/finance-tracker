import { getRandomBytes } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { backupDatabaseAsync, deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { asRollbackJournal, backupFileName, backupKind, decryptBackup, encryptBackup } from '../lib/backupCrypto.ts';
import type { Db } from './db.ts';
import { expoDb } from './expoDb.ts';
import { NewerDatabaseError, openAndMigrate } from './migrate.ts';
import { LATEST_SCHEMA_VERSION } from './schema.ts';

/**
 * Backup and restore (spec §3.12) on the phone. The backup is a consistent snapshot of the
 * whole database (`serializeAsync`, which includes anything still in the WAL), optionally
 * encrypted with the owner's passphrase.
 */

/** Write a backup to the app's cache, ready to share (Drive, Files, …). Delete it after sharing. */
export async function makeBackupFile(db: Db, sqlite: SQLiteDatabase, passphrase?: string): Promise<File> {
  // Queue held: no half-finished transaction can end up in the snapshot.
  const snapshot = asRollbackJournal(await db.exclusive(() => sqlite.serializeAsync()));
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
  const file = new File(uri);
  const bytes = await file.bytes();
  // The picker's cache copy may be an unprotected backup: don't leave it lying around.
  try {
    if (file.exists) file.delete();
  } catch {
    // not ours to delete (e.g. a content:// document): fine
  }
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
    // Backups made before this fix are WAL images: mark them openable in memory too.
    restored = await deserializeDatabaseAsync(asRollbackJournal(plain));
  } catch {
    throw new BackupFileError('That backup file is damaged and can’t be opened.');
  }
  try {
    const check = await restored.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
    if (check?.integrity_check !== 'ok') throw new BackupFileError('That backup file is damaged and can’t be restored.');
    const version = (await restored.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
    if (version > LATEST_SCHEMA_VERSION) throw new NewerDatabaseError(version);
    const tables = await restored.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
    const names = new Set(tables.map((t) => t.name));
    if (version < 1 || !['accounts', 'transactions', 'categories', 'settings'].every((t) => names.has(t))) {
      throw new BackupFileError('That file has no Finance Tracker data in it.');
    }
    const fk = await restored.getAllAsync('PRAGMA foreign_key_check');
    if (fk.length) throw new BackupFileError('That backup file is damaged and can’t be restored.');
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
 * Replace everything on the phone with the prepared backup, then reload the app (every screen
 * holds old data). Runs with the queue held, so nothing writes in between; and the copy is one
 * write transaction in SQLite (`backup_step(-1)`), so a failure leaves the data unchanged.
 * `reload` runs inside the queue too: no write queued meanwhile can land in the restored data.
 */
export async function applyRestore(db: Db, sqlite: SQLiteDatabase, restored: SQLiteDatabase, reload: () => Promise<void>): Promise<void> {
  try {
    await db.exclusive(async () => {
      await backupDatabaseAsync({ sourceDatabase: restored, destDatabase: sqlite });
      await reload();
    });
  } finally {
    await restored.closeAsync().catch(() => undefined);
  }
}

/** Remove leftover backup and export files from the cache (a crash or reload can skip cleanup). */
export function sweepBackupCache(): void {
  try {
    for (const entry of new Directory(Paths.cache).list()) {
      if (entry instanceof File && /\.(ftbackup|csv)$/.test(entry.name)) entry.delete();
      if (entry instanceof Directory && /^DocumentPicker$/i.test(entry.name)) entry.delete();
    }
  } catch (e) {
    console.warn('Cache sweep failed', e);
  }
}
