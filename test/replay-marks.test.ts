import { describe, expect, test } from "vitest";
import { marksFor } from "../src/web/replay-marks.ts";
import type { DayStart } from "../src/web/replay.ts";

const DAY = 86_400_000;

/** The starts of `count` consecutive days from `from`, each one `spacing` of replay time after the one before. */
function days(from: string, count: number, spacing: number): DayStart[] {
  const first = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, index) => ({
    day: new Date(first + index * DAY).toISOString().slice(0, 10),
    at: index * spacing,
  }));
}

describe("The marks of the Replay's track", () => {
  test("shows each day's start, where it lies on the track", () => {
    const starts = days("2024-05-01", 4, 1000);
    expect(marksFor(starts, 4000, 300)).toEqual([
      { day: "2024-05-01", at: 0 },
      { day: "2024-05-02", at: 0.25 },
      { day: "2024-05-03", at: 0.5 },
      { day: "2024-05-04", at: 0.75 },
    ]);
  });

  test("tells where a Period of one day starts, however short it is", () => {
    expect(marksFor([{ day: "2024-05-01", at: 0 }], 0, 300)).toEqual([{ day: "2024-05-01", at: 0 }]);
  });

  test("shows only the months' starts when the days would crowd the track", () => {
    const starts = days("2024-01-01", 366, 1000);
    const marks = marksFor(starts, 366_000, 300);
    expect(marks.map((mark) => mark.day)).toEqual(
      ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((month) => `2024-${month}-01`),
    );
  });

  test("shows only the years' starts when the months would crowd it", () => {
    const starts = days("2015-01-01", 365 * 10, 1000);
    const marks = marksFor(starts, 365 * 10 * 1000, 300);
    expect(marks.map((mark) => mark.day)).toEqual(Array.from({ length: 10 }, (_, year) => `${String(2015 + year)}-01-01`));
  });

  test("keeps marks apart in a Period of centuries, skipping those that would touch", () => {
    const starts = days("1500-01-01", 366 * 400, 1000);
    const width = 300;
    const marks = marksFor(starts, 366 * 400 * 1000, width);
    expect(marks.length).toBeGreaterThan(20);
    for (let index = 1; index < marks.length; index++) {
      expect(((marks[index]?.at ?? 0) - (marks[index - 1]?.at ?? 0)) * width).toBeGreaterThanOrEqual(3);
    }
  });

  test("joins the days that start at the same moment, as when a day brings no time", () => {
    const starts: DayStart[] = [
      { day: "2024-05-01", at: 0 },
      { day: "2024-05-02", at: 500 },
      { day: "2024-05-03", at: 500 },
      { day: "2024-05-04", at: 1000 },
    ];
    expect(marksFor(starts, 1000, 300).map((mark) => mark.day)).toEqual(["2024-05-01", "2024-05-02", "2024-05-04"]);
  });

  test("has none for a track with no room", () => {
    expect(marksFor(days("2024-05-01", 3, 1000), 3000, 0)).toEqual([]);
  });
});
