/** Day-level date helpers for lists and the date picker. Local time throughout. */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "Today", "Yesterday", "Tuesday, 16 Dec", or "Tuesday, 16 Dec 2025" for another year. */
export function dayLabel(day: Date, now: Date): string {
  if (sameDay(day, now)) return 'Today';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(day, yesterday)) return 'Yesterday';
  const base = `${DAY_NAMES[day.getDay()]}, ${day.getDate()} ${MONTH_SHORT[day.getMonth()]}`;
  return day.getFullYear() === now.getFullYear() ? base : `${base} ${day.getFullYear()}`;
}

/** Short label for the date chip: "Today", "Yesterday", "16 Dec", "16 Dec 2025". */
export function shortDayLabel(day: Date, now: Date): string {
  const label = dayLabel(day, now);
  if (label === 'Today' || label === 'Yesterday') return label;
  const base = `${day.getDate()} ${MONTH_SHORT[day.getMonth()]}`;
  return day.getFullYear() === now.getFullYear() ? base : `${base} ${day.getFullYear()}`;
}

/** "Thursday, 18 December 2026 · 09:21" for the details screen. */
export function fullDateTime(ms: number): string {
  const d = new Date(ms);
  const date = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${date} · ${time}`;
}

/** Move `ms` to another calendar day, keeping its time of day. */
export function onDay(ms: number, day: Date): number {
  const t = new Date(ms);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds()).getTime();
}

/**
 * Weeks of a month for a calendar grid, Monday first. Days outside the month are null.
 * `month` is 0–11.
 */
export function monthGrid(year: number, month: number): (Date | null)[][] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7; // Monday = 0
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7) cells.push(null);
  const weeks: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
