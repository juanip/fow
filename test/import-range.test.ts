import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { historyIsEmpty, isExplored, listImports } from "./support/api.ts";
import { startFakeImmich, type FakeImmich } from "./support/fake-immich.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { importFromLink, linkImmich, photoAt } from "./support/immich.ts";
import { metersAway } from "./support/spot.ts";

let app: App;
let immich: FakeImmich;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
  immich = await startFakeImmich();
});

afterEach(async () => {
  await app.close();
  await immich.close();
});

/** A photo taken at noon in Buenos Aires on this day, this many kilometers east of the spot. */
const photoOn = (day: string, eastKilometers: number) => photoAt(0, eastKilometers * 1000, `${day}T12:00:00.000-03:00`);

describe("an Import from a linked Immich limited to an Import Range", () => {
  it("brings only the photos taken on its days, both included, and counts only them", async () => {
    immich.assets = [
      photoOn("2024-04-30", 1),
      photoOn("2024-05-01", 2),
      photoOn("2024-05-02", 3),
      photoOn("2024-05-03", 4),
      photoOn("2024-05-04", 5),
    ];
    const home = await linkImmich(app, immich);

    const { imported, failure } = await importFromLink(app, home.id, { from: "2024-05-01", to: "2024-05-03" });

    expect(failure).toBeUndefined();
    expect(imported).toMatchObject({ read: 3, new: 3, duplicates: 0, range: { from: "2024-05-01", to: "2024-05-03" } });
    const explored = await Promise.all([1, 2, 3, 4, 5].map((east) => isExplored(app, ...metersAway(0, east * 1000))));
    expect(explored).toEqual([false, true, true, true, false]);
  });

  it("goes by when a photo was taken, never by when it reached Immich", async () => {
    immich.assets = [
      photoAt(0, 1000, "2015-07-10T12:00:00.000-03:00", { addedAt: "2026-02-01T12:00:00.000Z" }),
      photoAt(0, 2000, "2025-07-10T12:00:00.000-03:00", { addedAt: "2015-02-01T12:00:00.000Z" }),
    ];
    const home = await linkImmich(app, immich);

    const { imported } = await importFromLink(app, home.id, { from: "2025-01-01", to: "2026-12-31" });

    expect(imported).toMatchObject({ read: 1, new: 1 });
    expect(await isExplored(app, ...metersAway(0, 1000)), "taken in 2015, added in 2026").toBe(false);
    expect(await isExplored(app, ...metersAway(0, 2000)), "taken in 2025, added in 2015").toBe(true);
  });

  it("puts a photo taken near midnight on the day where it was taken, whatever the time zone", async () => {
    immich.assets = [
      // On the range's first day where they were taken, though not yet in UTC.
      photoAt(0, 1000, "2024-05-02T00:30:00.000+09:00"),
      photoAt(0, 2000, "2024-05-02T00:10:00.000+14:00"),
      // On its last day where they were taken, though already the next one in UTC.
      photoAt(0, 3000, "2024-05-02T23:30:00.000-05:00"),
      photoAt(0, 4000, "2024-05-02T23:50:00.000-11:00"),
      // The day before and the day after, where they were taken.
      photoAt(0, 5000, "2024-05-01T23:30:00.000+09:00"),
      photoAt(0, 6000, "2024-05-03T00:10:00.000-05:00"),
      photoAt(0, 7000, "2024-05-01T23:50:00.000-11:00"),
    ];
    const home = await linkImmich(app, immich);

    const { imported } = await importFromLink(app, home.id, { from: "2024-05-02", to: "2024-05-02" });

    expect(imported).toMatchObject({ read: 4, new: 4 });
    const explored = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7].map((east) => isExplored(app, ...metersAway(0, east * 1000))),
    );
    expect(explored).toEqual([true, true, true, true, false, false, false]);
  });

  it("asks Immich only for the photos taken around its days, not for the whole library", async () => {
    immich.assets = [photoOn("2010-01-01", 1), photoOn("2024-05-02", 2), photoOn("2026-01-01", 3)];
    const home = await linkImmich(app, immich);

    const { read } = await importFromLink(app, home.id, { from: "2024-05-02", to: "2024-05-02" });

    expect(read.at(-1)).toBe(1);
  });

  it("never duplicates Points across overlapping ranges", async () => {
    immich.assets = ["2024-05-01", "2024-05-02", "2024-05-03", "2024-05-04"].map((day, index) => photoOn(day, index + 1));
    const home = await linkImmich(app, immich);
    await importFromLink(app, home.id, { from: "2024-05-01", to: "2024-05-03" });

    const { imported } = await importFromLink(app, home.id, { from: "2024-05-02", to: "2024-05-04" });

    expect(imported).toMatchObject({ read: 3, new: 1, duplicates: 2 });
  });

  it("is remembered as its two dates in the Imports list, and a complete Import as having none", async () => {
    immich.assets = [photoOn("2024-05-02", 1)];
    const home = await linkImmich(app, immich, { alias: "Family album" });
    await importFromLink(app, home.id);
    await importFromLink(app, home.id, { from: "2024-05-01", to: "2024-05-31" });

    expect(await listImports(app)).toMatchObject([
      { source: "Family album", range: { from: "2024-05-01", to: "2024-05-31" } },
      { source: "Family album", range: null },
    ]);
  });

  it.each([
    ["only one date", { from: "2024-05-01" }],
    ["its first day after its last", { from: "2024-05-03", to: "2024-05-01" }],
    ["something that isn't a day", { from: "2024-05-01", to: "2024-05-01T12:00" }],
    ["a day that doesn't exist", { from: "2024-02-30", to: "2024-03-01" }],
  ])("is refused with %s, importing nothing", async (_case, query) => {
    immich.assets = [photoOn("2024-05-01", 1)];
    const home = await linkImmich(app, immich);

    const response = await app.inject({ method: "POST", url: `/api/links/${String(home.id)}/imports`, query });

    expect(response.statusCode).toBe(400);
    expect(await historyIsEmpty(app)).toBe(true);
    expect(await listImports(app)).toEqual([]);
  });
});
