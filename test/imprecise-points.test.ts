import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { readHistory } from "../src/server/history.ts";
import { importTimeline, isExplored, listImports, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway } from "./support/spot.ts";
import { positionSignal, timeline } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** A raw position signal this many meters north and east of the spot, this many minutes after 10:00. */
function position(northMeters: number, eastMeters: number, minutes: number, accuracyMeters?: number) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  const time = new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + minutes * 60_000).toISOString();
  return positionSignal({ lat, lon, time, ...(accuracyMeters === undefined ? {} : { accuracyMeters }) });
}

async function importPositions(...rawSignals: unknown[]) {
  const response = await importTimeline(app, timeline({ rawSignals }));
  expect(response.statusCode).toBe(201);
  return response;
}

describe("Imprecise Points", () => {
  it.each([
    [201, []],
    [2000, []],
    [200, ["explored"]],
    [10, ["explored"]],
  ])("a Point with an accuracy of %i m shows as %j", async (accuracyMeters, zones) => {
    await importPositions(position(0, 0, 0, accuracyMeters));

    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual(zones);
  });

  it("an Imprecise Point between two precise ones forms no Legs: the precise ones are joined to each other", async () => {
    // Two precise Points 3 km apart, and between them in time a cell-tower jump 2 km north.
    await importPositions(position(0, 0, 0, 10), position(2000, 1500, 5, 1500), position(0, 3000, 10, 10));

    for (const along of [500, 1500, 2500]) {
      expect(await zonesAt(app, ...metersAway(0, along)), `${String(along)} m along`).toEqual(["explored"]);
    }
    expect(await isExplored(app, ...metersAway(2000, 1500)), "the jump").toBe(false);
    expect(await isExplored(app, ...metersAway(1000, 750)), "halfway to the jump").toBe(false);
    expect(await isExplored(app, ...metersAway(1000, 2250)), "halfway back from the jump").toBe(false);
  });

  it("remain in the History, with their accuracy and what the Source said about them", async () => {
    const signal = position(0, 0, 0, 1500);
    await importPositions(signal);

    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      expect(await readHistory(client)).toMatchObject([
        { accuracyMeters: 1500, sources: [{ source: "android-timeline", metadata: { dataType: "position", signal } }] },
      ]);
    } finally {
      await client.end();
    }
  });

  it("are counted in the Import's summary, among the Points read", async () => {
    const response = await importPositions(
      position(0, 0, 0, 10),
      position(0, 500, 5, 1500),
      position(0, 1000, 10),
      position(0, 1500, 15, 201),
    );

    expect(response.json()).toMatchObject({ read: 4, new: 4, imprecise: 2 });
    expect(await listImports(app)).toMatchObject([{ read: 4, new: 4, imprecise: 2 }]);
  });

  it("a precise Duplicate Point leaves the accuracy the Point first came with as it was", async () => {
    await importPositions(position(0, 0, 0, 1500));
    await importPositions(position(0, 0, 0, 10));

    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      expect(await readHistory(client)).toMatchObject([{ accuracyMeters: 1500 }]);
    } finally {
      await client.end();
    }
  });

  it.each([
    ["precise, then imprecise", [10, 1500]],
    ["imprecise, then precise", [1500, 10]],
    ["imprecise, then without accuracy", [1500, undefined]],
  ])("a Duplicate Point is precise if any of the times it came was: %s", async (_case, accuracies) => {
    for (const accuracyMeters of accuracies) await importPositions(position(0, 0, 0, accuracyMeters));

    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual(["explored"]);
  });
});
