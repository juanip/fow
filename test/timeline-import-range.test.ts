import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { historyIsEmpty, importTimeline, isExplored, listImports, type ImportReport } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { place, startWithGazetteer } from "./support/gazetteer-app.ts";
import { geoNamesDirectory } from "./support/geonames.ts";
import { metersAway } from "./support/spot.ts";
import { pathSegment, positionSignal, timeline, timelineJson, visitSegment, type PathStep } from "./support/timeline-builder.ts";

let databaseUrl: string;
let geoNames: URL;
let app: App | undefined;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  geoNames = await geoNamesDirectory();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(geoNames, { recursive: true, force: true });
});

/** Starts the app without a Gazetteer: every day is counted in UTC. */
async function startWithoutGazetteer(): Promise<App> {
  app = await buildApp({ databaseUrl });
  return app;
}

/** Fourteen hours ahead of UTC, at the spot. */
const ardencia = place(1, "Ardencia", 0, 0, { timeZone: "Pacific/Kiritimati" });
/** Eleven hours behind UTC, 500 km east of the spot. */
const belvane = place(2, "Belvane", 0, 500_000, { timeZone: "Pacific/Pago_Pago" });

/** Starts the app with a Gazetteer of Ardencia and Belvane, each in its own time zone. */
async function startWithTimeZones(): Promise<App> {
  app = await startWithGazetteer(databaseUrl, geoNames, [ardencia, belvane]);
  return app;
}

/**
 * The `n`th of some spots this many meters east of the spot, on a curve such that no straight Leg between two of them
 * passes near a third one: whether a spot is explored tells whether its Point was brought.
 */
const nth = (n: number, eastMeters = 0): [lat: number, lon: number] => metersAway(n * 2_000, eastMeters + n * n * 2_000);

/** A Point at the `n`th spot, at that time, as the file writes it. */
const step = (n: number, time: string, eastMeters = 0): PathStep => {
  const [lat, lon] = nth(n, eastMeters);
  return { lat, lon, time };
};

/** Imports the file limited to the range, expecting it to be done. */
async function importRanged(contents: string, from: string, to: string): Promise<ImportReport> {
  const response = await importTimeline(started(), contents, { from, to });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<ImportReport>();
}

/** Which of the first `count` spots (this many meters east of the spot) show as explored. */
async function explored(count: number, eastMeters = 0): Promise<boolean[]> {
  const app = started();
  return Promise.all(Array.from({ length: count }, (_, n) => isExplored(app, ...nth(n, eastMeters))));
}

describe("an Import of a Timeline.json limited to an Import Range", () => {
  it("brings only the Points recorded on its days, both included, counts only them, and remembers the range", async () => {
    await startWithoutGazetteer();

    const imported = await importRanged(
      timelineJson([
        step(0, "2024-04-30T12:00:00.000Z"),
        step(1, "2024-05-01T00:00:00.000Z"),
        step(2, "2024-05-02T12:00:00.000Z"),
        step(3, "2024-05-03T23:59:59.000Z"),
        step(4, "2024-05-04T00:00:00.000Z"),
      ]),
      "2024-05-01",
      "2024-05-03",
    );

    expect(imported).toMatchObject({ read: 3, new: 3, duplicates: 0, range: { from: "2024-05-01", to: "2024-05-03" } });
    expect(await explored(5)).toEqual([false, true, true, true, false]);
  });

  it("counts days in the time zone of the nearest Gazetteer place, not in the offset the file writes", async () => {
    await startWithTimeZones();

    // Every time is written as the phone was set at export, three hours behind UTC.
    const imported = await importRanged(
      timelineJson(
        // Near Ardencia, fourteen hours ahead of UTC.
        [
          // April 30th as written, May 1st at 00:30 in Ardencia.
          step(0, "2024-04-30T07:30:00.000-03:00"),
          // May 1st as written and at 23:30 in Ardencia.
          step(1, "2024-05-01T06:30:00.000-03:00"),
          // May 1st as written, May 2nd at 00:30 in Ardencia.
          step(2, "2024-05-01T07:30:00.000-03:00"),
        ],
        // Near Belvane, eleven hours behind UTC.
        [
          // May 1st as written, April 30th at 23:30 in Belvane.
          step(0, "2024-05-01T07:30:00.000-03:00", 500_000),
          // May 2nd as written, May 1st at 23:30 in Belvane.
          step(1, "2024-05-02T07:30:00.000-03:00", 500_000),
          // May 2nd as written and in Belvane.
          step(2, "2024-05-02T08:30:00.000-03:00", 500_000),
        ],
      ),
      "2024-05-01",
      "2024-05-01",
    );

    expect(imported).toMatchObject({ read: 3, new: 3 });
    expect(await explored(3), "near Ardencia").toEqual([true, true, false]);
    expect(await explored(3, 500_000), "near Belvane").toEqual([false, true, false]);
  });

  it("takes only the Points within it of a visit or a path that crosses one of its edges", async () => {
    await startWithoutGazetteer();
    const [visitLat, visitLon] = nth(0);
    const [secondVisitLat, secondVisitLon] = nth(1);

    const imported = await importRanged(
      timeline({
        semanticSegments: [
          // Starts the day before the range, ends on its first day.
          visitSegment({
            lat: visitLat,
            lon: visitLon,
            startTime: "2024-04-30T22:00:00.000Z",
            endTime: "2024-05-01T08:00:00.000Z",
          }),
          // Starts on its last day, ends the day after it: only its start is brought.
          visitSegment({
            lat: secondVisitLat,
            lon: secondVisitLon,
            startTime: "2024-05-02T20:00:00.000Z",
            endTime: "2024-05-03T08:00:00.000Z",
          }),
          pathSegment([
            step(2, "2024-05-02T23:00:00.000Z"),
            step(3, "2024-05-02T23:30:00.000Z"),
            step(4, "2024-05-03T00:30:00.000Z"),
          ]),
        ],
      }),
      "2024-05-01",
      "2024-05-02",
    );

    expect(imported).toMatchObject({ read: 4, new: 4 });
    expect(await explored(5)).toEqual([true, true, true, true, false]);
  });

  it("counts only the Invalid Entries whose time, as the file writes it, falls on its days", async () => {
    await startWithoutGazetteer();
    const brokenStep = (time?: string) => ({ point: "nowhere", ...(time === undefined ? {} : { time }) });
    const contents = timeline({
      semanticSegments: [
        {
          startTime: "2024-05-02T10:00:00.000Z",
          endTime: "2024-05-02T11:00:00.000Z",
          timelinePath: [
            { point: "-34.6037°, -58.3816°", time: "2024-05-02T10:00:00.000Z" },
            // Counted: their day as written is within the range, whatever it is in UTC.
            brokenStep("2024-05-02T10:30:00.000Z"),
            brokenStep("2024-05-01T00:30:00.000+09:00"),
            brokenStep("2024-05-03T23:30:00.000-05:00"),
            // Not counted: their day as written is outside it, whatever it is in UTC.
            brokenStep("2024-04-30T23:30:00.000-05:00"),
            brokenStep("2024-05-04T00:30:00.000+09:00"),
            // Not counted: no day to tell.
            brokenStep(),
            brokenStep("some day"),
          ],
        },
        // Counted: a visit without a place, starting within the range.
        { startTime: "2024-05-03T10:00:00.000Z", endTime: "2024-05-03T11:00:00.000Z", visit: {} },
        // Not counted: a visit without a place, outside the range.
        { startTime: "2024-06-03T10:00:00.000Z", endTime: "2024-06-03T11:00:00.000Z", visit: {} },
        // Not counted: no day to tell.
        42,
      ],
      rawSignals: [
        // Counted, then not: a position without coordinates, within the range and outside it.
        positionSignal({ lat: 0, lon: 0, time: "2024-05-01T08:00:00.000Z" }),
        positionSignal({ lat: 0, lon: 0, time: "2024-07-01T08:00:00.000Z" }),
      ].map((signal) => ({ position: { ...(signal.position as object), LatLng: "nowhere" } })),
    });

    const ranged = await importRanged(contents, "2024-05-01", "2024-05-03");
    const complete = await importTimeline(await startWithoutGazetteerAgain(), contents);

    expect(ranged).toMatchObject({ read: 1, invalid: 5 });
    expect(complete.json()).toMatchObject({ read: 1, invalid: 12 });
  });

  it("never duplicates Points across overlapping ranges", async () => {
    await startWithoutGazetteer();
    const contents = timelineJson(
      ["2024-05-01", "2024-05-02", "2024-05-03", "2024-05-04"].map((day, n) => step(n, `${day}T12:00:00.000Z`)),
    );
    await importRanged(contents, "2024-05-01", "2024-05-03");

    const imported = await importRanged(contents, "2024-05-02", "2024-05-04");

    expect(imported).toMatchObject({ read: 3, new: 1, duplicates: 2 });
  });

  it("joins the Points at its edges to their neighbours in the History by Legs", async () => {
    await startWithoutGazetteer();
    const contents = timelineJson([
      { ...stepAt(0), time: "2024-05-01T23:00:00.000Z" },
      { ...stepAt(3_000), time: "2024-05-02T01:00:00.000Z" },
    ]);

    await importRanged(contents, "2024-05-02", "2024-05-02");
    expect(await isExplored(started(), ...metersAway(0, 1_500)), "with only one of its ends").toBe(false);
    await importRanged(contents, "2024-05-01", "2024-05-01");

    expect(await isExplored(started(), ...metersAway(0, 1_500)), "between the edges of two ranges").toBe(true);
  });

  it("is told as reading no Points when the file has none on its days", async () => {
    await startWithoutGazetteer();

    const imported = await importRanged(timelineJson([step(0, "2020-01-01T12:00:00.000Z")]), "2024-05-01", "2024-05-03");

    expect(imported).toMatchObject({ read: 0, new: 0, duplicates: 0, invalid: 0 });
    expect(await historyIsEmpty(started())).toBe(true);
  });

  it("is listed with its range among the Imports, and a complete one as having none", async () => {
    await startWithoutGazetteer();
    const contents = timelineJson([step(0, "2024-05-02T12:00:00.000Z")]);
    expect((await importTimeline(started(), contents)).statusCode).toBe(201);
    await importRanged(contents, "2024-05-01", "2024-05-31");

    expect(await listImports(started())).toMatchObject([
      { source: "android-timeline", connector: "file", range: { from: "2024-05-01", to: "2024-05-31" } },
      { source: "android-timeline", connector: "file", range: null },
    ]);
  });

  it.each([
    ["only one date", { from: "2024-05-01" }],
    ["only the last date", { to: "2024-05-01" }],
    ["its first day after its last", { from: "2024-05-03", to: "2024-05-01" }],
    ["something that isn't a day", { from: "2024-05-01", to: "2024-05-01T12:00" }],
    ["a day that doesn't exist", { from: "2024-02-30", to: "2024-03-01" }],
  ])("is refused with %s, importing nothing", async (_case, range) => {
    await startWithoutGazetteer();

    const response = await importTimeline(started(), timelineJson([step(0, "2024-05-01T12:00:00.000Z")]), range);

    expect(response.statusCode).toBe(400);
    expect(await historyIsEmpty(started())).toBe(true);
    expect(await listImports(started())).toEqual([]);
  });

  it("refuses a file that isn't a Timeline.json, as a complete Import does", async () => {
    await startWithoutGazetteer();

    const response = await importTimeline(started(), JSON.stringify({ locations: [] }), {
      from: "2024-05-01",
      to: "2024-05-03",
    });

    expect(response.statusCode).toBe(400);
    expect(await listImports(started())).toEqual([]);
  });
});

/** The app started. */
function started(): App {
  if (!app) throw new Error("The app isn't started");
  return app;
}

/** A Point this many meters east of the spot, on no particular day yet. */
function stepAt(eastMeters: number): Omit<PathStep, "time"> {
  const [lat, lon] = metersAway(0, eastMeters);
  return { lat, lon };
}

/** Starts the app again over a fresh, empty database, without a Gazetteer. */
async function startWithoutGazetteerAgain(): Promise<App> {
  await app?.close();
  databaseUrl = await freshDatabase();
  return startWithoutGazetteer();
}
