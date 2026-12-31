/** A local day that has Points that count, as `YYYY-MM-DD`, and how many it has. */
export interface DayCount {
  day: string;
  points: number;
}

/** A range of local days, both included, as `YYYY-MM-DD`; a day the user hasn't given yet is empty. */
export interface DayRange {
  from: string;
  to: string;
}

/** How many days with Points the dialog starts with. */
export const STARTING_DAYS = 7;

/**
 * The range from the `count`th last day that has Points to the last one: the days between may have none. Null while
 * there are no days with Points.
 */
export function lastDaysWithPoints(days: readonly DayCount[], count = STARTING_DAYS): DayRange | null {
  const last = days[days.length - 1];
  if (!last) return null;
  return { from: (days[Math.max(0, days.length - count)] ?? last).day, to: last.day };
}

/** This month, from its first day to `today` (as `YYYY-MM-DD`). */
export function thisMonth(today: string): DayRange {
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

/** This year, from 1 January to `today` (as `YYYY-MM-DD`). */
export function thisYear(today: string): DayRange {
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}

/** Whether the range has both its days and they are in order: the only kind that holds anything to tell. */
function isComplete(range: DayRange): boolean {
  return range.from !== "" && range.to !== "" && range.from <= range.to;
}

/** What a range holds: how many days with Points, and how many Points. */
export interface RangeHolds {
  days: number;
  points: number;
}

/** What the range holds, both its days included; null when it lacks a day or its first is after its last. */
export function rangeHolds(days: readonly DayCount[], range: DayRange): RangeHolds | null {
  if (!isComplete(range)) return null;
  const within = days.filter(({ day }) => day >= range.from && day <= range.to);
  return { days: within.length, points: within.reduce((sum, { points }) => sum + points, 0) };
}

/** The days with Points nearest a range, outside it: the last one before it and the first one after it, if any. */
export interface NearestDays {
  before: string | null;
  after: string | null;
}

/** The nearest days with Points before and after the range, which must be in order. */
export function nearestDaysWithPoints(days: readonly DayCount[], range: DayRange): NearestDays {
  const before = days.findLast(({ day }) => day < range.from);
  const after = days.find(({ day }) => day > range.to);
  return { before: before?.day ?? null, after: after?.day ?? null };
}

/** The range, with the day it didn't reach brought in: its first day moved back to it, or its last forward to it. */
export function widenedTo(range: DayRange, day: string): DayRange {
  return day < range.from ? { from: day, to: range.to } : { from: range.from, to: day };
}
