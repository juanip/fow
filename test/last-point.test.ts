import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, lastPoint } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway, spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

/** Imports a `Timeline.json`, which the API must accept. */
async function imported(contents: string): Promise<void> {
  const response = await importTimeline(app, contents);
  expect(response.statusCode).toBe(201);
}

const [northLat, northLon] = metersAway(5000, 0);
const [eastLat, eastLon] = metersAway(0, 5000);

describe("the last Point of the History", () => {
  it("is none in an empty History", async () => {
    expect(await lastPoint(app)).toBeNull();
  });

  it("is the only Point of a History with one", async () => {
    await imported(timelineJson([spot]));

    expect(await lastPoint(app)).toEqual({ lat: spot.lat, lon: spot.lon });
  });

  it("is the latest Point by the moment recorded, not by the order of the Imports", async () => {
    await imported(
      timelineJson([
        { lat: northLat, lon: northLon, time: "2024-05-01T12:00:00.000-03:00" },
        { lat: spot.lat, lon: spot.lon, time: "2024-05-01T11:00:00.000-03:00" },
      ]),
    );
    await imported(timelineJson([{ lat: eastLat, lon: eastLon, time: "2023-01-01T10:00:00.000-03:00" }]));

    expect(await lastPoint(app)).toEqual({ lat: northLat, lon: northLon });
  });

  it("may be an Imprecise Point: it only tells where the History ends", async () => {
    await imported(
      timeline({
        rawSignals: [
          positionSignal({ ...spot, time: "2024-05-01T10:00:00.000-03:00" }),
          positionSignal({ lat: eastLat, lon: eastLon, time: "2024-05-01T11:00:00.000-03:00", accuracyMeters: 5000 }),
        ],
      }),
    );

    expect(await lastPoint(app)).toEqual({ lat: eastLat, lon: eastLon });
  });
});
