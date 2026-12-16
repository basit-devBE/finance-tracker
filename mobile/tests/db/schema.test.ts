import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { NewerDatabaseError, openAndMigrate, schemaVersion } from '../../src/db/migrate.ts';
import { CONNECTION_PRAGMAS, LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/db/schema.ts';
import { SEED_CATEGORIES } from '../../src/db/seed.ts';
import { getMonthStartDay, getSetting, setSetting } from '../../src/db/settings.ts';
import { freshDb, nodeDb } from '../helpers/nodeDb.ts';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

test('schema.ts matches the SQL in docs/data-model.md exactly', () => {
  const doc = readFileSync(new URL('../../../docs/data-model.md', import.meta.url), 'utf8');
  const blocks = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(norm(CONNECTION_PRAGMAS), norm(blocks[0]));
  assert.equal(norm(MIGRATIONS[0]), norm(blocks[1].replace('PRAGMA user_version = 1;', '')));
  assert.equal(norm(MIGRATIONS[1]), norm(blocks[2].replace('PRAGMA user_version = 2;', '')));
  assert.equal(norm(MIGRATIONS[2]), norm(blocks[3].replace('PRAGMA user_version = 3;', '')));
  assert.equal(MIGRATIONS.length, 3);
});

test('fresh database migrates to the latest version and seeds categories and settings', async () => {
  const db = await freshDb();
  assert.equal(await schemaVersion(db), LATEST_SCHEMA_VERSION);
  const cats = await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM categories');
  assert.equal(cats[0].n, SEED_CATEGORIES.length);
  const sys = await db.all<{ system_key: string }>('SELECT system_key FROM categories WHERE system_key IS NOT NULL ORDER BY system_key');
  assert.deepEqual(sys.map((r) => r.system_key), ['adjustment_in', 'adjustment_out', 'fees', 'received', 'sending']);
  assert.equal(await getMonthStartDay(db), 1);
  assert.equal(await getSetting(db, 'onboarding_done'), '0');
});

test('reopening an up-to-date database changes nothing (no duplicate seed)', async () => {
  const db = await freshDb();
  await openAndMigrate(db);
  const cats = await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM categories');
  assert.equal(cats?.n, SEED_CATEGORIES.length);
});

test('foreign keys are enforced on the connection', async () => {
  const db = await freshDb();
  const fk = await db.first<{ foreign_keys: number }>('PRAGMA foreign_keys');
  assert.equal(fk?.foreign_keys, 1);
});

test('a database from a newer app version is refused', async () => {
  const db = nodeDb();
  await db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1}`);
  await assert.rejects(openAndMigrate(db), NewerDatabaseError);
});

test('a migration that fails half-way rolls back completely', async () => {
  const db = nodeDb();
  // payee_rules is created near the END of migration 1, so most of it runs before failing.
  await db.exec('CREATE TABLE payee_rules (x INTEGER)');
  await assert.rejects(openAndMigrate(db));
  assert.equal(await schemaVersion(db), 0);
  const t = await db.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('accounts', 'categories', 'transactions', 'budgets')",
  );
  assert.equal(t?.n, 0);
});

test('settings: month_start_day is validated; a bad stored value falls back to 1', async () => {
  const db = await freshDb();
  await setSetting(db, 'month_start_day', '25');
  assert.equal(await getMonthStartDay(db), 25);
  await assert.rejects(setSetting(db, 'month_start_day', '31'));
  assert.equal(await getMonthStartDay(db), 25);
  await db.run("UPDATE settings SET value = 'junk' WHERE key = 'month_start_day'");
  assert.equal(await getMonthStartDay(db), 1);
});

test('resetDatabase wipes everything and starts over like a first launch', async () => {
  const { resetDatabase } = await import('../../src/db/migrate.ts');
  const { createAccount } = await import('../../src/db/accounts.ts');
  const db = await freshDb();
  await createAccount(db, { name: 'MTN MoMo', kind: 'momo', provider: 'mtn', openingBalance: 100 });
  await setSetting(db, 'onboarding_done', '1');
  await resetDatabase(db);
  assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM accounts'))?.n, 0);
  assert.equal(await getSetting(db, 'onboarding_done'), '0');
  assert.equal((await db.first<{ n: number }>('SELECT COUNT(*) n FROM categories'))?.n, SEED_CATEGORIES.length);
  assert.equal(await schemaVersion(db), LATEST_SCHEMA_VERSION);
});

test('migration 2 upgrades a v1 database with accounts in place', async () => {
  const db = nodeDb();
  await db.exec(CONNECTION_PRAGMAS);
  await db.transaction(async (tx) => {
    await tx.exec(MIGRATIONS[0]);
    await tx.exec('PRAGMA user_version = 1');
  });
  await db.run(
    `INSERT INTO accounts (name, kind, provider, initial, color, opening_balance, opening_at, created_at, updated_at)
     VALUES ('MTN MoMo', 'momo', 'mtn', 'M', 'honey', 100, 1, 1, 1)`,
  );
  await openAndMigrate(db);
  assert.equal(await schemaVersion(db), LATEST_SCHEMA_VERSION);
  const row = await db.first<{ name: string; sim_slot: number | null }>('SELECT name, sim_slot FROM accounts');
  assert.deepEqual({ ...row }, { name: 'MTN MoMo', sim_slot: null });
  // The v1 one-per-provider rule is gone.
  await db.run(
    `INSERT INTO accounts (name, kind, provider, initial, color, opening_balance, opening_at, created_at, updated_at)
     VALUES ('MTN MoMo 2', 'momo', 'mtn', 'M', 'honey', 0, 1, 1, 1)`,
  );
});

test('migration 3 rebuilds sms_messages with every row, link and rule kept', async () => {
  const db = nodeDb();
  await db.exec(CONNECTION_PRAGMAS);
  await db.transaction(async (tx) => {
    await tx.exec(MIGRATIONS[0]);
    await tx.exec(MIGRATIONS[1]);
    await tx.exec('PRAGMA user_version = 2');
  });
  await db.run(
    `INSERT INTO accounts (id, name, kind, provider, initial, color, opening_balance, opening_at, created_at, updated_at)
     VALUES (1, 'MTN MoMo', 'momo', 'mtn', 'M', 'honey', 100, 1, 1, 1)`,
  );
  await db.run(
    `INSERT INTO categories (id, name, emoji, color, kind, sort_order, created_at) VALUES (900, 'Test', 'x', 'violet', 'expense', 99, 1)`,
  );
  await db.run(
    `INSERT INTO transactions (id, kind, amount, account_id, category_id, occurred_at, source, created_at, updated_at)
     VALUES (7, 'expense', 500, 1, 900, 10, 'sms', 1, 1)`,
  );
  const cols =
    'sender, body, received_at, sim_slot, fingerprint, provider, parser_version, parse_status, direction, amount, provider_txn_id, occurred_at, review_status, transaction_id, created_at';
  await db.run(
    `INSERT INTO sms_messages (id, ${cols}) VALUES
     (1, 'MobileMoney', 'paid', 10, 1, 'f1', 'mtn', 1, 'parsed', 'out', 500, 'T1', 10, 'added', 7, 11),
     (2, 'T-CASH', 'got', 20, NULL, 'f2', 'telecel', 1, 'parsed', 'in', 300, 'T2', 20, 'pending', NULL, 21),
     (3, 'MobileMoney', NULL, 30, 0, 'f3', 'mtn', 1, 'not_money', NULL, NULL, NULL, 30, 'ignored', NULL, 31)`,
  );
  const before = await db.all<Record<string, unknown>>(`SELECT id, ${cols} FROM sms_messages ORDER BY id`);

  await openAndMigrate(db);
  assert.equal(await schemaVersion(db), 3);
  const after = await db.all<Record<string, unknown>>(`SELECT id, ${cols} FROM sms_messages ORDER BY id`);
  assert.deepEqual(after.map((r) => ({ ...r })), before.map((r) => ({ ...r })));
  const channels = await db.all<{ channel: string }>('SELECT channel FROM sms_messages');
  assert.deepEqual(channels.map((r) => r.channel), ['sms', 'sms', 'sms']);

  // The indexes and rules came back.
  const idx = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sms_messages' AND sql IS NOT NULL ORDER BY name");
  assert.deepEqual(idx.map((r) => r.name), ['sms_provider_txn', 'sms_review', 'sms_transaction']);
  await assert.rejects(
    db.run(`INSERT INTO sms_messages (${cols}) VALUES ('MobileMoney', 'x', 40, NULL, 'f4', 'mtn', 1, 'parsed', 'out', 1, 'T1', 40, 'pending', NULL, 41)`),
  );
  await assert.rejects(
    db.run(`INSERT INTO sms_messages (${cols}) VALUES ('X', 'x', 40, NULL, 'f5', 'at', 1, 'parsed', 'out', 1, NULL, 40, 'pending', NULL, 41)`),
  );
  // GCB notifications fit now.
  await db.run(
    `INSERT INTO sms_messages (${cols}, channel) VALUES ('GCB app', 'Dear…', 50, NULL, 'f6', 'gcb', 1, 'parsed', 'out', 2000, 'G1', NULL, 'pending', NULL, 51, 'notification')`,
  );
  // The link to transactions still clears when the entry goes.
  await db.run("UPDATE sms_messages SET review_status = 'deleted' WHERE id = 1");
  await db.run('DELETE FROM transactions WHERE id = 7');
  assert.equal((await db.first<{ t: number | null }>('SELECT transaction_id AS t FROM sms_messages WHERE id = 1'))?.t, null);
  const fk = await db.all('PRAGMA foreign_key_check');
  assert.equal(fk.length, 0);
});
