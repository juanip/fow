import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import type { FogQueryResult } from "../src/server/fog-query.ts";
import { readHistory } from "../src/server/history.ts";
import { freshDatabase } from "./support/fresh-database.ts";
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

function importFile(contents: string) {
  return app.inject({
    method: "POST",
    url: "/api/imports?source=android-timeline",
    headers: { "content-type": "application/octet-stream" },
    payload: contents,
  });
}

async function isExplored(lat: number, lon: number): Promise<boolean> {
  // A rectangle about 1 m across: the Fog Query returns a zone for it only if the spot is cleared.
  const half = 0.000005;
  const response = await app.inject({
    method: "GET",
    url: "/api/fog",
    query: {
      west: String(Math.max(lon - half, -180)),
      south: String(lat - half),
      east: String(Math.min(lon + half, 180)),
      north: String(lat + half),
      zoom: "18",
    },
  });
  expect(response.statusCode).toBe(200);
  return response.json<FogQueryResult>().features.some((feature) => feature.properties.zone === "explored");
}

// The Obelisco, in Buenos Aires. At its latitude a degree is ~110,925 m north-south and ~91,720 m east-west.
const spot = { lat: -34.6037, lon: -58.3816, time: "2024-05-01T10:05:00.000-03:00" };
const north = (meters: number) => [spot.lat + meters / 110_925, spot.lon] as const;
const south = (meters: number) => north(-meters);
const east = (meters: number) => [spot.lat, spot.lon + meters / 91_720] as const;
const west = (meters: number) => east(-meters);

describe("Import", () => {
  it("clears the Fog within the Sight Radius of each Point", async () => {
    expect(await isExplored(spot.lat, spot.lon)).toBe(false);

    const response = await importFile(timelineJson([spot]));

    expect(response.statusCode).toBe(201);
    expect(await isExplored(spot.lat, spot.lon)).toBe(true);
    for (const direction of [north, south, east, west]) {
      expect(await isExplored(...direction(95)), `95 m ${direction.name}`).toBe(true);
      expect(await isExplored(...direction(105)), `105 m ${direction.name}`).toBe(false);
      expect(await isExplored(...direction(300)), `300 m ${direction.name}`).toBe(false);
    }
  });

  it("clears both sides of the antimeridian, and nothing across the world, for a Point next to it", async () => {
    // Taveuni, Fiji, ~50 m west of the 180th meridian.
    await importFile(timelineJson([{ lat: -16.8, lon: 179.9995, time: "2024-07-02T09:00:00.000+12:00" }]));

    expect(await isExplored(-16.8, 179.9995)).toBe(true);
    expect(await isExplored(-16.8, -179.9998)).toBe(true);
    for (const lon of [-179, -90, 0, 90, 179]) {
      expect(await isExplored(-16.8, lon), `longitude ${String(lon)}`).toBe(false);
    }
  });

  it("summarizes the Points read and the Points stored", async () => {
    const response = await importFile(
      timelineJson(
        [spot, { lat: -34.6083, lon: -58.3712, time: "2024-05-01T10:15:00.000-03:00" }],
        [{ lat: 41.0082, lon: 28.9784, time: "2024-06-10T18:30:00.000+03:00" }],
      ),
    );

    expect(response.json()).toEqual({ read: 3, stored: 3 });
  });

  it("keeps each Point in the History with its Source and its original metadata", async () => {
    await importFile(timelineJson([spot]));

    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      expect(await readHistory(client)).toEqual([
        {
          source: "android-timeline",
          lat: spot.lat,
          lon: spot.lon,
          recordedAt: new Date("2024-05-01T13:05:00Z"),
          accuracyMeters: null,
          metadata: {
            dataType: "timelinePath",
            segment: { startTime: spot.time, endTime: spot.time },
            entry: { point: "-34.6037°, -58.3816°", time: spot.time },
          },
        },
      ]);
    } finally {
      await client.end();
    }
  });

  it.each([
    ["isn't JSON", "a photo of my cat"],
    ["is some other JSON", JSON.stringify({ locations: [] })],
  ])("rejects a file that %s with a clear error, leaving the History untouched", async (_case, contents) => {
    const response = await importFile(contents);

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
