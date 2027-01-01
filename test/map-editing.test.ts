import { afterEach, describe, expect, test, vi } from "vitest";
import type { IgnoringPreview } from "../src/shared/ignoring-preview.ts";
import { RequestFailed } from "../src/web/api-request.ts";
import {
  byYear,
  fetchIgnoring,
  ignoreFailureOf,
  MAX_RADIUS_METERS,
  MIN_RADIUS_METERS,
  radiusAt,
  RADIUS_STEPS,
  startingRadius,
  startMapEditing,
  stepOf,
  type Circle,
  type MapEditing,
  type PointChoice,
  type PointsAround,
  type SpotDay,
} from "../src/web/map-editing.ts";
import { json, serving } from "./support/fake-fetch.ts";

/** Lets every promise pending settle: the server's answers, and what the editing does with them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A server whose answer to each request for the days around a spot the test gives. */
class FakeServer {
  readonly requests: {
    circle: Circle;
    signal: AbortSignal;
    /** Answers with the days around the spot, and how many Legs pass through it when there are none. */
    answer: (days: SpotDay[], legs?: number) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  askDays = (circle: Circle, signal: AbortSignal) =>
    new Promise<PointsAround>((resolve, reject) => {
      this.requests.push({
        circle,
        signal,
        answer: async (days, legs) => {
          resolve(legs === undefined ? { days } : { days, legs });
          await settle();
        },
        fail: async (reason) => {
          reject(reason);
          await settle();
        },
      });
    });

  /** The latest request. */
  get request() {
    const request = this.requests.at(-1);
    if (!request) throw new Error("Nothing was asked");
    return request;
  }

  readonly previews: {
    choice: PointChoice;
    signal: AbortSignal;
    answer: (preview: IgnoringPreview) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  askPreview = (choice: PointChoice, signal: AbortSignal) =>
    new Promise<IgnoringPreview>((resolve, reject) => {
      this.previews.push({
        choice,
        signal,
        answer: async (preview) => {
          resolve(preview);
          await settle();
        },
        fail: async (reason) => {
          reject(reason);
          await settle();
        },
      });
    });

  /** The latest request for a preview. */
  get preview() {
    const preview = this.previews.at(-1);
    if (!preview) throw new Error("No preview was asked for");
    return preview;
  }

  readonly ignorings: {
    choice: PointChoice;
    expectedPoints: number;
    /** Answers that the Points were ignored, as many as `ignored`. */
    answer: (ignored: number) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  ignore = (choice: PointChoice, expectedPoints: number) =>
    new Promise<number>((resolve, reject) => {
      this.ignorings.push({
        choice,
        expectedPoints,
        answer: async (ignored) => {
          resolve(ignored);
          await settle();
        },
        fail: async (reason) => {
          reject(reason);
          await settle();
        },
      });
    });

  /** The latest request to ignore. */
  get ignoring() {
    const ignoring = this.ignorings.at(-1);
    if (!ignoring) throw new Error("Nothing was asked to be ignored");
    return ignoring;
  }
}

const SPOT = { lat: -34.6, lon: -58.4 };
const ELSEWHERE = { lat: -34.7, lon: -58.5 };

const day = (date: string, points: number): SpotDay => ({ day: date, points });
const DAYS = [day("2024-05-03", 1), day("2024-05-02", 3), day("2023-12-31", 2)];

/** Editing over a fresh fake server, begun. */
function setUp() {
  const server = new FakeServer();
  let told = 0;
  const ignored: number[] = [];
  const editing = startMapEditing({
    askDays: server.askDays,
    askPreview: server.askPreview,
    ignore: server.ignore,
    onChange: () => {
      told += 1;
    },
    onIgnored: (points) => {
      ignored.push(points);
    },
  });
  editing.begin();
  return {
    editing,
    server,
    /** How many Points each ignoring done told it ignored. */
    ignored,
    get told() {
      return told;
    },
  };
}

/** Editing with the circle placed around the spot and its days told. */
async function withDays(days = DAYS) {
  const set = setUp();
  set.editing.tap(SPOT, 500);
  await set.server.request.answer(days);
  return set;
}

describe("Editing the map", () => {
  test("is off until begun, and then waits for a tap on the map, asking nothing", () => {
    const server = new FakeServer();
    const editing = startMapEditing({ askDays: server.askDays, askPreview: server.askPreview, ignore: server.ignore });
    expect(editing.state.step).toBe("off");

    editing.begin();

    expect(editing.state).toMatchObject({ step: "placing", circle: null, days: null, asking: false });
    expect(server.requests).toEqual([]);
  });

  test("places the circle where the map is tapped, and asks for its days at once", () => {
    const { editing, server } = setUp();

    editing.tap(SPOT, 500);

    expect(editing.state).toMatchObject({ step: "choosing", circle: { centre: SPOT, radiusMeters: 500 }, asking: true });
    expect(server.request.circle).toEqual({ centre: SPOT, radiusMeters: 500 });
  });

  test("shows the days told, none of them chosen", async () => {
    const { editing } = await withDays();

    expect(editing.state).toMatchObject({ days: DAYS, asking: false, failure: null, chosenPoints: 0 });
    expect([...editing.state.chosen]).toEqual([]);
  });

  test("tells every change", async () => {
    const set = await withDays();
    const before = set.told;

    set.editing.choose("2024-05-02", true);

    expect(set.told).toBe(before + 1);
  });
});

describe("Choosing days", () => {
  test("chooses and unchooses each, telling the Points and days chosen", async () => {
    const { editing } = await withDays();

    editing.choose("2024-05-02", true);
    editing.choose("2023-12-31", true);
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);
    expect(editing.state.chosenPoints).toBe(5);

    editing.choose("2024-05-02", false);
    expect([...editing.state.chosen]).toEqual(["2023-12-31"]);
    expect(editing.state.chosenPoints).toBe(2);
  });

  test("chooses all of them, and none", async () => {
    const { editing } = await withDays();

    editing.chooseAll();
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02", "2024-05-03"]);
    expect(editing.state.chosenPoints).toBe(6);

    editing.chooseNone();
    expect([...editing.state.chosen]).toEqual([]);
    expect(editing.state.chosenPoints).toBe(0);
  });

  test("does nothing with a day not in the circle", async () => {
    const { editing } = await withDays();

    editing.choose("1999-01-01", true);

    expect([...editing.state.chosen]).toEqual([]);
  });

  test("waits while the days are asked for", async () => {
    const { editing } = await withDays();
    editing.choose("2024-05-02", true);
    editing.tap(ELSEWHERE, 500);

    editing.choose("2024-05-03", true);
    editing.chooseAll();
    editing.chooseNone();

    expect([...editing.state.chosen]).toEqual(["2024-05-02"]);
  });
});

describe("Changing the circle", () => {
  test("moves it where the map is tapped again, as wide as it was", async () => {
    const { editing, server } = await withDays();
    editing.resize(2000);
    editing.rest();

    editing.tap(ELSEWHERE, 500);

    expect(editing.state.circle).toEqual({ centre: ELSEWHERE, radiusMeters: 2000 });
    expect(server.request.circle).toEqual({ centre: ELSEWHERE, radiusMeters: 2000 });
  });

  test("changes its radius without asking, until the slider rests", async () => {
    const { editing, server } = await withDays();
    const asked = server.requests.length;

    editing.resize(800);
    editing.resize(1200);
    expect(editing.state.circle).toEqual({ centre: SPOT, radiusMeters: 1200 });
    expect(server.requests.length).toBe(asked);

    editing.rest();
    expect(server.requests.length).toBe(asked + 1);
    expect(server.request.circle).toEqual({ centre: SPOT, radiusMeters: 1200 });
    expect(editing.state.asking).toBe(true);
  });

  test("asks nothing when the slider rests where the circle was asked for", async () => {
    const { editing, server } = await withDays();
    const asked = server.requests.length;

    editing.resize(800);
    editing.resize(500);
    editing.rest();

    expect(server.requests.length).toBe(asked);
    expect(editing.state.asking).toBe(false);
  });

  test("keeps the days chosen that are still inside, and drops the others", async () => {
    const { editing, server } = await withDays();
    editing.choose("2024-05-03", true);
    editing.choose("2024-05-02", true);

    editing.resize(100);
    editing.rest();
    await server.request.answer([day("2024-05-02", 1), day("2024-04-01", 4)]);

    expect([...editing.state.chosen]).toEqual(["2024-05-02"]);
    expect(editing.state.chosenPoints).toBe(1);
  });

  test("keeps showing the days told before while it asks for the new ones", async () => {
    const { editing } = await withDays();

    editing.tap(ELSEWHERE, 500);

    expect(editing.state).toMatchObject({ days: DAYS, asking: true });
  });

  test("drops an answer for a circle that has changed since, and cancels its request", async () => {
    const { editing, server } = await withDays();
    editing.resize(1000);
    editing.rest();
    const late = server.request;

    editing.tap(ELSEWHERE, 500);
    const current = server.request;
    expect(late.signal.aborted).toBe(true);

    await late.answer([day("2020-01-01", 9)]);
    expect(editing.state).toMatchObject({ days: DAYS, asking: true });

    await current.answer([day("2021-01-01", 2)]);
    expect(editing.state).toMatchObject({ days: [day("2021-01-01", 2)], asking: false });
  });

  test("drops an answer that comes while the slider moves, and asks again once it rests", async () => {
    const { editing, server } = setUp();
    editing.tap(SPOT, 500);
    const late = server.request;

    editing.resize(900);
    await late.answer(DAYS);
    expect(editing.state).toMatchObject({ days: null, asking: true });

    editing.rest();
    expect(server.request).not.toBe(late);
    expect(server.request.circle).toEqual({ centre: SPOT, radiusMeters: 900 });
  });

  test("asks again for a circle whose answer was dropped, once the slider rests back where it was", async () => {
    const { editing, server } = setUp();
    editing.tap(SPOT, 500);
    const late = server.request;

    editing.resize(900);
    await late.fail(new RequestFailed({ reason: "failed", status: 500 }));
    editing.resize(500);
    editing.rest();

    expect(editing.state).toMatchObject({ asking: true, failure: null });
    expect(server.request).not.toBe(late);
    expect(server.request.circle).toEqual({ centre: SPOT, radiusMeters: 500 });
  });

  test("tells a circle without Points as no days", async () => {
    const { editing } = await withDays([]);

    expect(editing.state).toMatchObject({ days: [], asking: false, chosenPoints: 0 });
  });
});

describe("A failure to ask for the days", () => {
  test("is told, keeping the days chosen, and asked again on retrying", async () => {
    const { editing, server } = await withDays();
    editing.choose("2024-05-02", true);
    editing.tap(ELSEWHERE, 500);

    await server.request.fail(new RequestFailed({ reason: "failed", status: 500 }));

    expect(editing.state).toMatchObject({ asking: false, failure: { reason: "failed", status: 500 } });
    expect([...editing.state.chosen]).toEqual(["2024-05-02"]);

    editing.retry();
    expect(editing.state).toMatchObject({ asking: true, failure: null });
    expect(server.request.circle).toEqual({ centre: ELSEWHERE, radiusMeters: 500 });

    await server.request.answer([day("2024-05-02", 7)]);
    expect([...editing.state.chosen]).toEqual(["2024-05-02"]);
    expect(editing.state.chosenPoints).toBe(7);
  });

  test("without a connection is told as the server unreachable", async () => {
    const { editing, server } = setUp();
    editing.tap(SPOT, 500);

    await server.request.fail(new TypeError("Failed to fetch"));

    expect(editing.state.failure).toEqual({ reason: "unreachable" });
  });

  test("for a circle that has changed since is dropped", async () => {
    const { editing, server } = await withDays();
    editing.tap(ELSEWHERE, 500);
    const late = server.request;
    editing.tap(SPOT, 500);

    await late.fail(new RequestFailed({ reason: "failed", status: 500 }));

    expect(editing.state).toMatchObject({ asking: true, failure: null });
  });

  test("is told again when the circle changes, until an answer comes", async () => {
    const { editing, server } = setUp();
    editing.tap(SPOT, 500);
    await server.request.fail(new TypeError("Failed to fetch"));

    editing.resize(900);
    editing.rest();

    expect(editing.state).toMatchObject({ asking: true, failure: null });
  });
});

describe("The jumps of the days", () => {
  const JUMPY = [
    { ...day("2024-05-03", 1), jump: { meters: 31_000, seconds: 60 } },
    day("2024-05-02", 3),
    { ...day("2023-12-31", 2), jump: { meters: 9_000, seconds: 90 } },
  ];

  test("are told with the days, in the order the server tells them", async () => {
    const { editing } = await withDays(JUMPY);

    expect(editing.state.days).toEqual(JUMPY);
  });

  test("choose nothing by themselves", async () => {
    const { editing } = await withDays(JUMPY);

    expect([...editing.state.chosen]).toEqual([]);
    expect(editing.state.chosenPoints).toBe(0);
  });

  test("change nothing of what all and none choose", async () => {
    const { editing } = await withDays(JUMPY);

    editing.chooseAll();
    expect([...editing.state.chosen]).toEqual(["2024-05-03", "2024-05-02", "2023-12-31"]);
    expect(editing.state.chosenPoints).toBe(6);

    editing.chooseNone();
    expect([...editing.state.chosen]).toEqual([]);
  });
});

describe("The Legs through a circle without Points", () => {
  test("are told with its days, none", async () => {
    const { editing, server } = setUp();
    editing.tap(SPOT, 500);
    await server.request.answer([], 3);

    expect(editing.state).toMatchObject({ days: [], legs: 3 });
  });

  test("are none when the server tells none", async () => {
    const { editing } = await withDays([]);

    expect(editing.state).toMatchObject({ days: [], legs: null });
  });

  test("are none to tell for a circle with Points", async () => {
    const { editing } = await withDays();

    expect(editing.state.legs).toBeNull();
  });

  test("are told anew as the circle changes, and dropped on leaving", async () => {
    const { editing, server } = setUp();
    editing.tap(SPOT, 500);
    await server.request.answer([], 2);

    editing.tap(ELSEWHERE, 500);
    expect(editing.state.legs, "until the new circle's are told").toBe(2);
    await server.request.answer(DAYS);
    expect(editing.state.legs).toBeNull();

    editing.tap(SPOT, 500);
    await server.request.answer([], 1);
    expect(editing.state.legs).toBe(1);

    editing.leave();
    expect(editing.state.legs).toBeNull();
  });
});

describe("Leaving", () => {
  test("drops the circle, the days and what was chosen, and cancels what was asked", async () => {
    const { editing, server } = await withDays();
    editing.chooseAll();
    editing.resize(900);
    editing.rest();
    const pending = server.request;

    editing.leave();

    expect(editing.state).toMatchObject({ step: "off", circle: null, days: null, asking: false, failure: null, chosenPoints: 0 });
    expect([...editing.state.chosen]).toEqual([]);
    expect(pending.signal.aborted).toBe(true);
    await pending.answer(DAYS);
    expect(editing.state.days).toBeNull();
  });

  test("and beginning again starts with nothing", async () => {
    const { editing } = await withDays();
    editing.chooseAll();
    editing.leave();

    editing.begin();

    expect(editing.state).toMatchObject({ step: "placing", circle: null, days: null, chosenPoints: 0 });
  });

  test("does nothing with taps on the map once off", () => {
    const { editing, server } = setUp();
    editing.leave();
    const asked = server.requests.length;

    editing.tap(SPOT, 500);

    expect(editing.state.step).toBe("off");
    expect(server.requests.length).toBe(asked);
  });
});

describe("The circle's radius", () => {
  test("starts at a fingertip and a half on the screen, whatever the zoom", () => {
    // 32 px at about 2.4 m per pixel (street level) and at about 2.4 km per pixel (a continent).
    expect(startingRadius(2.4)).toBe(77);
    expect(startingRadius(2400)).toBe(77_000);
  });

  test("starts within 50 m and 300 km", () => {
    expect(startingRadius(0.1)).toBe(MIN_RADIUS_METERS);
    expect(startingRadius(100_000)).toBe(MAX_RADIUS_METERS);
  });

  test("goes from 50 m to 300 km along the slider", () => {
    expect(radiusAt(0)).toBe(50);
    expect(radiusAt(RADIUS_STEPS)).toBe(300_000);
  });

  test("grows logarithmically along the slider", () => {
    const middle = radiusAt(RADIUS_STEPS / 2);
    // The geometric mean of 50 m and 300 km, about 3.9 km, rounded to two significant figures.
    expect(middle).toBe(3900);
    expect(radiusAt(RADIUS_STEPS / 4)).toBeCloseTo(Math.sqrt(50 * 3873), -2);
  });

  test("puts the slider where a radius lies along it", () => {
    expect(stepOf(50)).toBe(0);
    expect(stepOf(300_000)).toBe(RADIUS_STEPS);
    for (const radius of [77, 500, 3900, 77_000]) expect(radiusAt(stepOf(radius))).toBeCloseTo(radius, -Math.floor(Math.log10(radius)) + 1);
  });
});

describe("The days, by year", () => {
  test("are grouped by year, newest first, as told", () => {
    expect(byYear(DAYS)).toEqual([
      { year: "2024", days: [DAYS[0], DAYS[1]] },
      { year: "2023", days: [DAYS[2]] },
    ]);
  });

  test("are no groups when there are none", () => {
    expect(byYear([])).toEqual([]);
  });
});

/** What ignoring Points that clear the Fog over a square would do: it returns there. */
const FOG_RETURNS: IgnoringPreview = {
  points: 4,
  changesTheMap: true,
  areas: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { zone: null },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [-58.41, -34.61],
              [-58.39, -34.61],
              [-58.39, -34.59],
              [-58.41, -34.59],
              [-58.41, -34.61],
            ],
          ],
        },
      },
    ],
  },
  legs: { type: "FeatureCollection", features: [] },
  fogReturnsSquareMeters: 4_000_000,
  knownPlacesLost: [],
};

/** Editing with the circle around the spot, two of its days chosen. */
async function withChoice() {
  const set = await withDays();
  set.editing.choose("2024-05-02", true);
  set.editing.choose("2023-12-31", true);
  return set;
}

describe("Previewing", () => {
  test("asks, with the button, what ignoring the days chosen would do, and tells it", async () => {
    const { editing, server } = await withChoice();
    expect(editing.state.preview).toEqual({ status: "none" });
    expect(server.previews).toEqual([]);

    editing.askPreview();
    expect(editing.state.preview).toEqual({ status: "asking" });
    expect(server.preview.choice).toEqual({
      circle: { centre: SPOT, radiusMeters: 500 },
      days: ["2023-12-31", "2024-05-02"],
    });

    await server.preview.answer(FOG_RETURNS);
    expect(editing.state.preview).toEqual({ status: "told", told: FOG_RETURNS, asLeft: false });
  });

  test("asks nothing with no day chosen, nor while the days are asked for", async () => {
    const { editing, server } = await withDays();
    editing.askPreview();
    expect(editing.state.preview).toEqual({ status: "none" });

    editing.choose("2024-05-02", true);
    editing.resize(800);
    editing.rest();
    editing.askPreview();

    expect(server.previews).toEqual([]);
  });

  test.each([
    ["choosing another day", (editing: MapEditing) => { editing.choose("2024-05-03", true); }],
    ["unchoosing one", (editing: MapEditing) => { editing.choose("2024-05-02", false); }],
    ["choosing all", (editing: MapEditing) => { editing.chooseAll(); }],
    ["choosing none", (editing: MapEditing) => { editing.chooseNone(); }],
    ["moving the circle", (editing: MapEditing) => { editing.tap(ELSEWHERE, 500); }],
    ["widening the circle", (editing: MapEditing) => { editing.resize(800); }],
  ])("is dropped on %s, its request cancelled and its answer dropped", async (_, change) => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    const asked = server.preview;

    change(editing);
    expect(editing.state.preview).toEqual({ status: "none" });
    expect(asked.signal.aborted).toBe(true);

    await asked.answer(FOG_RETURNS);
    expect(editing.state.preview).toEqual({ status: "none" });
  });

  test("once told, is dropped as the choice changes", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    await server.preview.answer(FOG_RETURNS);

    editing.choose("2024-05-03", true);

    expect(editing.state.preview).toEqual({ status: "none" });
  });

  test("stays when choosing changes nothing", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    await server.preview.answer(FOG_RETURNS);

    editing.choose("2024-05-02", true);
    editing.choose("2024-05-03", false);
    editing.resize(500);

    expect(editing.state.preview).toMatchObject({ status: "told" });
  });

  test("asked for again, shows the answer to the latest request only", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    const first = server.preview;
    editing.chooseAll();
    editing.chooseNone();
    editing.choose("2024-05-02", true);
    editing.choose("2023-12-31", true);
    editing.askPreview();

    await first.answer({ ...FOG_RETURNS, points: 99 });
    expect(editing.state.preview).toEqual({ status: "asking" });

    await server.preview.answer(FOG_RETURNS);
    expect(editing.state.preview).toEqual({ status: "told", told: FOG_RETURNS, asLeft: false });
  });
});

describe("A failure to preview", () => {
  test("is told, keeping the choice, and asked again on retrying", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();

    await server.preview.fail(new RequestFailed({ reason: "failed", status: 500 }));
    expect(editing.state.preview).toEqual({ status: "failed", failure: { reason: "failed", status: 500 } });
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);
    expect(editing.state.circle).toEqual({ centre: SPOT, radiusMeters: 500 });

    editing.retry();
    expect(editing.state.preview).toEqual({ status: "asking" });
    expect(server.previews.length).toBe(2);
    await server.preview.answer(FOG_RETURNS);
    expect(editing.state.preview).toMatchObject({ status: "told", told: FOG_RETURNS });
  });

  test("without a connection is told as the server unreachable", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();

    await server.preview.fail(new TypeError("Failed to fetch"));

    expect(editing.state.preview).toEqual({ status: "failed", failure: { reason: "unreachable" } });
  });

  test("for a choice that has changed since is dropped", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    editing.choose("2024-05-03", true);

    await server.preview.fail(new RequestFailed({ reason: "failed", status: 500 }));

    expect(editing.state.preview).toEqual({ status: "none" });
  });

  test("is gone once the choice changes", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    await server.preview.fail(new RequestFailed({ reason: "failed", status: 500 }));

    editing.choose("2024-05-03", true);

    expect(editing.state.preview).toEqual({ status: "none" });
  });
});

describe("The map as it would be left", () => {
  test("is shown once the preview is told, and back as it is", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    editing.showAsLeft(true);
    expect(editing.state.preview).toEqual({ status: "asking" });
    await server.preview.answer(FOG_RETURNS);

    editing.showAsLeft(true);
    expect(editing.state.preview).toEqual({ status: "told", told: FOG_RETURNS, asLeft: true });

    editing.showAsLeft(false);
    expect(editing.state.preview).toEqual({ status: "told", told: FOG_RETURNS, asLeft: false });
  });

  test("isn't shown when ignoring changes nothing on the map", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    const unchanged: IgnoringPreview = { ...FOG_RETURNS, changesTheMap: false, areas: { type: "FeatureCollection", features: [] }, fogReturnsSquareMeters: 0 };
    await server.preview.answer(unchanged);

    editing.showAsLeft(true);

    expect(editing.state.preview).toEqual({ status: "told", told: unchanged, asLeft: false });
  });

  test("is gone with the preview once the choice changes", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    await server.preview.answer(FOG_RETURNS);
    editing.showAsLeft(true);

    editing.chooseNone();

    expect(editing.state.preview).toEqual({ status: "none" });
  });
});

describe("Leaving while previewing", () => {
  test("drops the preview and cancels its request", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    const asked = server.preview;

    editing.leave();
    expect(asked.signal.aborted).toBe(true);
    await asked.answer(FOG_RETURNS);

    expect(editing.state).toMatchObject({ step: "off", preview: { status: "none" } });
  });

  test("drops the map as it would be left", async () => {
    const { editing, server } = await withChoice();
    editing.askPreview();
    await server.preview.answer(FOG_RETURNS);
    editing.showAsLeft(true);

    editing.leave();

    expect(editing.state.preview).toEqual({ status: "none" });
  });
});

/** Editing with the circle around the spot, two of its days chosen, and what ignoring them would do told. */
async function withPreview(preview = FOG_RETURNS) {
  const set = await withChoice();
  set.editing.askPreview();
  await set.server.preview.answer(preview);
  return set;
}

/** Editing at the confirmation of ignoring the Points chosen, previewed. */
async function confirming(preview = FOG_RETURNS) {
  const set = await withPreview(preview);
  set.editing.confirm();
  return set;
}

describe("The confirmation", () => {
  test("opens once the preview of the very choice is told, with the map shown as it would be left", async () => {
    const { editing } = await withPreview();

    editing.confirm();

    expect(editing.state).toMatchObject({
      step: "confirming",
      preview: { status: "told", told: FOG_RETURNS, asLeft: true },
      ignoreFailure: null,
    });
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);
  });

  test("isn't there with nothing chosen", async () => {
    const { editing } = await withDays();

    editing.confirm();

    expect(editing.state.step).toBe("choosing");
  });

  test("isn't there before the preview is told, while it is worked out, nor once it failed", async () => {
    const { editing, server } = await withChoice();
    editing.confirm();
    expect(editing.state.step).toBe("choosing");

    editing.askPreview();
    editing.confirm();
    expect(editing.state.step).toBe("choosing");

    await server.preview.fail(new RequestFailed({ reason: "failed", status: 500 }));
    editing.confirm();
    expect(editing.state.step).toBe("choosing");
  });

  test("isn't there for a preview of nothing to ignore", async () => {
    const { editing } = await withPreview({ ...FOG_RETURNS, points: 0, changesTheMap: false });

    editing.confirm();

    expect(editing.state.step).toBe("choosing");
  });

  test("leaves the map as it is when ignoring changes nothing on it", async () => {
    const unchanged: IgnoringPreview = { ...FOG_RETURNS, changesTheMap: false, areas: { type: "FeatureCollection", features: [] } };
    const { editing } = await confirming(unchanged);

    expect(editing.state).toMatchObject({ step: "confirming", preview: { status: "told", asLeft: false } });
  });

  test("going back keeps the choice and its preview", async () => {
    const { editing, server } = await confirming();

    editing.back();

    expect(editing.state).toMatchObject({
      step: "choosing",
      circle: { centre: SPOT, radiusMeters: 500 },
      preview: { status: "told", told: FOG_RETURNS },
    });
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);
    expect(server.ignorings).toEqual([]);
  });

  test.each([
    ["choosing another day", (editing: MapEditing) => { editing.choose("2024-05-03", true); }],
    ["choosing all", (editing: MapEditing) => { editing.chooseAll(); }],
    ["choosing none", (editing: MapEditing) => { editing.chooseNone(); }],
    ["moving the circle", (editing: MapEditing) => { editing.tap(ELSEWHERE, 500); }],
    ["widening the circle", (editing: MapEditing) => { editing.resize(800); editing.rest(); }],
  ])("keeps the choice it confirms from %s", async (_, change) => {
    const { editing, server } = await confirming();

    change(editing);

    expect(editing.state).toMatchObject({ step: "confirming", circle: { centre: SPOT, radiusMeters: 500 } });
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);
    expect(editing.state.preview).toMatchObject({ status: "told" });
    expect(server.requests.length).toBe(1);
  });

  test("left, drops everything and ignores nothing", async () => {
    const { editing, server } = await confirming();

    editing.leave();

    expect(editing.state).toMatchObject({ step: "off", circle: null, preview: { status: "none" } });
    expect(server.ignorings).toEqual([]);
  });
});

describe("Ignoring", () => {
  test("isn't asked for before confirming", async () => {
    const { editing, server } = await withPreview();

    editing.ignore();

    expect(editing.state.step).toBe("choosing");
    expect(server.ignorings).toEqual([]);
  });

  test("asks to ignore the Points chosen, as many as the preview told", async () => {
    const { editing, server } = await confirming();

    editing.ignore();

    expect(editing.state.step).toBe("ignoring");
    expect(server.ignoring.choice).toEqual({ circle: { centre: SPOT, radiusMeters: 500 }, days: ["2023-12-31", "2024-05-02"] });
    expect(server.ignoring.expectedPoints).toBe(4);
  });

  test("meanwhile, can't be confirmed twice, changed, gone back from nor left", async () => {
    const { editing, server } = await confirming();
    editing.ignore();

    editing.ignore();
    editing.retry();
    editing.back();
    editing.choose("2024-05-03", true);
    editing.chooseNone();
    editing.tap(ELSEWHERE, 500);
    editing.leave();

    expect(server.ignorings.length).toBe(1);
    expect(editing.state).toMatchObject({ step: "ignoring", circle: { centre: SPOT, radiusMeters: 500 } });
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);
  });

  test("once done, ends editing and tells how many Points were ignored", async () => {
    const { editing, server, ignored } = await confirming();
    editing.ignore();
    expect(ignored).toEqual([]);

    await server.ignoring.answer(4);

    expect(editing.state).toMatchObject({ step: "off", circle: null, days: null, preview: { status: "none" } });
    expect(editing.state.chosen.size).toBe(0);
    expect(ignored).toEqual([4]);
  });
});

describe("A choice whose Points changed since the preview", () => {
  test("ignores nothing, is told, and asks for the days again, keeping chosen what is still there", async () => {
    const { editing, server, ignored } = await confirming();
    editing.ignore();

    await server.ignoring.fail(new RequestFailed({ reason: "failed", status: 409 }));

    expect(ignored).toEqual([]);
    expect(editing.state).toMatchObject({
      step: "choosing",
      ignoreFailure: { reason: "choiceChanged" },
      preview: { status: "none" },
      asking: true,
    });
    expect(server.requests.length).toBe(2);
    expect(server.request.circle).toEqual({ centre: SPOT, radiusMeters: 500 });

    await server.request.answer([day("2024-05-03", 1), day("2024-05-02", 2)]);

    expect(editing.state).toMatchObject({ asking: false, chosenPoints: 2, ignoreFailure: { reason: "choiceChanged" } });
    expect([...editing.state.chosen]).toEqual(["2024-05-02"]);
  });

  test("is no longer told once the preview is asked for again", async () => {
    const { editing, server } = await confirming();
    editing.ignore();
    await server.ignoring.fail(new RequestFailed({ reason: "failed", status: 409 }));
    await server.request.answer(DAYS);

    editing.askPreview();

    expect(editing.state.ignoreFailure).toBeNull();
  });
});

describe("Any other failure to ignore", () => {
  test("is told, keeping the choice and its confirmation, and ignores again on trying again", async () => {
    const { editing, server, ignored } = await confirming();
    editing.ignore();

    await server.ignoring.fail(new RequestFailed({ reason: "failed", status: 500 }));

    expect(ignored).toEqual([]);
    expect(editing.state).toMatchObject({
      step: "confirming",
      ignoreFailure: { reason: "failed", status: 500 },
      preview: { status: "told", told: FOG_RETURNS },
    });
    expect([...editing.state.chosen].sort()).toEqual(["2023-12-31", "2024-05-02"]);

    editing.ignore();
    expect(editing.state).toMatchObject({ step: "ignoring", ignoreFailure: null });
    expect(server.ignorings.length).toBe(2);
    await server.ignoring.answer(4);
    expect(ignored).toEqual([4]);
  });

  test("without a connection is told as the server unreachable", async () => {
    const { editing, server } = await confirming();
    editing.ignore();

    await server.ignoring.fail(new TypeError("Failed to fetch"));

    expect(editing.state).toMatchObject({ step: "confirming", ignoreFailure: { reason: "unreachable" } });
  });

  test("is gone going back, with the choice kept", async () => {
    const { editing, server } = await confirming();
    editing.ignore();
    await server.ignoring.fail(new RequestFailed({ reason: "failed", status: 500 }));

    editing.back();

    expect(editing.state).toMatchObject({ step: "choosing", ignoreFailure: null, preview: { status: "told" } });
    expect(editing.state.chosen.size).toBe(2);
  });
});

describe("Ignoring Points, as the server answers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const choice: PointChoice = { circle: { centre: SPOT, radiusMeters: 500 }, days: ["2024-05-02"] };

  /** Why ignoring `choice` failed, with the server answering `status`. */
  async function failureAnswered(status: number) {
    serving(() => json({ error: "Synthetic failure" }, status));
    return ignoreFailureOf(await fetchIgnoring(choice, 3).catch((error: unknown) => error));
  }

  test("asks to ignore the Points chosen, as many as previewed, and tells how many were", async () => {
    const seen = serving(() => json({ ignored: 3 }));

    expect(await fetchIgnoring(choice, 3)).toBe(3);
    expect(seen.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      {
        method: "POST",
        path: "/api/ignored-points",
        body: { lat: SPOT.lat, lon: SPOT.lon, radiusMeters: 500, days: ["2024-05-02"], expectedPoints: 3 },
      },
    ]);
  });

  test("tells a 409 as the choice no longer holding the Points previewed", async () => {
    expect(await failureAnswered(409)).toEqual({ reason: "choiceChanged" });
  });

  test("tells any other status as the server failing with it", async () => {
    expect(await failureAnswered(400)).toEqual({ reason: "failed", status: 400 });
    expect(await failureAnswered(500)).toEqual({ reason: "failed", status: 500 });
  });
});
