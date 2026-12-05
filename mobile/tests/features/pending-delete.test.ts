import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import {
  flushPendingDelete,
  pendingDelete,
  scheduleDelete,
  subscribePendingDelete,
  undoDelete,
} from '../../src/features/transactions/pendingDelete.ts';

test('deferred delete: runs after the window, undo cancels, one at a time', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const ran: number[] = [];
    let changes = 0;
    const off = subscribePendingDelete(() => changes++);
    const del = (id: number) => async () => {
      ran.push(id);
    };

    scheduleDelete(1, 'KFC Osu', del(1));
    assert.deepEqual(pendingDelete(), { id: 1, label: 'KFC Osu', canUndo: true });
    assert.equal(pendingDelete(), pendingDelete()); // stable snapshot
    mock.timers.tick(4999);
    assert.deepEqual(ran, []);
    assert.equal(undoDelete(), true);
    assert.equal(pendingDelete(), null);
    mock.timers.tick(10_000);
    assert.deepEqual(ran, []); // undone: never deleted

    scheduleDelete(2, 'Trotro', del(2));
    mock.timers.tick(5000);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran, [2]);
    assert.equal(pendingDelete(), null);
    assert.equal(undoDelete(), false);

    // A second delete finishes the first straight away.
    scheduleDelete(3, 'A', del(3));
    scheduleDelete(4, 'B', del(4));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran, [2, 3]);
    assert.equal(pendingDelete()?.id, 4);
    await flushPendingDelete(); // e.g. app goes to the background
    assert.deepEqual(ran, [2, 3, 4]);
    assert.ok(changes > 0);
    off();
  } finally {
    mock.timers.reset();
  }
});

test('a failed delete brings the row back', async () => {
  const errors = mock.method(console, 'error', () => {});
  scheduleDelete(9, 'X', async () => {
    throw new Error('disk full');
  });
  await flushPendingDelete();
  assert.equal(pendingDelete(), null);
  assert.equal(errors.mock.callCount(), 1);
  errors.mock.restore();
});

test('deleting the same row twice (double tap) keeps the Undo window', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const ran: number[] = [];
    scheduleDelete(5, 'KFC', async () => void ran.push(5));
    scheduleDelete(5, 'KFC', async () => void ran.push(5));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran, []);
    assert.equal(undoDelete(), true);
    mock.timers.tick(10_000);
    assert.deepEqual(ran, []);
  } finally {
    mock.timers.reset();
  }
});
