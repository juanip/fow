import { describe, expect, test } from "vitest";
import { spacePlaysOn } from "../src/web/rediscover-view.ts";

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
