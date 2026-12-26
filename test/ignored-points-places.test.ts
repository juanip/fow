import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { App } from "../src/server/app.ts";
import { CELL_DEGREES } from "../src/server/cell-grid.ts";
import type { JournalEntry } from "../src/server/journal.ts";
import type { KnownPlaceCollection } from "../src/server/known-places.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { asCity, asNeighbourhood, asTown, asVillage, place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory, type SyntheticName, type SyntheticPlace } from "./support/geonames.ts";
import { daysAround, ignorePoints, pointsChosen, sendPreview } from "./support/ignored-points.ts";
import type { IgnoringPreview } from "../src/shared/ignoring-preview.ts";
import { metersAway } from "./support/spot.ts";
import { timelineJson, type PathStep } from "./support/timeline-builder.ts";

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

async function startWith(places: SyntheticPlace[], names: SyntheticName[] = []): Promise<void> {
  app = await startWithGazetteer(databaseUrl, geoNames, places, names);
}

/** The instant of a day of May 2024 at an hour, in UTC. */
const may = (day: number, hour = 12) =>
  `2024-05-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;

/** A Point this many meters north and east of the spot, at that time. */
function at(northMeters: number, eastMeters: number, time: string): PathStep {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, time };
}

async function travel(...path: PathStep[]): Promise<void> {
  const response = await importTimeline(app, timelineJson(path));
  expect(response.statusCode).toBe(201);
}

/** Each entry of the Journal in a line: its days and its places. */
async function told(): Promise<string[]> {
  const response = await app.inject({ method: "GET", url: "/api/journal", query: { lang: "en" } });
  expect(response.statusCode).toBe(200);
  return response
    .json<JournalEntry[]>()
    .map((entry) => `${entry.firstDay}…${entry.lastDay}: ${entry.places.map((known) => known.name).join(", ")}`);
}

/** The names of the Known Places around the spot. */
async function knownPlaces(): Promise<string[]> {
  const response = await app.inject({
    method: "GET",
    url: "/api/known-places",
    query: { west: "-59", south: "-35", east: "-58", north: "-34", zoom: "12", lang: "en" },
  });
  expect(response.statusCode).toBe(200);
  return response
    .json<KnownPlaceCollection>()
    .features.map((feature) => feature.properties.name)
    .sort();
}

const circle = (northMeters: number, eastMeters: number, days: string[]) => {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, radiusMeters: 500, days };
};

const ardencia = place(1, "Ardencia", 0, 0, asCity);
// 30 km north: a stray position there makes it known.
const corvel = place(3, "Corvel", 30_000, 0, asTown);

describe("Ignored Points in the places", () => {
  it("make places that only they made known stop being Known Places, and leave the Journal", async () => {
    await startWith([ardencia, corvel]);
    await travel(at(0, 0, may(3)), at(30_000, 0, may(4)), at(0, 0, may(5)));
    expect(await knownPlaces(), "before").toEqual(["Ardencia", "Corvel"]);
    expect(await told(), "before").toEqual([
      "2024-05-05…2024-05-05: Ardencia",
      "2024-05-04…2024-05-04: Corvel",
      "2024-05-03…2024-05-03: Ardencia",
    ]);

    await ignorePoints(app, circle(30_000, 0, ["2024-05-04"]), 1);

    expect(await knownPlaces()).toEqual(["Ardencia"]);
    expect(await told()).toEqual(["2024-05-03…2024-05-05: Ardencia"]);
  });

  it("are chosen by the local day of where they were recorded, as the Journal counts days", async () => {
    // Fourteen hours ahead of UTC: 11:00 UTC on the 1st is 01:00 of the 2nd there.
    await startWith([{ ...ardencia, timeZone: "Pacific/Kiritimati" }]);
    await travel(at(0, 0, may(1, 9)), at(0, 0, may(1, 11)));

    const { days: _all, ...around } = circle(0, 0, []);
    expect(await daysAround(app, around)).toEqual([
      { day: "2024-05-02", points: 1 },
      { day: "2024-05-01", points: 1 },
    ]);
    expect(await pointsChosen(app, circle(0, 0, ["2024-05-01"]))).toBe(1);
    expect(await ignorePoints(app, circle(0, 0, ["2024-05-02"]), 1)).toBe(1);

    expect(await told()).toEqual(["2024-05-01…2024-05-01: Ardencia"]);
  });
});

describe("The preview of ignoring Points", () => {
  it("names the Known Places that would be lost, in the language asked for, as the map knows them, and changes nothing", async () => {
    await startWith([ardencia, corvel], [{ placeId: corvel.id, language: "es", name: "Corvelia" }]);
    await travel(at(0, 0, may(3)), at(30_000, 0, may(4)), at(0, 0, may(5)));

    const response = await sendPreview(app, { ...circle(30_000, 0, ["2024-05-04"]), lang: "es" });

    expect(response.statusCode).toBe(200);
    expect(response.json<IgnoringPreview>().knownPlacesLost).toEqual([{ id: corvel.id, name: "Corvelia", kind: "town" }]);
    expect(await knownPlaces()).toEqual(["Ardencia", "Corvel"]);
    expect(await told()).toHaveLength(3);
  });

  it("names each Known Place that would be lost once, the larger kinds first and the most populated within a kind", async () => {
    // A city on the way north, where the Leg passes from one cell of the grid into the next, so that the Explored Zones
    // of both make it known; and, around the stray position, a larger town than Corvel, a village and a neighbourhood.
    const edge = Math.ceil((metersAway(25_000, 0)[0] + 90) / CELL_DEGREES) * CELL_DEGREES - 90;
    const brisquel = { ...place(4, "Brisquel", 0, 500, asCity), lat: edge };
    const dunmarrow = place(5, "Dunmarrow", 29_500, 300, { population: 90_000 });
    const eskaveth = place(6, "Eskaveth", 30_000, 200, asVillage);
    const fenlowe = place(7, "Fenlowe", 29_900, 0, asNeighbourhood);
    await startWith([ardencia, corvel, brisquel, dunmarrow, eskaveth, fenlowe]);
    await travel(at(0, 0, may(3)), at(30_000, 0, may(4)), at(0, 0, may(5)));

    const response = await sendPreview(app, circle(30_000, 0, ["2024-05-04"]));

    expect(response.statusCode).toBe(200);
    expect(response.json<IgnoringPreview>().knownPlacesLost.map((lost) => lost.name)).toEqual([
      "Brisquel",
      "Dunmarrow",
      "Corvel",
      "Eskaveth",
      "Fenlowe",
    ]);
  });

  it("leaves out a place that another trip keeps known, through an Explored Zone ignoring them leaves as it was", async () => {
    // A city 1 km east of the way north, which another trip, from the east, ends 1.5 km east of: its Legs lie in
    // other cells of the grid than the stray position's.
    const galdrin = place(4, "Galdrin", 20_000, 1_000, asCity);
    await startWith([ardencia, corvel, galdrin]);
    await travel(at(0, 0, may(3)), at(30_000, 0, may(4)), at(0, 0, may(5)), at(0, 12_000, may(6)), at(20_000, 2_500, may(7)));

    const response = await sendPreview(app, circle(30_000, 0, ["2024-05-04"]));

    expect(response.statusCode).toBe(200);
    expect(response.json<IgnoringPreview>().knownPlacesLost.map((lost) => lost.name)).toEqual(["Corvel"]);
    expect(await knownPlaces()).toContain("Galdrin");
  });
});
