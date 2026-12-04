import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { createQueue, inlineTransactions, type BindValue, type Db } from '../../src/db/db.ts';
import { openAndMigrate } from '../../src/db/migrate.ts';

/** The app's `Db` interface on Node's built-in SQLite, for tests. Same SQL, same triggers. */
export function nodeDb(path = ':memory:'): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  const enqueue = createQueue();
  const args = (params: BindValue[] = []) => params as SQLInputValue[];
  const base = {
    exec: async (sql: string) => {
      raw.exec(sql);
    },
    run: async (sql: string, params?: BindValue[]) => {
      const r = raw.prepare(sql).run(...args(params));
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    all: async <T,>(sql: string, params?: BindValue[]) => raw.prepare(sql).all(...args(params)) as T[],
    first: async <T,>(sql: string, params?: BindValue[]) =>
      (raw.prepare(sql).get(...args(params)) as T | undefined) ?? null,
  };
  const inTx = inlineTransactions(base);
  return {
    ...base,
    raw,
    transaction: <T,>(fn: (tx: Db) => Promise<T>) =>
      enqueue(async () => {
        raw.exec('BEGIN');
        try {
          const result = await fn(inTx);
          raw.exec('COMMIT');
          return result;
        } catch (e) {
          raw.exec('ROLLBACK');
          throw e;
        }
      }),
  };
}

/** A migrated, seeded in-memory database. */
export async function freshDb(now = new Date(2026, 10, 1).getTime()) {
  const db = nodeDb();
  await openAndMigrate(db, now);
  return db;
}

/** Local-time timestamp helper: at(2026, 12, 18) = 18 Dec 2026 12:00 local. */
export const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

/** GH₵ → pesewas, for readable tests: c(2186.4) = 218640. */
export const c = (cedis: number) => Math.round(cedis * 100);
