import { buffer } from "node:stream/consumers";
import { Readable } from "node:stream";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syntheticTimeline } from "../bench/synthetic-history.ts";
import { buildApp, type App } from "../src/server/app.ts";
import type { FogQueryResult, ZoneKind } from "../src/server/fog-query.ts";
import { importTimeline, queryFog } from "./support/api.ts";
import { syntheticAsset, type FakeAsset } from "./support/fake-immich.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { changeKind, importAssets, importAssetsThroughLink } from "./support/immich.ts";
import { timeline } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** Runs SQL against the app's database. */
async function inDatabase<T extends pg.QueryResultRow>(sql: string, values: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query<T>(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/** The position signals of a week of synthetic History, each as JSON. */
async function aWeekOfSignals(): Promise<unknown[]> {
  const contents = await buffer(Readable.from(syntheticTimeline({ start: new Date("2021-03-01"), days: 7, seed: 3 })));
  return (JSON.parse(contents.toString()) as { rawSignals: unknown[] }).rawSignals;
}

// Around the synthetic person's home, closer than street level, where the zones are read as they are stored and
// simplifying them leaves them as they are.
const neighbourhood = { west: -58.6, south: -34.8, east: -58.2, north: -34.4 };

/**
 * How far, in Web Mercator meters, the furthest part of the zones of a kind in one answer lies from those in the other,
 * and how many square meters they cover in the first.
 */
async function compare(kind: ZoneKind, one: FogQueryResult, other: FogQueryResult) {
  const geometryOf = (fog: FogQueryResult) =>
    JSON.stringify({
      type: "GeometryCollection",
      geometries: fog.features.filter((feature) => feature.properties.zone === kind).map((feature) => feature.geometry),
    });
  const [measured] = await inDatabase<{ apart: number; area: number }>(
    `SELECT ST_HausdorffDistance(ST_Transform(one, 3857), ST_Transform(other, 3857)) AS apart,
            ST_Area(one::geography) AS area
       FROM ST_UnaryUnion(ST_GeomFromGeoJSON($1)) AS one, ST_UnaryUnion(ST_GeomFromGeoJSON($2)) AS other`,
    [geometryOf(one), geometryOf(other)],
  );
  if (!measured) throw new Error("Nothing measured");
  return measured;
}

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

/** What the zones clear computed anew from the History, after the Imports so far cleared `afterImports`. */
async function expectSameAsComputedAgain(afterImports: FogQueryResult): Promise<void> {
  // As an older version would leave the database: the app computes everything again when it starts.
  await app.close();
  await inDatabase("DELETE FROM exploration");
  app = await buildApp({ databaseUrl });
  const computedAgain = await queryFog(app, neighbourhood, 22);

  // The circles of the Sight Radius are drawn as polygons, whose corners may fall elsewhere depending on how the
  // pieces of Legs were buffered together, by up to about a meter. A Leg left out, or one that shouldn't be there,
  // would be tens of meters away.
  const explored = await compare("explored", computedAgain, afterImports);
  expect(explored.area).toBeGreaterThan(1_000_000);
  expect(explored.apart).toBeLessThan(2);
}

describe("Exploration across Imports", () => {
  it(
    "clears the same as computing everything again from the History it ends up with",
    async () => {
      const signals = await aWeekOfSignals();
      // Every other Point first, so that the rest lands between Points already joined by Legs.
      await importTimeline(app, timeline({ rawSignals: signals.filter((_signal, index) => index % 2 === 0) }));
      await importTimeline(app, timeline({ rawSignals: signals }));
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22));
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

      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22));
    },
    60_000,
  );

  it(
    "clears the same as computing everything again after a link changes kind, each way",
    async () => {
      const signals = await aWeekOfSignals();
      const photos = photosAlong(signals);

      await importTimeline(app, timeline({ rawSignals: signals.filter((_signal, index) => index % 2 === 0) }));
      const { link } = await importAssetsThroughLink(app, photos);
      await changeKind(app, link, "continuous");
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22));

      await changeKind(app, link, "sporadic");
      await expectSameAsComputedAgain(await queryFog(app, neighbourhood, 22));
    },
    90_000,
  );
});
