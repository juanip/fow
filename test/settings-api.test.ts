import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/server/settings.ts";
import { importTimeline, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { metersAway, spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson } from "./support/timeline-builder.ts";
import { storeCircles } from "./support/zones.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** Starts the app again over the same database, with these initial values (as the environment gives them). */
async function restartWith(initial: Partial<Settings> = {}): Promise<void> {
  await app.close();
  app = await buildApp({ databaseUrl, settings: { ...DEFAULT_SETTINGS, ...initial } });
}

async function getSettings(): Promise<Settings> {
  const response = await app.inject({ method: "GET", url: "/api/settings" });
  expect(response.statusCode).toBe(200);
  return response.json<Settings>();
}

function putSettings(payload: unknown) {
  return app.inject({ method: "PUT", url: "/api/settings", payload: payload as Record<string, unknown> });
}

async function changeSettings(changes: Partial<Settings>): Promise<Settings> {
  const response = await putSettings({ ...(await getSettings()), ...changes });
  expect(response.statusCode).toBe(200);
  return response.json<Settings>();
}

const chosen: Settings = {
  sightRadiusMeters: 250,
  explorationSpeedKmh: 450.5,
  inferenceWindowMinutes: 45,
  inferenceSpeedKmh: 12.5,
  accuracyThresholdMeters: 75,
  minimumVisibleSizePx: 16,
  mergeDistancePx: 20,
  knownCityDistanceMeters: 3_500,
  knownTownDistanceMeters: 1_200,
  knownVillageDistanceMeters: 650.5,
  knownNeighbourhoodDistanceMeters: 150,
};

describe("the Settings API", () => {
  it("gives the initial values while none are stored", async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("gives the environment's values while none are stored", async () => {
    await restartWith({ sightRadiusMeters: 150, minimumVisibleSizePx: 4 });

    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, sightRadiusMeters: 150, minimumVisibleSizePx: 4 });
  });

  it("stores the Settings it is given, and gives them back", async () => {
    const response = await putSettings(chosen);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(chosen);
    expect(await getSettings()).toEqual(chosen);
  });

  it("keeps the stored Settings when the app starts again, over the environment's values", async () => {
    await putSettings(chosen);

    await restartWith({ sightRadiusMeters: 150, explorationSpeedKmh: 200 });

    expect(await getSettings()).toEqual(chosen);
  });

  it.each([
    ["a Sight Radius of zero", { ...chosen, sightRadiusMeters: 0 }],
    ["a negative Exploration Speed", { ...chosen, explorationSpeedKmh: -300 }],
    ["an Inference Window of zero", { ...chosen, inferenceWindowMinutes: 0 }],
    ["a missing Inference Speed", { ...chosen, inferenceSpeedKmh: undefined }],
    ["an accuracy threshold that is not a number", { ...chosen, accuracyThresholdMeters: "a lot" }],
    ["a missing Minimum Visible Size", { ...chosen, minimumVisibleSizePx: undefined }],
    ["a Merge Distance of zero", { ...chosen, mergeDistancePx: 0 }],
    ["a null Sight Radius", { ...chosen, sightRadiusMeters: null }],
    ["a city's distance of zero", { ...chosen, knownCityDistanceMeters: 0 }],
    ["a missing neighbourhood's distance", { ...chosen, knownNeighbourhoodDistanceMeters: undefined }],
    ["no Settings at all", {}],
  ])("rejects %s, and keeps the Settings as they were", async (_case, payload) => {
    await putSettings(chosen);

    const response = await putSettings(payload);

    expect(response.statusCode).toBe(400);
    expect(await getSettings()).toEqual(chosen);
  });

  it("rejects a body that is not an object", async () => {
    const response = await app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: { "content-type": "application/json" },
      payload: "[100, 300, 200, 8]",
    });

    expect(response.statusCode).toBe(400);
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("gives back only the Settings, leaving out anything else it is sent", async () => {
    const response = await putSettings({ ...chosen, language: "es" });

    expect(response.statusCode).toBe(200);
    expect(await getSettings()).toEqual(chosen);
  });
});

describe("a change of Settings", () => {
  it("a wider Sight Radius clears more around the Points already imported, with no Import", async () => {
    await importTimeline(app, timelineJson([spot]));
    expect(await zonesAt(app, ...metersAway(0, 150))).toEqual([]);

    await changeSettings({ sightRadiusMeters: 200 });
    expect(await zonesAt(app, ...metersAway(0, 150))).toEqual(["explored"]);

    await changeSettings({ sightRadiusMeters: 50 });
    expect(await zonesAt(app, ...metersAway(0, 75))).toEqual([]);
  });

  it("a looser accuracy threshold makes Points that were imprecise clear Fog", async () => {
    await importTimeline(app, timeline({ rawSignals: [positionSignal({ ...spot, accuracyMeters: 500 })] }));
    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual([]);

    await changeSettings({ accuracyThresholdMeters: 1000 });
    expect(await zonesAt(app, ...metersAway(0, 0))).toEqual(["explored"]);
  });

  it("a higher Exploration Speed makes a Leg that was transited explored", async () => {
    // 30 km due north in 5 minutes: 360 km/h.
    const [lat, lon] = metersAway(30_000, 0);
    await importTimeline(
      app,
      timelineJson([
        { ...spot, time: "2024-05-01T10:00:00.000Z" },
        { lat, lon, time: "2024-05-01T10:05:00.000Z" },
      ]),
    );
    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual(["transit"]);

    await changeSettings({ explorationSpeedKmh: 400 });
    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual(["explored"]);
  });

  it("a shorter Inference Window or a lower Inference Speed unjoins photos already imported, with no Import", async () => {
    // 2.5 km east in 20 minutes: 7.5 km/h.
    await importAssets(app, [photoAt(0, 0, "2024-05-01T10:00:00.000Z"), photoAt(0, 2_500, "2024-05-01T10:20:00.000Z")]);
    expect(await zonesAt(app, ...metersAway(0, 1_250))).toEqual(["inferred"]);

    await changeSettings({ inferenceWindowMinutes: 15 });
    expect(await zonesAt(app, ...metersAway(0, 1_250)), "with a shorter Inference Window").toEqual([]);

    await changeSettings({ inferenceWindowMinutes: 30, inferenceSpeedKmh: 5 });
    expect(await zonesAt(app, ...metersAway(0, 1_250)), "with a lower Inference Speed").toEqual([]);

    await changeSettings({ inferenceSpeedKmh: 10 });
    expect(await zonesAt(app, ...metersAway(0, 1_250)), "with both letting them join").toEqual(["inferred"]);
  });

  it("a larger Minimum Visible Size grows the Explored Zone further when seen from far", async () => {
    const zoom = 6;
    // At the spot's latitude, a pixel covers about 1 km of ground at this zoom: this is some 8 px away.
    const afar = metersAway(0, 8_000);
    await importTimeline(app, timelineJson([spot]));
    expect(await zonesAt(app, ...afar, zoom)).toEqual([]);

    await changeSettings({ minimumVisibleSizePx: 24 });
    expect(await zonesAt(app, ...afar, zoom)).toEqual(["explored"]);
  });

  it("a larger Merge Distance merges zones farther apart on screen", async () => {
    const zoom = 9;
    // At the spot's latitude, a pixel covers about 126 m of ground at this zoom: two Sight Radius circles, each grown
    // to a spot about 13 px across, with some 16 px between their edges.
    await storeCircles(databaseUrl, "explored", [metersAway(0, -1_800), metersAway(0, 1_800)]);
    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual([]);

    await changeSettings({ mergeDistancePx: 32 });
    expect(await zonesAt(app, spot.lat, spot.lon, zoom)).toEqual(["explored"]);
  });

  it("is what the next Import works with", async () => {
    await changeSettings({ sightRadiusMeters: 200, accuracyThresholdMeters: 100 });

    const response = await importTimeline(
      app,
      timeline({ rawSignals: [positionSignal({ ...spot, accuracyMeters: 150 })] }),
    );
    expect(response.json()).toMatchObject({ read: 1, imprecise: 1 });

    await importTimeline(app, timelineJson([{ ...spot, time: "2024-05-02T10:00:00.000Z" }]));
    expect(await zonesAt(app, ...metersAway(0, 150))).toEqual(["explored"]);
  });

  it("keeps the map as the stored Settings made it when the app starts again with other initial values", async () => {
    await importTimeline(app, timelineJson([spot]));
    await changeSettings({ sightRadiusMeters: 200 });

    await restartWith({ sightRadiusMeters: 50 });

    expect(await zonesAt(app, ...metersAway(0, 150))).toEqual(["explored"]);
  });
});
