import { describe, expect, test } from "vitest";
import {
  byYear,
  DaysRequestFailed,
  MAX_RADIUS_METERS,
  MIN_RADIUS_METERS,
  radiusAt,
  RADIUS_STEPS,
  startingRadius,
  startMapEditing,
  stepOf,
  type Circle,
  type PointsAround,
  type SpotDay,
} from "../src/web/map-editing.ts";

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
}

const SPOT = { lat: -34.6, lon: -58.4 };
const ELSEWHERE = { lat: -34.7, lon: -58.5 };

const day = (date: string, points: number): SpotDay => ({ day: date, points });
const DAYS = [day("2024-05-03", 1), day("2024-05-02", 3), day("2023-12-31", 2)];

/** Editing over a fresh fake server, begun. */
function setUp() {
  const server = new FakeServer();
  let told = 0;
  const editing = startMapEditing({
    askDays: server.askDays,
    onChange: () => {
      told += 1;
    },
  });
  editing.begin();
  return {
    editing,
    server,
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
    const editing = startMapEditing({ askDays: server.askDays });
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
    await late.fail(new DaysRequestFailed({ reason: "failed", status: 500 }));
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

    await server.request.fail(new DaysRequestFailed({ reason: "failed", status: 500 }));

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

    await late.fail(new DaysRequestFailed({ reason: "failed", status: 500 }));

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
