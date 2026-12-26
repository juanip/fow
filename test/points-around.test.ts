import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { daysAround, ignorePoints, sendDaysAround, type Circle } from "./support/ignored-points.ts";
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
