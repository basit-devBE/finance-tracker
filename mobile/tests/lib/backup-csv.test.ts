import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { createAccount } from '../../src/db/accounts.ts';
import { listCategories } from '../../src/db/categories.ts';
import { exportTransactionsCsv } from '../../src/db/exportCsv.ts';
import { createTransaction } from '../../src/db/transactions.ts';
import { BackupPassphraseError, backupFileName, backupKind, decryptBackup, encryptBackup } from '../../src/lib/backupCrypto.ts';
import { csvCell } from '../../src/lib/csv.ts';
import { at, c, freshDb } from '../helpers/nodeDb.ts';

const rnd = (n: number) => new Uint8Array(randomBytes(n));
const sqliteLike = () => {
  const b = new Uint8Array(4096);
  b.set(new TextEncoder().encode('SQLite format 3\u0000'));
  b.set(rnd(100), 200);
  return b;
};

test('backups: plain is recognised; encrypted round-trips; wrong passphrase or damage is refused', async () => {
  const plain = sqliteLike();
  assert.equal(backupKind(plain), 'plain');
  const sealed = await encryptBackup(plain, 'blue mango 42', rnd, 20_000);
  assert.equal(backupKind(sealed), 'encrypted');
  assert.deepEqual(await decryptBackup(sealed, 'blue mango 42'), plain);
  await assert.rejects(decryptBackup(sealed, 'blue mango 43'), BackupPassphraseError);
  const damaged = sealed.slice();
  damaged[100] ^= 1;
  await assert.rejects(decryptBackup(damaged, 'blue mango 42'), BackupPassphraseError);
  assert.equal(backupKind(new TextEncoder().encode('hello world, not a backup')), 'unknown');
  // Same passphrase twice gives different files (fresh salt and nonce).
  assert.notDeepEqual(await encryptBackup(plain, 'p', rnd, 20_000), await encryptBackup(plain, 'p', rnd, 20_000));
  assert.equal(backupFileName(new Date(2026, 11, 5)), 'finance-tracker-2026-12-05.ftbackup');
});

test('CSV: quoting, formula guard, fees folded in, amounts in cedis', async () => {
  assert.equal(csvCell('KFC, Osu'), '"KFC, Osu"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell(null), '');

  const db = await freshDb();
  const mtn = (await createAccount(db, { name: 'MTN MoMo', kind: 'momo', openingBalance: c(100), openingAt: at(2026, 12, 1) })).id;
  const gcb = (await createAccount(db, { name: 'GCB Bank', kind: 'bank', openingBalance: 0, openingAt: at(2026, 12, 1) })).id;
  const food = (await listCategories(db)).find((x) => x.name === 'Food')!.id;
  await createTransaction(db, { kind: 'expense', amount: c(86), accountId: mtn, categoryId: food, occurredAt: at(2026, 12, 2, 13, 5), note: 'KFC, Osu', fee: c(0.5) });
  await createTransaction(db, { kind: 'transfer', amount: c(50), accountId: mtn, toAccountId: gcb, occurredAt: at(2026, 12, 3, 9) });
  const { csv, count } = await exportTransactionsCsv(db);
  assert.equal(count, 2);
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], 'Date,Time,Kind,Amount (GHS),Fees (GHS),Account,To account,Category,Payee,Note,Source');
  assert.equal(lines[1], '2026-12-02,13:05,expense,86.00,0.50,MTN MoMo,,Food,,"KFC, Osu",manual');
  assert.equal(lines[2], '2026-12-03,09:00,transfer,50.00,0.00,MTN MoMo,GCB Bank,,,,manual');
});
