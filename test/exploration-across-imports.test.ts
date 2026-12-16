import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, isExplored, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway } from "./support/spot.ts";
import { positionSignal, timeline } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

/** A raw position signal this many meters north and east of the spot, this many minutes after 10:00. */
function position(northMeters: number, eastMeters: number, minutes: number, accuracyMeters = 10) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  const time = new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + minutes * 60_000).toISOString();
  return positionSignal({ lat, lon, time, accuracyMeters });
}

async function importPositions(...rawSignals: unknown[]) {
  const response = await importTimeline(app, timeline({ rawSignals }));
  expect(response.statusCode).toBe(201);
}

describe("Exploration across Imports", () => {
  it("joins the first Point of an Import to the last one already in the History", async () => {
    await importPositions(position(0, 0, 0));
    await importPositions(position(0, 3000, 30));

    for (const along of [500, 1500, 2500]) {
      expect(await isExplored(app, ...metersAway(0, along)), `${String(along)} m along`).toBe(true);
    }
  });

  it("joins a Point imported later between two earlier ones to each of them, instead of them to each other", async () => {
    await importPositions(position(0, 0, 0), position(0, 3000, 30));
    await importPositions(position(1500, 1500, 15));

    expect(await isExplored(app, ...metersAway(0, 1500)), "the middle of the earlier Leg").toBe(false);
    expect(await isExplored(app, ...metersAway(750, 750)), "halfway to the later Point").toBe(true);
    expect(await isExplored(app, ...metersAway(750, 2250)), "halfway from the later Point").toBe(true);
  });

  it("joins an Imprecise Point that comes again precise to the Points on either side", async () => {
    await importPositions(position(0, 0, 0), position(1500, 1500, 15, 1500), position(0, 3000, 30));
    expect(await isExplored(app, ...metersAway(0, 1500))).toBe(true);

    await importPositions(position(1500, 1500, 15, 10));

    expect(await isExplored(app, ...metersAway(1500, 1500)), "the Point").toBe(true);
    expect(await isExplored(app, ...metersAway(0, 1500)), "the middle of the earlier Leg").toBe(false);
    expect(await isExplored(app, ...metersAway(750, 750)), "halfway to the Point").toBe(true);
  });

  it("explores what an earlier Import only transited, where a later one walks it", async () => {
    // 30 km north in 5 minutes, and an hour later walking back 5 km of it.
    await importPositions(position(0, 0, 0), position(30_000, 0, 5));
    await importPositions(position(25_000, 0, 65));

    expect(await zonesAt(app, ...metersAway(27_000, 0))).toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual(["transit"]);
  });

  it("shows from far what a later Import explored", async () => {
    await importPositions(position(0, 0, 0));
    // A trip to Mendoza, some 1000 km west: one Point there a day later.
    await importTimeline(
      app,
      timeline({
        rawSignals: [
          positionSignal({ lat: -32.8895, lon: -68.8458, time: "2024-05-02T10:00:00.000-03:00", accuracyMeters: 10 }),
        ],
      }),
    );

    expect(await isExplored(app, -32.8895, -68.8458, 3)).toBe(true);
    expect(await isExplored(app, -32.8895, -68.8458, 9)).toBe(true);
  });
});
