import { describe, expect, test } from "vitest";
import { daysHeld, spacePlaysOn } from "../src/web/rediscover-view.ts";

/** Something on the page, found by the selectors it matches itself or through the elements it lies within. */
function within(...matching: string[]): EventTarget {
  const target = new EventTarget();
  return Object.assign(target, {
    closest: (selectors: string) =>
      selectors.split(",").some((selector) => matching.includes(selector.trim())) ? target : null,
  });
}

describe("Space while a Period is shown", () => {
  test("plays or pauses on the map and the bar's own text", () => {
    expect(spacePlaysOn(within("canvas"))).toBe(true);
    expect(spacePlaysOn(within("p"))).toBe(true);
    expect(spacePlaysOn(null)).toBe(true);
  });

  test("plays or pauses on the track, which has no use of its own for it, as after dragging it", () => {
    expect(spacePlaysOn(within("input", "input.moment"))).toBe(true);
  });

  test("is the own key of the other controls: it presses a button, or types in a field", () => {
    expect(spacePlaysOn(within("button"))).toBe(false);
    expect(spacePlaysOn(within("input"))).toBe(false);
    expect(spacePlaysOn(within("[contenteditable]"))).toBe(false);
  });
});

describe("What the dialog tells the days chosen hold", () => {
  const days = [
    { day: "2024-03-02", points: 8 },
    { day: "2024-03-03", points: 90 },
    { day: "2024-04-01", points: 17 },
  ];
  const march = { from: "2024-03-01", to: "2024-03-31" };

  test("is being counted until the days with Points are first told", () => {
    expect(daysHeld({ status: "asking", days: [] }, march)).toEqual({ told: "counting" });
    expect(daysHeld({ status: "failed", days: [] }, march)).toEqual({ told: "countFailed" });
  });

  test("tells the days with Points last told while they are asked for again, as at each opening", () => {
    const told = { told: "holds", days: 2, points: 98, near: null };
    expect(daysHeld({ status: "told", days }, march)).toEqual(told);
    expect(daysHeld({ status: "asking", days }, march)).toEqual(told);
    expect(daysHeld({ status: "failed", days }, march)).toEqual(told);
  });

  test("offers the nearest days with Points from those last told when the days hold none", () => {
    expect(daysHeld({ status: "asking", days }, { from: "2024-03-10", to: "2024-03-20" })).toEqual({
      told: "holds",
      days: 0,
      points: 0,
      near: { before: "2024-03-03", after: "2024-04-01" },
    });
  });

  test("tells nothing while a day is missing or the first is after the last", () => {
    expect(daysHeld({ status: "told", days }, { from: "", to: "2024-03-31" })).toEqual({ told: "nothing" });
    expect(daysHeld({ status: "told", days }, { from: "2024-03-31", to: "2024-03-01" })).toEqual({ told: "nothing" });
  });
});
