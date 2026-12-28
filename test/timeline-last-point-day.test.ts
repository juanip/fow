import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory } from "./support/geonames.ts";
import { ignoreAllChosen } from "./support/ignored-points.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { recordLivePoints, SESSION } from "./support/live-exploration.ts";
import { metersAway } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson, type PathStep } from "./support/timeline-builder.ts";

let databaseUrl: string;
let geoNames: URL | undefined;
let app: App | undefined;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (geoNames) await rm(geoNames, { recursive: true, force: true });
  geoNames = undefined;
});

function started(): App {
  if (!app) throw new Error("The app hasn't started");
  return app;
}

/** Starts the app without a Gazetteer: every day is counted in UTC. */
async function startWithoutGazetteer(): Promise<App> {
  app = await buildApp({ databaseUrl });
  return app;
}

/** Starts the app with a Gazetteer of one place, at the spot, fourteen hours ahead of UTC. */
async function startFourteenHoursAhead(): Promise<App> {
  geoNames = await geoNamesDirectory();
  const ardencia = place(1, "Ardencia", 0, 0, { timeZone: "Pacific/Kiritimati" });
  app = await startWithGazetteer(databaseUrl, geoNames, [ardencia]);
  return app;
}

/** A Point this many kilometers north of the spot, at that time, as the file writes it. */
const step = (northKm: number, time: string): PathStep => {
  const [lat, lon] = metersAway(northKm * 1_000, 0);
  return { lat, lon, time };
};

/** Imports a whole Timeline.json, expecting it to be done. */
async function imported(contents: string, range: { from?: string; to?: string } = {}): Promise<void> {
  const response = await importTimeline(started(), contents, range);
  expect(response.statusCode, response.body).toBe(201);
}

/** The day of the last Point the API tells for the phone Timeline's Source, in the list of Connectors. */
async function lastPointDay(): Promise<string | null | undefined> {
  const response = await started().inject({ method: "GET", url: "/api/connectors" });
  expect(response.statusCode).toBe(200);
  const { file } = response.json<{ file: { sources: { name: string; lastPointDay?: string | null }[] } }>();
  return file.sources.find((source) => source.name === "android-timeline")?.lastPointDay;
}

describe("the day of the last Point the phone Timeline brought", () => {
  it("is none while the phone Timeline has brought no Points", async () => {
    await startWithoutGazetteer();

    expect(await lastPointDay()).toBeNull();
  });

  it("is the day of its latest Point, however the file orders them", async () => {
    await startWithoutGazetteer();

    await imported(
      timelineJson(
        [step(0, "2024-05-03T12:00:00.000Z"), step(1, "2024-05-07T23:30:00.000Z")],
        [step(2, "2024-05-01T08:00:00.000Z")],
      ),
    );

    expect(await lastPointDay()).toBe("2024-05-07");
  });

  it("is counted in the time zone of the nearest Gazetteer place, as an Import Range's days are", async () => {
    await startFourteenHoursAhead();

    // May 7th as written and in UTC, May 8th at 03:30 in Ardencia.
    await imported(timelineJson([step(0, "2024-05-07T10:30:00.000-03:00")]));
    expect(await lastPointDay()).toBe("2024-05-08");

    // An Import limited to May 8th brings that Point again: the day told is one an Import Range takes it on.
    const again = await importTimeline(started(), timelineJson([step(0, "2024-05-07T10:30:00.000-03:00")]), {
      from: "2024-05-08",
      to: "2024-05-08",
    });
    expect(again.json()).toMatchObject({ read: 1, duplicates: 1 });
  });

  it("isn't moved by later Points that only Live Exploration or Immich brought", async () => {
    await startWithoutGazetteer();
    await imported(timelineJson([step(0, "2024-05-03T12:00:00.000Z")]));

    const [lat, lon] = metersAway(5_000, 0);
    await recordLivePoints(started(), [
      { lat, lon, accuracyMeters: 10, recordedAt: "2024-05-09T12:00:00.000Z", liveSession: SESSION },
    ]);
    await importAssets(started(), [photoAt(6_000, 0, "2024-05-11T12:00:00.000Z")]);

    expect(await lastPointDay()).toBe("2024-05-03");
  });

  it("counts a Point Live Exploration brought first, once the phone Timeline brings it too", async () => {
    await startWithoutGazetteer();
    const latest = step(0, "2024-05-09T12:00:00.000Z");
    await recordLivePoints(started(), [
      { lat: latest.lat, lon: latest.lon, accuracyMeters: 10, recordedAt: latest.time, liveSession: SESSION },
    ]);

    await imported(timelineJson([step(1, "2024-05-03T12:00:00.000Z"), latest]));

    expect(await lastPointDay()).toBe("2024-05-09");
  });

  it("isn't moved back by importing an older stretch", async () => {
    await startWithoutGazetteer();
    await imported(timelineJson([step(0, "2024-05-07T12:00:00.000Z")]));

    await imported(timelineJson([step(1, "2015-03-01T12:00:00.000Z"), step(2, "2015-03-02T12:00:00.000Z")]), {
      from: "2015-03-01",
      to: "2015-03-02",
    });

    expect(await lastPointDay()).toBe("2024-05-07");
  });

  it("counts its Imprecise Points and its Ignored Points", async () => {
    await startWithoutGazetteer();
    const [lat, lon] = metersAway(10_000, 0);
    await imported(
      timeline({
        rawSignals: [
          positionSignal({ ...step(0, "2024-05-03T12:00:00.000Z"), accuracyMeters: 10 }),
          positionSignal({ ...step(1, "2024-05-05T12:00:00.000Z"), accuracyMeters: 10 }),
          positionSignal({ lat, lon, time: "2024-05-09T12:00:00.000Z", accuracyMeters: 5_000 }),
        ],
      }),
    );
    expect(await lastPointDay(), "an Imprecise Point").toBe("2024-05-09");

    const [ignoredLat, ignoredLon] = metersAway(1_000, 0);
    const ignored = await ignoreAllChosen(started(), {
      lat: ignoredLat,
      lon: ignoredLon,
      radiusMeters: 100,
      days: ["2024-05-05"],
    });
    expect(ignored).toBe(1);
    // The Imprecise Point stays the latest: ignoring the one before it changes nothing.
    expect(await lastPointDay()).toBe("2024-05-09");

    const imprecise = await ignoreAllChosen(started(), { lat, lon, radiusMeters: 100, days: ["2024-05-09"] });
    expect(imprecise).toBe(1);
    expect(await lastPointDay(), "an Ignored Point").toBe("2024-05-09");
  });
});
