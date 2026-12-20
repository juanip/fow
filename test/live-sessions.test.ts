import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import type { LivePoint } from "../src/server/live-exploration.ts";
import { importTimeline, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importAssets, photoAt } from "./support/immich.ts";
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

/** Imports a Timeline Point recorded where and when this Live Exploration Point was. */
async function importTimelinePointAt({ lat, lon, recordedAt }: LivePoint) {
  const response = await importTimeline(app, timelineJson([{ lat, lon, time: recordedAt }]));
  expect(response.statusCode).toBe(201);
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

    it.each([
      ["recorded before it is imported", false],
      ["recorded after it was imported", true],
    ])("are joined by the Timeline's Legs instead of the Inferred Leg, %s", async (_case, timelineFirst) => {
      if (timelineFirst) await importTimelinePointAt(between);
      await recordLivePoints(app, sessions);
      if (!timelineFirst) await importTimelinePointAt(between);

      expect(await zonesAt(app, ...metersAway(0, 600)), "straight between the sessions").toEqual([]);
      expect(await zonesAt(app, ...metersAway(300, 300)), "towards the Timeline's Point").toEqual(["explored"]);
      expect(await zonesAt(app, ...metersAway(300, 900)), "from the Timeline's Point").toEqual(["explored"]);
    });
  });

  describe("when a Point of one is also the phone Timeline's", () => {
    // An hour apart, too long for an Inferred Leg: only a Leg joins them.
    const last = livePoint(0, 0, 0);
    const first = otherSessionPoint(0, 3_000, 60);

    it.each([
      ["recorded before the Timeline is imported", false],
      ["recorded after the Timeline was imported", true],
    ])("joins the other by a Leg, as a plain continuous Point, %s", async (_case, timelineFirst) => {
      if (timelineFirst) await importTimelinePointAt(first);
      await recordLivePoints(app, [last, first]);
      if (!timelineFirst) await importTimelinePointAt(first);

      for (const east of [750, 1_500, 2_250]) {
        expect(await zonesAt(app, ...metersAway(0, east)), `${String(east)} m east`).toEqual(["explored"]);
      }
    });
  });
});
