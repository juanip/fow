import type { Position } from "geojson";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import type { FogQueryResult } from "../src/server/fog-query.ts";
import { importTimeline, isExplored, queryFog, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway, metersFromSpot, spot } from "./support/spot.ts";
import { storeCircles } from "./support/zones.ts";
import { timelineJson } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

function fogQuery(query: string) {
  return app.inject({ method: "GET", url: `/api/fog?${query}` });
}

describe("Fog Query", () => {
  it("answers for a rectangle reaching the pole, where the map ends", async () => {
    const response = await fogQuery("west=-10&south=80&east=10&north=90&zoom=3");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ type: "FeatureCollection", features: [] });
  });

  it("returns no cleared zones when the History is empty", async () => {
    const response = await fogQuery("west=-58.6&south=-34.8&east=-58.3&north=-34.5&zoom=12");

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/geo\+json/);
    expect(response.json()).toEqual({ type: "FeatureCollection", features: [] });
  });

  it.each([
    ["along an edge", "west=11&south=10&east=12&north=11"],
    ["at a corner", "west=11&south=11&east=12&north=12"],
  ])("returns nothing for a rectangle that touches a zone only %s", async (_case, rectangle) => {
    // Stored directly: no Import produces a zone with edges at exactly known coordinates.
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("INSERT INTO zone VALUES ('explored', ST_Multi(ST_MakeEnvelope(10, 10, 11, 11, 4326)))");
    } finally {
      await client.end();
    }

    // At street level, so that the Minimum Visible Size doesn't grow the zone into the rectangle.
    expect((await fogQuery(`${rectangle}&zoom=18`)).json()).toEqual({ type: "FeatureCollection", features: [] });
  });

  it.each([
    ["a missing zoom", "west=-58.6&south=-34.8&east=-58.3&north=-34.5"],
    ["a non-numeric coordinate", "west=abc&south=-34.8&east=-58.3&north=-34.5&zoom=12"],
    ["a latitude off the globe", "west=-58.6&south=-95&east=-58.3&north=-34.5&zoom=12"],
    ["west past east", "west=-58.3&south=-34.8&east=-58.6&north=-34.5&zoom=12"],
    ["south past north", "west=-58.6&south=-34.5&east=-58.3&north=-34.8&zoom=12"],
  ])("rejects a rectangle with %s", async (_case, query) => {
    const response = await fogQuery(query);

    expect(response.statusCode).toBe(400);
  });
});

const around = (center: { lat: number; lon: number }, degrees: number) => ({
  west: center.lon - degrees,
  south: center.lat - degrees,
  east: center.lon + degrees,
  north: center.lat + degrees,
});

/** Where a position lands on the map, in pixels, as MapLibre lays out the world (512 px wide at zoom 0). */
function onScreen([lon = 0, lat = 0]: Position, zoom: number): { x: number; y: number } {
  const worldSize = 512 * 2 ** zoom;
  const latitude = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * worldSize,
    y: ((1 - Math.log(Math.tan(Math.PI / 4 + latitude / 2)) / Math.PI) / 2) * worldSize,
  };
}

/** How many meters of ground one pixel covers at the spot's latitude. */
const groundMetersPerPixel = (zoom: number) =>
  (2 * Math.PI * 6_378_137 * Math.cos((spot.lat * Math.PI) / 180)) / (512 * 2 ** zoom);

/** The Explored Zone's polygons, each as its rings of positions. */
function exploredPolygons(fog: FogQueryResult): Position[][][] {
  return fog.features
    .filter((feature) => feature.properties.zone === "explored")
    .flatMap((feature) =>
      feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates,
    );
}

/** The width and height, in pixels, that the Explored Zone covers on the map. */
function sizeOnScreen(fog: FogQueryResult, zoom: number): { width: number; height: number } {
  const pixels = exploredPolygons(fog)
    .flat(2)
    .map((position) => onScreen(position, zoom));
  const xs = pixels.map(({ x }) => x);
  const ys = pixels.map(({ y }) => y);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

describe("Minimum Visible Size", () => {
  it.each([2, 6, 11])("grows a Point's Explored Zone to at least 12 px across, and not much more, at zoom %i", async (zoom) => {
    await importTimeline(app, timelineJson([spot]));

    const fog = await queryFog(app, around(spot, 10), zoom);

    expect(exploredPolygons(fog)).toHaveLength(1);
    const { width, height } = sizeOnScreen(fog, zoom);
    for (const size of [width, height]) {
      expect(size).toBeGreaterThanOrEqual(12);
      expect(size).toBeLessThan(13);
    }
  });

  it("grows a zone spanning many latitudes to at least 12 px also where it lies nearest the equator", async () => {
    // Stored directly: a 200 m wide strip along a meridian, from near the equator to Scandinavian latitudes.
    // On the map, the Sight Radius looks smallest where it is nearest the equator, so that is where it grows most.
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query("INSERT INTO zone VALUES ('explored', ST_Multi(ST_MakeEnvelope(9.9991, 0.5, 10.0009, 60, 4326)))");
    } finally {
      await client.end();
    }
    const zoom = 11;

    const fog = await queryFog(app, { west: 9.9, south: 0.9, east: 10.1, north: 1.1 }, zoom);

    expect(sizeOnScreen(fog, zoom).width).toBeGreaterThanOrEqual(12);
  });

  it.each([14, 18])("shows the real shape, the Sight Radius, at zoom %i", async (zoom) => {
    await importTimeline(app, timelineJson([spot]));

    for (const [north, east, direction] of [
      [1, 0, "north"],
      [-1, 0, "south"],
      [0, 1, "east"],
      [0, -1, "west"],
    ] as const) {
      expect(await isExplored(app, ...metersAway(north * 95, east * 95), zoom), `95 m ${direction}`).toBe(true);
      expect(await isExplored(app, ...metersAway(north * 105, east * 105), zoom), `105 m ${direction}`).toBe(false);
    }
  });

  it("grows only around the Explored Zone, also into a rectangle the zone lies outside of", async () => {
    await importTimeline(app, timelineJson([spot]));
    const zoom = 6;
    const pixels = (count: number) => count * groundMetersPerPixel(zoom);

    expect(await isExplored(app, ...metersAway(0, pixels(5)), zoom)).toBe(true);
    expect(await isExplored(app, ...metersAway(pixels(5), 0), zoom)).toBe(true);
    expect(await isExplored(app, ...metersAway(0, pixels(7)), zoom)).toBe(false);
    expect(await isExplored(app, ...metersAway(-pixels(7), 0), zoom)).toBe(false);
  });

  it("doesn't clear the rest of the province at continent scale", async () => {
    const mendoza = { lat: -32.8895, lon: -68.8458, time: "2024-03-08T12:00:00.000-03:00" };
    await importTimeline(app, timelineJson([mendoza]));

    expect(await isExplored(app, mendoza.lat, mendoza.lon, 3)).toBe(true);
    // San Rafael and Malargüe, further south in the same province.
    expect(await isExplored(app, -34.6177, -68.3301, 3)).toBe(false);
    expect(await isExplored(app, -35.4752, -69.5843, 3)).toBe(false);
  });

  it("merges Explored Zones that grow into each other", async () => {
    await storeCircles(databaseUrl, "explored", [[spot.lat, spot.lon], metersAway(0, 3_000)]);

    expect(exploredPolygons(await queryFog(app, around(spot, 1), 18))).toHaveLength(2);
    expect(exploredPolygons(await queryFog(app, around(spot, 1), 6))).toHaveLength(1);
  });
});

describe("Simplification", () => {
  it("drops the detail a zoom level can't show, staying within half a pixel of the real shape", async () => {
    await importTimeline(app, timelineJson([spot]));
    const vertices = async (zoom: number) => {
      const [polygon] = exploredPolygons(await queryFog(app, around(spot, 1), zoom));
      return polygon?.[0] ?? [];
    };

    const atStreetLevel = await vertices(18);
    const zoom = 13;
    const simplified = await vertices(zoom);

    expect(simplified.length).toBeLessThan(atStreetLevel.length);
    // Each edge is a chord of the Sight Radius circle: its midpoint is where it strays furthest inside.
    for (const [index, start] of simplified.slice(0, -1).entries()) {
      const end = simplified[index + 1] ?? start;
      const midpoint = [((start[0] ?? 0) + (end[0] ?? 0)) / 2, ((start[1] ?? 0) + (end[1] ?? 0)) / 2];
      expect(metersFromSpot(midpoint)).toBeGreaterThan(100 - groundMetersPerPixel(zoom) / 2);
    }
  });
});

describe("Merge Distance", () => {
  // At this zoom a Sight Radius circle grows to a spot of the Minimum Visible Size: 12 px across, plus a little.
  const zoom = 9;
  const pixels = (count: number) => count * groundMetersPerPixel(zoom);
  /** The radius a spot grows to, in pixels: half the Minimum Visible Size, and the allowance for simplifying. */
  const spotRadius = 6.45;
  /** The centers of two spots east and west of the spot, with a gap of this many pixels between their edges. */
  const twoSpots = (gap: number): [lat: number, lon: number][] => [
    metersAway(0, -pixels(spotRadius + gap / 2)),
    metersAway(0, pixels(spotRadius + gap / 2)),
  ];

  it("shows two Explored Zones closer on screen than it as one", async () => {
    await storeCircles(databaseUrl, "explored", twoSpots(4));

    expect(exploredPolygons(await queryFog(app, around(spot, 1), zoom))).toHaveLength(1);
    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual(["explored"]);
  });

  it("leaves two Explored Zones farther apart on screen than it as two", async () => {
    await storeCircles(databaseUrl, "explored", twoSpots(16));

    expect(exploredPolygons(await queryFog(app, around(spot, 1), zoom))).toHaveLength(2);
    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual([]);
  });

  it("fills only the gap, not growing the zones' outer edge", async () => {
    await storeCircles(databaseUrl, "explored", twoSpots(4));
    const outerEdge = spotRadius * 2 + 2;

    expect(await zonesAt(app, ...metersAway(0, pixels(outerEdge + 2)), zoom), "beyond the east edge").toEqual([]);
    expect(await zonesAt(app, ...metersAway(0, -pixels(outerEdge + 2)), zoom), "beyond the west edge").toEqual([]);
    expect(await zonesAt(app, ...metersAway(pixels(spotRadius + 2), 0), zoom), "beside the gap").toEqual([]);
  });

  it("merges only zones of the same kind", async () => {
    const [west, east] = twoSpots(4);
    if (!west || !east) throw new Error("two spots");
    await storeCircles(databaseUrl, "explored", [west]);
    await storeCircles(databaseUrl, "transit", [east]);

    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual([]);
    expect(await zonesAt(app, ...west, zoom)).toEqual(["explored"]);
    expect(await zonesAt(app, ...east, zoom)).toEqual(["transit"]);
  });

  it.each(["inferred", "transit"] as const)("merges zones of kind %s among themselves", async (kind) => {
    await storeCircles(databaseUrl, kind, twoSpots(4));

    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual([kind]);
  });

  it("doesn't merge an Inferred Zone with an Explored Zone", async () => {
    const [west, east] = twoSpots(4);
    if (!west || !east) throw new Error("two spots");
    await storeCircles(databaseUrl, "explored", [west]);
    await storeCircles(databaseUrl, "inferred", [east]);

    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual([]);
    expect(await zonesAt(app, ...east, zoom)).toEqual(["inferred"]);
  });

  it("merges a zone just outside the rectangle with one inside it", async () => {
    await storeCircles(databaseUrl, "explored", twoSpots(4));

    // 1 px into the gap from the west spot's edge: the east spot lies farther from it than a zone can grow.
    expect(await zonesAt(app, ...metersAway(0, -pixels(1)), zoom)).toEqual(["explored"]);
  });

  it("doesn't merge zones a few tens of meters apart at street level", async () => {
    // A 30 m gap between the circles.
    await storeCircles(databaseUrl, "explored", [metersAway(0, -115), metersAway(0, 115)]);

    expect(await zonesAt(app, spot.lat, spot.lon, 18)).toEqual([]);
    expect(await zonesAt(app, ...metersAway(0, -115), 18)).toEqual(["explored"]);
  });
});
