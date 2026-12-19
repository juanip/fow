import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/server/settings.ts";
import { importTimeline, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { metersAway, spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** Starts the app again over the same History, as after changing its Settings: the ones not given are the initial ones. */
async function restartWith(settings: Partial<Settings>): Promise<void> {
  await app.close();
  app = await buildApp({ databaseUrl, settings: { ...DEFAULT_SETTINGS, ...settings } });
}

/** The time this many minutes after 10:00 on the day of the tests. */
const minutes = (after: number) => new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + after * 60_000).toISOString();

/** Empties the stored zones behind the app's back: only a recomputation brings them back. */
async function emptyZones(): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("DELETE FROM zone");
  } finally {
    await client.end();
  }
}

const positionWithAccuracy = (accuracyMeters: number) =>
  timeline({ rawSignals: [positionSignal({ ...spot, accuracyMeters })] });

describe("Settings", () => {
  it("a wider Sight Radius clears more around the Points already imported, and a narrower one less", async () => {
    await importTimeline(app, timelineJson([spot]));
    expect(await zonesAt(app, ...metersAway(0, 150))).toEqual([]);

    await restartWith({ sightRadiusMeters: 200 });
    expect(await zonesAt(app, ...metersAway(0, 150))).toEqual(["explored"]);

    await restartWith({ sightRadiusMeters: 50 });
    expect(await zonesAt(app, ...metersAway(0, 75))).toEqual([]);
    expect(await zonesAt(app, ...metersAway(0, 40))).toEqual(["explored"]);
  });

  it("a looser accuracy threshold makes Points that were imprecise clear Fog", async () => {
    await importTimeline(app, positionWithAccuracy(500));
    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual([]);

    await restartWith({ accuracyThresholdMeters: 1000 });
    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual(["explored"]);
  });

  it("a stricter accuracy threshold makes Points that cleared Fog imprecise", async () => {
    await importTimeline(app, positionWithAccuracy(150));
    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual(["explored"]);

    await restartWith({ accuracyThresholdMeters: 100 });
    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual([]);
  });

  it("an Import counts as imprecise the Points read that are worse than the configured accuracy threshold", async () => {
    await restartWith({ accuracyThresholdMeters: 100 });

    const response = await importTimeline(app, positionWithAccuracy(150));

    expect(response.json()).toMatchObject({ read: 1, imprecise: 1 });
  });

  it.each([
    // The same Leg: 30 km due north in 5 minutes, 360 km/h.
    ["a higher Exploration Speed makes a Leg that was transited explored", 300, "transit", 400, "explored"],
    ["a lower Exploration Speed makes a Leg that was explored transited", 400, "explored", 300, "transit"],
  ])("%s", async (_case, speedBefore, zoneBefore, speedAfter, zoneAfter) => {
    await restartWith({ explorationSpeedKmh: speedBefore });
    const [lat, lon] = metersAway(30_000, 0);
    await importTimeline(
      app,
      timelineJson([
        { ...spot, time: "2024-05-01T10:00:00.000Z" },
        { lat, lon, time: "2024-05-01T10:05:00.000Z" },
      ]),
    );
    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual([zoneBefore]);

    await restartWith({ explorationSpeedKmh: speedAfter });
    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual([zoneAfter]);
  });

  it("a larger Minimum Visible Size grows the Explored Zone further when seen from far", async () => {
    const zoom = 6;
    // At the spot's latitude, a pixel covers about 1 km of ground at this zoom: this is some 8 px away.
    const afar = metersAway(0, 8_000);
    await importTimeline(app, timelineJson([spot]));
    expect(await zonesAt(app, ...afar, zoom)).toEqual([]);

    await restartWith({ minimumVisibleSizePx: 24 });
    expect(await zonesAt(app, ...afar, zoom)).toEqual(["explored"]);
  });

  it.each([
    // Two photos 600 m east of each other.
    ["a shorter Inference Window leaves two photos 20 minutes apart unjoined", 20, ["inferred"], 15, []],
    ["a longer Inference Window joins two photos 45 minutes apart", 45, [], 60, ["inferred"]],
  ])("%s", async (_case, apart, zonesBefore, inferenceWindowMinutes, zonesAfter) => {
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(apart))]);
    expect(await zonesAt(app, ...metersAway(0, 300))).toEqual(zonesBefore);

    await restartWith({ inferenceWindowMinutes });
    expect(await zonesAt(app, ...metersAway(0, 300))).toEqual(zonesAfter);
  });

  it("a lower Inference Speed leaves two photos that were joined at 25 km/h unjoined", async () => {
    // 2.5 km east in 6 minutes.
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 2_500, minutes(6))]);
    expect(await zonesAt(app, ...metersAway(0, 1_250))).toEqual(["inferred"]);

    await restartWith({ inferenceSpeedKmh: 20 });
    expect(await zonesAt(app, ...metersAway(0, 1_250))).toEqual([]);
  });

  it("starting again with the same Inference Window and Speed as the last start recomputes nothing", async () => {
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(10))]);
    await restartWith({ inferenceWindowMinutes: 45, inferenceSpeedKmh: 20 });
    await emptyZones();

    await restartWith({ inferenceWindowMinutes: 45, inferenceSpeedKmh: 20 });

    expect(await zonesAt(app, ...metersAway(0, 300))).toEqual([]);
  });

  it.each([
    ["the same Settings", {}],
    ["another Minimum Visible Size, which only the Fog Query uses", { minimumVisibleSizePx: 24 }],
    ["another Merge Distance, which only the Fog Query uses", { mergeDistancePx: 24 }],
  ])("starting again with %s recomputes nothing", async (_case, settings) => {
    await importTimeline(app, timelineJson([spot]));
    await emptyZones();

    await restartWith(settings);

    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual([]);
  });
});
