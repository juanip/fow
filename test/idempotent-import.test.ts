import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { readHistory, type StoredPoint } from "../src/server/history.ts";
import { importTimeline, listImports, queryFog, type ImportReport } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway } from "./support/spot.ts";
import { timelineJson, type PathStep } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** A step this many meters north and east of the spot, this many seconds after 10:00 on the spot's day. */
function step(northMeters: number, eastMeters: number, seconds: number): PathStep {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  const time = new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + seconds * 1000);
  return { lat, lon, time: time.toISOString() };
}

async function history(): Promise<StoredPoint[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await readHistory(client);
  } finally {
    await client.end();
  }
}

async function importReport(contents: string): Promise<ImportReport> {
  const response = await importTimeline(app, contents);
  expect(response.statusCode).toBe(201);
  return response.json<ImportReport>();
}

const around = { west: -58.4, south: -34.62, east: -58.36, north: -34.59 };

describe("Idempotent Import", () => {
  it("changes neither the Points nor the Fog when the same file is imported twice", async () => {
    const file = timelineJson([step(0, 0, 0), step(0, 1500, 300), step(800, 1500, 600)], [step(-500, -500, 3600)]);
    await importReport(file);
    const pointsBefore = await history();
    const fogBefore = await queryFog(app, around, 15);

    const again = await importReport(file);

    expect(again).toMatchObject({ read: 4, new: 0, duplicates: 4 });
    expect(await history()).toEqual(pointsBefore);
    expect(await queryFog(app, around, 15)).toEqual(fogBefore);
  });

  it("adds only the new Points of an export that overlaps an earlier one", async () => {
    await importReport(timelineJson([step(0, 0, 0), step(0, 500, 60), step(0, 1000, 120)]));

    const overlapping = await importReport(
      timelineJson([step(0, 500, 60), step(0, 1000, 120)], [step(0, 1500, 180), step(0, 2000, 240)]),
    );

    expect(overlapping).toMatchObject({ read: 4, new: 2, duplicates: 2 });
    expect((await history()).map((point) => point.recordedAt.getTime())).toEqual(
      [0, 60, 120, 180, 240].map((seconds) => Date.parse(step(0, 0, seconds).time)),
    );
  });

  it("takes a Point within a second and about 20 m of a stored one as a Duplicate Point", async () => {
    await importReport(timelineJson([step(0, 0, 0)]));

    const nearby = await importReport(
      timelineJson(
        [step(15, 0, 1)], // A second later, 15 m away: the same Point.
        [step(0, 0, 3)], // Same place, 3 s later: a new Point.
        [step(0, 35, 0)], // Same time, 35 m away: a new Point.
      ),
    );

    expect(nearby).toMatchObject({ read: 3, new: 2, duplicates: 1 });
    expect(await history()).toHaveLength(3);
  });

  it("stores once a Point that repeats within the same file", async () => {
    const report = await importReport(timelineJson([step(0, 0, 0), step(0, 200, 60)], [step(0, 200, 60)]));

    expect(report).toMatchObject({ read: 3, new: 2, duplicates: 1 });
    expect(await history()).toHaveLength(2);
  });
});

describe("List of Imports", () => {
  it("lists each Import, newest first, with its date, Source and number of new Points", async () => {
    const startedAt = Date.now();
    await importReport(timelineJson([step(0, 0, 0), step(0, 500, 60)]));
    await importReport(timelineJson([step(0, 500, 60), step(0, 1000, 120)]));

    const imports = await listImports(app);

    expect(imports).toMatchObject([
      { source: "android-timeline", read: 2, new: 1, duplicates: 1, invalid: 0 },
      { source: "android-timeline", read: 2, new: 2, duplicates: 0, invalid: 0 },
    ]);
    for (const { importedAt } of imports) {
      expect(Date.parse(importedAt)).toBeGreaterThanOrEqual(startedAt - 1000);
      expect(Date.parse(importedAt)).toBeLessThanOrEqual(Date.now() + 1000);
    }
  });

  it("records nothing for a file that isn't a Timeline.json", async () => {
    await importTimeline(app, "a photo of my cat");

    expect(await listImports(app)).toEqual([]);
  });
});
