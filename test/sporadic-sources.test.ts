import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, isExplored, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importAssets, photoAt } from "./support/immich.ts";
import { metersAway } from "./support/spot.ts";
import { timelineJson, type PathStep } from "./support/timeline-builder.ts";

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

describe("Points of a Sporadic Source", () => {
  it("clear only their Sight Radius, with no Leg between two photos days apart", async () => {
    await importAssets(app, [photoAt(0, 0, "2024-05-01T10:00:00.000-03:00"), photoAt(0, 3000, "2024-05-03T18:00:00.000-03:00")]);

    expect(await isExplored(app, ...metersAway(0, 0))).toBe(true);
    expect(await isExplored(app, ...metersAway(0, 3000))).toBe(true);
    expect(await isExplored(app, ...metersAway(0, 1500)), "between the photos").toBe(false);
  });

  // Whichever comes first into the History.
  it.each([
    ["the Timeline first", "timeline"],
    ["the photo first", "photo"],
  ] as const)("don't break the Leg between two Timeline Points they fall between, with %s", async (_case, first) => {
    // The photo lies 2.1 km from either Timeline Point, 5 minutes away: Inferred Legs join it to both.
    const timeline = () =>
      importPath(step(0, 0, "2024-05-01T10:00:00.000-03:00"), step(0, 3000, "2024-05-01T10:10:00.000-03:00"));
    const photos = () => importAssets(app, [photoAt(1500, 1500, "2024-05-01T10:05:00.000-03:00")]);
    if (first === "timeline") {
      await timeline();
      await photos();
    } else {
      await photos();
      await timeline();
    }

    expect(await zonesAt(app, ...metersAway(0, 1500)), "the Timeline's Leg").toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(1500, 1500)), "the photo").toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(750, 750)), "from the first Point to the photo").toEqual(["inferred"]);
    expect(await zonesAt(app, ...metersAway(750, 2250)), "from the photo to the second Point").toEqual(["inferred"]);
  });

  it("take part in Legs when they also came from a Continuous Source", async () => {
    // The photo is the Timeline's middle Point: a Leg arrives at it, and another leaves it.
    await importAssets(app, [photoAt(3000, 0, "2024-05-01T10:10:00.000-03:00")]);
    await importPath(
      step(0, 0, "2024-05-01T10:00:00.000-03:00"),
      step(3000, 0, "2024-05-01T10:10:00.000-03:00"),
      step(3000, 3000, "2024-05-01T10:20:00.000-03:00"),
    );

    expect(await isExplored(app, ...metersAway(1500, 0)), "the Leg arriving at it").toBe(true);
    expect(await isExplored(app, ...metersAway(3000, 1500)), "the Leg leaving it").toBe(true);
    expect(await isExplored(app, ...metersAway(1500, 1500)), "a Leg skipping it").toBe(false);
  });

  it("take part in Legs once a Continuous Source brings them too, between Points already joined", async () => {
    await importPath(step(0, 0, "2024-05-01T10:00:00.000-03:00"), step(3000, 3000, "2024-05-01T10:20:00.000-03:00"));
    await importAssets(app, [photoAt(3000, 0, "2024-05-01T10:10:00.000-03:00")]);
    expect(await isExplored(app, ...metersAway(1500, 1500)), "the Leg skipping the photo").toBe(true);

    await importPath(step(3000, 0, "2024-05-01T10:10:00.000-03:00"));

    expect(await isExplored(app, ...metersAway(1500, 0)), "the Leg arriving at it").toBe(true);
    expect(await isExplored(app, ...metersAway(3000, 1500)), "the Leg leaving it").toBe(true);
    expect(await isExplored(app, ...metersAway(1500, 1500)), "the Leg skipping it").toBe(false);
  });

  it("keep taking part in Legs when a Sporadic Source brings them again", async () => {
    await importPath(
      step(0, 0, "2024-05-01T10:00:00.000-03:00"),
      step(3000, 0, "2024-05-01T10:10:00.000-03:00"),
      step(3000, 3000, "2024-05-01T10:20:00.000-03:00"),
    );
    await importAssets(app, [photoAt(3000, 0, "2024-05-01T10:10:00.000-03:00")]);

    expect(await isExplored(app, ...metersAway(1500, 0))).toBe(true);
    expect(await isExplored(app, ...metersAway(3000, 1500))).toBe(true);
    expect(await isExplored(app, ...metersAway(1500, 1500))).toBe(false);
  });
});

describe("Points of a link linked as continuous", () => {
  it("make Legs between them", async () => {
    await importAssets(app, 
      [photoAt(0, 0, "2024-05-01T10:00:00.000-03:00"), photoAt(0, 3000, "2024-05-01T10:10:00.000-03:00")],
      "continuous",
    );

    expect(await isExplored(app, ...metersAway(0, 1500))).toBe(true);
  });
});
