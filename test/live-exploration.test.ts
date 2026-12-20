import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { readHistory, type StoredPoint } from "../src/server/history.ts";
import { importTimeline, isExplored, lastPoint, listImports, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { livePoint, OTHER_SESSION, recordLivePoints, sendLivePoints } from "./support/live-exploration.ts";
import { metersAway } from "./support/spot.ts";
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

async function history(): Promise<StoredPoint[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await readHistory(client);
  } finally {
    await client.end();
  }
}

describe("Live Exploration Points", () => {
  it("enter the History with the Live Exploration Source and their Live Session, with no Import", async () => {
    const recorded = [livePoint(0, 0, 0), { ...livePoint(0, 50, 1, 35.5), liveSession: OTHER_SESSION }];

    const summary = await recordLivePoints(app, recorded);

    expect(summary).toEqual({ read: 2, new: 2, duplicates: 0, imprecise: 0 });
    expect(await history()).toEqual(
      recorded.map(({ lat, lon, accuracyMeters, recordedAt, liveSession }) => ({
        lat: expect.closeTo(lat, 9) as number,
        lon: expect.closeTo(lon, 9) as number,
        accuracyMeters,
        recordedAt: new Date(recordedAt),
        sources: [{ source: "live-exploration", metadata: { dataType: "currentPosition", liveSession } }],
      })),
    );
    expect(await listImports(app)).toEqual([]);
  });

  it("are placed in the History by the moment they were recorded, not when they arrived", async () => {
    const [laterLat, laterLon] = metersAway(0, 3000);
    await importTimeline(app, timelineJson([{ lat: laterLat, lon: laterLon, time: "2024-05-01T11:00:00.000-03:00" }]));

    // Recorded at 10:00, an hour before the Timeline's Point, and sent after it was imported.
    await recordLivePoints(app, [livePoint(0, 0, 0)]);

    expect((await history()).map((point) => point.sources[0]?.source)).toEqual(["live-exploration", "android-timeline"]);
    expect(await lastPoint(app)).toEqual({ lat: expect.closeTo(laterLat, 9) as number, lon: expect.closeTo(laterLon, 9) as number });
  });

  it("are not duplicated when sent again", async () => {
    const batch = [livePoint(0, 0, 0), livePoint(0, 100, 1), livePoint(0, 200, 2)];
    await recordLivePoints(app, batch);

    const again = await recordLivePoints(app, batch);

    expect(again).toEqual({ read: 3, new: 0, duplicates: 3, imprecise: 0 });
    expect(await history()).toHaveLength(3);
  });

  it("are joined by explored Legs within a Live Session, before the answer", async () => {
    // Walking 3 km east in an hour.
    await recordLivePoints(app, [livePoint(0, 0, 0), livePoint(0, 1500, 30), livePoint(0, 3000, 60)]);

    for (const east of [0, 750, 1500, 2250, 3000]) {
      expect(await zonesAt(app, ...metersAway(0, east)), `${String(east)} m east`).toEqual(["explored"]);
    }
    expect(await isExplored(app, ...metersAway(300, 750)), "away from the walk").toBe(false);
  });

  it("join the Legs of Points that arrive later, in another batch", async () => {
    await recordLivePoints(app, [livePoint(0, 0, 0)]);
    await recordLivePoints(app, [livePoint(0, 3000, 60)]);

    expect(await isExplored(app, ...metersAway(0, 1500))).toBe(true);
  });

  it("leave a Transit Zone between Points recorded faster than the Exploration Speed", async () => {
    // 30 km in 5 minutes: 360 km/h.
    await recordLivePoints(app, [livePoint(0, 0, 0), livePoint(30_000, 0, 5)]);

    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual(["transit"]);
    expect(await zonesAt(app, ...metersAway(30_000, 0)), "where it arrived").toEqual(["explored"]);
  });

  it("are kept when imprecise, but clear no Fog", async () => {
    const summary = await recordLivePoints(app, [livePoint(0, 0, 0, 500), livePoint(0, 3000, 60, 500)]);

    expect(summary).toEqual({ read: 2, new: 2, duplicates: 0, imprecise: 2 });
    expect(await history()).toHaveLength(2);
    for (const east of [0, 1500, 3000]) {
      expect(await zonesAt(app, ...metersAway(0, east)), `${String(east)} m east`).toEqual([]);
    }
  });

  it("are one Point with a Timeline Point of the same moment and place, which remembers both Sources", async () => {
    const point = livePoint(0, 0, 0);
    await importTimeline(app, timelineJson([{ lat: point.lat, lon: point.lon, time: point.recordedAt }]));

    const summary = await recordLivePoints(app, [point]);

    expect(summary).toMatchObject({ new: 0, duplicates: 1 });
    expect((await history()).map((stored) => stored.sources.map(({ source }) => source))).toEqual([
      ["android-timeline", "live-exploration"],
    ]);
  });

  it.each([
    ["without a Live Session", { liveSession: undefined }],
    ["with a Live Session that is no UUID", { liveSession: "session-1" }],
    ["without a recorded moment", { recordedAt: undefined }],
    ["with a recorded moment that is no date", { recordedAt: "yesterday" }],
    ["without an accuracy", { accuracyMeters: undefined }],
    ["with a negative accuracy", { accuracyMeters: -1 }],
    ["off the globe", { lat: 91 }],
    ["beyond the antimeridian", { lon: -181 }],
  ])("are refused %s, with the whole batch", async (_case, change) => {
    const response = await sendLivePoints(app, [livePoint(0, 0, 0), { ...livePoint(0, 100, 1), ...change }]);

    expect(response.statusCode).toBe(400);
    expect(await history()).toEqual([]);
  });

  it("are refused as an empty batch", async () => {
    expect((await sendLivePoints(app, [])).statusCode).toBe(400);
  });
});
