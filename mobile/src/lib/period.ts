/**
 * Budget periods (spec §3.1). A period runs from 00:00 local time on `startDay` of one month
 * to 00:00 on `startDay` of the next month (end exclusive). `startDay` is 1–28.
 *
 * Day counting uses calendar dates (not milliseconds), so daylight-saving shifts in other
 * time zones can't produce off-by-one days. Ghana has no DST, but the phone's zone is honoured.
 */

export type Period = {
  /** Local midnight at the start of the period. */
  start: Date;
  /** Local midnight at the start of the next period (exclusive). */
  end: Date;
};

export function assertStartDay(startDay: number) {
  if (!Number.isInteger(startDay) || startDay < 1 || startDay > 28) {
    throw new Error(`month_start_day must be an integer 1–28, got ${startDay}`);
  }
}

const atMidnight = (year: number, month: number, day: number) => new Date(year, month, day);

/** The period containing `date`. */
export function periodFor(date: Date, startDay: number): Period {
  assertStartDay(startDay);
  const y = date.getFullYear();
  const m = date.getMonth();
  const startMonth = date.getDate() >= startDay ? m : m - 1;
  return {
    start: atMidnight(y, startMonth, startDay),
    end: atMidnight(y, startMonth + 1, startDay),
  };
}

export function previousPeriod(period: Period, startDay: number): Period {
  return periodFor(new Date(period.start.getTime() - 1), startDay);
}

export function nextPeriod(period: Period, startDay: number): Period {
  return periodFor(period.end, startDay);
}

/** Whole calendar days from a to b (b − a), ignoring time of day. */
export function calendarDaysBetween(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((ub - ua) / 86_400_000);
}

export function daysInPeriod(period: Period): number {
  return calendarDaysBetween(period.start, period.end);
}

/** Days elapsed in the period, counting today (day 1 on the first day). */
export function daysElapsed(period: Period, now: Date): number {
  return calendarDaysBetween(period.start, now) + 1;
}

/** Whole days after today until the period ends. 0 on the last day ("Last day"). */
export function daysToGo(period: Period, now: Date): number {
  return Math.max(0, daysInPeriod(period) - daysElapsed(period, now));
}

/** Fraction of the period gone, counting today (spec §3.7 `pace`). */
export function pace(period: Period, now: Date): number {
  return daysElapsed(period, now) / daysInPeriod(period);
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Named after the month containing the period's last day: 25 Nov–24 Dec → "December". */
export function periodName(period: Period): string {
  const lastDay = new Date(period.end.getTime() - 1);
  return MONTHS[lastDay.getMonth()];
}

/**
 * Comparison window for Insights (spec §3.8): the first `n` days of the previous period,
 * where n = days elapsed this period, capped at the previous period's length.
 */
export function comparisonWindow(current: Period, now: Date, startDay: number): Period {
  const prev = previousPeriod(current, startDay);
  const n = Math.min(daysElapsed(current, now), daysInPeriod(prev));
  const s = prev.start;
  return { start: prev.start, end: new Date(s.getFullYear(), s.getMonth(), s.getDate() + n) };
}

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
