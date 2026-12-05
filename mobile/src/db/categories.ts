import type { Db } from './db.ts';
import { DataError, type Category, type CategoryKind } from './types.ts';

export function listCategories(
  db: Db,
  { kind, includeHidden = false, includeArchived = false }: {
    kind?: CategoryKind;
    includeHidden?: boolean;
    includeArchived?: boolean;
  } = {},
): Promise<Category[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (kind) {
    where.push('kind = ?');
    params.push(kind);
  }
  if (!includeHidden) where.push('hidden = 0');
  if (!includeArchived) where.push('archived_at IS NULL');
  return db.all<Category>(
    `SELECT * FROM categories ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY kind, sort_order, id`,
    params,
  );
}

export function getCategory(db: Db, id: number) {
  return db.first<Category>('SELECT * FROM categories WHERE id = ?', [id]);
}

export async function getSystemCategory(db: Db, systemKey: string): Promise<Category> {
  const c = await db.first<Category>('SELECT * FROM categories WHERE system_key = ?', [systemKey]);
  if (!c) throw new Error(`System category ${systemKey} is missing; the seed didn't run.`);
  return c;
}

/** Spec §3.11-style guard: names must be unique (ignoring case) among active categories of a kind. */
async function assertUniqueName(tx: Db, name: string, kind: CategoryKind, exceptId?: number) {
  const clash = await tx.first<{ id: number }>(
    `SELECT id FROM categories
     WHERE kind = ? AND archived_at IS NULL AND hidden = 0 AND lower(name) = lower(?) AND id IS NOT ?`,
    [kind, name.trim(), exceptId ?? null],
  );
  if (clash) throw new DataError('duplicate_name', 'You already have a category with that name.', 'name');
}

export type NewCategory = {
  name: string;
  emoji: string;
  color: string;
  kind: CategoryKind;
  description?: string | null;
};

export async function createCategory(db: Db, input: NewCategory, now: number = Date.now()): Promise<Category> {
  if (!input.name.trim()) throw new DataError('name_required', 'Give the category a name.', 'name');
  return db.transaction(async (tx) => {
    await assertUniqueName(tx, input.name, input.kind);
    const next = await tx.first<{ n: number }>(
      'SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM categories WHERE kind = ?',
      [input.kind],
    );
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO categories (name, emoji, color, kind, description, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.name.trim(), input.emoji, input.color, input.kind, input.description ?? null, next?.n ?? 0, now],
    );
    return (await tx.first<Category>('SELECT * FROM categories WHERE id = ?', [lastInsertRowId]))!;
  });
}

/** Rename, re-icon, recolour or reorder. A category's kind never changes. */
export async function updateCategory(
  db: Db,
  id: number,
  patch: Partial<Pick<Category, 'name' | 'emoji' | 'color' | 'description' | 'sort_order'>>,
) {
  if (patch.name !== undefined && !patch.name.trim()) {
    throw new DataError('name_required', 'Give the category a name.', 'name');
  }
  return db.transaction(async (tx) => {
    const c = await tx.first<Category>('SELECT * FROM categories WHERE id = ?', [id]);
    if (!c) throw new DataError('not_found', 'Category not found.');
    if (patch.name !== undefined) await assertUniqueName(tx, patch.name, c.kind, c.id);
    await tx.run(
      'UPDATE categories SET name = ?, emoji = ?, color = ?, description = ?, sort_order = ? WHERE id = ?',
      [
        patch.name?.trim() ?? c.name,
        patch.emoji ?? c.emoji,
        patch.color ?? c.color,
        patch.description !== undefined ? patch.description : c.description,
        patch.sort_order ?? c.sort_order,
        id,
      ],
    );
    return (await tx.first<Category>('SELECT * FROM categories WHERE id = ?', [id]))!;
  });
}

/**
 * Spec §3.11: system categories can't be removed. Unused ones are deleted (their budget and
 * payee rules cascade). Used ones are archived; their budget and payee rules are removed so an
 * archived category never shows on Budgets or gets suggested again.
 */
export async function removeCategory(db: Db, id: number, now: number = Date.now()): Promise<'deleted' | 'archived'> {
  return db.transaction(async (tx) => {
    const c = await tx.first<Category>('SELECT * FROM categories WHERE id = ?', [id]);
    if (!c) throw new DataError('not_found', 'Category not found.');
    if (c.system_key) throw new DataError('system_category', 'This category is built in and can’t be removed.');
    const used = await tx.first<{ n: number }>('SELECT COUNT(*) AS n FROM transactions WHERE category_id = ?', [id]);
    if ((used?.n ?? 0) === 0) {
      await tx.run('DELETE FROM categories WHERE id = ?', [id]);
      return 'deleted';
    }
    await tx.run('UPDATE categories SET archived_at = ? WHERE id = ?', [now, id]);
    await tx.run('DELETE FROM budgets WHERE category_id = ?', [id]);
    // Don't keep suggesting an archived category for future payees.
    await tx.run('DELETE FROM payee_rules WHERE category_id = ?', [id]);
    return 'archived';
  });
}
