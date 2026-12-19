import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { readHistory } from "../src/server/history.ts";
import { importTimeline, isExplored } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway, spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson, visitSegment } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

const north = (meters: number) => metersAway(meters, 0);
const south = (meters: number) => metersAway(-meters, 0);
const east = (meters: number) => metersAway(0, meters);
const west = (meters: number) => metersAway(0, -meters);

describe("Import", () => {
  it("clears the Fog within the Sight Radius of each Point", async () => {
    expect(await isExplored(app, spot.lat, spot.lon)).toBe(false);

    const response = await importTimeline(app, timelineJson([spot]));

    expect(response.statusCode).toBe(201);
    expect(await isExplored(app, spot.lat, spot.lon)).toBe(true);
    for (const direction of [north, south, east, west]) {
      expect(await isExplored(app, ...direction(95)), `95 m ${direction.name}`).toBe(true);
      expect(await isExplored(app, ...direction(105)), `105 m ${direction.name}`).toBe(false);
      expect(await isExplored(app, ...direction(300)), `300 m ${direction.name}`).toBe(false);
    }
  });

  it("clears both sides of the antimeridian, and nothing across the world, for a Point next to it", async () => {
    // Taveuni, Fiji, ~50 m west of the 180th meridian.
    await importTimeline(app, timelineJson([{ lat: -16.8, lon: 179.9995, time: "2024-07-02T09:00:00.000+12:00" }]));

    expect(await isExplored(app, -16.8, 179.9995)).toBe(true);
    expect(await isExplored(app, -16.8, -179.9998)).toBe(true);
    for (const lon of [-179, -90, 0, 90, 179]) {
      expect(await isExplored(app, -16.8, lon), `longitude ${String(lon)}`).toBe(false);
    }
  });

  // The Leg from Buenos Aires to Istanbul is over a thousand pieces to buffer: slow on a busy machine.
  it("summarizes the Points read, the new ones and the duplicates", async () => {
    const response = await importTimeline(
      app,
      timelineJson(
        [spot, { lat: -34.6083, lon: -58.3712, time: "2024-05-01T10:15:00.000-03:00" }],
        [{ lat: 41.0082, lon: 28.9784, time: "2024-06-10T18:30:00.000+03:00" }],
      ),
    );

    expect(response.json()).toMatchObject({ source: "android-timeline", read: 3, new: 3, duplicates: 0, invalid: 0 });
  }, 20_000);

  it("clears the Fog around visits and raw position signals", async () => {
    const [stayLat, stayLon] = north(2000);
    const [fixLat, fixLon] = east(2000);

    await importTimeline(
      app,
      timeline({
        semanticSegments: [
          visitSegment({ lat: stayLat, lon: stayLon, startTime: spot.time, endTime: "2024-05-01T11:00:00.000-03:00" }),
        ],
        rawSignals: [positionSignal({ lat: fixLat, lon: fixLon, time: "2024-05-01T12:00:00.000-03:00", accuracyMeters: 10 })],
      }),
    );

    expect(await isExplored(app, stayLat, stayLon)).toBe(true);
    expect(await isExplored(app, fixLat, fixLon)).toBe(true);
  });

  it("skips the entries it doesn't understand and reports them in the summary", async () => {
    const file = timeline({
      semanticSegments: [{ startTime: spot.time, timelinePath: [{ point: "nowhere", time: spot.time }, { time: spot.time }] }],
      rawSignals: [positionSignal(spot), { position: "broken" }],
    });

    const response = await importTimeline(app, file);

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ read: 1, new: 1, duplicates: 0, invalid: 3 });
    expect(await isExplored(app, spot.lat, spot.lon)).toBe(true);
  });

  it("keeps each Point in the History with its Source and its original metadata", async () => {
    await importTimeline(app, timelineJson([spot]));

    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      expect(await readHistory(client)).toEqual([
        {
          lat: spot.lat,
          lon: spot.lon,
          recordedAt: new Date("2024-05-01T13:05:00Z"),
          accuracyMeters: null,
          sources: [
            {
              source: "android-timeline",
              metadata: {
                dataType: "timelinePath",
                segment: { startTime: spot.time, endTime: spot.time },
                entry: { point: "-34.6037°, -58.3816°", time: spot.time },
              },
            },
          ],
        },
      ]);
    } finally {
      await client.end();
    }
  });

  it.each([
    ["isn't JSON", "a photo of my cat"],
    ["is some other JSON", JSON.stringify({ locations: [] })],
    ["is cut short", timelineJson([spot]).slice(0, -30)],
    ["has Points but no semanticSegments", JSON.stringify({ rawSignals: [positionSignal(spot)] })],
  ])("rejects a file that %s with a clear error, leaving the History untouched", async (_case, contents) => {
    const response = await importTimeline(app, contents);

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toMatch(/not a Timeline\.json/);
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      expect(await readHistory(client)).toEqual([]);
    } finally {
      await client.end();
    }
  });
});
