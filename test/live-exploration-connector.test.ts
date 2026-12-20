import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline } from "./support/api.ts";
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

interface LiveExplorationReport {
  on: boolean;
  points: number;
  lastPointAt: string | null;
}

async function listed(): Promise<LiveExplorationReport> {
  const response = await app.inject({ method: "GET", url: "/api/connectors" });
  expect(response.statusCode).toBe(200);
  return response.json<{ live: LiveExplorationReport }>().live;
}

function turn(payload: unknown) {
  return app.inject({ method: "PUT", url: "/api/live-exploration", payload: payload as Record<string, unknown> });
}

describe("Live Exploration in the Connectors", () => {
  it("is on, with no Points, at first", async () => {
    expect(await listed()).toEqual({ on: true, points: 0, lastPointAt: null });
  });

  it("counts its Points, and tells the moment the latest of them was recorded", async () => {
    const latest = { ...livePoint(0, 200, 5), liveSession: OTHER_SESSION };
    await recordLivePoints(app, [latest, livePoint(0, 0, 0)]);
    await recordLivePoints(app, [livePoint(0, 100, 1)]);

    expect(await listed()).toEqual({ on: true, points: 3, lastPointAt: latest.recordedAt });
  });

  it("counts a Point sent twice once", async () => {
    await recordLivePoints(app, [livePoint(0, 0, 0)]);
    await recordLivePoints(app, [livePoint(0, 0, 0)]);

    expect((await listed()).points).toBe(1);
  });

  it("counts none of the Points other Sources brought, but a Point it recorded too", async () => {
    const [lat, lon] = metersAway(0, 0);
    const later = metersAway(0, 5000);
    await importTimeline(
      app,
      timelineJson([
        { lat, lon, time: "2024-05-01T10:00:00.000-03:00" },
        { lat: later[0], lon: later[1], time: "2024-05-01T12:00:00.000-03:00" },
      ]),
    );
    await recordLivePoints(app, [livePoint(0, 0, 0)]);

    expect(await listed()).toEqual({ on: true, points: 1, lastPointAt: livePoint(0, 0, 0).recordedAt });
  });
});

describe("turning Live Exploration off and on", () => {
  it("is told back, with its Points", async () => {
    await recordLivePoints(app, [livePoint(0, 0, 0)]);

    const response = await turn({ on: false });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ on: false, points: 1, lastPointAt: livePoint(0, 0, 0).recordedAt });
    expect((await listed()).on).toBe(false);
  });

  it("can be turned on again", async () => {
    await turn({ on: false });

    expect((await turn({ on: true })).json<LiveExplorationReport>().on).toBe(true);
    expect((await listed()).on).toBe(true);
  });

  it("is kept when the app starts again, for every device", async () => {
    await turn({ on: false });

    await app.close();
    app = await buildApp({ databaseUrl });

    expect((await listed()).on).toBe(false);
  });

  it("refuses anything but on or off", async () => {
    for (const payload of [{}, { on: "no" }, { on: null }]) {
      expect((await turn(payload)).statusCode).toBe(400);
    }
    expect((await listed()).on).toBe(true);
  });

  it("still takes the Points a device recorded while it was on", async () => {
    await turn({ on: false });

    const response = await sendLivePoints(app, [livePoint(0, 0, 0)]);

    expect(response.statusCode).toBe(200);
    expect((await listed()).points).toBe(1);
  });
});
