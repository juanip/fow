import { buffer } from "node:stream/consumers";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syntheticTimeline } from "../bench/synthetic-history.ts";
import { buildApp, type App } from "../src/server/app.ts";
import type { FogQueryResult } from "../src/server/fog-query.ts";
import type { ZoneKind } from "../src/shared/zone-kind.ts";
import { MAX_LIVE_POINTS_IN_A_BATCH, type LivePoint } from "../src/server/live-exploration.ts";
import { importTimeline, queryFog } from "./support/api.ts";
import { withClient } from "./support/database.ts";
import { syntheticAsset, type FakeAsset } from "./support/fake-immich.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { ignoreAllChosen } from "./support/ignored-points.ts";
import { changeKind, importAssets, importAssetsThroughLink } from "./support/immich.ts";
import { recordLivePoints } from "./support/live-exploration.ts";
import { timeline } from "./support/timeline-builder.ts";
import { loseStoredZones, markZonesOutdated } from "./support/zones.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** The position signals of a week of synthetic History, each as JSON. */
async function aWeekOfSignals(): Promise<unknown[]> {
  const contents = await buffer(Readable.from(syntheticTimeline({ start: new Date("2021-03-01"), days: 7, seed: 3 })));
  return (JSON.parse(contents.toString()) as { rawSignals: unknown[] }).rawSignals;
}

// Around the synthetic person's home, closer than street level, where the zones are read as they are stored and
// simplifying them leaves them as they are.
const neighbourhood = { west: -58.6, south: -34.8, east: -58.2, north: -34.4 };

/**
 * How far, in Web Mercator meters, the furthest part of the zones of a kind in one answer lies from those in the other
 * (none if neither has any, endless if only one has), and how many square meters they cover in the first. PostGIS only
 * does the geometry here: nothing is read from the database.
 */
async function compare(kind: ZoneKind, one: FogQueryResult, other: FogQueryResult) {
  const geometryOf = (fog: FogQueryResult) =>
    JSON.stringify({
      type: "GeometryCollection",
      geometries: fog.features.filter((feature) => feature.properties.zone === kind).map((feature) => feature.geometry),
    });
  const {
    rows: [measured],
  } = await withClient(databaseUrl, (client) =>
    client.query<{ apart: number; area: number }>(
      `SELECT CASE WHEN ST_IsEmpty(one) AND ST_IsEmpty(other) THEN 0
                   WHEN ST_IsEmpty(one) OR ST_IsEmpty(other) THEN 'Infinity'
                   ELSE ST_HausdorffDistance(ST_Transform(one, 3857), ST_Transform(other, 3857))
              END AS apart,
              ST_Area(one::geography) AS area
         FROM ST_UnaryUnion(ST_GeomFromGeoJSON($1)) AS one, ST_UnaryUnion(ST_GeomFromGeoJSON($2)) AS other`,
      [geometryOf(one), geometryOf(other)],
    ),
  );
  if (!measured) throw new Error("Nothing measured");
  return measured;
}

/** What a week of History clears in the neighbourhood with photos of a Sporadic Source along it, at least. */
const WITH_PHOTOS = { explored: 1_000_000, inferred: 100_000 };

/** Where and when a position signal of a synthetic `Timeline.json` was recorded. */
function positionOf(signal: unknown): { lat: number; lon: number; time: string } {
  const { position } = signal as { position: { LatLng: string; timestamp: string } };
  const [lat = Number.NaN, lon = Number.NaN] = position.LatLng.split(",").map((part) => Number.parseFloat(part));
  return { lat, lon, time: position.timestamp };
}

/**
 * Photos taken where and when the phone recorded some of its Points, which the Timeline brings before or after them,
 * and photos taken half a kilometer off the Timeline's path, between two of its Points.
 */
function photosAlong(signals: unknown[]): FakeAsset[] {
  return signals.flatMap((signal, index) => {
    const { lat, lon, time } = positionOf(signal);
    if (index % 50 === 1 || index % 50 === 10) return [syntheticAsset({ lat, lon, takenAt: time })];
    const fiveSecondsLater = new Date(Date.parse(time) + 5_000).toISOString();
    if (index % 50 === 25) return [syntheticAsset({ lat: lat + 0.0045, lon, takenAt: fiveSecondsLater })];
    return [];
  });
}

/**
 * The app's recording of where and when the phone recorded these position signals, in a Live Session a day, or
 * every ten minutes, sent a batch at a time as a device does.
 */
async function recordLive(signals: unknown[], sessionLasts: "day" | "ten minutes" = "day"): Promise<void> {
  const points = signals.map((signal): LivePoint => {
    const { lat, lon, time } = positionOf(signal);
    const span = new Date(time).toISOString().slice(0, sessionLasts === "day" ? 10 : 15).replaceAll(/\D/g, "");
    const liveSession = `00000000-0000-4000-8000-${span.padStart(12, "0")}`;
    return { lat, lon, accuracyMeters: 10, recordedAt: time, liveSession };
  });
  for (let start = 0; start < points.length; start += MAX_LIVE_POINTS_IN_A_BATCH) {
    await recordLivePoints(app, points.slice(start, start + MAX_LIVE_POINTS_IN_A_BATCH));
  }
}

/**
 * What the zones clear computed anew from the History, after the Imports so far cleared `afterImports`, with at least
 * these square meters of each kind of zone the History is expected to clear in the neighbourhood.
 */
async function expectSameAsComputedAgain(
  afterImports: FogQueryResult,
  expectedArea: Partial<Record<ZoneKind, number>>,
): Promise<void> {
  await app.close();
  await markZonesOutdated(databaseUrl);
  // Without this, an app that computed nothing again would show the zones it had stored, and pass for the same.
  await loseStoredZones(databaseUrl);
  app = await buildApp({ databaseUrl });
  const computedAgain = await queryFog(app, neighbourhood, 22);

  // The circles of the Sight Radius are drawn as polygons, whose corners may fall elsewhere depending on how the
  // pieces of Legs were buffered together, by up to about a meter. A Leg or an Inferred Leg left out, or one that
  // shouldn't be there, would be tens of meters away.
  for (const kind of ["explored", "inferred", "transit"] as const) {
    const { apart, area } = await compare(kind, computedAgain, afterImports);
    expect(area, kind).toBeGreaterThanOrEqual(expectedArea[kind] ?? 0);
    expect(apart, kind).toBeLessThan(2);
  }
}

describe("Exploration across Imports", () => {
  it(
    "clears the same as computing everything again from the History it ends up with",
    async () => {
      const signals = await aWeekOfSignals();
      // Every other Point first, so that the rest lands between Points already joined by Legs.
      await importTimeline(app, timeline({ rawSignals: signals.filter((_signal, index) => index % 2 === 0) }));
      await importTimeline(app, timeline({ rawSignals: signals }));
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), { explored: 1_000_000 });
    },
    60_000,
  );

  it(
    "clears the same as computing everything again with Points of Sporadic Sources in the History",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);

      await importTimeline(app, timeline({ rawSignals: signals.filter((_signal, index) => index % 2 === 0) }));
      await importAssets(app, photos);
      await importTimeline(app, timeline({ rawSignals: signals }));

      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);
    },
    60_000,
  );

  it(
    "clears the same as computing everything again with photos and Timeline Points imported interleaved",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);

      // Half the photos first, alone: every Inferred Leg joins photos. Then the Timeline lands between them, a half at
      // a time, and the rest of the photos between the Timeline's Points.
      await importAssets(app, photos.filter((_photo, index) => index % 2 === 0));
      await importTimeline(app, timeline({ rawSignals: signals.filter((_signal, index) => index % 2 === 1) }));
      await importAssets(app, photos.filter((_photo, index) => index % 2 === 1));
      await importTimeline(app, timeline({ rawSignals: signals }));

      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);
    },
    60_000,
  );

  it(
    "clears the same as computing everything again with Live Exploration and Timeline Points interleaved",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);

      // The app recorded every other Point, and the photos land among them. Then the Timeline brings every Point,
      // repeating those the app recorded, and the app sends again what it had recorded.
      const recorded = signals.filter((_signal, index) => index % 2 === 0);
      await recordLive(recorded);
      await importAssets(app, photos);
      await importTimeline(app, timeline({ rawSignals: signals }));
      await recordLive(recorded);

      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);
    },
    90_000,
  );

  it(
    "clears the same as computing everything again with Live Sessions, Timeline Points and photos mixed",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);
      const onDays = (first: number, last: number, among = signals) =>
        among.filter((signal) => {
          const day = new Date(positionOf(signal).time).getUTCDate();
          return day >= first && day <= last;
        });

      // The app recorded every other Point in a new Live Session every ten minutes, many of them joined to the next
      // session by an Inferred Leg. The Timeline's Points of some days arrive before them, those of other days after
      // them, among the photos, so that its Legs replace the Inferred Legs between sessions in either order. On some
      // days the Timeline brings only the Points the app recorded too, which then behave as plain continuous Points.
      // The app sends again what it had recorded.
      const recorded = signals.filter((_signal, index) => index % 2 === 0);
      await importTimeline(app, timeline({ rawSignals: [...onDays(2, 2), ...onDays(3, 3, recorded)] }));
      await recordLive(recorded, "ten minutes");
      await importAssets(app, photos);
      await importTimeline(app, timeline({ rawSignals: [...onDays(5, 5), ...onDays(6, 6, recorded)] }));
      await recordLive(recorded, "ten minutes");

      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);
    },
    90_000,
  );

  it(
    "clears the same as computing everything again after a link changes kind, each way",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);

      await importTimeline(app, timeline({ rawSignals: signals.filter((_signal, index) => index % 2 === 0) }));
      const { link } = await importAssetsThroughLink(app, photos);
      await changeKind(app, link, "continuous");
      // The photos half a kilometer off the Timeline, a few seconds after its Points, make Legs too fast to explore.
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), { explored: 1_000_000, transit: 100 });

      await changeKind(app, link, "sporadic");
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);
    },
    90_000,
  );

  it(
    "clears the same as computing everything again after ignoring Points at the start, the middle and the end",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);
      const onDays = (first: number, last: number, among = signals) =>
        among.filter((signal) => {
          const day = new Date(positionOf(signal).time).getUTCDate();
          return day >= first && day <= last;
        });

      // Points of the Timeline, photos and Live Sessions mixed, as in the test above.
      const recorded = signals.filter((_signal, index) => index % 2 === 0);
      await importTimeline(app, timeline({ rawSignals: [...onDays(2, 2), ...onDays(3, 3, recorded)] }));
      await recordLive(recorded, "ten minutes");
      await importAssets(app, photos.filter((_photo, index) => index % 2 === 0));
      await importTimeline(app, timeline({ rawSignals: [...onDays(5, 5), ...onDays(6, 6, recorded)] }));

      // The Points around the first Point of the History, one in the middle and the last one, on their days.
      for (const signal of [recorded[0], recorded[Math.floor(recorded.length / 2)], recorded.at(-1)]) {
        const { lat, lon, time } = positionOf(signal);
        const day = new Date(time).toISOString().slice(0, 10);
        expect(await ignoreAllChosen(app, { lat, lon, radiusMeters: 300, days: [day] })).toBeGreaterThan(0);
      }
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);

      // More afterwards, Ignored Points among them, and the rest of the photos.
      await importTimeline(app, timeline({ rawSignals: signals }));
      await recordLive(recorded, "ten minutes");
      await importAssets(app, photos.filter((_photo, index) => index % 2 === 1));
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22), WITH_PHOTOS);
    },
    120_000,
  );
});
