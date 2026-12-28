import { rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../src/server/app.ts";
import { NotATimelineError, trimTimeline } from "../src/shared/timeline-trim.ts";
import { importTimeline, type ImportReport } from "./support/api.ts";
import { withClient } from "./support/database.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory } from "./support/geonames.ts";
import { metersAway } from "./support/spot.ts";
import { latLng, pathSegment, positionSignal, timeline, visitSegment, type PathStep } from "./support/timeline-builder.ts";

let geoNames: URL;
const apps: App[] = [];

beforeEach(async () => {
  geoNames = await geoNamesDirectory();
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await rm(geoNames, { recursive: true, force: true });
});

/** Fourteen hours ahead of UTC, at the spot. */
const ardencia = place(1, "Ardencia", 0, 0, { timeZone: "Pacific/Kiritimati" });
/** Eleven hours behind UTC, 500 km east of the spot. */
const belvane = place(2, "Belvane", 0, 500_000, { timeZone: "Pacific/Pago_Pago" });

/** A History of its own, empty, with a Gazetteer of Ardencia and Belvane, each in its own time zone. */
async function emptyHistory(): Promise<{ app: App; databaseUrl: string }> {
  const databaseUrl = await freshDatabase();
  const app = await startWithGazetteer(databaseUrl, geoNames, [ardencia, belvane]);
  apps.push(app);
  return { app, databaseUrl };
}

/** The contents of a file, arriving in chunks of this many bytes. */
function inChunks(contents: string, size: number): AsyncIterable<Uint8Array> {
  const bytes = new TextEncoder().encode(contents);
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.slice(at, at + size));
  return Readable.from(chunks);
}

/** The file trimmed to the range, read in chunks of this many bytes. */
async function trimmed(contents: string, range: { from: string; to: string }, chunkSize = 4_096): Promise<string> {
  const parts: BlobPart[] = [];
  for await (const part of trimTimeline(inChunks(contents, chunkSize), range)) parts.push(part);
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

/** Imports the file into the History, expecting it to be done; limited to the range, if one is given. */
async function imported(app: App, contents: string, range?: { from: string; to: string }): Promise<ImportReport> {
  const response = await importTimeline(app, contents, range);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<ImportReport>();
}

/** What an Import tells, without what tells one Import from another. */
function summary({ id: _id, importedAt: _importedAt, ...told }: ImportReport) {
  return told;
}

/** Every Point of the History: where, when, how accurate, and what each Source said of it. */
async function points(databaseUrl: string): Promise<unknown[]> {
  const { rows } = await withClient(databaseUrl, (client) =>
    client.query<Record<string, unknown>>(
      `SELECT ST_AsText(point.geom) AS geom, point.recorded_at, point.accuracy_m, point.best_accuracy_m,
              point.continuous, point.ignored, source.name AS source, point_source.metadata::text AS metadata
         FROM point
         JOIN point_source ON point_source.point_id = point.id
         JOIN source ON source.id = point_source.source_id
        ORDER BY point.recorded_at, source.name, point_source.metadata::text`,
    ),
  );
  return rows;
}

/** A Point the `n`th spot this many meters east of the spot, at that time, as the file writes it. */
const step = (n: number, time: string, eastMeters = 0): PathStep => {
  const [lat, lon] = metersAway(n * 2_000, eastMeters + n * n * 2_000);
  return { lat, lon, time };
};

const NEAR_BELVANE = 500_000;

/**
 * A file with entries of every kind around May 1st, 2024, at its edges in the time zones furthest apart, written in
 * the offsets furthest apart too, and far from it.
 */
function aroundMayFirst(): string {
  const broken = (time?: string) => ({ point: "nowhere", ...(time === undefined ? {} : { time }) });
  const [visitLat, visitLon] = metersAway(10_000, 0);
  return JSON.stringify(
    JSON.parse(
      timeline({
        semanticSegments: [
          // Far before: a whole day and a visit.
          pathSegment([step(0, "2024-03-10T12:00:00.000Z"), step(1, "2024-03-10T13:00:00.000Z")]),
          visitSegment({ lat: visitLat, lon: visitLon, startTime: "2024-03-11T08:00:00Z", endTime: "2024-03-11T18:00:00Z" }),
          // Near Ardencia (+14): April 29th or 30th as written, but May 1st there, or just before.
          pathSegment([
            step(2, "2024-04-29T22:30:00.000-12:00"), // Apr 30th 10:30 UTC: May 1st, 00:30, in Ardencia.
            step(3, "2024-04-29T21:30:00.000-12:00"), // Apr 30th 09:30 UTC: April 30th, 23:30, in Ardencia.
            step(4, "2024-04-30T10:30:00.000Z"),
          ]),
          // Near Belvane (-11): May 3rd as written, but May 1st there, or just after.
          pathSegment([
            step(5, "2024-05-03T00:30:00.000+14:00", NEAR_BELVANE), // May 2nd 10:30 UTC: May 1st, 23:30, in Belvane.
            step(6, "2024-05-03T01:30:00.000+14:00", NEAR_BELVANE), // May 2nd 11:30 UTC: May 2nd, 00:30, in Belvane.
          ]),
          // A visit crossing the first edge, and one lasting through the whole range.
          visitSegment({
            lat: visitLat,
            lon: visitLon,
            startTime: "2024-04-28T20:00:00.000-03:00",
            endTime: "2024-04-30T18:00:00.000-03:00", // May 1st, 11:00, in Ardencia.
          }),
          visitSegment({
            lat: visitLat,
            lon: visitLon + 0.1,
            startTime: "2024-04-20T08:00:00.000Z",
            endTime: "2024-05-20T08:00:00.000Z",
          }),
          // A path with no time within the range but across it.
          pathSegment([step(7, "2024-04-25T12:00:00.000Z"), step(8, "2024-05-06T12:00:00.000Z")]),
          // Invalid Entries: some with a day as written within the range, at any offset, some outside, some with none.
          {
            startTime: "2024-05-01T10:00:00.000Z",
            endTime: "2024-05-01T11:00:00.000Z",
            timelinePath: [
              { point: latLng(...metersAway(30_000, 0)), time: "2024-04-30T12:00:00.000Z" },
              broken("2024-05-01T00:30:00.000+14:00"),
              broken("2024-05-01T23:30:00.000-12:00"),
              broken("2024-04-30T23:30:00.000-05:00"),
              broken(),
              broken("some day"),
            ],
          },
          { startTime: "2024-05-01T23:00:00.000-12:00", endTime: "2024-05-02T01:00:00.000-12:00", visit: {} },
          { startTime: "2024-06-03T10:00:00.000Z", endTime: "2024-06-03T11:00:00.000Z", visit: {} },
          // Written on the range's days with offsets no time zone has: two days before it, and two after, in UTC.
          { startTime: "2024-05-01 00:00 GMT+48", endTime: "2024-05-01 00:00 GMT+48", visit: {} },
          { startTime: "2024-05-01 23:00 GMT-48", endTime: "2024-05-01 23:00 GMT-48", visit: {} },
          { startTime: "2024-05-01T10:00:00.000Z", somethingNew: {} },
          { startTime: "2024-05-01T10:00:00.000Z", endTime: "2024-05-01T11:00:00.000Z", activity: {} },
          42,
          // Far after, with a name that isn't ASCII.
          {
            ...visitSegment({ lat: visitLat, lon: visitLon, startTime: "2024-07-01T08:00:00Z", endTime: "2024-07-01T09:00:00Z" }),
            note: "Café — ñandú 🦤",
          },
        ],
        rawSignals: [
          positionSignal({ ...step(9, "2024-05-01T12:00:00.000+14:00"), accuracyMeters: 12 }),
          positionSignal({ ...step(10, "2024-05-01T12:00:00.000-12:00", NEAR_BELVANE), accuracyMeters: 4_000 }),
          positionSignal({ ...step(11, "2024-02-01T12:00:00.000Z") }),
          { position: { LatLng: "nowhere", timestamp: "2024-05-01T08:00:00.000Z" } },
          { position: { LatLng: "nowhere", timestamp: "2024-08-01T08:00:00.000Z" } },
          { wifiScan: { deliveryTime: "2024-05-01T08:00:00.000Z" } },
          { somethingNew: true },
          "not a signal",
        ],
      }),
    ),
    null,
    // Written as a person would, so that elements are kept as written, not as they are parsed.
    2,
  ).replace('"probability": 0.9', '"probability"  :  0.90');
}

const MAY_FIRST = { from: "2024-05-01", to: "2024-05-01" };

describe("trimming a Timeline.json to an Import Range before uploading it", () => {
  describe("into a History of its own, beside the whole file's", () => {
    let one: { app: App; databaseUrl: string };
    let other: { app: App; databaseUrl: string };

    beforeEach(async () => {
      one = await emptyHistory();
      other = await emptyHistory();
    });

    it("imports the same summary and Points as the whole file with that range", async () => {
      const whole = aroundMayFirst();

      const fromWhole = await imported(one.app, whole, MAY_FIRST);
      const fromTrimmed = await imported(other.app, await trimmed(whole, MAY_FIRST), MAY_FIRST);

      expect(summary(fromTrimmed)).toEqual(summary(fromWhole));
      expect(fromWhole).toMatchObject({ read: 7, invalid: 7 });
      expect(await points(other.databaseUrl)).toEqual(await points(one.databaseUrl));
    });
  });

  it.each([1, 7])("trims the same however the file arrives split, in chunks of %i bytes", async (chunkSize) => {
    const whole = aroundMayFirst();

    expect(await trimmed(whole, MAY_FIRST, chunkSize)).toBe(await trimmed(whole, MAY_FIRST));
  });

  it("leaves out what is far from the range, keeping what is a day before and after it", async () => {
    const contents = timeline({
      semanticSegments: [
        pathSegment([step(0, "2024-01-15T12:00:00.000Z")]),
        pathSegment([step(1, "2024-04-29T23:59:00.000Z")]),
        pathSegment([step(2, "2024-04-30T00:00:00.000Z")]),
        pathSegment([step(3, "2024-05-02T23:59:00.000Z")]),
        pathSegment([step(4, "2024-05-03T00:00:00.000Z")]),
      ],
      rawSignals: [positionSignal(step(5, "2024-05-01T12:00:00.000Z")), positionSignal(step(6, "2024-09-01T12:00:00Z"))],
    });
    const { app } = await emptyHistory();

    // Imported whole, the trimmed file brings only what it kept.
    expect(await imported(app, await trimmed(contents, MAY_FIRST))).toMatchObject({ read: 3 });
  });

  it("keeps only the arrays it reads, and is still a Timeline.json when nothing is near the range", async () => {
    const contents = timeline({ semanticSegments: [pathSegment([step(0, "2024-01-15T12:00:00.000Z")])] });

    const trimmedContents = await trimmed(contents, MAY_FIRST);

    expect(JSON.parse(trimmedContents)).toEqual({ semanticSegments: [], rawSignals: [] });
    const { app } = await emptyHistory();
    expect(await imported(app, trimmedContents, MAY_FIRST)).toMatchObject({ read: 0, invalid: 0 });
  });

  it.each([
    ["that isn't JSON", "Timeline, as text"],
    ["of another kind", JSON.stringify({ locations: [] })],
    ["whose semanticSegments aren't a list", JSON.stringify({ semanticSegments: {} })],
    ["that ends too soon", timeline({ semanticSegments: [pathSegment([step(0, "2024-05-01T12:00:00Z")])] }).slice(0, -3)],
    ["that is empty", ""],
  ])("refuses a file %s, as the server does", async (_case, contents) => {
    await expect(trimmed(contents, MAY_FIRST, 5)).rejects.toThrow(NotATimelineError);
    const { app } = await emptyHistory();
    expect((await importTimeline(app, contents, MAY_FIRST)).statusCode).toBe(400);
  });
});
