import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, queryFog, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { changeKind, importAssets, importAssetsThroughLink, photoAt } from "./support/immich.ts";
import { metersAway, spot } from "./support/spot.ts";
import { positionSignal, timeline, timelineJson, type PathStep } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

/** A step of a Timeline path this many meters north and east of the spot, at `time`. */
function step(northMeters: number, eastMeters: number, time: string): PathStep {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, time };
}

async function importPath(...steps: PathStep[]) {
  const response = await importTimeline(app, timelineJson(steps));
  expect(response.statusCode).toBe(201);
}

/** The time this many minutes after 10:00 on the day of the tests. */
const minutes = (after: number) => new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + after * 60_000).toISOString();

const aroundTheSpot = { west: spot.lon - 1, south: spot.lat - 1, east: spot.lon + 1, north: spot.lat + 1 };

describe("Inferred Zone", () => {
  it("is what an Inferred Leg between two photos close in time and space clears: not explored", async () => {
    // 600 m in 10 minutes: 3.6 km/h, a walk.
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(10))]);

    for (const east of [150, 300, 450]) {
      expect(await zonesAt(app, ...metersAway(0, east)), `${String(east)} m along`).toEqual(["inferred"]);
    }
    expect(await zonesAt(app, ...metersAway(95, 300)), "within the Sight Radius of the Leg").toEqual(["inferred"]);
    expect(await zonesAt(app, ...metersAway(150, 300)), "beyond it").toEqual([]);
    expect(await zonesAt(app, ...metersAway(0, 0)), "the photo").toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(0, 600)), "the other photo").toEqual(["explored"]);
  });

  it.each([
    ["recorded 30 minutes apart", 600, 30, ["inferred"]],
    ["recorded more than 30 minutes apart", 600, 31, []],
    // The meters spot measures differ from the globe's by well under 1%.
    ["just under 30 km/h", 4_500, 10, ["inferred"]],
    ["just over 30 km/h", 5_500, 10, []],
  ])("depends on the Inference Window and Speed: two photos %s", async (_case, meters, apart, zones) => {
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, meters, minutes(apart))]);

    expect(await zonesAt(app, ...metersAway(0, meters / 2))).toEqual(zones);
    expect(await zonesAt(app, ...metersAway(0, 0)), "the photo").toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(0, meters)), "the other photo").toEqual(["explored"]);
  });

  it("is not what two photos recorded at the same moment but apart clear: a position gone astray is not a move", async () => {
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(0))]);

    expect(await zonesAt(app, ...metersAway(0, 300))).toEqual([]);
  });

  it("joins a photo and a Timeline Point recorded close in time and space", async () => {
    await importPath(step(0, 0, minutes(0)));
    await importAssets(app, [photoAt(0, 600, minutes(5))]);

    expect(await zonesAt(app, ...metersAway(0, 300))).toEqual(["inferred"]);
  });

  it("leaves two consecutive Timeline Points joined only by their Leg", async () => {
    await importPath(step(0, 0, minutes(0)), step(0, 600, minutes(10)));

    expect(await zonesAt(app, ...metersAway(0, 300))).toEqual(["explored"]);
    expect(await queryFog(app, aroundTheSpot, 18)).not.toHaveProperty("outline");
  });

  it("skips Imprecise Points, as Legs do", async () => {
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 1_200, minutes(20))]);
    // Between both photos in time, half a kilometer north of their path, and too inaccurate to count.
    const [lat, lon] = metersAway(500, 600);
    await importTimeline(app, timeline({ rawSignals: [positionSignal({ lat, lon, time: minutes(10), accuracyMeters: 1_500 })] }));

    expect(await zonesAt(app, ...metersAway(0, 600)), "between the photos").toEqual(["inferred"]);
    expect(await zonesAt(app, ...metersAway(250, 300)), "towards the Imprecise Point").toEqual([]);
  });

  it("redraws when a link's kind changes, without importing again", async () => {
    const { link } = await importAssetsThroughLink(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(10))]);
    expect(await zonesAt(app, ...metersAway(0, 300)), "while sporadic").toEqual(["inferred"]);

    await changeKind(app, link, "continuous");
    expect(await zonesAt(app, ...metersAway(0, 300)), "once continuous").toEqual(["explored"]);

    await changeKind(app, link, "sporadic");
    expect(await zonesAt(app, ...metersAway(0, 300)), "once sporadic again").toEqual(["inferred"]);
  });

  describe("when a Point is imported between two photos already joined by an Inferred Leg", () => {
    /** Imports a Point this many meters north and east of the spot, 10 minutes after the first photo. */
    const importers: [string, (north: number, east: number) => Promise<unknown>][] = [
      ["a photo", (north, east) => importAssets(app, [photoAt(north, east, minutes(10))])],
      ["a Timeline Point", (north, east) => importPath(step(north, east, minutes(10)))],
    ];

    beforeEach(async () => {
      await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 1_200, minutes(20))]);
      expect(await zonesAt(app, ...metersAway(0, 600)), "before").toEqual(["inferred"]);
    });

    it.each(importers)("replaces it by the two through %s", async (_point, importPoint) => {
      // 850 m from each photo, in 10 minutes: about 5 km/h.
      await importPoint(600, 600);

      expect(await zonesAt(app, ...metersAway(0, 600)), "where the Inferred Leg replaced was").toEqual([]);
      expect(await zonesAt(app, ...metersAway(300, 300)), "towards the Point").toEqual(["inferred"]);
      expect(await zonesAt(app, ...metersAway(300, 900)), "from the Point").toEqual(["inferred"]);
    });

    it.each(importers)("replaces it by none if %s lies too far to reach", async (_point, importPoint) => {
      // 8 km from each photo, in 10 minutes: about 48 km/h.
      await importPoint(8_000, 600);

      expect(await zonesAt(app, ...metersAway(0, 600)), "where the Inferred Leg replaced was").toEqual([]);
      expect(await zonesAt(app, ...metersAway(4_000, 300)), "towards the Point").toEqual([]);
      expect(await zonesAt(app, ...metersAway(8_000, 600)), "the Point").toEqual(["explored"]);
      expect(await zonesAt(app, ...metersAway(0, 0)), "the photo").toEqual(["explored"]);
    });
  });

  describe("among the other zones", () => {
    beforeEach(async () => {
      // A flight due north crossing the walk between the photos half way, an hour before them: 30 km in 5 minutes.
      await importPath(step(-15_000, 300, minutes(-60)), step(15_000, 300, minutes(-55)));
      await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(10))]);
    });

    it("shows as inferred where it is also transited", async () => {
      expect(await zonesAt(app, ...metersAway(0, 300)), "where the flight crosses the walk").toEqual(["inferred"]);
      expect(await zonesAt(app, ...metersAway(0, 150)), "along the walk").toEqual(["inferred"]);
      expect(await zonesAt(app, ...metersAway(5_000, 300)), "along the flight").toEqual(["transit"]);
    });

    it("shows as explored where it is also explored", async () => {
      await importPath(step(0, 0, minutes(120)), step(0, 600, minutes(130)));

      expect(await zonesAt(app, ...metersAway(0, 150))).toEqual(["explored"]);
    });

    it("comes with the outline of the three zones together, for the map to cut out of the Fog", async () => {
      const fog = await queryFog(app, aroundTheSpot, 18);

      // One polygon with no holes: the flight's ends, the flight, the walk and its photos, without seams.
      if (fog.outline?.type !== "Polygon") throw new Error(`The outline is ${fog.outline?.type ?? "missing"}`);
      expect(fog.outline.coordinates).toHaveLength(1);
      const positions = fog.outline.coordinates.flat(1);
      const longitudes = positions.map(([lon = Number.NaN]) => lon);
      const latitudes = positions.map(([, lat = Number.NaN]) => lat);
      expect(Math.min(...longitudes), "the photo to the west").toBeLessThan(metersAway(0, -90)[1]);
      expect(Math.max(...longitudes), "the photo to the east").toBeGreaterThan(metersAway(0, 690)[1]);
      expect(Math.min(...latitudes), "where the flight left").toBeLessThan(metersAway(-15_090, 0)[0]);
      expect(Math.max(...latitudes), "where the flight landed").toBeGreaterThan(metersAway(15_090, 0)[0]);
    });
  });

  it("comes with an outline though nothing is transited", async () => {
    await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 600, minutes(10))]);

    const fog = await queryFog(app, aroundTheSpot, 18);

    expect(fog.outline?.type).toBe("Polygon");
    expect(fog.outline?.coordinates).toHaveLength(1);
  });

  describe("seen from far", () => {
    const zoom = 8;
    /** How many degrees of longitude, and of latitude at the spot, a pixel spans at the zoom level. */
    const pixel = 360 / (512 * 2 ** zoom);
    const pixelNorth = pixel * Math.cos((spot.lat * Math.PI) / 180);

    beforeEach(async () => {
      // 12 km east in 29 minutes: about 47 px long at the zoom level.
      await importAssets(app, [photoAt(0, 0, minutes(0)), photoAt(0, 12_000, minutes(29))]);
    });

    it.each([4, -4])("grows to the Minimum Visible Size: it shows %i px off the Leg", async (pixels) => {
      const [lat, lon] = metersAway(0, 6_000);
      expect(await zonesAt(app, lat + pixels * pixelNorth, lon, zoom)).toEqual(["inferred"]);
    });

    it.each([8, -8])("grows no more than that: it doesn't show %i px off the Leg", async (pixels) => {
      const [lat, lon] = metersAway(0, 6_000);
      expect(await zonesAt(app, lat + pixels * pixelNorth, lon, zoom)).toEqual([]);
    });
  });
});
