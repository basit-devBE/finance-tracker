/**
 * The small database interface the data layer is written against.
 *
 * On the phone it wraps expo-sqlite (`expoDb.ts`); in tests it wraps Node's built-in
 * SQLite (`tests/helpers/nodeDb.ts`), so every query and trigger runs against real SQLite.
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
   * Run `fn` atomically. Write transactions are serialised through one queue, so two
   * transactions can never interleave. Calling `transaction` again inside `fn` just
   * continues the outer transaction.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

/**
 * A promise-chain lock: tasks run one at a time, in call order.
 * Used by both adapters to serialise write transactions.
 */
export function createQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task);
    tail = result.catch(() => undefined);
    return result;
  };
}

/** Wrap a Db so that nested `transaction` calls run inline inside the current transaction. */
export function inlineTransactions(db: Omit<Db, 'transaction'>): Db {
  const tx: Db = { ...db, transaction: (fn) => fn(tx) };
  return tx;
}
