/**
 * Deferred delete with Undo (spec: 5-second Undo). Deleting hides the row at once; the real
 * delete runs when the timer ends, when another delete is queued, or when the app goes to the
 * background. Undo inside the window cancels it, so nothing is ever deleted and re-inserted
 * (which would break SMS links and fee rows).
 */

export const UNDO_MS = 5000;

type Pending = {
  id: number;
  label: string;
  run: () => Promise<void>;
  timer: ReturnType<typeof setTimeout>;
  /** The delete has started; too late to undo. The row stays hidden until it finishes. */
  running: boolean;
};

let pending: Pending | null = null;
const listeners = new Set<() => void>();
type Snapshot = { id: number; label: string; canUndo: boolean } | null;
// A stable object between changes, so it can feed useSyncExternalStore.
let snapshot: Snapshot = null;
const notify = () => {
  snapshot = pending ? { id: pending.id, label: pending.label, canUndo: !pending.running } : null;
  listeners.forEach((l) => l());
};

export function subscribePendingDelete(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The transaction waiting to be deleted (hidden from lists), if any. */
export function pendingDelete(): Snapshot {
  return snapshot;
}

/** Run the waiting delete now (if any). Errors are logged, and the row reappears. */
export async function flushPendingDelete(): Promise<void> {
  const p = pending;
  if (!p || p.running) return;
  clearTimeout(p.timer);
  p.running = true;
  notify(); // the Undo toast goes away
  try {
    await p.run();
  } catch (e) {
    console.error('Delete failed', e);
  } finally {
    if (pending === p) pending = null;
    notify();
  }
}

export function scheduleDelete(id: number, label: string, run: () => Promise<void>, ms = UNDO_MS): void {
  if (pending?.id === id) return; // already waiting (e.g. a double tap)
  // Only one Undo at a time: finish the previous delete first.
  if (pending) void flushPendingDelete();
  const timer = setTimeout(() => void flushPendingDelete(), ms);
  pending = { id, label, run, timer, running: false };
  notify();
}

/** Cancel the waiting delete. Returns false if it already ran. */
export function undoDelete(): boolean {
  if (!pending || pending.running) return false;
  clearTimeout(pending.timer);
  pending = null;
  notify();
  return true;
}
