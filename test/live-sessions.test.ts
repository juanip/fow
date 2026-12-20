import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import type { LivePoint } from "../src/server/live-exploration.ts";
import type { SourceKind } from "../src/server/sources.ts";
import { importTimeline, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { syntheticAsset } from "./support/fake-immich.ts";
import { changeKind, importAssets, importAssetsThroughLink, photoAt } from "./support/immich.ts";
import { livePoint, OTHER_SESSION, recordLivePoints } from "./support/live-exploration.ts";
import { metersAway } from "./support/spot.ts";
import { timelineJson } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

/** A Point of the other Live Session, like `livePoint`'s. */
function otherSessionPoint(northMeters: number, eastMeters: number, minutes: number): LivePoint {
  return { ...livePoint(northMeters, eastMeters, minutes), liveSession: OTHER_SESSION };
}

/** Both orders in which Live Exploration Points and an Import may arrive, as `it.each` takes them. */
const EITHER_ORDER = [
  ["recorded before the Import", false],
  ["recorded after the Import", true],
] as const;

/** Records Live Exploration Points, and runs an Import before or after them. */
async function recordAround(recorded: LivePoint[], importPoints: () => Promise<unknown>, importFirst: boolean) {
  if (importFirst) await importPoints();
  await recordLivePoints(app, recorded);
  if (!importFirst) await importPoints();
}

/** Imports a Timeline Point recorded where and when this Live Exploration Point was. */
async function importTimelinePointAt({ lat, lon, recordedAt }: LivePoint) {
  const response = await importTimeline(app, timelineJson([{ lat, lon, time: recordedAt }]));
  expect(response.statusCode).toBe(201);
}

/** Imports, through a new link of this kind, a photo taken where and when this Live Exploration Point was recorded. */
async function importPhotoAt({ lat, lon, recordedAt }: LivePoint, kind: SourceKind = "sporadic") {
  return importAssetsThroughLink(app, [syntheticAsset({ lat, lon, takenAt: recordedAt })], kind);
}

describe("Two Live Sessions", () => {
  it("are joined by an Inferred Leg when recorded close in time and space, never by a Leg", async () => {
    // 600 m in 10 minutes: 3.6 km/h, a walk.
    await recordLivePoints(app, [livePoint(0, 0, 0), otherSessionPoint(0, 600, 10)]);

    for (const east of [150, 300, 450]) {
      expect(await zonesAt(app, ...metersAway(0, east)), `${String(east)} m along`).toEqual(["inferred"]);
    }
    expect(await zonesAt(app, ...metersAway(0, 0)), "the last Point of the first").toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(0, 600)), "the first Point of the second").toEqual(["explored"]);
  });

  it.each([
    ["recorded more than the Inference Window apart", 3_000, 60],
    // The meters spot measures differ from the globe's by well under 1%.
    ["recorded faster than the Inference Speed", 5_500, 10],
    ["recorded at the same moment", 600, 0],
  ])("are joined by nothing when %s", async (_case, meters, apart) => {
    await recordLivePoints(app, [livePoint(0, 0, 0), otherSessionPoint(0, meters, apart)]);

    expect(await zonesAt(app, ...metersAway(0, meters / 2))).toEqual([]);
    expect(await zonesAt(app, ...metersAway(0, 0)), "the last Point of the first").toEqual(["explored"]);
    expect(await zonesAt(app, ...metersAway(0, meters)), "the first Point of the second").toEqual(["explored"]);
  });

  it("are joined each to a photo between them, not to each other", async () => {
    // A photo between them, 850 m from each in 10 minutes: Inferred Legs.
    await recordLivePoints(app, [livePoint(0, 0, 0), otherSessionPoint(0, 1_200, 20)]);
    await importAssets(app, [photoAt(600, 600, livePoint(0, 0, 10).recordedAt)]);

    expect(await zonesAt(app, ...metersAway(0, 600)), "straight between the sessions").toEqual([]);
    expect(await zonesAt(app, ...metersAway(300, 300)), "towards the photo").toEqual(["inferred"]);
    expect(await zonesAt(app, ...metersAway(300, 900)), "from the photo").toEqual(["inferred"]);
  });

  describe("with the phone Timeline over the gap", () => {
    const sessions = [livePoint(0, 0, 0), otherSessionPoint(0, 1_200, 20)];
    // 850 m from each session's Point, 10 minutes after the first.
    const between = livePoint(600, 600, 10);

    it.each(EITHER_ORDER)("are joined by its Legs instead of the Inferred Leg, %s", async (_case, importFirst) => {
      await recordAround(sessions, () => importTimelinePointAt(between), importFirst);

      expect(await zonesAt(app, ...metersAway(0, 600)), "straight between the sessions").toEqual([]);
      expect(await zonesAt(app, ...metersAway(300, 300)), "towards the Timeline's Point").toEqual(["explored"]);
      expect(await zonesAt(app, ...metersAway(300, 900)), "from the Timeline's Point").toEqual(["explored"]);
    });
  });

  describe("when a Point of one is also another Source's", () => {
    // An hour apart, too long for an Inferred Leg: only a Leg joins them.
    const last = livePoint(0, 0, 0);
    const first = otherSessionPoint(0, 3_000, 60);
    const alongTheWay = [750, 1_500, 2_250].map((east) => metersAway(0, east));

    it.each(EITHER_ORDER)("joins the other by a Leg when the Timeline's, %s", async (_case, importFirst) => {
      await recordAround([last, first], () => importTimelinePointAt(first), importFirst);

      for (const place of alongTheWay) expect(await zonesAt(app, ...place)).toEqual(["explored"]);
    });

    it.each(EITHER_ORDER)("stays apart from the other when a photo's, %s", async (_case, importFirst) => {
      await recordAround([last, first], () => importPhotoAt(first), importFirst);

      for (const place of alongTheWay) expect(await zonesAt(app, ...place)).toEqual([]);
    });

    it("follows the kind of the photos' link, redrawing when it changes", async () => {
      await recordLivePoints(app, [last, first]);
      const { link } = await importPhotoAt(first);

      await changeKind(app, link, "continuous");
      for (const place of alongTheWay) expect(await zonesAt(app, ...place), "once continuous").toEqual(["explored"]);

      await changeKind(app, link, "sporadic");
      for (const place of alongTheWay) expect(await zonesAt(app, ...place), "once sporadic again").toEqual([]);
    });

    it("joins the other by a Leg when a photo's of a link already continuous", async () => {
      await importPhotoAt(first, "continuous");
      await recordLivePoints(app, [last, first]);

      for (const place of alongTheWay) expect(await zonesAt(app, ...place)).toEqual(["explored"]);
    });
  });
});
