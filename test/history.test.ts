import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { importTimeline } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { historyIn } from "./support/history.ts";
import { importAssetsThroughLink, photoAt } from "./support/immich.ts";
import { livePoint, recordLivePoints, SESSION } from "./support/live-exploration.ts";
import { spot } from "./support/spot.ts";
import { timelineJson } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

/** How many minutes after 10:00 the spot's Point was recorded, as `livePoint` counts them. */
const SPOT_MINUTES = 5;

describe("History", () => {
  it("keeps a Duplicate Point once, remembering every Source with what each one said about it", async () => {
    // 8 m from the Timeline's Point and half a second after it, with an accuracy the Timeline doesn't give.
    const recordedLive = livePoint(8, 0, SPOT_MINUTES + 0.5 / 60, 12);

    const first = await importTimeline(app, timelineJson([spot]));
    const second = await recordLivePoints(app, [recordedLive]);
    // The same Source again adds nothing to the Point.
    await recordLivePoints(app, [recordedLive]);

    expect(first.json()).toMatchObject({ read: 1, new: 1, duplicates: 0, imprecise: 0, invalid: 0 });
    expect(second).toEqual({ read: 1, new: 0, duplicates: 1, imprecise: 0 });
    expect(await historyIn(databaseUrl)).toEqual([
      {
        lat: spot.lat,
        lon: spot.lon,
        recordedAt: new Date(spot.time),
        accuracyMeters: null,
        sources: [
          {
            source: "android-timeline",
            metadata: {
              dataType: "timelinePath",
              segment: { startTime: spot.time, endTime: spot.time },
              entry: { point: "-34.6037°, -58.3816°", time: spot.time },
            },
          },
          { source: "live-exploration", metadata: { dataType: "currentPosition", liveSession: SESSION } },
        ],
      },
    ]);
  });

  it("keeps a Source on the Point it went to, even when a nearer Point is added later", async () => {
    // Every Point at the same moment, so that only the distance tells which one is nearer.
    const recordedLive = livePoint(15, 0, SPOT_MINUTES);

    await importTimeline(app, timelineJson([spot]));
    // 15 m from the Timeline's Point: a Duplicate Point of it.
    await recordLivePoints(app, [recordedLive]);
    // 25 m from the Timeline's Point, so a Point of its own, but only 10 m from what Live Exploration said.
    const { link } = await importAssetsThroughLink(app, [photoAt(25, 0)]);
    await recordLivePoints(app, [recordedLive]);

    const sourcesOfEachPoint = (await historyIn(databaseUrl)).map((stored) => stored.sources.map((s) => s.source));
    expect(sourcesOfEachPoint).toEqual([["android-timeline", "live-exploration"], [link.alias]]);
  });
});
