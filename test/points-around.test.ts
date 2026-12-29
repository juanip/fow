import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { daysAround, ignorePoints, pointsAround, sendDaysAround, type Circle } from "./support/ignored-points.ts";
import { metersAway } from "./support/spot.ts";
import { positionSignal, timeline } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

/** A raw position signal this many meters north and east of the spot, at 10:00 (UTC-3) plus some minutes on a day of May 2024. */
function position(northMeters: number, eastMeters: number, day: number, minutes = 0, accuracyMeters = 10) {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  const time = new Date(Date.parse(`2024-05-0${String(day)}T10:00:00.000-03:00`) + minutes * 60_000).toISOString();
  return positionSignal({ lat, lon, time, accuracyMeters });
}

async function importPositions(...rawSignals: unknown[]): Promise<void> {
  const response = await importTimeline(app, timeline({ rawSignals }));
  expect(response.statusCode, response.body).toBe(201);
}

/** A circle of this radius around the place this many meters north and east of the spot. */
function circleAt(northMeters: number, eastMeters: number, radiusMeters: number): Circle {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { lat, lon, radiusMeters };
}

// Three visits to the spot, two of them with a walk 3 km away.
const visits = () => [
  position(0, 0, 1, 0),
  position(0, 50, 1, 5),
  position(3000, 0, 1, 40),
  position(0, 0, 3, 0),
  position(0, 0, 2, 0),
  position(0, 80, 2, 5),
  position(50, 0, 2, 10),
  position(3000, 0, 2, 40),
];

describe("The days around a spot", () => {
  it("are the days with Points within the circle, newest first, each with its number of Points", async () => {
    await importPositions(...visits());

    expect(await daysAround(app, circleAt(0, 0, 200))).toEqual([
      { day: "2024-05-03", points: 1 },
      { day: "2024-05-02", points: 3 },
      { day: "2024-05-01", points: 2 },
    ]);
  });

  it("are none in a circle without Points", async () => {
    await importPositions(...visits());

    expect(await daysAround(app, circleAt(1500, 0, 200))).toEqual([]);
  });

  it("leave out the Ignored Points", async () => {
    await importPositions(...visits());
    await ignorePoints(app, { ...circleAt(0, 0, 60), days: ["2024-05-02"] }, 2);

    expect(await daysAround(app, circleAt(0, 0, 200))).toEqual([
      { day: "2024-05-03", points: 1 },
      { day: "2024-05-02", points: 1 },
      { day: "2024-05-01", points: 2 },
    ]);
  });

  it("count the Imprecise Points, which ignoring takes too", async () => {
    await importPositions(position(0, 0, 1, 0), position(0, 30, 1, 5, 5000), position(3000, 0, 1, 40));

    const [day] = await daysAround(app, circleAt(0, 0, 200));

    expect(day).toEqual({ day: "2024-05-01", points: 2 });
    expect(await ignorePoints(app, { ...circleAt(0, 0, 200), days: ["2024-05-01"] }, 2)).toBe(2);
  });

  it("hold, each, as many Points as ignoring that day takes", async () => {
    await importPositions(...visits());
    const circle = circleAt(0, 0, 200);

    for (const { day, points } of await daysAround(app, circle)) {
      expect(await ignorePoints(app, { ...circle, days: [day] }, points)).toBe(points);
    }
    expect(await daysAround(app, circle)).toEqual([]);
  });

  it("take in the Points across the antimeridian", async () => {
    const at = (lat: number, lon: number, minutes: number) =>
      positionSignal({ lat, lon, time: new Date(Date.UTC(2024, 4, 1, 13, minutes)).toISOString() });
    await importPositions(at(-16, 179.9995, 0), at(-16, -179.9995, 5), at(-16, 179.98, 10));

    expect(await daysAround(app, { lat: -16, lon: 180, radiusMeters: 100 })).toEqual([
      { day: "2024-05-01", points: 2 },
    ]);
  });

  it.each([
    ["no radius", { radiusMeters: 0 }],
    ["a negative radius", { radiusMeters: -10 }],
    ["a radius beyond a region", { radiusMeters: 1_000_000 }],
    ["a radius that isn't a number", { radiusMeters: "wide" }],
    ["a latitude off the globe", { lat: 91 }],
    ["a longitude off the globe", { lon: -181 }],
  ])("are refused for %s", async (_case, wrong) => {
    const response = await sendDaysAround(app, { ...circleAt(0, 0, 200), ...wrong });

    expect(response.statusCode).toBe(400);
  });

  it("are refused without a centre", async () => {
    const response = await sendDaysAround(app, { radiusMeters: 200 });

    expect(response.statusCode).toBe(400);
  });
});

/** The fastest jump the API tells for each day around a circle, by day; none for a day without one. */
async function jumpsAround(circle: Circle) {
  return Object.fromEntries((await daysAround(app, circle)).map(({ day, jump }) => [day, jump]));
}

/** A jump as long as `meters`, give or take the flat measures of the tests, in `seconds`. */
const jumpOf = (meters: number, seconds: number) => ({ meters: expect.closeTo(meters, -3) as number, seconds });

describe("The jumps of the days around a spot", () => {
  it("mark a day with a Leg from inside the circle to outside it faster than the Exploration Speed and longer than 5 km", async () => {
    await importPositions(position(0, 0, 1, 0), position(31_000, 0, 1, 1), position(0, 0, 1, 50), position(0, 0, 2, 0));

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({ "2024-05-01": jumpOf(31_000, 60), "2024-05-02": undefined });
  });

  it("mark a day with such a Leg from outside the circle to inside it too", async () => {
    await importPositions(position(31_000, 0, 1, -50), position(31_000, 0, 1, -1), position(0, 0, 1, 0));

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({ "2024-05-01": jumpOf(31_000, 60) });
  });

  it("mark a day with a Leg longer than 100 km between Points recorded at the same moment", async () => {
    await importPositions(position(0, 0, 1, 0), position(105_000, 0, 1, 0), position(105_000, 0, 1, 60));

    // The meters spot measures differ from the globe's by well under 1%.
    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({
      "2024-05-01": { meters: expect.closeTo(105_000, -4) as number, seconds: 0 },
    });
  });

  it("tell a jump between Points recorded at the same moment as faster than any other", async () => {
    await importPositions(
      position(0, 0, 1, 0),
      position(300_000, 0, 1, 1),
      position(0, 0, 1, 60),
      position(105_000, 0, 1, 60),
    );

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({
      "2024-05-01": { meters: expect.closeTo(105_000, -4) as number, seconds: 0 },
    });
  });

  it("tell the fastest of a day's jumps", async () => {
    await importPositions(
      position(0, 0, 1, 0),
      position(-12_000, 0, 1, 2),
      position(0, 0, 1, 60),
      position(31_000, 0, 1, 61),
    );

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({ "2024-05-01": jumpOf(31_000, 60) });
  });

  it.each([
    ["a fast Leg no longer than 5 km", [position(0, 0, 1, 0), position(4_000, 0, 1, 0.25), position(4_000, 0, 1, 60)]],
    ["a long Leg no faster than the Exploration Speed", [position(0, 0, 1, 0), position(31_000, 0, 1, 120)]],
    ["two Points recorded at the same moment no farther than 100 km apart, which have no speed", [position(0, 0, 1, 0), position(31_000, 0, 1, 0), position(31_100, 0, 1, 60)]],
    ["an Imprecise Point, which takes no part in Legs", [position(0, 0, 1, 0), position(31_000, 0, 1, 1, 5000), position(0, 0, 1, 50)]],
  ])("are none for %s", async (_case, positions) => {
    await importPositions(...positions);

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({ "2024-05-01": undefined });
  });

  it("are none for a fast Leg that only passes over the circle", async () => {
    await importPositions(position(0, 0, 1, 0), position(-15_000, 0, 1, 60), position(15_000, 0, 1, 61));

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({ "2024-05-01": undefined });
  });

  it("are none for a fast Leg with both ends inside the circle", async () => {
    await importPositions(position(0, 0, 1, 0), position(31_000, 0, 1, 1), position(31_000, 0, 1, 60));

    expect(await jumpsAround(circleAt(0, 0, 40_000))).toEqual({ "2024-05-01": undefined });
  });

  it("are none to an Ignored Point", async () => {
    await importPositions(position(0, 0, 1, 0), position(31_000, 0, 1, 1), position(0, 0, 1, 50));
    await ignorePoints(app, { ...circleAt(31_000, 0, 200), days: ["2024-05-01"] }, 1);

    expect(await jumpsAround(circleAt(0, 0, 200))).toEqual({ "2024-05-01": undefined });
  });

  it("take in a Leg across the antimeridian", async () => {
    const at = (lon: number, minutes: number) =>
      positionSignal({ lat: -16, lon, time: new Date(Date.UTC(2024, 4, 1, 13, minutes)).toISOString() });
    await importPositions(at(179.9995, 0), at(-179.7, 1), at(-179.7, 60));

    expect(await jumpsAround({ lat: -16, lon: 180, radiusMeters: 100 })).toEqual({ "2024-05-01": jumpOf(32_100, 60) });
  });

  it("follow the Exploration Speed", async () => {
    await importPositions(position(0, 0, 1, 0), position(31_000, 0, 1, 15), position(0, 0, 1, 120));
    const circle = circleAt(0, 0, 200);
    expect(await jumpsAround(circle), "at 124 km/h").toEqual({ "2024-05-01": undefined });

    const settings = (await app.inject({ method: "GET", url: "/api/settings" })).json<Record<string, unknown>>();
    const response = await app.inject({ method: "PUT", url: "/api/settings", payload: { ...settings, explorationSpeedKmh: 100 } });
    expect(response.statusCode, response.body).toBe(200);

    expect(await jumpsAround(circle), "beyond 100 km/h").toEqual({ "2024-05-01": jumpOf(31_000, 900) });
  });
});

describe("The Legs through a spot without Points", () => {
  it("are told by how many pass through the circle", async () => {
    await importPositions(position(0, 0, 1, 0), position(3_000, 0, 1, 40), position(0, 10, 1, 80));

    expect(await pointsAround(app, circleAt(1_500, 0, 200))).toEqual({ days: [], legs: 2 });
  });

  it("are none where none passes", async () => {
    await importPositions(position(0, 0, 1, 0), position(3_000, 0, 1, 40));

    expect(await pointsAround(app, circleAt(1_500, 1_500, 200))).toEqual({ days: [], legs: 0 });
  });

  it("aren't told where the circle has Points", async () => {
    await importPositions(position(0, 0, 1, 0), position(3_000, 0, 1, 40));

    expect(await pointsAround(app, circleAt(0, 0, 200))).toEqual({ days: [{ day: "2024-05-01", points: 1 }] });
  });

  it("count a long Leg once, wherever it passes", async () => {
    await importPositions(position(0, 0, 1, 0), position(60_000, 0, 1, 60));

    expect(await pointsAround(app, circleAt(30_000, 0, 200))).toEqual({ days: [], legs: 1 });
    expect(await pointsAround(app, circleAt(45_000, 0, 50))).toEqual({ days: [], legs: 1 });
  });

  it("count the Inferred Legs, which clear it too", async () => {
    await importAssets(app, [photoAt(0, 0, "2024-05-01T10:00:00.000-03:00"), photoAt(0, 600, "2024-05-01T10:10:00.000-03:00")]);

    expect(await pointsAround(app, circleAt(0, 300, 50))).toEqual({ days: [], legs: 1 });
  });

  it("leave out the Legs to and from Ignored Points", async () => {
    await importPositions(position(0, 0, 1, 0), position(3_000, 0, 1, 40), position(0, 10, 1, 80));
    await ignorePoints(app, { ...circleAt(3_000, 0, 200), days: ["2024-05-01"] }, 1);

    expect(await pointsAround(app, circleAt(1_500, 0, 200))).toEqual({ days: [], legs: 0 });
  });

  it("take in a Leg across the antimeridian", async () => {
    const at = (lon: number, minutes: number) =>
      positionSignal({ lat: -16, lon, time: new Date(Date.UTC(2024, 4, 1, 13, minutes)).toISOString() });
    await importPositions(at(179.99, 0), at(-179.99, 5));

    expect(await pointsAround(app, { lat: -16, lon: 180, radiusMeters: 100 })).toEqual({ days: [], legs: 1 });
    expect(await pointsAround(app, { lat: -16, lon: -179.995, radiusMeters: 100 })).toEqual({ days: [], legs: 1 });
  });
});
