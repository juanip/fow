import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline, isExplored, listImports } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { changeKind, importAssetsThroughLink, photoAt } from "./support/immich.ts";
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

/** Two photos ten minutes apart, three kilometers from each other: a Leg joins them only if their link is continuous. */
const twoPhotos = () => [
  photoAt(0, 0, "2024-05-01T10:00:00.000-03:00"),
  photoAt(0, 3000, "2024-05-01T10:10:00.000-03:00"),
];

/** Whether each spot from the first of `twoPhotos` to the second, every 750 m, shows as explored. */
const exploredAlongThePhotos = (on: App) =>
  Promise.all([0, 750, 1500, 2250, 3000].map((east) => isExplored(on, ...metersAway(0, east))));

describe("Changing a link's kind", () => {
  it("makes Legs between its Points when it turns continuous, and removes them when it turns back", async () => {
    const { link } = await importAssetsThroughLink(app, twoPhotos(), "sporadic");
    expect(await isExplored(app, ...metersAway(0, 1500)), "while sporadic").toBe(false);

    expect(await changeKind(app, link, "continuous")).toEqual({ ...link, kind: "continuous" });
    expect(await isExplored(app, ...metersAway(0, 1500)), "once continuous").toBe(true);

    await changeKind(app, link, "sporadic");
    expect(await isExplored(app, ...metersAway(0, 1500)), "once sporadic again").toBe(false);
    expect(await isExplored(app, ...metersAway(0, 0))).toBe(true);
    expect(await isExplored(app, ...metersAway(0, 3000))).toBe(true);
  });

  it("joins its Points into the Legs of a Continuous Source when it turns continuous, and leaves them when it turns back", async () => {
    await importPath(step(0, 0, "2024-05-01T10:00:00.000-03:00"), step(0, 3000, "2024-05-01T10:10:00.000-03:00"));
    const { link } = await importAssetsThroughLink(app, [photoAt(1500, 1500, "2024-05-01T10:05:00.000-03:00")]);

    await changeKind(app, link, "continuous");
    expect(await isExplored(app, ...metersAway(750, 750)), "from the first Point to the photo").toBe(true);
    expect(await isExplored(app, ...metersAway(750, 2250)), "from the photo to the second Point").toBe(true);
    expect(await isExplored(app, ...metersAway(0, 1500)), "the Leg skipping the photo").toBe(false);

    await changeKind(app, link, "sporadic");
    expect(await isExplored(app, ...metersAway(750, 750)), "from the first Point to the photo").toBe(false);
    expect(await isExplored(app, ...metersAway(750, 2250)), "from the photo to the second Point").toBe(false);
    expect(await isExplored(app, ...metersAway(0, 1500)), "the Leg skipping the photo").toBe(true);
  });

  it("leaves a Point that also came from a Continuous Source in Legs, whatever the kind", async () => {
    const { link } = await importAssetsThroughLink(app, [photoAt(3000, 0, "2024-05-01T10:10:00.000-03:00")], "continuous");
    await importPath(
      step(0, 0, "2024-05-01T10:00:00.000-03:00"),
      step(3000, 0, "2024-05-01T10:10:00.000-03:00"),
      step(3000, 3000, "2024-05-01T10:20:00.000-03:00"),
    );

    await changeKind(app, link, "sporadic");

    expect(await isExplored(app, ...metersAway(1500, 0)), "the Leg arriving at it").toBe(true);
    expect(await isExplored(app, ...metersAway(3000, 1500)), "the Leg leaving it").toBe(true);
    expect(await isExplored(app, ...metersAway(1500, 1500)), "a Leg skipping it").toBe(false);
  });

  it("draws what a fresh Import with the new kind would", async () => {
    const { link } = await importAssetsThroughLink(app, twoPhotos(), "sporadic");
    await changeKind(app, link, "continuous");
    const changed = await exploredAlongThePhotos(app);

    const fresh = await buildApp({ databaseUrl: await freshDatabase() });
    try {
      await importAssetsThroughLink(fresh, twoPhotos(), "continuous");
      expect(changed).toEqual(await exploredAlongThePhotos(fresh));
    } finally {
      await fresh.close();
    }
    // It starts a second app, on a database of its own, within the test.
  }, 20_000);

  it("records no Import", async () => {
    const { link } = await importAssetsThroughLink(app, twoPhotos(), "sporadic");
    const before = await listImports(app);

    await changeKind(app, link, "continuous");

    expect(await listImports(app)).toEqual(before);
  });

  it("leaves the kind as it is when given none", async () => {
    const { link } = await importAssetsThroughLink(app, twoPhotos(), "continuous");

    const response = await app.inject({
      method: "PUT",
      url: `/api/links/${String(link.id)}`,
      payload: { alias: "Family photos", address: link.address },
    });

    expect(response.json()).toMatchObject({ kind: "continuous" });
    expect(await isExplored(app, ...metersAway(0, 1500))).toBe(true);
  });
});
