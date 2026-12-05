import { initialOf } from '../lib/initial.ts';
import { normalizeGhanaPhone } from '../lib/phone.ts';
import type { Db } from './db.ts';
import { DataError, type Account, type AccountKind, type Provider } from './types.ts';

export type NewAccount = {
  name: string;
  kind: AccountKind;
  provider?: Provider | null;
  phoneNumber?: string | null;
  holderName?: string | null;
  initial?: string;
  color?: string;
  /** Pesewas, ≥ 0. */
  openingBalance: number;
  /** When the opening balance was true. Defaults to now. */
  openingAt?: number;
  /** Mobile money only: which SIM its messages arrive on (0 = SIM 1, 1 = SIM 2). Spec §2.1. */
  simSlot?: 0 | 1 | null;
};

const KINDS: AccountKind[] = ['momo', 'bank', 'cash', 'other'];

function cleanPhone(phone: string | null | undefined): string | null {
  if (phone == null || phone.trim() === '') return null;
  const normalized = normalizeGhanaPhone(phone);
  if (!normalized) throw new DataError('invalid_phone', 'That doesn’t look like a Ghana phone number.', 'phoneNumber');
  return normalized;
}

function validate(a: { name: string; kind: AccountKind; openingBalance: number }) {
  if (!a.name.trim()) throw new DataError('name_required', 'Give the account a name.', 'name');
  if (!KINDS.includes(a.kind)) throw new DataError('invalid_kind', `Unknown account kind ${a.kind}.`, 'kind');
  if (!Number.isInteger(a.openingBalance) || a.openingBalance < 0) {
    throw new DataError('invalid_balance', 'Balance can’t be negative.', 'openingBalance');
  }
}

function isSimTaken(e: unknown) {
  return e instanceof Error && /UNIQUE constraint failed: accounts\.sim_slot/.test(e.message);
}

const simTaken = () =>
  new DataError('sim_taken', 'Another wallet already uses that SIM. Each SIM carries one wallet.', 'simSlot');

/** Spec §2.1: active account names are unique (ignoring case), so two MTN wallets stay distinct. */
async function assertUniqueName(tx: Db, name: string, exceptId?: number) {
  const clash = await tx.first<{ id: number }>(
    'SELECT id FROM accounts WHERE archived_at IS NULL AND lower(name) = lower(?) AND id IS NOT ?',
    [name.trim(), exceptId ?? null],
  );
  if (clash) throw new DataError('duplicate_name', 'You already have an account with that name. Try "MTN MoMo 2".', 'name');
}

/**
 * Checked up front: SQLite's error text for the unique index differs between platforms
 * (web reports only "Error finalizing statement"), so it can't be relied on.
 */
async function assertSimFree(tx: Db, slot: 0 | 1 | null, exceptId?: number) {
  if (slot == null) return;
  const clash = await tx.first<{ id: number }>(
    'SELECT id FROM accounts WHERE archived_at IS NULL AND sim_slot = ? AND id IS NOT ?',
    [slot, exceptId ?? null],
  );
  if (clash) throw simTaken();
}

function cleanSim(kind: AccountKind, slot: 0 | 1 | null | undefined): 0 | 1 | null {
  if (kind !== 'momo' || slot == null) return null; // only wallets live on a SIM
  if (slot !== 0 && slot !== 1) throw new DataError('invalid_sim', 'Pick SIM 1 or SIM 2.', 'simSlot');
  return slot;
}

export async function createAccount(db: Db, input: NewAccount, now: number = Date.now()): Promise<Account> {
  validate(input);
  const phone = cleanPhone(input.phoneNumber);
  const sim = cleanSim(input.kind, input.simSlot);
  return db.transaction(async (tx) => {
    await assertUniqueName(tx, input.name);
    await assertSimFree(tx, sim);
    const next = await tx.first<{ n: number }>('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM accounts');
    try {
      const { lastInsertRowId } = await tx.run(
        `INSERT INTO accounts (name, kind, provider, phone_number, holder_name, initial, color,
           opening_balance, opening_at, sort_order, created_at, updated_at, sim_slot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.name.trim(),
          input.kind,
          input.provider ?? null,
          phone,
          input.holderName?.trim() || null,
          (input.initial ?? initialOf(input.name)).toUpperCase(),
          input.color ?? 'violet',
          input.openingBalance,
          input.openingAt ?? now,
          next?.n ?? 0,
          now,
          now,
          sim,
        ],
      );
      return (await tx.first<Account>('SELECT * FROM accounts WHERE id = ?', [lastInsertRowId]))!;
    } catch (e) {
      if (isSimTaken(e)) throw simTaken();
      throw e;
    }
  });
}

export function listAccounts(db: Db, { includeArchived = false } = {}): Promise<Account[]> {
  return db.all<Account>(
    `SELECT * FROM accounts ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY sort_order, id`,
  );
}

export function getAccount(db: Db, id: number): Promise<Account | null> {
  return db.first<Account>('SELECT * FROM accounts WHERE id = ?', [id]);
}

export type AccountPatch = Partial<Omit<NewAccount, 'kind'>> & { kind?: AccountKind };

export async function updateAccount(db: Db, id: number, patch: AccountPatch, now: number = Date.now()) {
  return db.transaction(async (tx) => {
    const current = await tx.first<Account>('SELECT * FROM accounts WHERE id = ?', [id]);
    if (!current) throw new DataError('not_found', 'Account not found.');
    const merged = {
      name: patch.name ?? current.name,
      kind: patch.kind ?? current.kind,
      openingBalance: patch.openingBalance ?? current.opening_balance,
    };
    validate(merged);
    if (patch.name !== undefined) await assertUniqueName(tx, patch.name, id);
    const phone = 'phoneNumber' in patch ? cleanPhone(patch.phoneNumber) : current.phone_number;
    const sim = cleanSim(merged.kind, 'simSlot' in patch ? patch.simSlot : current.sim_slot);
    await assertSimFree(tx, sim, id);
    try {
      await tx.run(
        `UPDATE accounts SET name = ?, kind = ?, provider = ?, phone_number = ?, holder_name = ?,
           initial = ?, color = ?, opening_balance = ?, opening_at = ?, updated_at = ?, sim_slot = ?
         WHERE id = ?`,
        [
          merged.name.trim(),
          merged.kind,
          'provider' in patch ? (patch.provider ?? null) : current.provider,
          phone,
          'holderName' in patch ? patch.holderName?.trim() || null : current.holder_name,
          (patch.initial ?? current.initial).toUpperCase(),
          patch.color ?? current.color,
          merged.openingBalance,
          patch.openingAt ?? current.opening_at,
          now,
          sim,
          id,
        ],
      );
    } catch (e) {
      if (isSimTaken(e)) throw simTaken();
      throw e;
    }
    return (await tx.first<Account>('SELECT * FROM accounts WHERE id = ?', [id]))!;
  });
}

/** Delete if nothing references it, otherwise archive (spec §3.11). */
export async function removeAccount(db: Db, id: number, now: number = Date.now()): Promise<'deleted' | 'archived'> {
  return db.transaction(async (tx) => {
    const exists = await tx.first<{ id: number }>('SELECT id FROM accounts WHERE id = ?', [id]);
    if (!exists) throw new DataError('not_found', 'Account not found.');
    const used = await tx.first<{ n: number }>(
      'SELECT COUNT(*) AS n FROM transactions WHERE account_id = ? OR to_account_id = ?',
      [id, id],
    );
    if ((used?.n ?? 0) === 0) {
      await tx.run('DELETE FROM accounts WHERE id = ?', [id]);
      return 'deleted';
    }
    await tx.run('UPDATE accounts SET archived_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
    // Learnt "this counterparty is my account" rules shouldn't point at an archived account.
    await tx.run('DELETE FROM counterparty_accounts WHERE account_id = ?', [id]);
    return 'archived';
  });
}
