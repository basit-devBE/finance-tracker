import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { createQueue, makeDb, type BindValue, type Db } from '../../src/db/db.ts';
import { openAndMigrate } from '../../src/db/migrate.ts';

/**
 * The app's `Db` interface on Node's built-in SQLite, for tests: same SQL, same triggers,
 * same queue (`makeDb`) as the phone. Raw operations yield to the event loop first, so
 * async interleaving is as realistic as on the phone.
 */
export function nodeDb(path = ':memory:', queue = createQueue()): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  const tick = () => new Promise<void>((r) => setImmediate(r));
  const args = (params: BindValue[] = []) => params as SQLInputValue[];
  const db = makeDb(
    {
      exec: async (sql: string) => {
        await tick();
        raw.exec(sql);
      },
      run: async (sql: string, params?: BindValue[]) => {
        await tick();
        const r = raw.prepare(sql).run(...args(params));
        return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
      },
      all: async <T,>(sql: string, params?: BindValue[]) => {
        await tick();
        return raw.prepare(sql).all(...args(params)) as T[];
      },
      first: async <T,>(sql: string, params?: BindValue[]) => {
        await tick();
        return (raw.prepare(sql).get(...args(params)) as T | undefined) ?? null;
      },
    },
    async <T,>(body: () => Promise<T>) => {
      raw.exec('BEGIN');
      try {
        const result = await body();
        raw.exec('COMMIT');
        return result;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    queue,
  );
  return Object.assign(db, { raw });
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
