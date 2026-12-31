import { describe, expect, test } from "vitest";
import { compactPeriod, expandPeriod, type Period, type PeriodLeg, type ToldPlace } from "../src/shared/period.ts";
import { periodNames } from "../src/web/period-names.ts";
import type { View } from "../src/web/view.ts";

const WORLD: View = { west: -180, south: -85, east: 180, north: 85, zoom: 14 };

/** A synthetic Period of `count` Points, a kilometer or so apart on the equator, joined by Legs, with these places. */
function periodOf(count: number, places: ToldPlace[], legs: readonly [number, number][] = []): Period {
  const joined: PeriodLeg[] = (legs.length > 0 ? legs : Array.from({ length: count - 1 }, (_, index) => [index, index + 1] as const)).map(
    ([from, to]) => ({ from, to, kind: "explored" }),
  );
  return expandPeriod(
    compactPeriod(
      {
        lat: Array.from({ length: count }, () => 0),
        lon: Array.from({ length: count }, (_, index) => index * 0.01),
        seconds: Array.from({ length: count }, (_, index) => 1_714_568_400 + index * 600),
        day: Array.from({ length: count }, () => "2024-05-01"),
        timeZone: Array.from({ length: count }, () => "Etc/UTC"),
      },
      joined,
      places,
    ),
  );
}

const known = (id: number, name: string, madeBy: ToldPlace["madeBy"], rest: Partial<ToldPlace> = {}): ToldPlace => ({
  id,
  kind: "city",
  lat: 0,
  lon: id * 0.01,
  name,
  madeBy,
  ...rest,
});

const namesAt = (period: Period, moment: number, view: View = WORLD) =>
  periodNames(period.places, period).at(moment, view).features.map((feature) => feature.properties.name);

describe("The names of a Period's Known Places", () => {
  test("show where a Point of the Replay makes them known, and not before", () => {
    const period = periodOf(4, [known(1, "Ardencia", { point: 1 }), known(2, "Belvane", { point: 3 })]);

    expect(namesAt(period, -1)).toEqual([]);
    expect(namesAt(period, 0)).toEqual([]);
    expect(namesAt(period, 0.9)).toEqual([]);
    expect(namesAt(period, 1)).toEqual(["Ardencia"]);
    expect(namesAt(period, 2.5)).toEqual(["Ardencia"]);
    expect(namesAt(period, 3)).toEqual(["Ardencia", "Belvane"]);
  });

  test("show once the marker has gone along a Leg as far as the place comes within reach", () => {
    const period = periodOf(3, [known(1, "Corvel", { leg: { from: 1, to: 2 }, along: 0.25 })]);

    expect(namesAt(period, 1.2)).toEqual([]);
    expect(namesAt(period, 1.25)).toEqual(["Corvel"]);
    expect(namesAt(period, 2)).toEqual(["Corvel"]);
  });

  test("show at the end of a Leg that skips Points, which clears whole once its end is reached", () => {
    const period = periodOf(4, [known(1, "Corvel", { leg: { from: 0, to: 3 }, along: 1 })], [[0, 3]]);

    expect(namesAt(period, 2.9)).toEqual([]);
    expect(namesAt(period, 3)).toEqual(["Corvel"]);
  });

  test("all show once the Replay has cleared the whole Period, and going back to an earlier moment hides those known later", () => {
    const period = periodOf(4, [
      known(1, "Ardencia", { point: 0 }),
      known(2, "Belvane", { leg: { from: 1, to: 2 }, along: 0.5 }),
      known(3, "Corvel", { point: 3 }),
    ]);
    const names = periodNames(period.places, period);

    const names_ = (moment: number) => names.at(moment, WORLD).features.map((feature) => feature.properties.name);
    expect(names_(period.size - 1)).toEqual(["Ardencia", "Belvane", "Corvel"]);
    expect(names_(1.4)).toEqual(["Ardencia"]);
    expect(names_(2)).toEqual(["Ardencia", "Belvane"]);
    expect(names_(0)).toEqual(["Ardencia"]);
  });

  test("keep the order they came in: the larger kinds first, and the most populated first within a kind", () => {
    const period = periodOf(1, [
      known(1, "City", { point: 0 }),
      known(2, "Big village", { point: 0 }, { kind: "village" }),
      known(3, "Small village", { point: 0 }, { kind: "village" }),
    ]);

    expect(namesAt(period, 0)).toEqual(["City", "Big village", "Small village"]);
  });

  test("tell their kind, their id and where they are, as the map takes them", () => {
    const period = periodOf(1, [known(7, "Ardencia", { point: 0 }, { kind: "town", lat: -34.6, lon: -58.38 })]);

    expect(periodNames(period.places, period).at(0, WORLD)).toEqual({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [-58.38, -34.6] },
          properties: { id: 7, kind: "town", name: "Ardencia" },
        },
      ],
    });
  });

  test("drop the lower kinds as the map zooms out, as the full map does", () => {
    const period = periodOf(1, [
      known(1, "City", { point: 0 }),
      known(2, "Town", { point: 0 }, { kind: "town" }),
      known(3, "Village", { point: 0 }, { kind: "village" }),
      known(4, "Neighbourhood", { point: 0 }, { kind: "neighbourhood" }),
    ]);

    expect(namesAt(period, 0, { ...WORLD, zoom: 3 })).toEqual(["City"]);
    expect(namesAt(period, 0, { ...WORLD, zoom: 8 })).toEqual(["City", "Town"]);
    expect(namesAt(period, 0, { ...WORLD, zoom: 11 })).toEqual(["City", "Town", "Village"]);
    expect(namesAt(period, 0, { ...WORLD, zoom: 14 })).toEqual(["City", "Town", "Village", "Neighbourhood"]);
  });

  test("are only those in view", () => {
    const period = periodOf(1, [known(1, "Ardencia", { point: 0 }, { lon: 0 }), known(2, "Belvane", { point: 0 }, { lon: 10 })]);

    const around = (west: number, east: number): View => ({ west, east, south: -1, north: 1, zoom: 14 });
    // The view's width is a degree: places up to half of it beyond it are given as well.
    expect(namesAt(period, 0, around(-0.5, 0.5))).toEqual(["Ardencia"]);
    expect(namesAt(period, 0, around(9.6, 10.4))).toEqual(["Belvane"]);
    expect(namesAt(period, 0, { ...WORLD, west: 20, east: 21, north: 1, south: -1 })).toEqual([]);
    expect(namesAt(period, 0, { west: -1, east: 1, south: 5, north: 6, zoom: 14 })).toEqual([]);
  });

  test("are at most as many as the full map gives at once, the first in order", () => {
    const many = Array.from({ length: 1_200 }, (_, index) => known(index + 1, `Place ${String(index + 1)}`, { point: 0 }));
    const period = periodOf(1, many);

    const shown = namesAt(period, 0);
    expect(shown).toHaveLength(1_000);
    expect(shown[0]).toBe("Place 1");
    expect(shown.at(-1)).toBe("Place 1000");
  });

  test("answer the very same names while what shows hasn't changed", () => {
    const period = periodOf(3, [known(1, "Ardencia", { point: 0 }), known(2, "Belvane", { point: 2 })]);
    const names = periodNames(period.places, period);

    const first = names.at(0, WORLD);
    expect(names.at(0.5, WORLD)).toBe(first);
    expect(names.at(1.9, { ...WORLD, west: -170 })).toBe(first);
    // Panning within the margin gives the same names.
    const small: View = { west: -1, south: -1, east: 1, north: 1, zoom: 14 };
    const there = names.at(0, small);
    expect(names.at(0, { ...small, west: -1.2, east: 0.8 })).toBe(there);
    expect(names.at(2, WORLD)).not.toBe(first);
    expect(names.at(2, WORLD).features).toHaveLength(2);
  });

  test("can be told in another language: the same places known at the same moments, with the names an answer gives them", () => {
    const period = periodOf(3, [known(1, "Ardencia", { point: 0 }), known(2, "Belvane", { point: 2 })]);
    const spanish = periodNames(period.places, period);
    const [ardencia, belvane] = period.places;
    if (!ardencia || !belvane) throw new Error("The Period lacks its places");
    // The answer lists them in another order, and has a place the Period doesn't.
    const english = spanish.named([
      { ...belvane, name: "Belvane (en)" },
      { ...ardencia, name: "Old Ardencia" },
      { ...ardencia, id: 99, name: "Elsewhere" },
    ]);

    expect(english.at(0, WORLD).features.map((feature) => feature.properties.name)).toEqual(["Old Ardencia"]);
    expect(english.at(2, WORLD).features.map((feature) => feature.properties.name)).toEqual(["Old Ardencia", "Belvane (en)"]);
    expect(spanish.at(2, WORLD).features.map((feature) => feature.properties.name)).toEqual(["Ardencia", "Belvane"]);
    expect(spanish.named([]).at(2, WORLD).features.map((feature) => feature.properties.name)).toEqual(["Ardencia", "Belvane"]);
  });
});
