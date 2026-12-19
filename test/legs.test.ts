import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, isExplored, queryFog, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { greatCircleArc } from "./support/great-circle.ts";
import { metersAway, spot } from "./support/spot.ts";
import { timelineJson, type PathStep } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

const at = ([lat, lon]: [number, number], time: string): PathStep => ({ lat, lon, time });

describe("Legs", () => {
  it("clear the whole path between two Points 3 km apart, as wide as the Sight Radius", async () => {
    await importTimeline(
      app,
      timelineJson([
        at(metersAway(0, 0), "2024-05-01T10:00:00.000-03:00"),
        at(metersAway(0, 3000), "2024-05-01T10:05:00.000-03:00"),
      ]),
    );

    for (const along of [500, 1000, 1500, 2000, 2500]) {
      expect(await isExplored(app, ...metersAway(0, along)), `${String(along)} m along`).toBe(true);
    }
    for (const side of [95, -95]) {
      expect(await isExplored(app, ...metersAway(side, 1500)), `${String(side)} m off the middle`).toBe(true);
    }
    for (const side of [105, -105, 300, -300]) {
      expect(await isExplored(app, ...metersAway(side, 1500)), `${String(side)} m off the middle`).toBe(false);
    }
    // Past the ends, only the Sight Radius around each Point.
    expect(await isExplored(app, ...metersAway(0, -105))).toBe(false);
    expect(await isExplored(app, ...metersAway(0, 3105))).toBe(false);
  });

  it("join Points however much time passed between them, even across paths", async () => {
    await importTimeline(
      app,
      timelineJson(
        [at(metersAway(0, 0), "2023-01-10T08:00:00.000-03:00")],
        [at(metersAway(0, 3000), "2024-11-20T19:30:00.000-03:00")],
      ),
    );

    expect(await isExplored(app, ...metersAway(0, 1500))).toBe(true);
  });

  it("join the Points in the order they were recorded, not the order of the file", async () => {
    await importTimeline(
      app,
      timelineJson([
        at(metersAway(0, 0), "2024-05-01T10:00:00.000-03:00"),
        at(metersAway(0, 3000), "2024-05-01T10:20:00.000-03:00"),
        at(metersAway(3000, 0), "2024-05-01T10:10:00.000-03:00"),
      ]),
    );

    // First north, then diagonally south-east; never straight east.
    expect(await isExplored(app, ...metersAway(1500, 0))).toBe(true);
    expect(await isExplored(app, ...metersAway(1500, 1500))).toBe(true);
    expect(await isExplored(app, ...metersAway(0, 1500))).toBe(false);
  });

  // Both are flown in 10 hours, over 800 km/h: what they clear is Transit Zone. Each Leg is over a thousand pieces to
  // buffer, and the arc is checked at dozens of spots: slow on a busy machine.
  it.each([
    // Both at 45°N: the arc bends north, crossing the Greenwich meridian at about 63.4°N.
    ["from off Nova Scotia to Kazakhstan", { lat: 45, lon: -60 }, { lat: 45, lon: 60 }, { lat: 45, lon: 0 }],
    // Across the antimeridian, bending north over the Pacific: a flat-map line would go the long way, over Africa.
    ["from Japan to California", { lat: 35, lon: 140 }, { lat: 34, lon: -120 }, { lat: 34.5, lon: 10 }],
  ] as const)(
    "follow the great-circle arc %s, as wide as the Sight Radius all along",
    async (_case, from, to, offTheArc) => {
      await importTimeline(
        app,
        timelineJson([
          { ...from, time: "2024-05-01T10:00:00.000Z" },
          { ...to, time: "2024-05-01T20:00:00.000Z" },
        ]),
      );
      const arc = greatCircleArc(from, to);

      for (const fraction of [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9]) {
        expect(await zonesAt(app, ...arc.at(fraction)), `on the arc at ${String(fraction)}`).toEqual(["transit"]);
        for (const [side, zones] of [[95, ["transit"]], [-95, ["transit"]], [105, []], [-105, []]] as const) {
          const message = `${String(side)} m across at ${String(fraction)}`;
          expect(await zonesAt(app, ...arc.across(fraction, side)), message).toEqual(zones);
        }
      }
      expect(await zonesAt(app, offTheArc.lat, offTheArc.lon)).toEqual([]);
    },
    20_000,
  );

  it("leave no Leg between Points at opposite ends of the globe, where no one shortest line joins them", async () => {
    // In Santa Fe, Argentina, and its antipode in eastern China; the third Point is ~3 km east of the antipode.
    const ends = [
      { lat: -30, lon: -60 },
      { lat: 30, lon: 120 },
    ];
    const response = await importTimeline(
      app,
      timelineJson([
        { lat: -30, lon: -60, time: "2024-05-01T10:00:00.000-03:00" },
        { lat: 30, lon: 120, time: "2024-05-03T10:05:00.000+08:00" },
        { lat: 30, lon: 120.0311, time: "2024-05-03T10:10:00.000+08:00" },
      ]),
    );

    expect(response.statusCode).toBe(201);
    const world = await queryFog(app, { west: -180, south: -85, east: 180, north: 85 }, 18);
    const vertices = world.features.flatMap(({ geometry }) =>
      geometry.type === "Polygon" ? geometry.coordinates.flat() : geometry.coordinates.flat(2),
    );
    for (const [lon = Number.NaN, lat = Number.NaN] of vertices) {
      const nearAnEnd = ends.some((end) => Math.abs(lat - end.lat) < 0.01 && Math.abs(lon - end.lon) < 0.04);
      expect(nearAnEnd, `cleared at ${String(lat)}, ${String(lon)}`).toBe(true);
    }
    expect(await isExplored(app, -30, -60)).toBe(true);
    expect(await isExplored(app, 30, 120)).toBe(true);
    // The Legs after it are joined again.
    expect(await isExplored(app, 30, 120.0155)).toBe(true);
  });

  it("cross the antimeridian the short way, clearing nothing across the world", async () => {
    // Off Taveuni, Fiji: ~1 km on each side of the 180th meridian.
    await importTimeline(
      app,
      timelineJson([
        { lat: -16.8, lon: 179.99, time: "2024-07-02T09:00:00.000+12:00" },
        { lat: -16.8, lon: -179.99, time: "2024-07-02T09:10:00.000+12:00" },
      ]),
    );

    expect(await isExplored(app, -16.8, 179.995)).toBe(true);
    expect(await isExplored(app, -16.8, -179.995)).toBe(true);
    for (const lon of [-179, -90, 0, 90, 179]) {
      expect(await isExplored(app, -16.8, lon), `longitude ${String(lon)}`).toBe(false);
    }
  });

  it("leave the Sight Radius around a Point recorded twice in the same place", async () => {
    await importTimeline(app, timelineJson([spot, { ...spot, time: "2024-05-01T10:30:00.000-03:00" }]));

    expect(await isExplored(app, ...metersAway(95, 0))).toBe(true);
    expect(await isExplored(app, ...metersAway(105, 0))).toBe(false);
  });
});
