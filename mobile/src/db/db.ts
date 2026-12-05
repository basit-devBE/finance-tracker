/**
 * The small database interface the data layer is written against.
 *
 * On the phone it wraps expo-sqlite (`expoDb.ts`); in tests it wraps Node's built-in
 * SQLite (`tests/helpers/nodeDb.ts`), so every query and trigger runs against real SQLite.
 *
 * Rules (both adapters enforce them through `makeDb`):
 * - Every call, reads included, goes through ONE queue per connection. expo-sqlite runs
 *   everything on a single connection, so without this a stray read or write could land
 *   inside someone else's open transaction (seeing uncommitted data, or being rolled back
 *   with it).
 * - Inside `transaction(fn)`, use the `tx` handle passed to `fn` for everything. Calling the
 *   OUTER db from inside `fn` would wait for the queue it is holding: a deadlock. In
 *   development a warning is logged if the queue is blocked for a suspiciously long time.
 */

export type BindValue = string | number | null;

export type RunResult = { lastInsertRowId: number; changes: number };

export interface Db {
  /** Run one or more statements with no parameters (migrations, pragmas). */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: BindValue[]): Promise<RunResult>;
  all<T>(sql: string, params?: BindValue[]): Promise<T[]>;
  first<T>(sql: string, params?: BindValue[]): Promise<T | null>;
  /**
   * Run `fn` atomically: everything commits, or nothing does. Use the `tx` handle inside
   * `fn`. Calling `tx.transaction(...)` (e.g. a data function that opens its own
   * transaction) simply continues the current one.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /**
   * Run `fn` with the queue held and no transaction open: nothing else touches the database
   * meanwhile. For whole-database work on the raw connection (backup snapshot, restore).
   */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
}

/** Raw operations of one connection, with no queueing. */
export type RawOps = Omit<Db, 'transaction' | 'exclusive'>;

/** How long a call may wait for the queue before a "possible deadlock" warning. */
export const QUEUE_WARN_MS = 5000;

declare const __DEV__: boolean | undefined;
/** True in development builds and in tests; false in the release app. */
const isDev = typeof __DEV__ === 'undefined' || __DEV__;

/**
 * A promise-chain lock: tasks run one at a time, in call order. In development, a task that
 * waits longer than `warnAfterMs` logs a likely-deadlock warning.
 */
export function createQueue(
  warnAfterMs: number = QUEUE_WARN_MS,
  warn: (msg: string) => void = console.warn,
  enabled: boolean = isDev,
) {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (!enabled) {
      const result = tail.then(task, task);
      tail = result.catch(() => undefined);
      return result;
    }
    const timer = setTimeout(
      () =>
        warn(
          `Database queue blocked for ${warnAfterMs}ms. Is code inside a transaction calling the outer db instead of the tx handle?`,
        ),
      warnAfterMs,
    );
    const start = () => {
      clearTimeout(timer);
      return task();
    };
    const result = tail.then(start, start);
    tail = result.catch(() => undefined);
    return result;
  };
}

/**
 * Build a `Db` from raw operations and a way to run a transaction.
 * `runInTransaction(body)` must BEGIN, await `body()`, then COMMIT (or ROLLBACK and rethrow).
 */
export function makeDb(
  raw: RawOps,
  runInTransaction: <T>(body: () => Promise<T>) => Promise<T>,
  enqueue: ReturnType<typeof createQueue> = createQueue(),
): Db {
  // Inside a transaction: raw operations, and nested transactions run inline.
  const tx: Db = { ...raw, transaction: (fn) => fn(tx), exclusive: (fn) => fn() };
  return {
    exec: (sql) => enqueue(() => raw.exec(sql)),
    run: (sql, params) => enqueue(() => raw.run(sql, params)),
    all: (sql, params) => enqueue(() => raw.all(sql, params)),
    first: (sql, params) => enqueue(() => raw.first(sql, params)),
    transaction: (fn) => enqueue(() => runInTransaction(() => fn(tx))),
    exclusive: (fn) => enqueue(fn),
  };
}
