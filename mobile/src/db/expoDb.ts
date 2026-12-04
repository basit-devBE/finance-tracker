import type { SQLiteDatabase } from 'expo-sqlite';

import { createQueue, inlineTransactions, type Db } from './db.ts';

/**
 * Adapt an expo-sqlite database to the app's `Db` interface.
 *
 * expo-sqlite's `withTransactionAsync` is not exclusive: other queries can run inside it
 * while it awaits. The queue makes sure our own write transactions never overlap.
 * (`withExclusiveTransactionAsync` isn't used because it opens a second connection where
 * `PRAGMA foreign_keys` is off, which would silently skip our cascades.)
 */
export function expoDb(sqlite: SQLiteDatabase): Db {
  const enqueue = createQueue();
  const base = {
    exec: (sql: string) => sqlite.execAsync(sql),
    run: async (sql: string, params: Parameters<Db['run']>[1] = []) => {
      const r = await sqlite.runAsync(sql, params);
      return { lastInsertRowId: r.lastInsertRowId, changes: r.changes };
    },
    all: <T,>(sql: string, params: Parameters<Db['all']>[1] = []) => sqlite.getAllAsync<T>(sql, params),
    first: <T,>(sql: string, params: Parameters<Db['first']>[1] = []) =>
      sqlite.getFirstAsync<T>(sql, params),
  };
  const inTx = inlineTransactions(base);
  return {
    ...base,
    transaction: <T,>(fn: (tx: Db) => Promise<T>) =>
      enqueue(async () => {
        let result!: T;
        await sqlite.withTransactionAsync(async () => {
          result = await fn(inTx);
        });
        return result;
      }),
  };
}
