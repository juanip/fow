import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { historyIsEmpty, importTimeline, isExplored, listImports } from "./support/api.ts";
import { startFakeImmich, syntheticAsset, type FakeImmich } from "./support/fake-immich.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importFromLink, linkImmich, photoAt } from "./support/immich.ts";
import { metersAway, spot } from "./support/spot.ts";
import { timelineJson } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;
let immich: FakeImmich;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
  immich = await startFakeImmich();
});

afterEach(async () => {
  await app.close();
  await immich.close();
});

describe("a complete Import from a linked Immich", () => {
  it("brings a Point for each photo and video with GPS, archived and hidden ones included, trashed ones not", async () => {
    immich.assets = [
      photoAt(0, 0, "2024-05-01T10:00:00.000-03:00"),
      photoAt(0, 1000, "2024-05-02T10:00:00.000-03:00", { visibility: "archive" }),
      photoAt(0, 2000, "2024-05-03T10:00:00.000-03:00", { visibility: "hidden", type: "VIDEO" }),
      photoAt(0, 3000, "2024-05-04T10:00:00.000-03:00", { trashed: true }),
      syntheticAsset({ takenAt: "2024-05-05T10:00:00.000-03:00" }),
    ];
    const home = await linkImmich(app, immich, { kind: "sporadic" });

    const { imported, failure } = await importFromLink(app, home.id);

    expect(failure).toBeUndefined();
    // The photo without GPS is neither a Point nor an Invalid Entry.
    expect(imported).toMatchObject({ source: "Home photos", read: 3, new: 3, duplicates: 0, imprecise: 0, invalid: 0 });
    for (const east of [0, 1000, 2000]) expect(await isExplored(app, ...metersAway(0, east)), `${String(east)} m east`).toBe(true);
    expect(await isExplored(app, ...metersAway(0, 3000)), "the trashed photo").toBe(false);
  });

  it("reads the library a page at a time, telling how many assets it has read", async () => {
    immich.assets = Array.from({ length: 2100 }, (_asset, index) =>
      index % 3 === 0
        ? syntheticAsset({ takenAt: new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString() })
        : photoAt(index, 0, new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString()),
    );
    const home = await linkImmich(app, immich);

    const { imported, read } = await importFromLink(app, home.id);

    expect(imported).toMatchObject({ read: 1400, new: 1400 });
    expect(read.at(-1)).toBe(2100);
    expect(read).toEqual(read.toSorted((a, b) => a - b));
    expect(read.length).toBeGreaterThanOrEqual(3);
    const searches = immich.requests.filter(({ path }) => path === "/api/search/metadata");
    expect(searches.length).toBeGreaterThanOrEqual(3);
    for (const { body } of searches) expect((body as { size: number }).size).toBeLessThanOrEqual(1000);
  });

  it("adds no Points when the same library is imported again", async () => {
    immich.assets = [photoAt(0, 0), photoAt(0, 1000, "2024-05-02T10:00:00.000-03:00")];
    const home = await linkImmich(app, immich);
    await importFromLink(app, home.id);

    const { imported } = await importFromLink(app, home.id);

    expect(imported).toMatchObject({ read: 2, new: 0, duplicates: 2 });
  });

  it("makes a photo taken at the moment and place of a Timeline Point one Point with both Sources", async () => {
    await importTimeline(app, timelineJson([{ ...spot }, { ...spot, lat: spot.lat + 0.01, time: "2024-05-01T11:00:00.000-03:00" }]));
    immich.assets = [photoAt(5, 5, spot.time)];
    const home = await linkImmich(app, immich);

    const { imported } = await importFromLink(app, home.id);

    expect(imported).toMatchObject({ read: 1, new: 0, duplicates: 1 });
  });

  it.each([
    ["at the original date and time of its EXIF, not when its file was made", spot.time, "2024-06-01T09:00:00.000Z"],
    ["when Immich takes it to have been taken, without an EXIF date", null, spot.time],
  ] as const)("records each Point %s", async (_case, dateTimeOriginal, fileCreatedAt) => {
    await importTimeline(app, timelineJson([{ ...spot }, { ...spot, lat: spot.lat + 0.01, time: "2024-05-01T11:00:00.000-03:00" }]));
    const photo = photoAt(5, 5);
    photo.fileCreatedAt = new Date(fileCreatedAt).toISOString();
    photo.exifInfo.dateTimeOriginal = dateTimeOriginal && new Date(dateTimeOriginal).toISOString();
    immich.assets = [photo];
    const home = await linkImmich(app, immich);

    const { imported } = await importFromLink(app, home.id);

    // Where and when the Timeline was: within a second of its Point.
    expect(imported).toMatchObject({ read: 1, new: 0, duplicates: 1, invalid: 0 });
  });

  it("names the link's alias in the Imports list, and keeps its Imports and Points once it is unlinked", async () => {
    immich.assets = [photoAt(0, 0)];
    const home = await linkImmich(app, immich, { alias: "Family album" });
    await importFromLink(app, home.id);

    const unlinked = await app.inject({ method: "DELETE", url: `/api/links/${String(home.id)}` });

    expect(unlinked.statusCode).toBe(204);
    expect(await listImports(app)).toMatchObject([{ source: "Family album", connector: "immich", read: 1, new: 1 }]);
    expect(await isExplored(app, ...metersAway(0, 0))).toBe(true);
  });

  it("can't be started from an unlinked link, nor from one that never was", async () => {
    const home = await linkImmich(app, immich);
    await app.inject({ method: "DELETE", url: `/api/links/${String(home.id)}` });

    for (const id of [home.id, home.id + 1]) {
      const response = await app.inject({ method: "POST", url: `/api/links/${String(id)}/imports` });
      expect(response.statusCode).toBe(404);
    }
  });

  it("tells a key Immich rejects, leaving nothing", async () => {
    immich.assets = [photoAt(0, 0)];
    const home = await linkImmich(app, immich);
    immich.mode = "rejecting";

    const { imported, failure } = await importFromLink(app, home.id);

    expect(imported).toBeUndefined();
    expect(failure).toEqual({ reason: "immich", immich: { outcome: "rejected" } });
    expect(await listImports(app)).toEqual([]);
  });

  it("leaves nothing in the History, and no Import, when Immich fails midway", async () => {
    immich.assets = Array.from({ length: 1500 }, (_asset, index) =>
      photoAt(index, 0, new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString()),
    );
    immich.beforePage = (page) => (page === 2 ? 500 : undefined);
    const home = await linkImmich(app, immich);

    const { imported, failure, read } = await importFromLink(app, home.id);

    expect(imported).toBeUndefined();
    expect(read).toEqual([1000]);
    expect(failure).toEqual({ reason: "immich", immich: { outcome: "failed", status: 500 } });
    expect(await historyIsEmpty(app)).toBe(true);
    expect(await listImports(app)).toEqual([]);
  });

  it("leaves nothing in the History, and no Import, when the client goes away midway", async () => {
    immich.assets = Array.from({ length: 1500 }, (_asset, index) =>
      photoAt(index, 0, new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString()),
    );
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    immich.beforePage = (page) => (page === 2 ? released : undefined);
    const home = await linkImmich(app, immich);
    const address = await app.listen({ port: 0, host: "127.0.0.1" });

    // The page reads how far the Import has got, then goes away while Immich is slow to answer.
    const client = new AbortController();
    const response = await fetch(`${address}/api/links/${String(home.id)}/imports`, {
      method: "POST",
      signal: client.signal,
    });
    const reader = response.body?.getReader();
    const first = await reader?.read();
    expect(new TextDecoder().decode(first?.value)).toContain('"read":1000');
    client.abort();
    await expect.poll(() => immich.abandoned, { timeout: 5_000 }).toBe(1);
    release();

    // Another Import waits for the abandoned one to be over, whatever came of it.
    const timeline = await importTimeline(app, timelineJson([{ ...spot, lat: 10, lon: 10 }]));
    expect(timeline.statusCode).toBe(201);
    expect(await listImports(app)).toMatchObject([{ source: "android-timeline" }]);
    expect(await isExplored(app, ...metersAway(0, 0))).toBe(false);
  });
});
