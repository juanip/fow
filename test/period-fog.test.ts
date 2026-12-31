import type { Position } from "geojson";
import { describe, expect, test } from "vitest";
import { compactPeriod, expandPeriod, type Period, type PeriodLeg } from "../src/shared/period.ts";
import { EARTH_RADIUS_METERS, worldSizePx } from "../src/shared/web-mercator.ts";
import type { ZoneKind } from "../src/shared/zone-kind.ts";
import type { FogQueryResult } from "../src/web/fog.ts";
import { boundsOf, periodFog, type MercatorView } from "../src/web/period-fog.ts";

/** Degrees of longitude along the equator, or of latitude anywhere, that `meters` span. */
const degrees = (meters: number) => (meters / (Math.PI * EARTH_RADIUS_METERS)) * 180;

const SIZES = { sightRadiusMeters: 100, minimumVisibleSizePx: 12 };

/** A synthetic Period of these Points ([lat, lon]), a minute apart, joined by these Legs. */
function periodOf(points: readonly (readonly [number, number])[], legs: readonly PeriodLeg[] = []): Period {
  return expandPeriod(
    compactPeriod(
      {
        lat: points.map(([lat]) => lat),
        lon: points.map(([, lon]) => lon),
        seconds: points.map((_, index) => 1_767_225_600 + index * 60),
        day: points.map(() => "2026-01-01"),
        timeZone: points.map(() => "UTC"),
      },
      legs,
    ),
  );
}

/** The view of a screen `widthPx` by `heightPx` centred on a place, at a zoom level. */
function viewAround(lat: number, lon: number, zoom: number, widthPx = 800, heightPx = 600): MercatorView {
  const world = worldSizePx(zoom);
  const x = (lon + 180) / 360;
  const y = (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  return { x0: x - widthPx / 2 / world, x1: x + widthPx / 2 / world, y0: y - heightPx / 2 / world, y1: y + heightPx / 2 / world, zoom };
}

/** The polygons of one kind of zone. */
function polygonsOf(zones: FogQueryResult, kind: ZoneKind): Position[][][] {
  return zones.features
    .filter((feature) => feature.properties.zone === kind)
    .flatMap((feature) => (feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [feature.geometry.coordinates]));
}

/** Whether a point lies within a ring. */
function inRing([px = 0, py = 0]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi = 0, yi = 0] = ring[i] ?? [];
    const [xj = 0, yj = 0] = ring[j] ?? [];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a place ([lat, lon]) lies in a kind of zone. */
function clears(zones: FogQueryResult, kind: ZoneKind, [lat, lon]: readonly [number, number]): boolean {
  return polygonsOf(zones, kind).some(([outer = [], ...holes]) => inRing([lon, lat], outer) && !holes.some((hole) => inRing([lon, lat], hole)));
}

/** The signed area of a ring in longitudes and latitudes: above 0 counter-clockwise, below 0 clockwise. */
function signedArea(ring: Position[]): number {
  let area = 0;
  for (let at = 0; at < ring.length; at++) {
    const [x0 = 0, y0 = 0] = ring[at] ?? [];
    const [x1 = 0, y1 = 0] = ring[(at + 1) % ring.length] ?? [];
    area += x0 * y1 - x1 * y0;
  }
  return area / 2;
}

/** The Points along a square loop 1 km a side, 50 m apart, from the equator's crossing with the prime meridian, joined by explored Legs. */
function loop(): Period {
  const side = degrees(1000);
  const step = side / 20;
  const points: [number, number][] = [];
  for (let at = 0; at < 20; at++) points.push([0, at * step]);
  for (let at = 0; at < 20; at++) points.push([at * step, side]);
  for (let at = 0; at < 20; at++) points.push([side, side - at * step]);
  for (let at = 0; at <= 20; at++) points.push([side - at * step, 0]);
  const legs = points.slice(1).map((_, at): PeriodLeg => ({ from: at, to: at + 1, kind: "explored" }));
  return periodOf(points, legs);
}

describe("A Period's Fog", () => {
  test("every Point clears its Sight Radius", () => {
    const zones = periodFog(periodOf([[0, 0]]), SIZES).zonesAt(viewAround(0, 0, 16), 0);

    expect(clears(zones, "explored", [0, 0])).toBe(true);
    expect(clears(zones, "explored", [0, degrees(90)])).toBe(true);
    expect(clears(zones, "explored", [degrees(-90), 0])).toBe(true);
    expect(clears(zones, "explored", [0, degrees(115)])).toBe(false);
    expect(polygonsOf(zones, "inferred")).toEqual([]);
    expect(zones.outline).toBeUndefined();
  });

  test("a Point near another clears its own Sight Radius too", () => {
    const [lat, lon] = [-34.6, -58.38];
    const east = (meters: number) => lon + degrees(meters) / Math.cos((lat * Math.PI) / 180);
    const zones = periodFog(
      periodOf([
        [lat, lon],
        [lat, east(30)],
      ]),
      SIZES,
    ).zonesAt(viewAround(lat, lon, 17), 1);

    expect(clears(zones, "explored", [lat, east(120)])).toBe(true);
    expect(clears(zones, "explored", [lat, east(140)])).toBe(false);
  });

  test("a Point a fast Leg arrives at, near another Point, clears its Sight Radius as explored", () => {
    const [lat, lon] = [-34.6, -58.38];
    const east = (meters: number) => lon + degrees(meters) / Math.cos((lat * Math.PI) / 180);
    const zones = periodFog(
      periodOf(
        [
          [lat, lon],
          [lat, east(5000)],
          [lat, east(30)],
        ],
        [{ from: 1, to: 2, kind: "transit" }],
      ),
      SIZES,
    ).zonesAt(viewAround(lat, lon, 17), 2);

    expect(clears(zones, "explored", [lat, east(120)])).toBe(true);
    expect(clears(zones, "transit", [lat, east(120)])).toBe(false);
  });

  test("no zone is narrower on screen than the Minimum Visible Size", () => {
    const zoom = 4;
    const metersPerPixel = (2 * Math.PI * EARTH_RADIUS_METERS) / worldSizePx(zoom);
    const zones = periodFog(periodOf([[0, 0]]), SIZES).zonesAt(viewAround(0, 0, zoom), 0);

    expect(clears(zones, "explored", [0, degrees(4.5 * metersPerPixel)])).toBe(true);
    expect(clears(zones, "explored", [0, degrees(8 * metersPerPixel)])).toBe(false);
  });

  test("each Leg and Inferred Leg clears the Sight Radius along it, as its kind", () => {
    const far = degrees(2000);
    const period = periodOf(
      [
        [0, 0],
        [0, far],
        [far, far],
      ],
      [
        { from: 0, to: 1, kind: "transit" },
        { from: 1, to: 2, kind: "inferred" },
      ],
    );
    const zones = periodFog(period, SIZES).zonesAt(viewAround(far / 2, far / 2, 14), 2);

    expect(clears(zones, "transit", [0, far / 2])).toBe(true);
    expect(clears(zones, "explored", [0, far / 2])).toBe(false);
    expect(clears(zones, "inferred", [far / 2, far])).toBe(true);
    expect(clears(zones, "transit", [far / 2, far])).toBe(false);
    // Around its ends, the Points' circles: explored.
    expect(clears(zones, "explored", [0, far])).toBe(true);
    expect(clears(zones, "transit", [0, far])).toBe(false);
    expect(clears(zones, "inferred", [degrees(50), far])).toBe(false);
    expect(zones.outline).toBeDefined();
  });

  test("tells what the Period has cleared at any moment, the Legs growing towards the next Point", () => {
    const far = degrees(2000);
    const fog = periodFog(
      periodOf(
        [
          [0, 0],
          [0, far],
        ],
        [{ from: 0, to: 1, kind: "explored" }],
      ),
      SIZES,
    );
    const view = viewAround(0, far / 2, 14);

    expect(fog.zonesAt(view, -1).features).toEqual([]);
    const first = fog.zonesAt(view, 0);
    expect(clears(first, "explored", [0, 0])).toBe(true);
    expect(clears(first, "explored", [0, far / 2])).toBe(false);
    const halfway = fog.zonesAt(view, 0.5);
    expect(clears(halfway, "explored", [0, far / 4])).toBe(true);
    expect(clears(halfway, "explored", [0, (3 * far) / 4])).toBe(false);
    const all = fog.zonesAt(view, 1);
    expect(clears(all, "explored", [0, (3 * far) / 4])).toBe(true);
    expect(clears(all, "explored", [0, far])).toBe(true);
    // Going back in time takes back what was cleared.
    expect(clears(fog.zonesAt(view, 0), "explored", [0, far / 2])).toBe(false);
  });

  test("a Leg that skips Points clears whole once its end is reached, not growing", () => {
    const far = degrees(2000);
    const fog = periodFog(
      periodOf(
        [
          [0, 0],
          [far, far / 2],
          [0, far],
        ],
        [
          { from: 0, to: 2, kind: "explored" },
          { from: 1, to: 2, kind: "inferred" },
        ],
      ),
      SIZES,
    );
    const view = viewAround(far / 2, far / 2, 14);

    // On the way to the Point it skips, which nothing else joins its start to, it doesn't grow either.
    expect(clears(fog.zonesAt(view, 0.5), "explored", [0, far / 4])).toBe(false);
    const halfway = fog.zonesAt(view, 1.5);
    expect(clears(halfway, "explored", [0, far / 4])).toBe(false);
    expect(clears(halfway, "inferred", [(3 * far) / 4, (5 * far) / 8])).toBe(true);
    expect(clears(halfway, "inferred", [far / 4, (7 * far) / 8])).toBe(false);
    const reached = fog.zonesAt(view, 2);
    expect(clears(reached, "explored", [0, far / 4])).toBe(true);
    expect(clears(reached, "explored", [0, (3 * far) / 4])).toBe(true);
  });

  test("answers the same zones while what it shows on screen stays as it was, so that the map needn't take them in", () => {
    const far = degrees(2000);
    const fog = periodFog(
      periodOf(
        [
          [0, 0],
          [0, degrees(5)],
          [0, far],
        ],
        [
          { from: 0, to: 1, kind: "explored" },
          { from: 1, to: 2, kind: "explored" },
        ],
      ),
      SIZES,
    );
    const view = viewAround(0, far / 2, 11);

    const first = fog.zonesAt(view, 0);
    // A Point 5 m away, a fraction of a sample at this zoom, clears nothing more on screen.
    expect(fog.zonesAt(view, 1)).toBe(first);
    expect(fog.zonesAt(view, 1.0001)).toBe(first);
    // Going on, it does.
    const halfway = fog.zonesAt(view, 1.5);
    expect(halfway).not.toBe(first);
    expect(clears(halfway, "explored", [0, far / 4])).toBe(true);
    expect(fog.zonesAt(view, 1.5)).toBe(halfway);
    const moved = { ...view, x0: view.x0 + 1e-6, x1: view.x1 + 1e-6 };
    expect(clears(fog.zonesAt(moved, 1.5), "explored", [0, far / 4])).toBe(true);
  });

  // The map follows the Replay's marker, which moves the view at every frame: zones taken in anew each time, the map
  // parses and draws the Fog's tiles over and over.
  describe("while the view pans", () => {
    const meters = 3000;
    /** An explored line 3 km long east of the equator's crossing with the prime meridian, and a view 300 px wide at zoom 14. */
    const line = () =>
      periodFog(
        periodOf(
          [
            [0, 0],
            [0, degrees(meters)],
          ],
          [{ from: 0, to: 1, kind: "explored" }],
        ),
        SIZES,
      );
    const view = (east: number) => viewAround(0, degrees(east), 14, 300, 300);
    /** What 1 px is on the screen at zoom 14, in meters. */
    const metersPerPixel = (Math.PI * 2 * EARTH_RADIUS_METERS) / worldSizePx(14);

    test("answers the same zones while the view is well within what they cover", () => {
      const fog = line();
      const first = fog.zonesAt(view(1500), 1);

      expect(fog.zonesAt(view(1500 + 3 * metersPerPixel), 1)).toBe(first);
      expect(fog.zonesAt(view(1500 + 12 * metersPerPixel), 1)).toBe(first);
      expect(fog.zonesAt(view(1500 - 20 * metersPerPixel), 1)).toBe(first);
    });

    test("answers zones again, for what is in view, once the view nears the edge of what they cover", () => {
      const fog = line();
      const first = fog.zonesAt(view(500), 1);
      // The Point 2.5 km away is out of the zones' reach, and the line is cleared all along.
      expect(clears(first, "explored", [0, degrees(2500)])).toBe(false);

      // The view moves on until its edge is at 2.45 km, 50 m from the Point... and then it is in view.
      const moved = fog.zonesAt(view(2300), 1);

      expect(moved).not.toBe(first);
      expect(clears(moved, "explored", [0, degrees(2500)])).toBe(true);
    });

    test("never leaves a place in view out of the zones it answers", () => {
      const fog = line();
      for (let east = 800; east < 2200; east += 7 * metersPerPixel) {
        const zones = fog.zonesAt(view(east), 1);
        const edge = east + 140 * metersPerPixel;
        expect(clears(zones, "explored", [0, degrees(edge)])).toBe(true);
        expect(clears(zones, "explored", [0, degrees(east - 140 * metersPerPixel)])).toBe(true);
      }
    });
  });

  test("holes stay in the Fog, the rings wound as the server's: outer ones clockwise, holes counter-clockwise", () => {
    const side = degrees(1000);
    const fog = periodFog(loop(), SIZES);
    // The whole loop in view, and one side of it crossing the view from edge to edge.
    for (const view of [viewAround(side / 2, side / 2, 14), viewAround(side / 2, 0, 17)]) {
      const polygons = polygonsOf(fog.zonesAt(view, Infinity), "explored");

      expect(polygons.length).toBeGreaterThan(0);
      for (const [outer = [], ...holes] of polygons) {
        for (const ring of [outer, ...holes]) expect(ring.at(-1)).toEqual(ring[0]);
        expect(signedArea(outer)).toBeLessThan(0);
        for (const hole of holes) expect(signedArea(hole)).toBeGreaterThan(0);
      }
    }
    const whole = fog.zonesAt(viewAround(side / 2, side / 2, 14), Infinity);
    expect(clears(whole, "explored", [side / 2, side / 2])).toBe(false);
    expect(clears(whole, "explored", [side / 2, 0])).toBe(true);
  });

  test("frames everything the Period clears", () => {
    expect(boundsOf(periodOf([]))).toBeNull();
    const [west, south, east, north] = boundsOf(loop()) ?? [];
    expect(west).toBeCloseTo(0, 6);
    expect(south).toBeCloseTo(0, 6);
    expect(east).toBeCloseTo(degrees(1000), 5);
    expect(north).toBeCloseTo(degrees(1000), 5);
  });
});
