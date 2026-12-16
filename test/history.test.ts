import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToHistory, readHistory } from "../src/server/history.ts";
import { migrate } from "../src/server/migrate.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import type { SourcePoint } from "../src/server/sources/source-reader.ts";
import { withinTransaction } from "../src/server/transaction.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway, spot } from "./support/spot.ts";

let pool: pg.Pool;
let client: pg.PoolClient;

beforeEach(async () => {
  pool = new pg.Pool({ connectionString: await freshDatabase() });
  await migrate(pool);
  client = await pool.connect();
});

afterEach(async () => {
  client.release();
  await pool.end();
});

async function* pointsOf(...points: SourcePoint[]): AsyncIterable<SourcePoint> {
  for (const point of points) yield await Promise.resolve(point);
}

const recordedAt = new Date("2024-05-01T13:05:00Z");

describe("History", () => {
  it("keeps a Duplicate Point once, remembering every Source with what each one said about it", async () => {
    const fromTimeline: SourcePoint = {
      lat: spot.lat,
      lon: spot.lon,
      recordedAt,
      accuracyMeters: null,
      metadata: { dataType: "timelinePath", entry: { from: "timeline" } },
    };
    const [lat, lon] = metersAway(8, 0);
    const fromElsewhere: SourcePoint = {
      lat,
      lon,
      recordedAt: new Date(recordedAt.getTime() + 500),
      accuracyMeters: 12,
      metadata: { dataType: "location", entry: { from: "elsewhere" } },
    };

    const first = await withinTransaction(client, () => addToHistory(client, DEFAULT_SETTINGS, "android-timeline", pointsOf(fromTimeline)));
    const second = await withinTransaction(client, () => addToHistory(client, DEFAULT_SETTINGS, "another-source", pointsOf(fromElsewhere)));
    // The same Source again adds nothing to the Point.
    await withinTransaction(client, () => addToHistory(client, DEFAULT_SETTINGS, "another-source", pointsOf(fromElsewhere)));

    expect(first).toEqual({ read: 1, new: 1, duplicates: 0, imprecise: 0, invalid: 0 });
    expect(second).toEqual({ read: 1, new: 0, duplicates: 1, imprecise: 0, invalid: 0 });
    expect(await readHistory(client)).toEqual([
      {
        lat: spot.lat,
        lon: spot.lon,
        recordedAt,
        accuracyMeters: null,
        sources: [
          { source: "android-timeline", metadata: fromTimeline.metadata },
          { source: "another-source", metadata: fromElsewhere.metadata },
        ],
      },
    ]);
  });

  it("keeps a Source on the Point it went to, even when a nearer Point is added later", async () => {
    const point = (northMeters: number, offsetMs: number, from: string): SourcePoint => {
      const [lat, lon] = metersAway(northMeters, 0);
      return {
        lat,
        lon,
        recordedAt: new Date(recordedAt.getTime() + offsetMs),
        accuracyMeters: null,
        metadata: { dataType: "test", entry: { from } },
      };
    };
    const add = (source: string, sourcePoint: SourcePoint) =>
      withinTransaction(client, () => addToHistory(client, DEFAULT_SETTINGS, source, pointsOf(sourcePoint)));

    await add("first-source", point(0, 0, "first"));
    // 15 m from the first Point: a Duplicate Point of it.
    await add("second-source", point(15, 0, "second"));
    // 25 m from the first Point, so a Point of its own, but only 10 m from what the second Source said.
    await add("third-source", point(25, 0, "third"));
    await add("second-source", point(15, 0, "second"));

    const sourcesOfEachPoint = (await readHistory(client)).map((stored) => stored.sources.map((s) => s.source));
    expect(sourcesOfEachPoint).toEqual([["first-source", "second-source"], ["third-source"]]);
  });
});
