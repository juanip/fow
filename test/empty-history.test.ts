import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { historyIsEmpty, importTimeline, listImports } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** Imports a `Timeline.json`, which the API must accept. */
async function imported(contents: string): Promise<void> {
  const response = await importTimeline(app, contents);
  expect(response.statusCode).toBe(201);
}

/** Forgets every Import recorded, as for Points imported before Imports were recorded: the Points stay. */
async function forgetImports(): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("DELETE FROM import");
  } finally {
    await client.end();
  }
}

describe("an empty History", () => {
  it("is one with no Points and no Imports", async () => {
    expect(await historyIsEmpty(app)).toBe(true);
  });

  it("is one whose Imports found only Invalid Entries", async () => {
    await imported(timeline({ rawSignals: [{ position: "broken" }] }));

    expect(await listImports(app)).toHaveLength(1);
    expect(await historyIsEmpty(app)).toBe(true);
  });

  it("is not one with Points", async () => {
    await imported(timelineJson([spot]));

    expect(await historyIsEmpty(app)).toBe(false);
  });

  it("is not one with Points that no recorded Import brought", async () => {
    await imported(timelineJson([spot]));
    await forgetImports();

    expect(await listImports(app)).toEqual([]);
    expect(await historyIsEmpty(app)).toBe(false);
  });

  it("is not one with Points that no recorded Import brought, though the same file is imported again", async () => {
    const file = timelineJson([spot]);
    await imported(file);
    await forgetImports();

    await imported(file);

    expect(await listImports(app)).toMatchObject([{ new: 0, duplicates: 1 }]);
    expect(await historyIsEmpty(app)).toBe(false);
  });

  it("is not one with only Imprecise Points, though they make no Journal Entries", async () => {
    await imported(timeline({ rawSignals: [positionSignal({ ...spot, accuracyMeters: 5000 })] }));

    expect(await historyIsEmpty(app)).toBe(false);
  });
});
