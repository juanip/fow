import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import type { Rectangle } from "../src/server/fog-query.ts";
import type { KnownPlaceCollection } from "../src/server/known-places.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/server/settings.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { geoNamesDirectory, writeGeoNames, type SyntheticName, type SyntheticPlace } from "./support/geonames.ts";
import { metersAway, spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson, type PathStep } from "./support/timeline-builder.ts";

let databaseUrl: string;
let geoNames: URL;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  geoNames = await geoNamesDirectory();
});

afterEach(async () => {
  await app.close();
  await rm(geoNames, { recursive: true, force: true });
});

/** Starts the app with a Gazetteer of these places, and waits for it to be loaded. */
async function startWith(places: SyntheticPlace[], names: SyntheticName[] = []): Promise<void> {
  await writeGeoNames(geoNames, { places, names });
  app = await buildApp({ databaseUrl, geoNames });
  await vi.waitFor(
    async () => {
      const response = await app.inject({ method: "GET", url: "/api/gazetteer" });
      const report = response.json<{ places: number; refreshing: boolean }>();
      if (report.refreshing || report.places < places.length) throw new Error("Still loading");
    },
    { timeout: 4_000, interval: 20 },
  );
}

const aroundTheSpot: Rectangle = { west: spot.lon - 1, south: spot.lat - 1, east: spot.lon + 1, north: spot.lat + 1 };

function askKnownPlaces(query: Record<string, string>) {
  return app.inject({ method: "GET", url: "/api/known-places", query });
}

/** The Known Places the API gives for the rectangle, the zoom and the language. */
async function knownPlaces({
  rectangle = aroundTheSpot,
  zoom = 14,
  lang = "es",
}: { rectangle?: Rectangle; zoom?: number; lang?: string } = {}): Promise<KnownPlaceCollection["features"]> {
  const response = await askKnownPlaces({
    west: String(rectangle.west),
    south: String(rectangle.south),
    east: String(rectangle.east),
    north: String(rectangle.north),
    zoom: String(zoom),
    lang,
  });
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toMatch(/^application\/geo\+json/);
  const collection = response.json<KnownPlaceCollection>();
  expect(collection.type).toBe("FeatureCollection");
  return collection.features;
}

/** The names of the Known Places the API gives, sorted. */
async function knownNames(query: Parameters<typeof knownPlaces>[0] = {}): Promise<string[]> {
  return (await knownPlaces(query)).map((feature) => feature.properties.name).sort();
}

const at = ([lat, lon]: [number, number], time = spot.time): PathStep => ({ lat, lon, time });

/** Imports a single Point this many meters north and east of the spot. */
async function visit(northMeters: number, eastMeters: number): Promise<void> {
  const response = await importTimeline(app, timelineJson([at(metersAway(northMeters, eastMeters))]));
  expect(response.statusCode).toBe(201);
}

/** An invented place this many meters north and east of the spot (ADR 0003). */
function place(id: number, name: string, northMeters: number, eastMeters: number, rest: Partial<SyntheticPlace> = {}) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { id, name, lat, lon, ...rest } satisfies SyntheticPlace;
}

const asCity = { population: 500_000 };
const asTown = { population: 40_000 };
const asVillage = { population: 2_000 };
const asNeighbourhood = { featureCode: "PPLX", population: 8_000 };

describe("Known Places", () => {
  it("are the places entered, and not those skirted beyond their kind's distance", async () => {
    // Ardencia's centre lies 1.8 km from the Point; Belvane's, 2.3 km: a city is known within 2 km.
    await startWith([place(1, "Ardencia", 1_800, 0, asCity), place(2, "Belvane", -2_300, 0, asCity)]);

    await visit(0, 0);

    expect(await knownNames()).toEqual(["Ardencia"]);
  });

  it("are reported as GeoJSON points at the place, with its kind and name", async () => {
    const ardencia = place(1, "Ardencia", 0, 0, asCity);
    await startWith([ardencia]);

    await visit(0, 0);

    expect(await knownPlaces()).toEqual([
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [ardencia.lon, ardencia.lat] },
        properties: { id: 1, kind: "city", name: "Ardencia" },
      },
    ]);
  });

  it.each([
    // The Explored Zone reaches the Sight Radius (100 m) beyond the Point.
    ["a city", asCity, 2_000],
    ["a town", asTown, 1_000],
    ["a village", asVillage, 500],
    ["a neighbourhood", asNeighbourhood, 300],
  ])("are %s with Explored Zone within its distance (%i m), and not beyond it", async (_kind, kind, meters) => {
    await startWith([place(1, "Within", meters - 50, 0, kind), place(2, "Beyond", -(meters + 150), 0, kind)]);

    await visit(0, 0);

    expect(await knownNames()).toEqual(["Within"]);
  });

  it("aren't the places under a flight: the Transit Zone makes none known", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity), place(2, "Corvel", 0, 0, asTown)]);

    // 60 km due north, right over them, in 5 minutes: 720 km/h.
    const response = await importTimeline(
      app,
      timelineJson([
        at(metersAway(-30_000, 0), "2024-05-01T10:00:00.000Z"),
        at(metersAway(30_000, 0), "2024-05-01T10:05:00.000Z"),
      ]),
    );
    expect(response.statusCode).toBe(201);

    expect(await knownNames()).toEqual([]);
  });

  it("aren't made by Imprecise Points", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity)]);

    const [lat, lon] = metersAway(0, 0);
    const response = await importTimeline(
      app,
      timeline({ rawSignals: [positionSignal({ lat, lon, time: spot.time, accuracyMeters: 500 })] }),
    );
    expect(response.json()).toMatchObject({ read: 1, imprecise: 1 });

    expect(await knownNames()).toEqual([]);
  });

  it("are named in the language asked for, or GeoNames' name where they have none in it", async () => {
    await startWith(
      [place(1, "Ardencia", 0, 0, asCity), place(2, "Belvane", 0, 300, asTown)],
      [
        { placeId: 1, language: "es", name: "Ardencia la Vieja", preferred: true },
        { placeId: 1, language: "en", name: "Old Ardencia", preferred: true },
      ],
    );

    await visit(0, 0);

    expect(await knownNames({ lang: "es" })).toEqual(["Ardencia la Vieja", "Belvane"]);
    expect(await knownNames({ lang: "en" })).toEqual(["Belvane", "Old Ardencia"]);
  });

  it("of lower kinds are dropped as the map zooms out", async () => {
    await startWith([
      place(1, "City", 0, 0, asCity),
      place(2, "Town", 0, 100, asTown),
      place(3, "Village", 100, 0, asVillage),
      place(4, "Neighbourhood", -100, 0, asNeighbourhood),
    ]);

    await visit(0, 0);

    expect(await knownNames({ zoom: 3 })).toEqual(["City"]);
    expect(await knownNames({ zoom: 8 })).toEqual(["City", "Town"]);
    expect(await knownNames({ zoom: 11 })).toEqual(["City", "Town", "Village"]);
    expect(await knownNames({ zoom: 14 })).toEqual(["City", "Neighbourhood", "Town", "Village"]);
  });

  it("are only those in the rectangle", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity), place(2, "Belvane", 0, 1_000, asCity)]);

    await visit(0, 0);

    const [, east] = metersAway(0, 500);
    expect(await knownNames({ rectangle: { ...aroundTheSpot, east } })).toEqual(["Ardencia"]);
  });

  it("follow a change of a kind's distance, with no Import", async () => {
    await startWith([place(1, "Corvel", 1_300, 0, asTown)]);
    await visit(0, 0);
    expect(await knownNames()).toEqual([]);

    const settings = await app.inject({ method: "GET", url: "/api/settings" });
    const response = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { ...settings.json<Settings>(), knownTownDistanceMeters: 1_500 },
    });
    expect(response.statusCode).toBe(200);

    expect(await knownNames()).toEqual(["Corvel"]);
  });

  it("are none while the Gazetteer is empty", async () => {
    app = await buildApp({ databaseUrl, settings: DEFAULT_SETTINGS });

    await visit(0, 0);

    expect(await knownNames()).toEqual([]);
  });

  it.each([
    ["no language", { lang: undefined }],
    ["a language the app doesn't speak", { lang: "fr" }],
    ["no zoom", { zoom: undefined }],
    ["west past east", { west: "10", east: "-10" }],
  ])("are refused for %s", async (_case, changes) => {
    await startWith([]);
    const query: Record<string, string | undefined> = {
      west: "-10",
      south: "-10",
      east: "10",
      north: "10",
      zoom: "5",
      lang: "es",
      ...changes,
    };

    const response = await askKnownPlaces(
      Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    );

    expect(response.statusCode).toBe(400);
  });
});
