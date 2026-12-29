import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, queryFog, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway, spot } from "./support/spot.ts";
import { timelineJson, type PathStep } from "./support/timeline-builder.ts";
import { leaveZonesFromBeforeTransitZones } from "./support/zones.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

const at = ([lat, lon]: [number, number], time: string): PathStep => ({ lat, lon, time });

/** A Leg 30 km due north of the spot, along a meridian, which is a great circle, covered in the given number of seconds. */
const northward = (seconds: number) => [
  at(metersAway(0, 0), "2024-05-01T10:00:00.000Z"),
  at(metersAway(30_000, 0), new Date(Date.parse("2024-05-01T10:00:00.000Z") + seconds * 1000).toISOString()),
];

/** A Leg this long due north of the spot, between Points recorded at the same moment. */
const sameMoment = (meters: number): [PathStep, PathStep] => [
  at(metersAway(0, 0), "2024-05-01T10:00:00.000Z"),
  at(metersAway(meters, 0), "2024-05-01T10:00:00.000Z"),
];

const aroundTheFlight = { west: spot.lon - 1, south: spot.lat - 1, east: spot.lon + 1, north: spot.lat + 1 };

describe("Transit Zone", () => {
  it("is what a Leg faster than the Exploration Speed clears, instead of Explored Zone", async () => {
    // 30 km in 5 minutes: 360 km/h.
    await importTimeline(app, timelineJson(northward(300)));

    for (const along of [1_000, 15_000, 29_000]) {
      expect(await zonesAt(app, ...metersAway(along, 0)), `${String(along)} m along`).toEqual(["transit"]);
    }
    expect(await zonesAt(app, ...metersAway(15_000, 95))).toEqual(["transit"]);
    expect(await zonesAt(app, ...metersAway(15_000, 300))).toEqual([]);
  });

  it("becomes explored where it is walked later, and stays transited elsewhere", async () => {
    // The flight north, and then an hour walking the last 5 km of it back south.
    await importTimeline(
      app,
      timelineJson([...northward(300), at(metersAway(25_000, 0), "2024-05-01T11:05:00.000Z")]),
    );

    for (const along of [25_500, 27_000, 29_500]) {
      expect(await zonesAt(app, ...metersAway(along, 0)), `${String(along)} m along`).toEqual(["explored"]);
    }
    for (const along of [1_000, 15_000, 24_000]) {
      expect(await zonesAt(app, ...metersAway(along, 0)), `${String(along)} m along`).toEqual(["transit"]);
    }
  });

  it("leaves explored the Sight Radius around the Points at both ends of the Leg", async () => {
    await importTimeline(app, timelineJson(northward(300)));

    for (const north of [-95, 95, 29_905, 30_095]) {
      expect(await zonesAt(app, ...metersAway(north, 0)), `${String(north)} m north`).toEqual(["explored"]);
    }
  });

  it.each([
    // 30 km take 6 minutes at 300 km/h. The meters spot measures differ from the globe's by well under 1%.
    ["just over", 350, "transit"],
    ["just under", 370, "explored"],
  ])("depends on the Leg's speed: %s the Exploration Speed, it is %s", async (_case, seconds, zone) => {
    await importTimeline(app, timelineJson(northward(seconds)));

    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual([zone]);
  });

  it("is not what a Leg of up to 100 km between Points recorded at the same moment clears: it has no speed", async () => {
    await importTimeline(app, timelineJson(northward(0)));

    for (const along of [1_000, 15_000, 29_000]) {
      expect(await zonesAt(app, ...metersAway(along, 0)), `${String(along)} m along`).toEqual(["explored"]);
    }
  });

  it.each([
    // The meters spot measures differ from the globe's by well under 1%.
    ["95 km", 95_000, "explored"],
    ["105 km", 105_000, "transit"],
  ])("is what a Leg of %s between Points recorded at the same moment clears: %s", async (_case, meters, zone) => {
    await importTimeline(app, timelineJson(sameMoment(meters)));

    for (const along of [1_000, meters / 2, meters - 1_000]) {
      expect(await zonesAt(app, ...metersAway(along, 0)), `${String(along)} m along`).toEqual([zone]);
    }
  });

  it("is what a long Leg between Points recorded at the same moment clears, though each came in its own Import", async () => {
    const [departure, arrival] = sameMoment(105_000);
    await importTimeline(app, timelineJson([departure]));
    await importTimeline(app, timelineJson([arrival]));

    expect(await zonesAt(app, ...metersAway(52_500, 0))).toEqual(["transit"]);
  });

  it("is what a flight between Points recorded at the same moment clears, thousands of kilometers long", async () => {
    // 4,400 km due north, along a meridian.
    await importTimeline(
      app,
      timelineJson([at([-34.6, -58.4], "2024-05-01T10:00:00.000Z"), at([5.4, -58.4], "2024-05-01T10:00:00.000Z")]),
    );

    expect(await zonesAt(app, -14.6, -58.4)).toEqual(["transit"]);
  });

  it("comes with the outline of both zones together, for the map to cut out of the Fog", async () => {
    await importTimeline(app, timelineJson(northward(300)));

    const fog = await queryFog(app, aroundTheFlight, 18);

    // One polygon with no holes: the two ends and the flight between them, without seams.
    expect(fog.outline?.type).toBe("Polygon");
    expect(fog.outline?.coordinates).toHaveLength(1);
    const latitudes = (fog.outline?.coordinates.flat(2) as number[]).filter((value) => value > -35 && value < -34);
    const [south] = metersAway(-90, 0);
    const [north] = metersAway(30_090, 0);
    expect(Math.min(...latitudes)).toBeLessThan(south);
    expect(Math.max(...latitudes)).toBeGreaterThan(north);
  });

  it("comes with no such outline where nothing is transited: the Explored Zone is its own outline", async () => {
    await importTimeline(app, timelineJson(northward(3_600)));

    const fog = await queryFog(app, aroundTheFlight, 18);

    expect(fog.outline).toBeUndefined();
  });

  it("appears when the app starts over zones computed before there was any, without importing again", async () => {
    await importTimeline(app, timelineJson(northward(300)));
    await app.close();
    await leaveZonesFromBeforeTransitZones(databaseUrl);

    app = await buildApp({ databaseUrl });

    expect(await zonesAt(app, ...metersAway(15_000, 0))).toEqual(["transit"]);
  });

  describe("seen from far", () => {
    const zoom = 4;
    /** How many degrees of longitude a pixel spans at the zoom level. */
    const pixel = 360 / (512 * 2 ** zoom);

    beforeEach(async () => {
      // 1,000 km north along a meridian, in an hour.
      await importTimeline(
        app,
        timelineJson([
          at([spot.lat, spot.lon], "2024-05-01T10:00:00.000Z"),
          at([spot.lat + 9, spot.lon], "2024-05-01T11:00:00.000Z"),
        ]),
      );
    });

    it.each([5, -5])("grows to the Minimum Visible Size: it shows %i px off the flight", async (pixels) => {
      expect(await zonesAt(app, spot.lat + 4.5, spot.lon + pixels * pixel, zoom)).toEqual(["transit"]);
    });

    it.each([8, -8])("grows no more than that: it doesn't show %i px off the flight", async (pixels) => {
      expect(await zonesAt(app, spot.lat + 4.5, spot.lon + pixels * pixel, zoom)).toEqual([]);
    });

    it("gives way to the Explored Zone where that one grows over it", async () => {
      // 3 px north of where the flight left from: within the Minimum Visible Size of that end.
      expect(await zonesAt(app, spot.lat + 3 * pixel * Math.cos((spot.lat * Math.PI) / 180), spot.lon, zoom)).toEqual([
        "explored",
      ]);
    });
  });
});
