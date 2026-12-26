import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import {
  historyIsEmpty,
  importTimeline,
  isExplored,
  lastPoint,
  listImports,
  zonesAt,
} from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { syntheticAsset } from "./support/fake-immich.ts";
import { ignorePoints, pointsChosen, sendIgnore, type PointChoice } from "./support/ignored-points.ts";
import { importAssets } from "./support/immich.ts";
import { livePoint, recordLivePoints } from "./support/live-exploration.ts";
import { metersAway } from "./support/spot.ts";
import { positionSignal, timeline } from "./support/timeline-builder.ts";
import { storeCircles, whileTheOverviewIsBeingRefreshed } from "./support/zones.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** The moment this many minutes after 10:00 (UTC-3) on a day of May 2024, the 1st unless told otherwise. */
function timeOf(minutes: number, day = 1): string {
  return new Date(Date.parse(`2024-05-0${String(day)}T10:00:00.000-03:00`) + minutes * 60_000).toISOString();
}

/** A raw position signal this many meters north and east of the spot, this many minutes after 10:00 on a day. */
function position(northMeters: number, eastMeters: number, minutes: number, { day = 1, accuracyMeters = 10 } = {}) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return positionSignal({ lat, lon, time: timeOf(minutes, day), accuracyMeters });
}

/** A raw position signal at a latitude and longitude, this many minutes after 10:00 on May 1st. */
const at = (lat: number, lon: number, minutes: number) => positionSignal({ lat, lon, time: timeOf(minutes) });

/** A photo taken this many meters north and east of the spot, this many minutes after 10:00 on May 1st. */
function photo(northMeters: number, eastMeters: number, minutes: number) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return syntheticAsset({ lat, lon, takenAt: timeOf(minutes) });
}

async function importPositions(...rawSignals: unknown[]) {
  const response = await importTimeline(app, timeline({ rawSignals }));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ new: number; duplicates: number }>();
}

/** The zones the place this many meters north and east of the spot shows as. */
const zonesAtMeters = (northMeters: number, eastMeters: number) => zonesAt(app, ...metersAway(northMeters, eastMeters));

/** A zoom level from which the map is seen from far: it shows the overview of the zones. */
const FAR_ZOOM = 10;

/** Whether the place this many meters north and east of the spot shows as explored. */
const isExploredAtMeters = (northMeters: number, eastMeters: number) =>
  isExplored(app, ...metersAway(northMeters, eastMeters));

/** A circle of this radius around the place this many meters north and east of the spot, on some days. */
function circleAt(northMeters: number, eastMeters: number, radiusMeters: number, days = ["2024-05-01"]): PointChoice {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, radiusMeters, days };
}

// A trip 2 km east, from west of the spot to east of it, with a position gone astray 3 km north in the middle.
const WEST = [0, -1000] as const;
const ASTRAY = [3000, 0] as const;
const EAST = [0, 1000] as const;
const aTripWithAStrayPosition = () =>
  [position(...WEST, 0), position(...ASTRAY, 5), position(...EAST, 10)] as const;

describe("Ignoring Points", () => {
  it("brings the Fog back where only they had cleared it, and joins their neighbours by a Leg", async () => {
    await importPositions(...aTripWithAStrayPosition());
    expect(await isExploredAtMeters(...ASTRAY), "before").toBe(true);

    expect(await ignorePoints(app, circleAt(...ASTRAY, 200), 1)).toBe(1);

    expect(await zonesAtMeters(...ASTRAY)).toEqual([]);
    expect(await zonesAtMeters(1500, -500), "on the way to it").toEqual([]);
    expect(await zonesAtMeters(1500, 500), "on the way back").toEqual([]);
    expect(await zonesAtMeters(0, 0), "between its neighbours").toEqual(["explored"]);
    expect(await zonesAtMeters(...WEST)).toEqual(["explored"]);
    expect(await zonesAtMeters(...EAST)).toEqual(["explored"]);
  });

  it("brings the map seen from far up to date itself", async () => {
    await importPositions(...aTripWithAStrayPosition());
    const fromFar = () => zonesAt(app, ...metersAway(...ASTRAY), FAR_ZOOM);
    expect(await fromFar(), "before").toEqual(["explored"]);

    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await whileTheOverviewIsBeingRefreshed(databaseUrl, fromFar)).toEqual([]);
  });

  it("leaves cleared what other Points clear too, and the same spot on other days", async () => {
    await importPositions(...aTripWithAStrayPosition(), position(...ASTRAY, 0, { day: 2 }));

    expect(await ignorePoints(app, circleAt(...ASTRAY, 200), 1)).toBe(1);

    expect(await zonesAtMeters(...ASTRAY)).toEqual(["explored"]);
  });

  it("leaves the Points of the same day outside the circle", async () => {
    await importPositions(...aTripWithAStrayPosition());

    expect(await ignorePoints(app, circleAt(...WEST, 500), 1)).toBe(1);

    expect(await isExploredAtMeters(...WEST)).toBe(false);
    expect(await isExploredAtMeters(...ASTRAY)).toBe(true);
    expect(await isExploredAtMeters(...EAST)).toBe(true);
  });

  it("joins their neighbours by an Inferred Leg when they are photos close enough in time", async () => {
    await importAssets(app, [photo(...WEST, 0), photo(...ASTRAY, 1), photo(...EAST, 10)]);
    // 3 km in a minute: too fast for an Inferred Leg, so only its Sight Radius is cleared.
    expect(await zonesAtMeters(0, 0), "before").toEqual([]);

    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await zonesAtMeters(...ASTRAY)).toEqual([]);
    expect(await zonesAtMeters(0, 0)).toEqual(["inferred"]);
  });

  it("joins their neighbours by nothing when photos are too far apart in time", async () => {
    await importAssets(app, [photo(...WEST, 0), photo(...ASTRAY, 20), photo(...EAST, 40)]);
    expect(await zonesAtMeters(1500, -500), "before").toEqual(["inferred"]);

    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await zonesAtMeters(1500, -500)).toEqual([]);
    expect(await zonesAtMeters(0, 0)).toEqual([]);
    expect(await zonesAtMeters(...WEST)).toEqual(["explored"]);
  });

  it("ignores the Imprecise Points inside the circle too, and counts them", async () => {
    await importPositions(
      position(...WEST, 0),
      position(...ASTRAY, 5),
      position(3050, 0, 6, { accuracyMeters: 1500 }),
      position(...EAST, 10),
    );

    expect(await ignorePoints(app, circleAt(...ASTRAY, 200), 2)).toBe(2);

    // Raising the accuracy threshold doesn't bring the Imprecise one back.
    const response = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { ...DEFAULT_SETTINGS, accuracyThresholdMeters: 2000 },
    });
    expect(response.statusCode).toBe(200);
    expect(await isExploredAtMeters(3050, 0)).toBe(false);
  });

  it("counts days in UTC where the Gazetteer knows no place", async () => {
    // 23:30 at UTC-3 on the 1st is the 2nd in UTC.
    await importPositions(position(...WEST, 0), position(...ASTRAY, 13 * 60 + 30), position(...EAST, 14 * 60));

    expect(await pointsChosen(app, circleAt(...ASTRAY, 200, ["2024-05-01"]))).toBe(0);
    expect(await ignorePoints(app, circleAt(...ASTRAY, 200, ["2024-05-02"]), 1)).toBe(1);
  });

  it("measures the circle on the globe", async () => {
    // At 60° of latitude a degree of longitude spans half the meters a degree of latitude does.
    await importPositions(at(60, 10, 0), at(60, 10.003, 5), at(60.0025, 10, 10));

    // 167 m east, and 278 m north.
    expect(await pointsChosen(app, { lat: 60, lon: 10, radiusMeters: 200, days: ["2024-05-01"] })).toBe(2);
  });

  it("takes in the Points across the antimeridian", async () => {
    // 111 m apart, on either side of the antimeridian, and a Point 2 km west.
    await importPositions(at(-16, 179.9995, 0), at(-16, -179.9995, 5), at(-16, 179.98, 10));

    expect(await ignorePoints(app, { lat: -16, lon: 180, radiusMeters: 100, days: ["2024-05-01"] }, 2)).toBe(2);

    expect(await isExplored(app, -16, 179.9995)).toBe(false);
    expect(await isExplored(app, -16, -179.9995)).toBe(false);
    expect(await isExplored(app, -16, 179.98)).toBe(true);
  });

  it("leaves the History's last Point at the latest Point still counted", async () => {
    await importPositions(...aTripWithAStrayPosition());

    await ignorePoints(app, circleAt(...EAST, 200), 1);

    const [lat, lon] = metersAway(...ASTRAY);
    expect(await lastPoint(app)).toEqual({ lat, lon });
  });

  it("leaves the History empty once every Point is ignored", async () => {
    await importPositions(...aTripWithAStrayPosition());

    await ignorePoints(app, circleAt(0, 0, 5000), 3);

    expect(await historyIsEmpty(app)).toBe(true);
    expect(await lastPoint(app)).toBeNull();
    expect(await zonesAtMeters(0, 0)).toEqual([]);
  });

  it("leaves Live Exploration's Points and last date without them", async () => {
    await recordLivePoints(app, [livePoint(0, 0, 0), livePoint(0, 300, 1), livePoint(5000, 0, 2)]);

    await ignorePoints(app, circleAt(5000, 0, 200), 1);

    const response = await app.inject({ method: "GET", url: "/api/connectors" });
    expect(response.json<{ live: unknown }>().live).toEqual({
      on: true,
      points: 2,
      lastPointAt: livePoint(0, 300, 1).recordedAt,
    });
  });

  it("leaves the figures of the Imports done as they were", async () => {
    await importPositions(...aTripWithAStrayPosition());
    const before = await listImports(app);

    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await listImports(app)).toEqual(before);
  });

  it("computes again only what those Points touch", async () => {
    await importPositions(...aTripWithAStrayPosition());
    // A zone far away that the History doesn't clear: computing everything again would take it away.
    await storeCircles(databaseUrl, "explored", [[10, 10]]);

    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await isExplored(app, 10, 10)).toBe(true);
  });
});

describe("Ignored Points afterwards", () => {
  it("stay ignored when the same file is imported again, which counts them as Duplicate Points", async () => {
    await importPositions(...aTripWithAStrayPosition());
    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await importPositions(...aTripWithAStrayPosition())).toMatchObject({ new: 0, duplicates: 3 });

    expect(await isExploredAtMeters(...ASTRAY)).toBe(false);
    expect(await isExploredAtMeters(0, 0)).toBe(true);
  });

  it("stay ignored when another Source repeats them", async () => {
    await importPositions(...aTripWithAStrayPosition());
    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    const [lat, lon] = metersAway(...ASTRAY);
    const imported = await importAssets(app, [syntheticAsset({ lat, lon, takenAt: timeOf(5) })]);

    expect(imported).toMatchObject({ new: 0, duplicates: 1 });
    expect(await isExploredAtMeters(...ASTRAY)).toBe(false);
  });

  it("stay ignored when a more precise Duplicate Point repeats an Imprecise one", async () => {
    await importPositions(
      position(...WEST, 0),
      position(...ASTRAY, 5, { accuracyMeters: 1500 }),
      position(...EAST, 10),
    );
    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    await importPositions(position(...ASTRAY, 5));

    expect(await isExploredAtMeters(...ASTRAY)).toBe(false);
    expect(await isExploredAtMeters(0, 0)).toBe(true);
  });

  it("stay ignored when the Settings change", async () => {
    await importPositions(...aTripWithAStrayPosition());
    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    const response = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { ...DEFAULT_SETTINGS, sightRadiusMeters: 150 },
    });
    expect(response.statusCode).toBe(200);

    expect(await isExploredAtMeters(...ASTRAY)).toBe(false);
    expect(await isExploredAtMeters(0, 0)).toBe(true);
  });

  it("let a new Point at the same spot count", async () => {
    await importPositions(...aTripWithAStrayPosition());
    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await importPositions(position(...ASTRAY, 0, { day: 2 }))).toMatchObject({ new: 1 });

    expect(await isExploredAtMeters(...ASTRAY)).toBe(true);
  });

  it("are not chosen again", async () => {
    await importPositions(...aTripWithAStrayPosition());
    await ignorePoints(app, circleAt(...ASTRAY, 200), 1);

    expect(await pointsChosen(app, circleAt(...ASTRAY, 200))).toBe(0);
  });
});

describe("A request to ignore Points", () => {
  it("is refused with a conflict, changing nothing, when the choice no longer holds the number expected", async () => {
    await importPositions(...aTripWithAStrayPosition());

    const response = await sendIgnore(app, { ...circleAt(...ASTRAY, 200), expectedPoints: 2 });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ points: 1 });
    expect(await isExploredAtMeters(...ASTRAY)).toBe(true);
    expect(await pointsChosen(app, circleAt(...ASTRAY, 200))).toBe(1);
  });

  it("is refused with a conflict when the choice holds no Points any more", async () => {
    await importPositions(...aTripWithAStrayPosition());

    const response = await sendIgnore(app, { ...circleAt(...ASTRAY, 200, ["2024-05-03"]), expectedPoints: 1 });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ points: 0 });
  });

  it.each([
    ["a choice without Points", { expectedPoints: 0 }],
    ["no days", { days: [] }],
    ["a day the calendar doesn't have", { days: ["2024-02-30"] }],
    ["a day written otherwise", { days: ["1/5/2024"] }],
    ["no radius", { radiusMeters: 0 }],
    ["a negative radius", { radiusMeters: -10 }],
    ["a radius beyond a region", { radiusMeters: 1_000_000 }],
    ["a latitude off the globe", { lat: 91 }],
    ["a longitude off the globe", { lon: -181 }],
    ["a fractional number of Points", { expectedPoints: 1.5 }],
  ])("is refused for %s", async (_case, wrong) => {
    await importPositions(...aTripWithAStrayPosition());

    const response = await sendIgnore(app, { ...circleAt(...ASTRAY, 200), expectedPoints: 1, ...wrong });

    expect(response.statusCode).toBe(400);
    expect(await isExploredAtMeters(...ASTRAY)).toBe(true);
  });
});
