import type { DayStart } from "./replay.ts";

/** A mark on the track: the local day (`YYYY-MM-DD`) it stands for, and where it lies, from 0 to 1. */
export interface TrackMark {
  day: string;
  at: number;
}

/** How much room, in pixels, each mark of a level should have on average for the level to be shown. */
const ROOM_PER_MARK = 8;
/** How near two marks may lie, in pixels, before the later one is left out. */
const NEAREST_MARKS = 3;

/** The characters of a day (`YYYY-MM-DD`) that tell which year, and which month, it is in. */
const YEAR = 4;
const MONTH = 7;

/**
 * The marks on a track `width` pixels wide for a Replay of `length` (replay time): where each local day starts, or,
 * when the days would crowd the track, where each month does, or each year. A mark that would touch the one before is
 * left out, so that they stay readable in a Period of many years.
 */
export function marksFor(dayStarts: readonly DayStart[], length: number, width: number): TrackMark[] {
  if (width <= 0) return [];
  const startsOf = (kind: number) =>
    dayStarts.filter((start, index) => index === 0 || start.day.slice(0, kind) !== dayStarts[index - 1]?.day.slice(0, kind));
  const levels = [dayStarts, startsOf(MONTH), startsOf(YEAR)];
  const starts = levels.find((level) => level.length * ROOM_PER_MARK <= width) ?? levels[2] ?? [];
  const marks: TrackMark[] = [];
  for (const start of starts) {
    const at = length > 0 ? start.at / length : 0;
    const last = marks.at(-1);
    if (!last || (at - last.at) * width >= NEAREST_MARKS) marks.push({ day: start.day, at });
  }
  return marks;
}
