import type { Db } from './db.ts';
import { CONNECTION_PRAGMAS, LATEST_SCHEMA_VERSION, MIGRATIONS } from './schema.ts';
import { seed } from './seed.ts';

export class NewerDatabaseError extends Error {
  constructor(found: number) {
    super(
      `This data was saved by a newer version of the app (schema ${found}, this app knows ${LATEST_SCHEMA_VERSION}). Update the app first.`,
    );
    this.name = 'NewerDatabaseError';
  }
}

export async function schemaVersion(db: Db): Promise<number> {
  const row = await db.first<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

/**
 * Prepare a freshly opened connection: pragmas, then any pending migrations.
 * Each migration (plus the first-launch seed for migration 1) commits atomically, so a crash
 * mid-way leaves the database at the previous version, never half-migrated.
 */
export async function openAndMigrate(db: Db, now: number = Date.now()): Promise<number> {
  await db.exec(CONNECTION_PRAGMAS);

  const current = await schemaVersion(db);
  if (current > LATEST_SCHEMA_VERSION) throw new NewerDatabaseError(current);

  for (let version = current + 1; version <= LATEST_SCHEMA_VERSION; version++) {
    await db.transaction(async (tx) => {
      await tx.exec(MIGRATIONS[version - 1]);
      if (version === 1) await seed(tx, now);
      await tx.exec(`PRAGMA user_version = ${version}`);
    });
  }
  return LATEST_SCHEMA_VERSION;
}

/** Every table, children before parents, so dropping never trips a foreign key. */
const TABLES_CHILD_FIRST = [
  'budget_periods',
  'budgets',
  'payee_rules',
  'counterparty_accounts',
  'sms_messages',
  'transactions',
  'settings',
  'categories',
  'accounts',
] as const;

/**
 * DEVELOPMENT ONLY: wipe everything and start fresh (back to onboarding). Drops all tables in
 * one transaction, then migrates and seeds again exactly like a first launch.
 */
export async function resetDatabase(db: Db, now: number = Date.now()): Promise<void> {
  await db.transaction(async (tx) => {
    for (const table of TABLES_CHILD_FIRST) await tx.exec(`DROP TABLE IF EXISTS ${table}`);
    await tx.exec('PRAGMA user_version = 0');
  });
  await openAndMigrate(db, now);
}
