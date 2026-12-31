import { describe, expect, it } from "vitest";
import {
  lastDaysWithPoints,
  nearestDaysWithPoints,
  rangeHolds,
  thisMonth,
  thisYear,
  widenedTo,
  type DayCount,
} from "../src/web/period-choice.ts";

/** DayRange with Points, one Point each unless told. */
const withPoints = (...days: (string | [string, number])[]): DayCount[] =>
  days.map((day) => (typeof day === "string" ? { day, points: 1 } : { day: day[0], points: day[1] }));

describe("the last days with Points", () => {
  it("are the last 7 days that have Points, however far apart they are", () => {
    const days = withPoints(
      "2023-01-04",
      "2024-02-01",
      "2024-02-02",
      "2024-03-10",
      "2024-03-11",
      "2024-04-01",
      "2024-04-05",
      "2024-04-06",
      "2024-04-30",
    );
    expect(lastDaysWithPoints(days)).toEqual({ from: "2024-02-02", to: "2024-04-30" });
  });

  it("are all the days there are, when there are fewer than 7", () => {
    expect(lastDaysWithPoints(withPoints("2024-02-01", "2024-02-09", "2024-03-01"))).toEqual({
      from: "2024-02-01",
      to: "2024-03-01",
    });
  });

  it("are one day when only one has Points", () => {
    expect(lastDaysWithPoints(withPoints("2024-02-01"))).toEqual({ from: "2024-02-01", to: "2024-02-01" });
  });

  it("are none in an empty History", () => {
    expect(lastDaysWithPoints([])).toBeNull();
  });
});

describe("the shortcuts to a month and a year", () => {
  it("take this month from its first day to today", () => {
    expect(thisMonth("2024-05-17")).toEqual({ from: "2024-05-01", to: "2024-05-17" });
    expect(thisMonth("2024-12-01")).toEqual({ from: "2024-12-01", to: "2024-12-01" });
  });

  it("take this year from 1 January to today", () => {
    expect(thisYear("2024-05-17")).toEqual({ from: "2024-01-01", to: "2024-05-17" });
    expect(thisYear("2024-01-01")).toEqual({ from: "2024-01-01", to: "2024-01-01" });
  });
});

describe("what a range holds", () => {
  const days = withPoints(["2024-05-01", 10], ["2024-05-03", 4], ["2024-05-04", 1], ["2024-06-01", 7]);

  it("is how many days with Points and how many Points, both ends included", () => {
    expect(rangeHolds(days, { from: "2024-05-01", to: "2024-05-04" })).toEqual({ days: 3, points: 15 });
    expect(rangeHolds(days, { from: "2024-05-02", to: "2024-05-03" })).toEqual({ days: 1, points: 4 });
    expect(rangeHolds(days, { from: "2024-01-01", to: "2024-12-31" })).toEqual({ days: 4, points: 22 });
  });

  it("is nothing for a range between days with Points", () => {
    expect(rangeHolds(days, { from: "2024-05-05", to: "2024-05-31" })).toEqual({ days: 0, points: 0 });
  });

  it("is told only for a range whose days are both given and in order", () => {
    expect(rangeHolds(days, { from: "", to: "2024-05-04" })).toBeNull();
    expect(rangeHolds(days, { from: "2024-05-01", to: "" })).toBeNull();
    expect(rangeHolds(days, { from: "2024-05-04", to: "2024-05-01" })).toBeNull();
  });
});

describe("the nearest days with Points to a range", () => {
  const days = withPoints("2024-05-01", "2024-05-03", "2024-06-01");

  it("are the last one before it and the first one after it", () => {
    expect(nearestDaysWithPoints(days, { from: "2024-05-10", to: "2024-05-20" })).toEqual({
      before: "2024-05-03",
      after: "2024-06-01",
    });
  });

  it("lack the side that has none", () => {
    expect(nearestDaysWithPoints(days, { from: "2024-04-01", to: "2024-04-30" })).toEqual({
      before: null,
      after: "2024-05-01",
    });
    expect(nearestDaysWithPoints(days, { from: "2024-07-01", to: "2024-07-09" })).toEqual({
      before: "2024-06-01",
      after: null,
    });
  });

  it("don't count the days within the range", () => {
    expect(nearestDaysWithPoints(days, { from: "2024-05-03", to: "2024-05-31" })).toEqual({
      before: "2024-05-01",
      after: "2024-06-01",
    });
  });

  it("are none in an empty History", () => {
    expect(nearestDaysWithPoints([], { from: "2024-05-10", to: "2024-05-20" })).toEqual({ before: null, after: null });
  });
});

describe("widening a range to a day", () => {
  it("moves its first day back, or its last day forward, to it", () => {
    const range = { from: "2024-05-10", to: "2024-05-20" };
    expect(widenedTo(range, "2024-05-03")).toEqual({ from: "2024-05-03", to: "2024-05-20" });
    expect(widenedTo(range, "2024-06-01")).toEqual({ from: "2024-05-10", to: "2024-06-01" });
  });
});
