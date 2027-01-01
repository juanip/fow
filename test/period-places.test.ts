import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../src/server/app.ts";
import type { KnownPlaceCollection } from "../src/server/known-places.ts";
import type { Settings } from "../src/server/settings.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { asCity, asTown, asVillage, place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory, type SyntheticName, type SyntheticPlace } from "./support/geonames.ts";
import { greatCircleArc } from "./support/great-circle.ts";
import { ignoreAllChosen } from "./support/ignored-points.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { askPlaces, placeNames, sendPeriod } from "./support/period.ts";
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
  app = await startWithGazetteer(databaseUrl, geoNames, places, names);
}

/** A Point this many meters north and east of the spot, at that time (the first of May, in Buenos Aires). */
function at(northMeters: number, eastMeters: number, time: string): PathStep {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, time };
}

/** The position, rounded as the tests compare them, of the place this many meters north and east of the spot. */
const there = (northMeters: number, eastMeters: number): [number, number] => {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return [Number(lat.toFixed(4)), Number(lon.toFixed(4))];
};

async function travel(...path: PathStep[]): Promise<void> {
  const response = await importTimeline(app, timelineJson(path));
  expect(response.statusCode, response.body).toBe(201);
}

const MAY_1ST = ["2024-05-01", "2024-05-01"] as const;

describe("The Known Places of a Period", () => {
  it("are the places its Points make known, each with the Point that made it known", async () => {
    // A city is known within 2 km of its position, a Point's Sight Radius counted.
    await startWith([place(1, "Ardencia", 1_800, 0, asCity), place(2, "Belvane", -2_300, 0, asCity)]);

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"));

    expect(await askPlaces(app, ...MAY_1ST)).toEqual([
      { name: "Ardencia", kind: "city", madeBy: { point: there(0, 0) }, moment: 0 },
    ]);
  });

  it("are made known by the Point of the Period that reaches them first", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity)]);

    // A photo far from Ardencia, then close to it, then at it: the second Point is the first within its reach, and the
    // Leg that joins it with the third is no earlier.
    await importAssets(app, [photoAt(0, -60_000, "2024-05-01T08:00:00.000-03:00")]);
    await travel(at(0, 1_000, "2024-05-01T12:00:00.000-03:00"), at(0, 0, "2024-05-01T13:00:00.000-03:00"));

    expect(await askPlaces(app, ...MAY_1ST)).toMatchObject([{ name: "Ardencia", madeBy: { point: there(0, 1_000) }, moment: 1 }]);
  });

  it("are those of its own days: a place known from other days alone has no name", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity), place(2, "Belvane", 0, 30_000, asCity)]);

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 30_000, "2024-05-03T10:00:00.000-03:00"));

    expect(await placeNames(app, "2024-05-01", "2024-05-01")).toEqual(["Ardencia"]);
    expect(await placeNames(app, "2024-05-02", "2024-05-03")).toEqual(["Belvane"]);
    expect(await placeNames(app, "2024-05-01", "2024-05-03")).toEqual(["Ardencia", "Belvane"]);
    expect(await placeNames(app, "2024-05-04", "2024-05-05")).toEqual([]);
  });

  it("follow the Settings' distance of each kind", async () => {
    // The Explored Zone reaches the Sight Radius (100 m) beyond the Point: a town is known within 1 km.
    await startWith([place(1, "Corvel", 1_300, 0, asTown), place(2, "Dunmore", 900, 0, asTown)]);
    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"));
    expect(await placeNames(app, ...MAY_1ST)).toEqual(["Dunmore"]);

    const settings = await app.inject({ method: "GET", url: "/api/settings" });
    const response = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { ...settings.json<Settings>(), knownTownDistanceMeters: 1_500 },
    });
    expect(response.statusCode).toBe(200);

    expect(await placeNames(app, ...MAY_1ST)).toEqual(["Corvel", "Dunmore"]);
  });

  it("can be made known by a Leg alone, telling the Leg and how far along it the place comes within reach", async () => {
    // The Leg runs 2 km east in 20 minutes. A village is known within 500 m, the Sight Radius counted: 600 m. Fraleigh
    // lies 300 m off the Leg's middle, so it comes within reach 520 m (a quarter of the Leg, near enough) before it.
    await startWith([place(1, "Fraleigh", 300, 1_000, asVillage)]);

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 2_000, "2024-05-01T10:20:00.000-03:00"));

    const [fraleigh, ...others] = await askPlaces(app, ...MAY_1ST);
    expect(others).toEqual([]);
    expect(fraleigh?.name).toBe("Fraleigh");
    expect(fraleigh?.madeBy).toMatchObject({ leg: { from: there(0, 0), to: there(0, 2_000) } });
    expect((fraleigh?.madeBy as { along: number }).along).toBeCloseTo(0.24, 1);
    expect(fraleigh?.moment).toBeCloseTo(0.24, 1);
  });

  it("can be made known by a long Leg, under the middle of its great-circle arc, as on the Full Map", async () => {
    // About 456 km due east at 35° S in 14 hours, slower than the Exploration Speed. Its arc bows some 3 km toward the
    // pole from the straight line between its ends: farther than a village's or a city's reach.
    const from = { lat: -35, lon: -63 };
    const to = { lat: -35, lon: -58 };
    const [lat, lon] = greatCircleArc(from, to).at(0.5);
    await startWith([
      { id: 1, name: "Galdor", lat, lon, ...asCity },
      { id: 2, name: "Hollin", lat, lon, ...asVillage },
    ]);

    await travel({ ...from, time: "2024-05-01T05:00:00.000-03:00" }, { ...to, time: "2024-05-01T19:00:00.000-03:00" });

    const known = await askPlaces(app, ...MAY_1ST);
    expect(known.map((reached) => reached.name)).toEqual(["Galdor", "Hollin"]);
    for (const { name, madeBy } of known) {
      expect(madeBy, name).toMatchObject({ leg: { from: [-35, -63], to: [-35, -58] } });
      expect((madeBy as { along: number }).along, name).toBeCloseTo(0.5, 1);
    }
    const full = await app.inject({
      method: "GET",
      url: "/api/known-places",
      query: { west: String(lon - 0.5), south: String(lat - 0.5), east: String(lon + 0.5), north: String(lat + 0.5), zoom: "14", lang: "es" },
    });
    expect(full.json<KnownPlaceCollection>().features.map((feature) => feature.properties.name).toSorted()).toEqual([
      "Galdor",
      "Hollin",
    ]);
  });

  it("are made known where a Leg that skips Points reaches its end, as it clears whole there", async () => {
    await startWith([place(1, "Fraleigh", 300, 1_000, asVillage)]);

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"), at(0, 2_000, "2024-05-01T10:20:00.000-03:00"));
    // A photo, far from the Leg, between its ends in time: the Leg skips it.
    await importAssets(app, [photoAt(20_000, 1_000, "2024-05-01T10:10:00.000-03:00")]);

    const [fraleigh, ...others] = await askPlaces(app, ...MAY_1ST);
    expect(others).toEqual([]);
    expect(fraleigh).toMatchObject({
      name: "Fraleigh",
      madeBy: { leg: { from: there(0, 0), to: there(0, 2_000) }, along: 1 },
      moment: 2,
    });
  });

  it("aren't the places under a flight: the Transit Zone makes none known", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity), place(2, "Corvel", 0, 0, asTown)]);

    // 60 km due north, right over them, in 5 minutes: 720 km/h.
    await travel(at(-30_000, 0, "2024-05-01T10:00:00.000-03:00"), at(30_000, 0, "2024-05-01T10:05:00.000-03:00"));

    expect(await askPlaces(app, ...MAY_1ST)).toEqual([]);
  });

  it("aren't the places an Inferred Leg passes by: the Inferred Zone makes none known", async () => {
    // Corvel lies half way between two photos 6 km apart, 3 km from either: a town is known within 1 km.
    await startWith([place(1, "Corvel", 0, 3_000, asTown)]);

    // 6 km in 20 minutes: 18 km/h.
    await importAssets(app, [
      photoAt(0, 0, "2024-05-01T10:00:00.000-03:00"),
      photoAt(0, 6_000, "2024-05-01T10:20:00.000-03:00"),
    ]);

    expect(await askPlaces(app, ...MAY_1ST)).toEqual([]);
  });

  it("aren't made by Imprecise Points, nor by Ignored ones", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity), place(2, "Belvane", 0, 10_000, asCity)]);

    const [lat, lon] = metersAway(0, 0);
    const response = await importTimeline(
      app,
      timeline({ rawSignals: [positionSignal({ lat, lon, time: spot.time, accuracyMeters: 500 })] }),
    );
    expect(response.json()).toMatchObject({ read: 1, imprecise: 1 });
    await travel(at(0, 10_000, "2024-05-01T10:00:00.000-03:00"));
    const [belvaneLat, belvaneLon] = metersAway(0, 10_000);
    expect(await ignoreAllChosen(app, { lat: belvaneLat, lon: belvaneLon, radiusMeters: 100, days: ["2024-05-01"] })).toBe(1);

    expect(await askPlaces(app, ...MAY_1ST)).toEqual([]);
  });

  it("are named in the language asked for, or GeoNames' name where they have none in it", async () => {
    await startWith(
      [place(1, "Ardencia", 0, 0, asCity), place(2, "Belvane", 0, 300, asTown)],
      [
        { placeId: 1, language: "es", name: "Ardencia la Vieja", preferred: true },
        { placeId: 1, language: "en", name: "Old Ardencia", preferred: true },
      ],
    );

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"));

    expect(await placeNames(app, ...MAY_1ST, "es")).toEqual(["Ardencia la Vieja", "Belvane"]);
    expect(await placeNames(app, ...MAY_1ST, "en")).toEqual(["Belvane", "Old Ardencia"]);
  });

  it("come the larger kinds first, and the most populated first within a kind", async () => {
    await startWith([
      place(1, "Small village", 0, 0, asVillage),
      place(2, "Town", 100, 0, asTown),
      place(3, "Big village", -100, 0, { population: 5_000 }),
      place(4, "City", 0, 100, asCity),
    ]);

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"));

    expect((await askPlaces(app, ...MAY_1ST)).map((known) => known.name)).toEqual(["City", "Town", "Big village", "Small village"]);
  });

  it("of a Period as long as the History are the full map's", async () => {
    await startWith([
      place(1, "Ardencia", 0, 0, asCity),
      place(2, "Belvane", 0, 3_000, asTown),
      place(3, "Corvel", 550, 6_000, asVillage),
      place(4, "Dunmore", -50_000, 0, asCity),
      place(5, "Elsby", 0, 100_000, asCity),
    ]);
    await travel(
      at(0, 0, "2024-05-01T10:00:00.000-03:00"),
      at(0, 3_000, "2024-05-01T10:30:00.000-03:00"),
      at(0, 6_000, "2024-05-03T10:00:00.000-03:00"),
      // A flight over Elsby, and landing short of it.
      at(0, 60_000, "2024-05-03T10:30:00.000-03:00"),
      at(0, 61_000, "2024-05-04T10:30:00.000-03:00"),
    );
    await importAssets(app, [photoAt(30_000, 1_000, "2024-05-02T10:10:00.000-03:00")]);

    const [west, south, east, north] = [spot.lon - 2, spot.lat - 2, spot.lon + 2, spot.lat + 2];
    const full = await app.inject({
      method: "GET",
      url: "/api/known-places",
      query: { west: String(west), south: String(south), east: String(east), north: String(north), zoom: "14", lang: "es" },
    });
    const fullMap = full.json<KnownPlaceCollection>().features.map((feature) => feature.properties.name);

    const period = await placeNames(app, "2024-05-01", "2024-05-04");
    expect(period).toEqual(fullMap.toSorted());
    expect(period).toEqual(["Ardencia", "Belvane", "Corvel"]);
  });

  it("are none in a Period without Points, nor while the Gazetteer is empty", async () => {
    await startWith([place(1, "Ardencia", 0, 0, asCity)]);
    expect(await askPlaces(app, ...MAY_1ST)).toEqual([]);

    await travel(at(0, 0, "2024-05-01T10:00:00.000-03:00"));
    expect(await askPlaces(app, "2024-05-02", "2024-05-02")).toEqual([]);
  });

  it.each([
    ["no language", undefined],
    ["a language the app doesn't speak", "fr"],
  ])("are refused for %s", async (_case, lang) => {
    await startWith([]);
    const query = { from: "2024-05-01", to: "2024-05-01", ...(lang ? { lang } : {}) };

    const response = await app.inject({ method: "GET", url: "/api/period", query });

    expect(response.statusCode).toBe(400);
    expect((await sendPeriod(app, { from: "2024-05-01", to: "2024-05-01" })).statusCode).toBe(200);
  });
});
