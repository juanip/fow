import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import type { JournalEntry } from "../src/server/journal.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/server/settings.ts";
import { importTimeline } from "./support/api.ts";
import { syntheticAsset } from "./support/fake-immich.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import {
  asCity,
  asNeighbourhood,
  asTown,
  asVillage,
  place,
  refreshGazetteer,
  startWithGazetteer,
} from "./support/gazetteer-app.ts";
import { geoNamesDirectory, type SyntheticName, type SyntheticPlace } from "./support/geonames.ts";
import { changeKind, importAssets, importAssetsThroughLink } from "./support/immich.ts";
import { recordLivePoints, SESSION } from "./support/live-exploration.ts";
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

/** Starts the app with a Gazetteer of these places, and waits for it to be loaded. */
async function startWith(places: SyntheticPlace[], names: SyntheticName[] = []): Promise<void> {
  app = await startWithGazetteer(databaseUrl, geoNames, places, names);
}

/** The instant of a day of May 2024 at an hour, in UTC (the time zone of the invented places unless told otherwise). */
const may = (day: number, hour = 12, minute = 0) =>
  `2024-05-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;

/** A Point this many meters north and east of the spot, at that time. */
function at(northMeters: number, eastMeters: number, time: string): PathStep {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, time };
}

/** Imports these Points, as one path. */
async function travel(...path: PathStep[]): Promise<void> {
  const response = await importTimeline(app, timelineJson(path));
  expect(response.statusCode).toBe(201);
}

/** Imports photos taken at these Points, through a link as a Sporadic Source. */
async function photograph(...photos: PathStep[]): Promise<void> {
  await importAssets(
    app,
    photos.map(({ lat, lon, time }) => syntheticAsset({ lat, lon, takenAt: time })),
  );
}

/** The Journal as the API gives it, in a language. */
async function journal(lang = "es"): Promise<JournalEntry[]> {
  const response = await app.inject({ method: "GET", url: "/api/journal", query: { lang } });
  expect(response.statusCode).toBe(200);
  return response.json<JournalEntry[]>();
}

/** Each entry of the Journal in a line: its days, its places (or near which) and the places it went via. */
async function told(lang = "es"): Promise<string[]> {
  return (await journal(lang)).map((entry) => {
    const places = entry.places.map((place) => (place.near ? `near ${place.name}` : place.name)).join(", ");
    const via = entry.via.length > 0 ? ` via ${entry.via.map((place) => place.name).join(", ")}` : "";
    return `${entry.firstDay}…${entry.lastDay}: ${places}${via}`;
  });
}

const ardencia = place(1, "Ardencia", 0, 0, asCity);
const belvane = place(2, "Belvane", 60_000, 0, asCity);
const AT_ARDENCIA = [0, 0] as const;
const AT_BELVANE = [60_000, 0] as const;

describe("The Journal", () => {
  it("tells days in a single place as one entry, from its first day to its last", async () => {
    await startWith([ardencia]);

    await travel(at(...AT_ARDENCIA, may(3)), at(...AT_ARDENCIA, may(4, 9)), at(...AT_ARDENCIA, may(5, 18)));

    expect(await journal()).toEqual([
      {
        firstDay: "2024-05-03",
        lastDay: "2024-05-05",
        places: [{ id: 1, name: "Ardencia", kind: "city", near: false, position: [ardencia.lon, ardencia.lat] }],
        via: [],
        bounds: [ardencia.lon, ardencia.lat, ardencia.lon, ardencia.lat],
      },
    ]);
  });

  it("is empty with no History", async () => {
    await startWith([ardencia]);

    expect(await journal()).toEqual([]);
  });

  it("is empty while the Gazetteer is", async () => {
    app = await buildApp({ databaseUrl, settings: DEFAULT_SETTINGS });

    await travel(at(...AT_ARDENCIA, may(3)));

    expect(await journal()).toEqual([]);
  });

  it("gives a travel day to the entry of each place it was in", async () => {
    await startWith([ardencia, belvane]);

    await travel(
      at(...AT_ARDENCIA, may(3)),
      at(...AT_ARDENCIA, may(5, 8)),
      at(...AT_BELVANE, may(5, 18)),
      at(...AT_BELVANE, may(7)),
    );

    expect(await told()).toEqual(["2024-05-05…2024-05-07: Belvane", "2024-05-03…2024-05-05: Ardencia"]);
  });

  it("lists the towns only passed through on a travel day as via, in that day's entries", async () => {
    await startWith([
      ardencia,
      belvane,
      place(3, "Corvel", 20_000, 0, asTown),
      place(4, "Dunmere", 40_000, 0, asVillage),
    ]);

    await travel(
      at(...AT_ARDENCIA, may(3)),
      at(...AT_ARDENCIA, may(5, 8)),
      at(20_000, 0, may(5, 10)),
      at(40_000, 0, may(5, 12)),
      at(...AT_BELVANE, may(5, 18)),
      at(...AT_BELVANE, may(7)),
    );

    expect(await told()).toEqual([
      "2024-05-05…2024-05-07: Belvane via Corvel, Dunmere",
      "2024-05-03…2024-05-05: Ardencia via Corvel, Dunmere",
    ]);
  });

  it("bounds an entry by its places and those it went via", async () => {
    const dunmere = place(4, "Dunmere", 40_000, 3_000, asVillage);
    await startWith([ardencia, belvane, dunmere]);

    await travel(
      at(...AT_ARDENCIA, may(3)),
      at(40_000, 3_000, may(4, 12)),
      at(...AT_BELVANE, may(4, 18)),
      at(...AT_BELVANE, may(5)),
    );

    expect(await told()).toEqual(["2024-05-04…2024-05-05: Belvane via Dunmere", "2024-05-03…2024-05-03: Ardencia"]);
    const [toBelvane] = await journal();
    expect(toBelvane?.bounds).toEqual([belvane.lon, dunmere.lat, dunmere.lon, belvane.lat]);
  });

  it("gives a place of a single day its own entry when no other entry has that day", async () => {
    await startWith([ardencia, place(3, "Corvel", 20_000, 0, asTown)]);

    await travel(at(...AT_ARDENCIA, may(3)), at(...AT_ARDENCIA, may(4)), at(20_000, 0, may(8)), at(20_000, 0, may(8, 15)));

    expect(await told()).toEqual(["2024-05-08…2024-05-08: Corvel", "2024-05-03…2024-05-04: Ardencia"]);
  });

  it("merges places told on the same days into one entry, the larger kinds first", async () => {
    await startWith([place(5, "Eastholm", 0, 900, asTown), ardencia]);

    await travel(at(...AT_ARDENCIA, may(3)), at(...AT_ARDENCIA, may(4)));

    expect(await told()).toEqual(["2024-05-03…2024-05-04: Ardencia, Eastholm"]);
  });

  it("isn't broken by days without Points between days in the same place", async () => {
    await startWith([ardencia]);

    await travel(at(...AT_ARDENCIA, may(3)), at(...AT_ARDENCIA, may(6)));

    expect(await told()).toEqual(["2024-05-03…2024-05-06: Ardencia"]);
  });

  // Nor does the Leg from the last Point of one day to the first of another bring either place into the other day.
  it("is broken by a day elsewhere between days in the same place", async () => {
    await startWith([ardencia, belvane]);

    await travel(at(...AT_ARDENCIA, may(3)), at(...AT_BELVANE, may(4)), at(...AT_ARDENCIA, may(6)));

    expect(await told()).toEqual([
      "2024-05-06…2024-05-06: Ardencia",
      "2024-05-04…2024-05-04: Belvane",
      "2024-05-03…2024-05-03: Ardencia",
    ]);
  });

  it("tells a day away from any town as near the closest one, of the kinds the Journal tells", async () => {
    await startWith([
      place(6, "Old Quarter", 0, 0, asNeighbourhood),
      place(7, "Fennick", 0, 5_000, asVillage),
      place(8, "Garrow", 0, -8_000, asTown),
    ]);

    await travel(at(0, 0, may(3)), at(0, 0, may(3, 15)));

    expect(await told()).toEqual(["2024-05-03…2024-05-03: near Fennick"]);
  });

  it("counts days in the local time of the nearest place", async () => {
    // Fourteen hours ahead of UTC: 09:00 UTC is 23:00 there, and 11:00 UTC is 01:00 of the next day.
    await startWith([{ ...ardencia, timeZone: "Pacific/Kiritimati" }]);

    await travel(at(...AT_ARDENCIA, may(1, 9)), at(...AT_ARDENCIA, may(1, 11)));

    expect(await told()).toEqual(["2024-05-01…2024-05-02: Ardencia"]);
  });

  it("leaves flights out, and the days spent only flying", async () => {
    const corvel = place(3, "Corvel", 400_000, 0, asCity);
    const farBelvane = place(2, "Belvane", 9_000_000, 0, asCity);
    await startWith([ardencia, corvel, farBelvane]);

    await travel(
      at(...AT_ARDENCIA, may(3)),
      at(...AT_ARDENCIA, may(3, 22)),
      // Right over Corvel, at 400 km/h.
      at(400_000, 0, may(3, 23)),
      // A whole day in the air, over no place.
      at(5_000_000, 0, may(4, 12)),
      at(9_000_000, 0, may(5, 0, 30)),
      at(9_000_000, 0, may(5, 12)),
    );

    expect(await told()).toEqual(["2024-05-05…2024-05-05: Belvane", "2024-05-03…2024-05-03: Ardencia"]);
  });

  it("leaves out a place passed between Points recorded at the same moment, far apart", async () => {
    const corvel = place(3, "Corvel", 400_000, 0, asCity);
    const nearerBelvane = place(2, "Belvane", 1_500_000, 0, asCity);
    await startWith([ardencia, corvel, nearerBelvane]);

    // A flight its Source told as visits, the end of each recorded at the same moment as the start of the next.
    await travel(
      at(...AT_ARDENCIA, may(3)),
      at(...AT_ARDENCIA, may(3, 22)),
      at(400_000, 0, may(3, 22)),
      at(1_500_000, 0, may(3, 22)),
      at(1_500_000, 0, may(5, 12)),
    );

    expect(await told()).toEqual(["2024-05-03…2024-05-05: Belvane via Ardencia"]);
  });

  it("tells the places of photos", async () => {
    await startWith([ardencia, belvane]);

    await travel(at(...AT_ARDENCIA, may(3)));
    await photograph(at(...AT_BELVANE, may(10)));

    expect(await told()).toEqual(["2024-05-10…2024-05-10: Belvane", "2024-05-03…2024-05-03: Ardencia"]);
  });

  it("leaves flights out though a photo was taken in the air", async () => {
    const corvel = place(3, "Corvel", 400_000, 0, asCity);
    const farBelvane = place(2, "Belvane", 9_000_000, 0, asCity);
    await startWith([ardencia, corvel, farBelvane]);

    await travel(
      at(...AT_ARDENCIA, may(3)),
      at(...AT_ARDENCIA, may(3, 22)),
      at(400_000, 0, may(3, 23)),
      at(5_000_000, 0, may(4, 12)),
      at(9_000_000, 0, may(5, 0, 30)),
      at(9_000_000, 0, may(5, 12)),
    );
    // Through the window, over no place, just after flying over Corvel.
    await photograph(at(600_000, 0, may(3, 23, 30)));

    expect(await told()).toEqual(["2024-05-05…2024-05-05: Belvane", "2024-05-03…2024-05-03: Ardencia"]);
    // Importing the photo recomputes all the zones, those of 9,000 km of flights among them, as long as Imports don't
    // update Inferred Legs incrementally.
  }, 20_000);

  it("leaves a Leg from one day to another out of the later day, though a photo was taken on it first", async () => {
    await startWith([ardencia, belvane]);

    await travel(at(...AT_ARDENCIA, may(3)), at(...AT_BELVANE, may(5)));
    await photograph(at(...AT_BELVANE, may(5, 11)));

    expect(await told()).toEqual(["2024-05-05…2024-05-05: Belvane", "2024-05-03…2024-05-03: Ardencia"]);
  });

  it("lists the newest entries first", async () => {
    await startWith([ardencia, belvane, place(3, "Corvel", 20_000, 0, asTown)]);

    await travel(at(...AT_ARDENCIA, may(3)), at(20_000, 0, may(20)), at(...AT_BELVANE, "2024-06-10T12:00:00.000Z"));

    expect(await told()).toEqual([
      "2024-06-10…2024-06-10: Belvane",
      "2024-05-20…2024-05-20: Corvel",
      "2024-05-03…2024-05-03: Ardencia",
    ]);
  });

  it("follows an Import", async () => {
    await startWith([ardencia, belvane]);
    await travel(at(...AT_ARDENCIA, may(3)));
    expect(await told()).toEqual(["2024-05-03…2024-05-03: Ardencia"]);

    await travel(at(...AT_BELVANE, may(10)));

    expect(await told()).toEqual(["2024-05-10…2024-05-10: Belvane", "2024-05-03…2024-05-03: Ardencia"]);
  });

  it("follows Live Exploration, with no Import", async () => {
    await startWith([ardencia, belvane]);
    await travel(at(...AT_ARDENCIA, may(3)));
    expect(await told()).toEqual(["2024-05-03…2024-05-03: Ardencia"]);

    const [lat, lon] = metersAway(...AT_BELVANE);
    await recordLivePoints(app, [{ lat, lon, accuracyMeters: 10, recordedAt: may(10), liveSession: SESSION }]);

    expect(await told()).toEqual(["2024-05-10…2024-05-10: Belvane", "2024-05-03…2024-05-03: Ardencia"]);
  });

  it("follows a change of a link's kind, with no Import", async () => {
    await startWith([ardencia, belvane, place(3, "Corvel", 30_000, 0, asTown)]);
    const { link } = await importAssetsThroughLink(
      app,
      [at(...AT_ARDENCIA, may(5, 8)), at(...AT_BELVANE, may(5, 12))].map(({ lat, lon, time }) =>
        syntheticAsset({ lat, lon, takenAt: time }),
      ),
    );
    expect(await told()).toEqual(["2024-05-05…2024-05-05: Ardencia, Belvane"]);

    await changeKind(app, link, "continuous");

    expect(await told()).toEqual(["2024-05-05…2024-05-05: Ardencia, Belvane, Corvel"]);
  });

  it("follows a change of Settings, with no Import", async () => {
    await startWith([place(3, "Corvel", 1_300, 0, asTown)]);
    await travel(at(0, 0, may(3)));
    expect(await told()).toEqual(["2024-05-03…2024-05-03: near Corvel"]);

    const settings = await app.inject({ method: "GET", url: "/api/settings" });
    const response = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { ...settings.json<Settings>(), knownTownDistanceMeters: 1_500 },
    });
    expect(response.statusCode).toBe(200);

    expect(await told()).toEqual(["2024-05-03…2024-05-03: Corvel"]);
  });

  it("names places in the language asked for", async () => {
    await startWith(
      [ardencia, place(5, "Eastholm", 0, 900, asTown)],
      [
        { placeId: 1, language: "es", name: "Ardencia la Vieja", preferred: true },
        { placeId: 1, language: "en", name: "Old Ardencia", preferred: true },
      ],
    );

    await travel(at(...AT_ARDENCIA, may(3)));

    expect(await told("es")).toEqual(["2024-05-03…2024-05-03: Ardencia la Vieja, Eastholm"]);
    expect(await told("en")).toEqual(["2024-05-03…2024-05-03: Old Ardencia, Eastholm"]);
  });

  it("keeps the names and position a place had when it entered it, though the Gazetteer is refreshed", async () => {
    const names: SyntheticName[] = [
      { placeId: 1, language: "es", name: "Ardencia la Vieja", preferred: true },
      { placeId: 1, language: "en", name: "Old Ardencia", preferred: true },
    ];
    await startWith([ardencia], names);
    await travel(at(...AT_ARDENCIA, may(3)));

    const renamed = place(1, "Ardencia Nova", 200, 0, asCity);
    await refreshGazetteer(
      app,
      geoNames,
      // A place new to the Gazetteer enters the Journal with the names it has now.
      [renamed, place(5, "Eastholm", 0, 900, asTown)],
      [
        { placeId: 1, language: "es", name: "Ardencia la Nueva", preferred: true },
        { placeId: 1, language: "en", name: "New Ardencia", preferred: true },
      ],
    );

    expect(await told("es")).toEqual(["2024-05-03…2024-05-03: Ardencia la Vieja, Eastholm"]);
    expect(await told("en")).toEqual(["2024-05-03…2024-05-03: Old Ardencia, Eastholm"]);
    const [entry] = await journal();
    expect(entry?.places[0]?.position).toEqual([ardencia.lon, ardencia.lat]);
  });

  it.each([
    ["no language", {}],
    ["a language the app doesn't speak", { lang: "fr" }],
  ])("is refused for %s", async (_case, query) => {
    await startWith([]);

    const response = await app.inject({ method: "GET", url: "/api/journal", query });

    expect(response.statusCode).toBe(400);
  });
});
