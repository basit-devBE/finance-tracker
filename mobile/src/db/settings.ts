import type { Db } from './db.ts';

export async function getSetting(db: Db, key: string): Promise<string | null> {
  const row = await db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function setSetting(db: Db, key: string, value: string): Promise<void> {
  await db.transaction((tx) =>
    tx.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    ),
  );
}

/** Budget month start day (spec §2.7). Falls back to 1 if the stored value is missing or bad. */
export async function getMonthStartDay(db: Db): Promise<number> {
  const n = Number(await getSetting(db, 'month_start_day'));
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : 1;
}
