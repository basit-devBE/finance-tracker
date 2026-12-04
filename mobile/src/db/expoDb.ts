import type { SQLiteDatabase } from 'expo-sqlite';

import { makeDb, type BindValue, type Db } from './db.ts';

/**
 * Adapt an expo-sqlite database to the app's `Db` interface (see the rules in db.ts).
 *
 * expo-sqlite's `withTransactionAsync` is a plain BEGIN/COMMIT on the shared connection and
 * is not exclusive; `makeDb`'s queue is what keeps other calls out of an open transaction.
 * (`withExclusiveTransactionAsync` isn't used: it opens a second connection where
 * `PRAGMA foreign_keys` is off, which would silently skip our cascades.)
 */
export function expoDb(sqlite: SQLiteDatabase): Db {
  return makeDb(
    {
      exec: (sql: string) => sqlite.execAsync(sql),
      run: async (sql: string, params: BindValue[] = []) => {
        const r = await sqlite.runAsync(sql, params);
        return { lastInsertRowId: r.lastInsertRowId, changes: r.changes };
      },
      all: <T,>(sql: string, params: BindValue[] = []) => sqlite.getAllAsync<T>(sql, params),
      first: <T,>(sql: string, params: BindValue[] = []) => sqlite.getFirstAsync<T>(sql, params),
    },
    async <T,>(body: () => Promise<T>) => {
      let result!: T;
      await sqlite.withTransactionAsync(async () => {
        result = await body();
      });
      return result;
    },
  );
}
