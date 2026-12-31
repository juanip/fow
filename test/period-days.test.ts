import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory } from "./support/geonames.ts";
import { historyIn } from "./support/history.ts";
import { ignoreAllChosen } from "./support/ignored-points.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { livePoint, recordLivePoints } from "./support/live-exploration.ts";
import { askPeriod, daysWithPoints, sendDaysWithPoints } from "./support/period.ts";
import { metersAway } from "./support/spot.ts";
import { pathSegment, positionSignal, timeline, timelineJson, type PathStep } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App | undefined;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(): Promise<App> {
  app = await buildApp({ databaseUrl });
  return app;
}

/** A Point this many meters north and east of the spot, at that time. */
function at(northMeters: number, eastMeters: number, time: string): PathStep {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, time };
}

async function travel(server: App, ...path: PathStep[]): Promise<void> {
  const response = await importTimeline(server, timelineJson(path));
  expect(response.statusCode, response.body).toBe(201);
}

describe("The days with Points", () => {
  it("are told with how many Points each has, from the first to the last", async () => {
    const server = await start();
    await travel(
      server,
      at(0, 0, "2024-05-03T10:00:00.000Z"),
      at(0, 100, "2024-05-03T10:30:00.000Z"),
      at(0, 200, "2024-05-03T11:00:00.000Z"),
      at(0, 300, "2024-05-01T09:00:00.000Z"),
      at(0, 400, "2024-05-07T12:00:00.000Z"),
      at(0, 500, "2024-05-07T13:00:00.000Z"),
    );

    expect(await daysWithPoints(server)).toEqual([
      { day: "2024-05-01", points: 1 },
      { day: "2024-05-03", points: 3 },
      { day: "2024-05-07", points: 2 },
    ]);
  });

  it("are the local days of where each Point was recorded, as the Period's are", async () => {
    const geoNames = await geoNamesDirectory();
    try {
      // Fourteen hours ahead of UTC at the spot, and eleven behind 1,000 km north of it.
      app = await startWithGazetteer(databaseUrl, geoNames, [
        place(1, "Ardencia", 0, 0, { timeZone: "Pacific/Kiritimati" }),
        place(2, "Belvane", 1_000_000, 0, { timeZone: "Pacific/Pago_Pago" }),
      ]);
      await travel(
        app,
        // 08:30 and 23:00 of May 1st at Ardencia, then 01:00 of May 2nd.
        at(0, 0, "2024-04-30T18:30:00.000Z"),
        at(0, 0, "2024-05-01T09:00:00.000Z"),
        at(0, 0, "2024-05-01T11:00:00.000Z"),
        // 23:00 of May 1st at Belvane, though a day later in UTC, then 01:00 of May 2nd.
        at(1_000_000, 0, "2024-05-02T10:00:00.000Z"),
        at(1_000_000, 0, "2024-05-02T12:00:00.000Z"),
      );

      const days = await daysWithPoints(app);
      expect(days).toEqual([
        { day: "2024-05-01", points: 3 },
        { day: "2024-05-02", points: 2 },
      ]);
      // What each day counts is what its Period holds.
      for (const { day, points } of days) {
        expect((await askPeriod(app, day, day)).points).toHaveLength(points);
      }
    } finally {
      await rm(geoNames, { recursive: true, force: true });
    }
  });

  it("count the Points of every Source, the Timeline's, the photos' and the Live Sessions'", async () => {
    const server = await start();
    await travel(server, at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 1_500, "2024-05-01T10:10:00.000-03:00"));
    await importAssets(server, [photoAt(0, 700, "2024-05-02T10:05:00.000-03:00")]);
    await recordLivePoints(server, [livePoint(0, 900, 60 * 24 * 2), livePoint(0, 1_000, 60 * 24 * 2 + 1)]);

    expect(await daysWithPoints(server)).toEqual([
      { day: "2024-05-01", points: 2 },
      { day: "2024-05-02", points: 1 },
      { day: "2024-05-03", points: 2 },
    ]);
  });

  it("leave out Imprecise and Ignored Points, and the days left without any", async () => {
    const server = await start();
    const response = await importTimeline(
      server,
      timeline({
        semanticSegments: [
          pathSegment([
            at(0, 0, "2024-05-01T10:00:00.000-03:00"),
            at(0, 1_500, "2024-05-01T10:10:00.000-03:00"),
            at(0, 3_000, "2024-05-01T10:20:00.000-03:00"),
          ]),
          pathSegment([at(5_000, 0, "2024-05-02T10:00:00.000-03:00")]),
        ],
        rawSignals: [
          positionSignal({ ...at(1_500, 3_000, "2024-05-01T10:25:00.000-03:00"), accuracyMeters: 5_000 }),
          positionSignal({ ...at(6_000, 0, "2024-05-03T10:00:00.000-03:00"), accuracyMeters: 5_000 }),
        ],
      }),
    );
    expect(response.statusCode, response.body).toBe(201);
    expect(await daysWithPoints(server)).toEqual([
      { day: "2024-05-01", points: 3 },
      { day: "2024-05-02", points: 1 },
    ]);

    const [lat, lon] = metersAway(0, 1_500);
    expect(await ignoreAllChosen(server, { lat, lon, radiusMeters: 100, days: ["2024-05-01"] })).toBe(1);
    const [otherLat, otherLon] = metersAway(5_000, 0);
    expect(await ignoreAllChosen(server, { lat: otherLat, lon: otherLon, radiusMeters: 100, days: ["2024-05-02"] })).toBe(1);

    expect(await daysWithPoints(server)).toEqual([{ day: "2024-05-01", points: 2 }]);
  });

  it("are none in an empty History", async () => {
    expect(await daysWithPoints(await start())).toEqual([]);
  });

  it("change nothing in the History", async () => {
    const server = await start();
    await travel(server, at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 3_000, "2024-05-01T10:10:00.000-03:00"));
    const before = await historyIn(databaseUrl);

    await daysWithPoints(server);

    expect(await historyIn(databaseUrl)).toEqual(before);
  });

  it("are told as JSON, however the request comes", async () => {
    const server = await start();
    await travel(server, at(0, 0, "2024-05-01T10:00:00.000-03:00"));
    const response = await sendDaysWithPoints(server);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
  });
});
