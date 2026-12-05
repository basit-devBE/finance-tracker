import { useSyncExternalStore } from 'react';

import { pendingDelete, subscribePendingDelete } from './pendingDelete';

/** The transaction waiting to be deleted (lists hide it), re-rendering when that changes. */
export function usePendingDelete() {
  return useSyncExternalStore(subscribePendingDelete, pendingDelete, pendingDelete);
}
