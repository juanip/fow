import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { lockExploration } from "../src/server/exploration.ts";
import { importTimeline, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { syntheticAsset } from "./support/fake-immich.ts";
import { importAssets } from "./support/immich.ts";
import {
  ignorePoints,
  pointsChosen,
  previewedZoneAt,
  previewIgnoring,
  sendPreview,
  type IgnoringPreview,
  type PointChoice,
} from "./support/ignored-points.ts";
import { metersAway, metersFromSpot } from "./support/spot.ts";
import { positionSignal, timeline } from "./support/timeline-builder.ts";
import { whileTheOverviewIsBeingRefreshed } from "./support/zones.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** The moment this many minutes after 10:00 (UTC-3) on May 1st, 2024. */
const timeOf = (minutes: number) => new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + minutes * 60_000).toISOString();

/** A raw position signal this many meters north and east of the spot, this many minutes after 10:00 on May 1st. */
function position(northMeters: number, eastMeters: number, minutes: number) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return positionSignal({ lat, lon, time: timeOf(minutes), accuracyMeters: 10 });
}

/** A photo taken this many meters north and east of the spot, this many minutes after 10:00 on May 1st. */
function photo(northMeters: number, eastMeters: number, minutes: number) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return syntheticAsset({ lat, lon, takenAt: timeOf(minutes) });
}

async function importPositions(...rawSignals: unknown[]) {
  const response = await importTimeline(app, timeline({ rawSignals }));
  expect(response.statusCode, response.body).toBe(201);
}

/** A circle of this radius around the place this many meters north and east of the spot, on May 1st. */
function circleAt(northMeters: number, eastMeters: number, radiusMeters: number): PointChoice {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, radiusMeters, days: ["2024-05-01"] };
}

/** The zone the place this many meters north and east of the spot would show, as the preview tells it. */
const previewedAtMeters = (preview: IgnoringPreview, northMeters: number, eastMeters: number) =>
  previewedZoneAt(preview, ...metersAway(northMeters, eastMeters));

/** A zoom level from which the map is seen from far: it shows the overview of the zones. */
const FAR_ZOOM = 10;

/** The zones the place this many meters north and east of the spot shows as. */
const zonesAtMeters = (northMeters: number, eastMeters: number) => zonesAt(app, ...metersAway(northMeters, eastMeters));

// A trip 2 km east, from west of the spot to east of it, with a position gone astray 3 km north in the middle.
const WEST = [0, -1000] as const;
const ASTRAY = [3000, 0] as const;
const EAST = [0, 1000] as const;
const aTripWithAStrayPosition = () =>
  [position(...WEST, 0), position(...ASTRAY, 5), position(...EAST, 10)] as const;

describe("The preview of ignoring Points", () => {
  it("tells where the Fog would return, and the Leg that would join their neighbours", async () => {
    await importPositions(...aTripWithAStrayPosition());

    const preview = await previewIgnoring(app, circleAt(...ASTRAY, 200));

    expect(preview.points).toBe(1);
    expect(preview.changesTheMap).toBe(true);
    expect(previewedAtMeters(preview, ...ASTRAY)).toBeNull();
    expect(previewedAtMeters(preview, 1500, -500), "on the way to it").toBeNull();
    expect(previewedAtMeters(preview, 0, 0), "between its neighbours").toBe("explored");
    expect(previewedAtMeters(preview, ...WEST)).toBe("unchanged");
    // Two Legs of about 3.2 km, 200 m wide, less what their neighbours' Sight Radius keeps cleared.
    expect(preview.fogReturnsSquareMeters).toBeGreaterThan(1.1e6);
    expect(preview.fogReturnsSquareMeters).toBeLessThan(1.3e6);
    expect(preview.legs.features).toHaveLength(1);
    const [leg] = preview.legs.features;
    expect(leg?.properties.zone).toBe("explored");
    const ends = leg?.geometry.type === "LineString" ? leg.geometry.coordinates : [];
    expect(metersFromSpot(ends.at(0) ?? []), "from the west").toBeCloseTo(1000, -1);
    expect(metersFromSpot(ends.at(-1) ?? []), "to the east").toBeCloseTo(1000, -1);
  });

  it("changes nothing", async () => {
    await importPositions(...aTripWithAStrayPosition());

    await previewIgnoring(app, circleAt(...ASTRAY, 200));

    expect(await zonesAtMeters(...ASTRAY)).toEqual(["explored"]);
    expect(await zonesAtMeters(0, 0)).toEqual([]);
    expect(await pointsChosen(app, circleAt(...ASTRAY, 200))).toBe(1);
  });

  it("tells the Fog that would return along Legs through several cells of the grid as one area, measured once", async () => {
    // Out 30 km north and back the same way: about three cells of the grid.
    const NORTH = [30_000, 0] as const;
    await importPositions(position(0, 0, 0), position(...NORTH, 60), position(0, 0, 120));

    const preview = await previewIgnoring(app, circleAt(...NORTH, 200));

    const fog = preview.areas.features.filter((area) => area.properties.zone === null);
    expect(fog).toHaveLength(1);
    const [returning] = fog;
    const polygons = returning?.geometry.type === "MultiPolygon" ? returning.geometry.coordinates : [];
    expect(polygons.map((polygon) => polygon.length), "one polygon, with no hole").toEqual([1]);
    for (let north = 1_000; north <= 30_000; north += 1_000) {
      expect(previewedAtMeters(preview, north, 0), `${String(north)} m north`).toBeNull();
    }
    expect(previewedAtMeters(preview, 0, 0), "where the Points left still clear it").toBe("unchanged");
    // The Legs' 30 km by 200 m, and the stray position's half circle beyond them; their other end stays cleared.
    expect(preview.fogReturnsSquareMeters).toBeGreaterThan(5.95e6);
    expect(preview.fogReturnsSquareMeters).toBeLessThan(6.05e6);
  });

  it("leaves the map seen from far as it was, without waiting for it", async () => {
    await importPositions(...aTripWithAStrayPosition());

    const preview = await whileTheOverviewIsBeingRefreshed(databaseUrl, () =>
      previewIgnoring(app, circleAt(...ASTRAY, 200)),
    );

    expect(previewedAtMeters(preview, ...ASTRAY)).toBeNull();
    expect(await zonesAt(app, ...metersAway(...ASTRAY), FAR_ZOOM)).toEqual(["explored"]);
  });

  it("says what the map shows after ignoring the same Points", async () => {
    // Out 100 km north and back, ten minutes each way: faster than the Exploration Speed, so it is transited.
    const FAR = [100_000, 0] as const;
    await importPositions(position(...WEST, 0), position(...FAR, 10), position(...EAST, 20));
    const spots: (readonly [number, number])[] = [FAR, [50_000, -500], [50_000, 500], [0, 0], WEST, EAST, [0, -1050]];
    const before = await Promise.all(spots.map((spot) => zonesAtMeters(...spot)));

    const preview = await previewIgnoring(app, circleAt(...FAR, 1000));
    await ignorePoints(app, circleAt(...FAR, 1000), preview.points);

    const told = spots.map((spot, index) => {
      const zone = previewedAtMeters(preview, ...spot);
      if (zone === "unchanged") return before[index];
      return zone === null ? [] : [zone];
    });
    expect(await Promise.all(spots.map((spot) => zonesAtMeters(...spot)))).toEqual(told);
    expect(told).toEqual([[], [], [], ["explored"], ["explored"], ["explored"], ["explored"]]);
    expect(before[1], "transited before").toEqual(["transit"]);
  });

  it("tells of the Inferred Leg that would join photos close enough in time", async () => {
    await importAssets(app, [photo(...WEST, 0), photo(...ASTRAY, 1), photo(...EAST, 10)]);

    const preview = await previewIgnoring(app, circleAt(...ASTRAY, 200));

    expect(previewedAtMeters(preview, 0, 0)).toBe("inferred");
    expect(previewedAtMeters(preview, ...ASTRAY)).toBeNull();
    expect(preview.legs.features.map((leg) => leg.properties.zone)).toEqual(["inferred"]);
  });

  it("tells when ignoring them would change nothing on the map", async () => {
    // Three Points in a line, 10 m apart: the Leg joining the outer two clears what the two Legs through the middle
    // one do.
    await importPositions(position(0, -1000, 0), position(0, -990, 1), position(0, -980, 2));

    const preview = await previewIgnoring(app, circleAt(0, -990, 3));

    expect(preview).toMatchObject({ points: 1, changesTheMap: false, fogReturnsSquareMeters: 0, knownPlacesLost: [] });
    expect(preview.areas.features).toEqual([]);
    expect(preview.legs.features.map((leg) => leg.properties.zone), "the Leg joining the outer two").toEqual([
      "explored",
    ]);
  });

  it("holds no Points, and changes nothing, on days without any", async () => {
    await importPositions(...aTripWithAStrayPosition());

    const preview = await previewIgnoring(app, { ...circleAt(...ASTRAY, 200), days: ["2024-05-02"] });

    expect(preview).toMatchObject({ points: 0, changesTheMap: false });
  });

  it("takes in the Points across the antimeridian", async () => {
    // 111 m apart, on either side of the antimeridian, and a Point 2 km west.
    const at = (lat: number, lon: number, minutes: number) => positionSignal({ lat, lon, time: timeOf(minutes) });
    await importPositions(at(-16, 179.9995, 0), at(-16, -179.9995, 5), at(-16, 179.98, 10));

    const preview = await previewIgnoring(app, { lat: -16, lon: 180, radiusMeters: 100, days: ["2024-05-01"] });

    expect(preview.points).toBe(2);
    expect(previewedZoneAt(preview, -16, 179.9995)).toBeNull();
    expect(previewedZoneAt(preview, -16, -179.9995)).toBeNull();
    expect(previewedZoneAt(preview, -16, 179.98)).toBe("unchanged");
  });
});

describe("A request for a preview", () => {
  it("is cancelled once its client has gone, so that it doesn't hold up what comes next", async () => {
    await importPositions(...aTripWithAStrayPosition());
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    // An Import, say, holds the map until the test lets it go: the preview waits for it.
    const importing = new pg.Client({ connectionString: databaseUrl });
    await importing.connect();
    try {
      await importing.query("BEGIN");
      await lockExploration(importing);
      const waiting = async () => {
        const { rows } = await importing.query<{ waiting: number }>(
          `SELECT count(*)::int AS waiting FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database
                                                                         WHERE datname = current_database())`,
        );
        return rows[0]?.waiting;
      };
      const ask = (signal?: AbortSignal) =>
        fetch(`${address}/api/ignored-points/preview`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...circleAt(...ASTRAY, 200), lang: "en" }),
          signal,
        });
      const client = new AbortController();
      const answer = ask(client.signal).catch(() => "gone");
      // Enough others waiting behind it to take every connection the app keeps to the database.
      const others = Array.from({ length: 9 }, () => ask());
      await expect.poll(waiting, { timeout: 5_000 }).toBe(10);

      client.abort();

      expect(await answer).toBe("gone");
      await expect.poll(waiting, { timeout: 5_000 }).toBe(9);
      await importing.query("ROLLBACK");
      expect((await Promise.all(others)).map((response) => response.status)).toEqual(Array(9).fill(200));
    } finally {
      await importing.end();
    }
    expect(await zonesAtMeters(...ASTRAY)).toEqual(["explored"]);
    expect((await previewIgnoring(app, circleAt(...ASTRAY, 200))).points).toBe(1);
  });

  it.each([
    ["no language", { lang: undefined }],
    ["a language the app doesn't name places in", { lang: "xx" }],
    ["no days", { days: [] }],
    ["a day the calendar doesn't have", { days: ["2024-02-30"] }],
    ["no radius", { radiusMeters: 0 }],
    ["a radius beyond a region", { radiusMeters: 1_000_000 }],
    ["a latitude off the globe", { lat: 91 }],
  ])("is refused for %s", async (_case, wrong) => {
    await importPositions(...aTripWithAStrayPosition());

    const response = await sendPreview(app, { ...circleAt(...ASTRAY, 200), ...wrong });

    expect(response.statusCode).toBe(400);
  });
});
