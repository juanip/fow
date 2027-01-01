import { rm } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory } from "./support/geonames.ts";
import { historyIn } from "./support/history.ts";
import { ignoreAllChosen } from "./support/ignored-points.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { livePoint, OTHER_SESSION, recordLivePoints } from "./support/live-exploration.ts";
import { askPeriod, linesOf, sendPeriod, storedLegs, type ToldLeg } from "./support/period.ts";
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

/** The position, rounded as the Period's Legs are told, of the place this many meters north and east of the spot. */
const there = (northMeters: number, eastMeters: number): [number, number] => {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return [Number(lat.toFixed(4)), Number(lon.toFixed(4))];
};

const leg = (kind: ToldLeg["kind"], from: [number, number], to: [number, number]): ToldLeg => ({
  kind,
  from: there(...from),
  to: there(...to),
});

async function travel(server: App, ...path: PathStep[]): Promise<void> {
  const response = await importTimeline(server, timelineJson(path));
  expect(response.statusCode, response.body).toBe(201);
}

describe("A Period", () => {
  it("has the Points recorded on its days in the local time of where each was, in the order of the History", async () => {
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

      const [ardenciaLat, ardenciaLon] = metersAway(0, 0);
      const [belvaneLat, belvaneLon] = metersAway(1_000_000, 0);
      const { points } = await askPeriod(app, "2024-05-01", "2024-05-01");
      expect(points.map(({ lat, lon, ...rest }) => ({ lat: lat.toFixed(5), lon: lon.toFixed(5), ...rest }))).toEqual([
        {
          lat: ardenciaLat.toFixed(5),
          lon: ardenciaLon.toFixed(5),
          recordedAt: "2024-04-30T18:30:00.000Z",
          day: "2024-05-01",
          timeZone: "Pacific/Kiritimati",
        },
        {
          lat: ardenciaLat.toFixed(5),
          lon: ardenciaLon.toFixed(5),
          recordedAt: "2024-05-01T09:00:00.000Z",
          day: "2024-05-01",
          timeZone: "Pacific/Kiritimati",
        },
        {
          lat: belvaneLat.toFixed(5),
          lon: belvaneLon.toFixed(5),
          recordedAt: "2024-05-02T10:00:00.000Z",
          day: "2024-05-01",
          timeZone: "Pacific/Pago_Pago",
        },
      ]);

      // Both ends are included.
      const twoDays = await askPeriod(app, "2024-05-01", "2024-05-02");
      expect(twoDays.points.map((point) => point.recordedAt)).toEqual([
        "2024-04-30T18:30:00.000Z",
        "2024-05-01T09:00:00.000Z",
        "2024-05-01T11:00:00.000Z",
        "2024-05-02T10:00:00.000Z",
        "2024-05-02T12:00:00.000Z",
      ]);
      expect((await askPeriod(app, "2024-05-02", "2024-05-02")).points.map((point) => point.day)).toEqual([
        "2024-05-02",
        "2024-05-02",
      ]);
    } finally {
      await rm(geoNames, { recursive: true, force: true });
    }
  });

  it("tells days in UTC where the Gazetteer has no place", async () => {
    const server = await start();
    // 20:00 and 23:30 of May 1st where they were recorded: 23:00 of May 1st and 02:30 of May 2nd in UTC.
    await travel(server, at(0, 0, "2024-05-01T20:00:00.000-03:00"), at(0, 100, "2024-05-01T23:30:00.000-03:00"));

    expect((await askPeriod(server, "2024-05-02", "2024-05-02")).points).toMatchObject([
      { recordedAt: "2024-05-02T02:30:00.000Z", day: "2024-05-02", timeZone: "UTC" },
    ]);
  });

  it("joins its Points as if they were the only ones, leaving out what reaches days outside it", async () => {
    const server = await start();
    await travel(
      server,
      at(0, 0, "2024-05-01T23:50:00.000Z"),
      at(0, 3_000, "2024-05-02T00:20:00.000Z"),
      at(0, 4_500, "2024-05-02T00:40:00.000Z"),
      at(0, 6_000, "2024-05-03T00:10:00.000Z"),
    );
    await importAssets(server, [photoAt(0, 1_500, "2024-05-02T00:05:00.000Z")]);

    // The full map joins the first Point to the photo and to the next Timeline Point, which are of the next day.
    expect(linesOf(await storedLegs(databaseUrl))).toEqual(
      linesOf([
        leg("explored", [0, 0], [0, 3_000]),
        leg("inferred", [0, 0], [0, 1_500]),
        leg("inferred", [0, 1_500], [0, 3_000]),
        leg("explored", [0, 3_000], [0, 4_500]),
        leg("explored", [0, 4_500], [0, 6_000]),
      ]),
    );
    expect(linesOf((await askPeriod(server, "2024-05-02", "2024-05-02")).legs)).toEqual(
      linesOf([leg("inferred", [0, 1_500], [0, 3_000]), leg("explored", [0, 3_000], [0, 4_500])]),
    );
    expect((await askPeriod(server, "2024-05-01", "2024-05-01")).legs).toEqual([]);
    expect(linesOf((await askPeriod(server, "2024-05-02", "2024-05-03")).legs)).toEqual(
      linesOf([
        leg("inferred", [0, 1_500], [0, 3_000]),
        leg("explored", [0, 3_000], [0, 4_500]),
        leg("explored", [0, 4_500], [0, 6_000]),
      ]),
    );
  });

  it("as long as the History has the full map's Legs and Inferred Legs, by the usual rules, whatever the Sources", async () => {
    const server = await start();
    await travel(
      server,
      at(0, 0, "2024-05-01T10:00:00.000-03:00"),
      at(0, 3_000, "2024-05-01T10:20:00.000-03:00"),
      at(3_000, 3_000, "2024-05-01T10:30:00.000-03:00"),
      // 400 km in an hour: a flight.
      at(400_000, 3_000, "2024-05-01T11:30:00.000-03:00"),
    );
    // Between the second and third Timeline Points: Inferred Legs join it to both, and their Leg skips it.
    await importAssets(server, [photoAt(1_500, 3_000, "2024-05-01T10:25:00.000-03:00")]);
    // Two Live Sessions after landing: an Inferred Leg joins them, not a Leg.
    await recordLivePoints(server, [livePoint(400_000, 3_500, 100), livePoint(400_000, 4_500, 110)]);
    await recordLivePoints(server, [{ ...livePoint(400_000, 5_500, 120), liveSession: OTHER_SESSION }]);

    const expected = [
      leg("explored", [0, 0], [0, 3_000]),
      leg("inferred", [0, 3_000], [1_500, 3_000]),
      leg("explored", [0, 3_000], [3_000, 3_000]),
      leg("inferred", [1_500, 3_000], [3_000, 3_000]),
      leg("transit", [3_000, 3_000], [400_000, 3_000]),
      leg("explored", [400_000, 3_000], [400_000, 3_500]),
      leg("explored", [400_000, 3_500], [400_000, 4_500]),
      leg("inferred", [400_000, 4_500], [400_000, 5_500]),
    ];
    const period = await askPeriod(server, "2024-05-01", "2024-05-01");
    expect(period.points).toHaveLength(8);
    expect(linesOf(period.legs)).toEqual(linesOf(expected));
    expect(linesOf(period.legs)).toEqual(linesOf(await storedLegs(databaseUrl)));
  });

  it("leaves out Imprecise and Ignored Points, and joins the rest as if they weren't there", async () => {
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
        ],
        rawSignals: [positionSignal({ ...at(1_500, 3_000, "2024-05-01T10:25:00.000-03:00"), accuracyMeters: 5_000 })],
      }),
    );
    expect(response.statusCode, response.body).toBe(201);
    const [lat, lon] = metersAway(0, 1_500);
    expect(await ignoreAllChosen(server, { lat, lon, radiusMeters: 100, days: ["2024-05-01"] })).toBe(1);

    const period = await askPeriod(server, "2024-05-01", "2024-05-01");
    expect(period.points.map((point) => point.recordedAt)).toEqual(["2024-05-01T13:00:00.000Z", "2024-05-01T13:20:00.000Z"]);
    expect(period.legs).toEqual([leg("explored", [0, 0], [0, 3_000])]);
  });

  it("follows the Settings", async () => {
    app = await buildApp({ databaseUrl, settings: { ...DEFAULT_SETTINGS, explorationSpeedKmh: 10 } });
    // 3 km in 10 minutes: 18 km/h, faster than the Exploration Speed.
    await travel(app, at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 3_000, "2024-05-01T10:10:00.000-03:00"));

    expect((await askPeriod(app, "2024-05-01", "2024-05-01")).legs).toEqual([leg("transit", [0, 0], [0, 3_000])]);
  });

  // #81: the page drew a Period's Fog with the Settings it knew, and its Legs and Known Places came with the server's.
  it("tells the Settings it was worked out with, those in force once changed", async () => {
    app = await buildApp({ databaseUrl, settings: { ...DEFAULT_SETTINGS, sightRadiusMeters: 150 } });
    await travel(app, at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 3_000, "2024-05-01T10:10:00.000-03:00"));
    const told = async () => (await sendPeriod(app as App, { from: "2024-05-01", to: "2024-05-01" })).json<{ settings: unknown }>().settings;
    expect(await told()).toEqual({ ...DEFAULT_SETTINGS, sightRadiusMeters: 150 });

    const changed = { ...DEFAULT_SETTINGS, sightRadiusMeters: 400, knownCityDistanceMeters: 5_000 };
    const response = await app.inject({ method: "PUT", url: "/api/settings", payload: changed });
    expect(response.statusCode, response.body).toBe(200);

    expect(await told()).toEqual(changed);
  });

  it("without Points answers empty, in an empty History too", async () => {
    const server = await start();
    expect(await askPeriod(server, "2024-05-01", "2024-05-31")).toEqual({ points: [], legs: [] });

    await travel(server, at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 3_000, "2024-05-01T10:10:00.000-03:00"));
    expect(await askPeriod(server, "2024-06-01", "2024-06-30")).toEqual({ points: [], legs: [] });
  });

  it.each([
    ["the wrong way round", { from: "2024-05-02", to: "2024-05-01" }],
    ["with a day the calendar lacks", { from: "2024-02-30", to: "2024-03-01" }],
    ["with a day written otherwise", { from: "1/5/2024", to: "2024-05-02" }],
    ["without its last day", { from: "2024-05-01" }],
  ] as const)("is refused %s", async (_case, query: Record<string, string>) => {
    const server = await start();
    expect((await sendPeriod(server, query)).statusCode).toBe(400);
  });

  it("changes nothing in the History, the Journal or the Settings", async () => {
    const server = await start();
    await travel(server, at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 3_000, "2024-05-01T10:10:00.000-03:00"));
    const told = async () => ({
      history: await historyIn(databaseUrl),
      journal: (await server.inject({ method: "GET", url: "/api/journal", query: { lang: "en" } })).json<unknown>(),
      settings: (await server.inject({ method: "GET", url: "/api/settings" })).json<unknown>(),
      legs: await storedLegs(databaseUrl),
    });
    const before = await told();

    await askPeriod(server, "2024-01-01", "2024-12-31");

    expect(await told()).toEqual(before);
  });

  it("stays compact, a whole History being a Period, and comes compressed to whoever takes it so", async () => {
    const server = await start();
    // A morning's walk, a Point every 15 seconds, about 20 m apart: 500 Points.
    const start15s = Date.parse("2024-05-01T08:00:00.000-03:00");
    const walk = Array.from({ length: 500 }, (_, step) =>
      at(Math.round(400 * Math.sin(step / 25)), step * 20, new Date(start15s + step * 15_000).toISOString()),
    );
    await travel(server, ...walk);

    const plain = await sendPeriod(server, { from: "2024-05-01", to: "2024-05-01" });
    expect(plain.statusCode).toBe(200);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body.length / walk.length).toBeLessThan(24);
    expect((await askPeriod(server, "2024-05-01", "2024-05-01")).legs).toHaveLength(499);

    const compressed = await sendPeriod(server, { from: "2024-05-01", to: "2024-05-01" }, { "accept-encoding": "gzip, deflate" });
    expect(compressed.headers["content-encoding"]).toBe("gzip");
    const unzipped = gunzipSync(compressed.rawPayload).toString();
    expect(unzipped).toBe(plain.body);
    expect(compressed.rawPayload.length).toBeLessThan(plain.body.length / 2);
  }, 30_000);
});
