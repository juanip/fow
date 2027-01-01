import { describe, expect, test } from "vitest";
import { expandPeriod, type Period } from "../src/shared/period.ts";
import { RequestFailed } from "../src/web/api-request.ts";
import type { DayCount } from "../src/web/period-choice.ts";
import {
  startRediscovering,
  type DayRange,
  type Rediscovering,
  type ToldPeriod,
} from "../src/web/rediscovering.ts";
import type { Settings } from "../src/web/settings.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";

/** Lets every promise pending settle: the server's answers, and what the mode does with them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The Settings the Periods are worked out with, unless told. */
const SETTINGS: Settings = DEFAULT_SETTINGS;

/**
 * A Period of `size` Points, a minute apart, each `apart` millionths of a degree north and east of the one before (100:
 * about 15 m), joined one after the other by Legs.
 */
function periodOf(size: number, apart = 100): Period {
  return expandPeriod({
    points: {
      lat: Array.from({ length: size }, (_, index) => (index === 0 ? -34_603_700 : apart)),
      lon: Array.from({ length: size }, (_, index) => (index === 0 ? -58_381_600 : apart)),
      time: Array.from({ length: size }, (_, index) => (index === 0 ? 1_714_568_400 : 60)),
    },
    days: { first: size > 0 ? [0] : [], day: size > 0 ? ["2024-05-01"] : [] },
    timeZones: { first: size > 0 ? [0] : [], timeZone: size > 0 ? ["America/Argentina/Buenos_Aires"] : [] },
    legs: {
      to: Array.from({ length: Math.max(size - 1, 0) }, (_, index) => (index === 0 ? 1 : 1)),
      back: Array.from({ length: Math.max(size - 1, 0) }, () => 1),
      kinds: "e".repeat(Math.max(size - 1, 0)),
    },
    places: { id: [], kinds: "", lat: [], lon: [], name: [], point: [], leg: [], along: [] },
  });
}

/** A server whose answer to each request for a Period the test gives. */
class FakeServer {
  readonly requests: {
    days: DayRange;
    signal: AbortSignal;
    /** Answers with this Period, worked out with these Settings. */
    answer: (period: Period, settings?: Settings) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  askPeriod = (days: DayRange, signal: AbortSignal) =>
    new Promise<ToldPeriod>((resolve, reject) => {
      this.requests.push({
        days,
        signal,
        answer: async (period, settings = SETTINGS) => {
          resolve({ period, settings });
          await settle();
        },
        fail: async (reason) => {
          reject(reason);
          await settle();
        },
      });
    });

  /** The requests for the days with Points. */
  readonly dayRequests: {
    signal: AbortSignal;
    answer: (days: DayCount[]) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  askDays = (signal: AbortSignal) =>
    new Promise<DayCount[]>((resolve, reject) => {
      this.dayRequests.push({
        signal,
        answer: async (days) => {
          resolve(days);
          await settle();
        },
        fail: async (reason) => {
          reject(reason);
          await settle();
        },
      });
    });

  /** The latest request for the days with Points. */
  get dayRequest() {
    const request = this.dayRequests.at(-1);
    if (!request) throw new Error("The days with Points weren't asked");
    return request;
  }

  /** The latest request. */
  get request() {
    const request = this.requests.at(-1);
    if (!request) throw new Error("Nothing was asked");
    return request;
  }
}

function start(today = "2024-05-20"): { server: FakeServer; mode: Rediscovering; changes: () => number } {
  const server = new FakeServer();
  let changes = 0;
  const mode = startRediscovering({
    askPeriod: server.askPeriod,
    askDays: server.askDays,
    today: () => today,
    // Frames the tests don't drive.
    time: { now: () => 0, nextFrame: () => () => undefined },
    onChange() {
      changes += 1;
    },
  });
  return { server, mode, changes: () => changes };
}

describe("Rediscovering a Period", () => {
  test("is off to begin with, showing the full map", () => {
    const { mode } = start();
    expect(mode.state).toMatchObject({ step: "off", shown: null });
  });

  test("opens the dialog with the last 7 days up to today until it knows the days with Points, asking no Period yet", () => {
    const { server, mode, changes } = start("2024-05-20");
    mode.open();
    expect(mode.state).toMatchObject({
      step: "choosing",
      days: { from: "2024-05-14", to: "2024-05-20" },
      asking: false,
      available: { status: "asking" },
    });
    expect(server.requests).toEqual([]);
    expect(server.dayRequests).toHaveLength(1);
    expect(changes()).toBe(1);
  });

  test("goes from the days chosen to the map showing only their Period", async () => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "2024-05-01", to: "2024-05-03" });
    mode.accept();
    expect(mode.state).toMatchObject({ step: "choosing", asking: true, problem: null });
    expect(server.request.days).toEqual({ from: "2024-05-01", to: "2024-05-03" });

    const period = periodOf(3);
    await server.request.answer(period);

    expect(mode.state).toMatchObject({
      step: "shown",
      asking: false,
      shown: { days: { from: "2024-05-01", to: "2024-05-03" }, period },
    });
  });

  test("refuses a range the wrong way round, telling it, without asking the server", () => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "2024-05-03", to: "2024-05-01" });
    mode.accept();
    expect(mode.state).toMatchObject({ step: "choosing", asking: false, problem: { reason: "backwards" } });
    expect(server.requests).toEqual([]);

    // Corrected, it says nothing more.
    mode.choose({ from: "2024-05-01", to: "2024-05-03" });
    expect(mode.state.problem).toBeNull();
  });

  test("won't accept a range missing a day", () => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "", to: "2024-05-03" });
    mode.accept();
    expect(mode.state).toMatchObject({ step: "choosing", asking: false, problem: { reason: "incomplete" } });
    expect(server.requests).toEqual([]);
  });

  test("says when the Period has no Points, staying in the dialog with the dates kept", async () => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "2023-01-01", to: "2023-01-31" });
    mode.accept();
    await server.request.answer(periodOf(0));

    expect(mode.state).toMatchObject({
      step: "choosing",
      asking: false,
      days: { from: "2023-01-01", to: "2023-01-31" },
      problem: { reason: "empty" },
      shown: null,
    });
  });

  test.each([
    ["the server can't be reached", new RequestFailed({ reason: "unreachable" }), { reason: "unreachable" }],
    ["the server fails", new RequestFailed({ reason: "failed", status: 500 }), { reason: "failed", status: 500 }],
    ["anything else goes wrong", new Error("Something"), { reason: "unreachable" }],
  ] as const)("tells it when %s, with the dates kept, and asks again when accepted again", async (_case, error, failure) => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "2024-05-01", to: "2024-05-03" });
    mode.accept();
    await server.request.fail(error);

    expect(mode.state).toMatchObject({
      step: "choosing",
      asking: false,
      days: { from: "2024-05-01", to: "2024-05-03" },
      problem: { reason: "failed", failure },
    });

    mode.accept();
    expect(server.requests).toHaveLength(2);
    expect(mode.state).toMatchObject({ asking: true, problem: null });
  });

  test("drops the answer for days changed since, cancelling its request", async () => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "2024-05-01", to: "2024-05-03" });
    mode.accept();
    const first = server.request;
    mode.choose({ from: "2024-05-01", to: "2024-05-04" });

    expect(first.signal.aborted).toBe(true);
    expect(mode.state).toMatchObject({ step: "choosing", asking: false });
    await first.answer(periodOf(3));
    expect(mode.state).toMatchObject({ step: "choosing", shown: null });

    mode.accept();
    const period = periodOf(4);
    await server.request.answer(period);
    expect(mode.state).toMatchObject({ step: "shown", shown: { days: { from: "2024-05-01", to: "2024-05-04" }, period } });
  });

  test("drops the answer once the dialog closes, which leaves the full map as it was", async () => {
    const { server, mode } = start();
    mode.open();
    mode.accept();
    const request = server.request;
    mode.close();

    expect(request.signal.aborted).toBe(true);
    expect(mode.state).toMatchObject({ step: "off", shown: null });
    await request.answer(periodOf(3));
    expect(mode.state).toMatchObject({ step: "off", shown: null });
  });

  test("leaves back to the full map, dropping the Period", async () => {
    const { server, mode } = start();
    mode.open();
    mode.accept();
    await server.request.answer(periodOf(3));
    mode.leave();

    expect(mode.state).toMatchObject({ step: "off", shown: null, asking: false, problem: null });
  });

  test("leaving while asking drops the answer", async () => {
    const { server, mode } = start();
    mode.open();
    mode.accept();
    const request = server.request;
    mode.leave();

    expect(request.signal.aborted).toBe(true);
    await request.answer(periodOf(3));
    expect(mode.state.step).toBe("off");
  });

  test("opens again with the days last chosen", async () => {
    const { server, mode } = start();
    mode.open();
    mode.choose({ from: "2024-03-01", to: "2024-03-09" });
    mode.accept();
    await server.request.answer(periodOf(2));
    mode.leave();
    mode.open();

    expect(mode.state).toMatchObject({ step: "choosing", days: { from: "2024-03-01", to: "2024-03-09" }, problem: null });
  });

  test("tells no change for what changes nothing", () => {
    const { mode, changes } = start();
    mode.leave();
    mode.close();
    mode.accept();
    mode.choose({ from: "2024-05-01", to: "2024-05-02" });
    expect(changes()).toBe(0);
    expect(mode.state.step).toBe("off");
  });
});

const SOME_DAYS: DayCount[] = [
  { day: "2024-01-10", points: 40 },
  { day: "2024-02-01", points: 12 },
  { day: "2024-02-05", points: 30 },
  { day: "2024-02-06", points: 5 },
  { day: "2024-03-02", points: 8 },
  { day: "2024-03-03", points: 90 },
  { day: "2024-03-10", points: 20 },
  { day: "2024-04-01", points: 17 },
  { day: "2024-04-02", points: 3 },
];

describe("Choosing the days of a Period", () => {
  test("the dialog comes with the last 7 days that have Points, which may not be consecutive", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);

    expect(mode.state).toMatchObject({
      days: { from: "2024-02-05", to: "2024-04-02" },
      available: { status: "told", days: SOME_DAYS },
    });
  });

  test("keeps the days the user chose while the days with Points were being told", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    mode.choose({ from: "2024-01-01", to: "2024-01-31" });
    await server.dayRequest.answer(SOME_DAYS);

    expect(mode.state).toMatchObject({ days: { from: "2024-01-01", to: "2024-01-31" }, available: { status: "told" } });
  });

  test("keeps the last 7 days up to today in an empty History", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer([]);

    expect(mode.state).toMatchObject({ days: { from: "2024-05-14", to: "2024-05-20" }, available: { status: "told", days: [] } });
  });

  test("goes on without the days with Points when they can't be told, which the dialog tells", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.fail(new Error("No connection"));

    expect(mode.state).toMatchObject({ days: { from: "2024-05-14", to: "2024-05-20" }, available: { status: "failed" } });
    mode.choose({ from: "2024-05-01", to: "2024-05-03" });
    mode.accept();
    expect(server.request.days).toEqual({ from: "2024-05-01", to: "2024-05-03" });
  });

  test("asks for the days with Points at each opening, so that what was recorded since counts", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);
    mode.close();
    mode.open();

    expect(server.dayRequests).toHaveLength(2);
    expect(mode.state.available).toMatchObject({ status: "asking" });
    // What it knew stays in view meanwhile.
    expect(mode.state.available.days).toEqual(SOME_DAYS);
    await server.dayRequest.answer([...SOME_DAYS, { day: "2024-05-19", points: 4 }]);
    expect(mode.state.available).toMatchObject({ status: "told" });
    expect(mode.state.available.days).toHaveLength(SOME_DAYS.length + 1);
  });

  test("takes the shortcut to the last days with Points as last told while it asks for them again, and keeps them once told", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);
    mode.choose({ from: "2024-01-01", to: "2024-01-02" });
    mode.close();
    mode.open();
    mode.shortcut("lastDays");

    expect(mode.state.available).toMatchObject({ status: "asking" });
    expect(mode.state.days).toEqual({ from: "2024-02-05", to: "2024-04-02" });
    // A later day with Points changes what the shortcut means, not the days the user chose with it.
    await server.dayRequest.answer([...SOME_DAYS, { day: "2024-05-19", points: 4 }]);
    expect(mode.state.days).toEqual({ from: "2024-02-05", to: "2024-04-02" });
  });

  test("drops the days with Points that come once the dialog closed", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    const request = server.dayRequest;
    mode.close();

    expect(request.signal.aborted).toBe(true);
    await request.answer(SOME_DAYS);
    expect(mode.state.available.days).toEqual([]);
    expect(mode.state.days).toEqual({ from: "2024-05-14", to: "2024-05-20" });
  });

  test.each([
    ["the last 7 days with Points", "lastDays", { from: "2024-02-05", to: "2024-04-02" }],
    ["this month", "month", { from: "2024-05-01", to: "2024-05-20" }],
    ["this year", "year", { from: "2024-01-01", to: "2024-05-20" }],
  ] as const)("the shortcut to %s chooses its days", async (_name, shortcut, days) => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);
    mode.choose({ from: "2023-01-01", to: "2023-01-02" });
    mode.shortcut(shortcut);

    expect(mode.state.days).toEqual(days);
    expect(mode.state.problem).toBeNull();
  });

  test("the shortcut to the last days with Points does nothing while none are known", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    mode.choose({ from: "2024-05-01", to: "2024-05-02" });
    mode.shortcut("lastDays");
    expect(mode.state.days).toEqual({ from: "2024-05-01", to: "2024-05-02" });

    await server.dayRequest.answer([]);
    mode.shortcut("lastDays");
    expect(mode.state.days).toEqual({ from: "2024-05-01", to: "2024-05-02" });
  });

  test("a shortcut cancels the Period being asked for the days before", () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    mode.accept();
    const request = server.request;
    mode.shortcut("year");

    expect(request.signal.aborted).toBe(true);
    expect(mode.state).toMatchObject({ asking: false, days: { from: "2024-01-01", to: "2024-05-20" } });
  });

  test("widens a range with no Points to the nearest day that has some, before or after it", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);
    mode.choose({ from: "2024-03-20", to: "2024-03-25" });

    mode.widen("2024-03-10");
    expect(mode.state.days).toEqual({ from: "2024-03-10", to: "2024-03-25" });

    mode.choose({ from: "2024-03-20", to: "2024-03-25" });
    mode.widen("2024-04-01");
    expect(mode.state.days).toEqual({ from: "2024-03-20", to: "2024-04-01" });
  });

  test("widening clears what was told of the days before", async () => {
    const { server, mode } = start("2024-05-20");
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);
    mode.choose({ from: "2024-03-20", to: "2024-03-25" });
    mode.accept();
    await server.request.answer(periodOf(0));
    expect(mode.state.problem).toMatchObject({ reason: "empty" });

    mode.widen("2024-04-01");
    expect(mode.state.problem).toBeNull();
  });
});

describe("Changing the Period from the bar", () => {
  async function showing(today = "2024-05-20") {
    const started = start(today);
    started.mode.open();
    await started.server.dayRequest.answer(SOME_DAYS);
    started.mode.choose({ from: "2024-03-02", to: "2024-03-03" });
    started.mode.accept();
    await started.server.request.answer(periodOf(3));
    return started;
  }

  test("opens the dialog with the days of the Period shown, even after others were typed and closed", async () => {
    const { mode } = await showing();
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.close();
    mode.open();

    expect(mode.state).toMatchObject({ step: "choosing", days: { from: "2024-03-02", to: "2024-03-03" } });
    expect(mode.state.shown).not.toBeNull();
  });

  test("changes nothing when closed: the Period, its moment and its Replay stay as they were", async () => {
    const { mode } = await showing();
    mode.seek(1);
    const { shown, replay } = mode.state;
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.close();

    expect(mode.state).toMatchObject({ step: "shown", asking: false, problem: null });
    expect(mode.state.shown).toBe(shown);
    expect(mode.state.replay).toBe(replay);
  });

  test("loads the days accepted as on entering: framed all cleared, paused at the end", async () => {
    const { server, mode } = await showing();
    mode.play();
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.accept();
    const period = periodOf(4);
    await server.request.answer(period);

    expect(mode.state).toMatchObject({
      step: "shown",
      shown: { days: { from: "2024-04-01", to: "2024-04-02" }, period },
      replay: { playing: false, held: false },
    });
    expect(mode.state.replay?.at).toBe(mode.state.replay?.length);
  });

  test("keeps the Period shown while the new one is prepared, and when it can't be had", async () => {
    const { server, mode } = await showing();
    const { shown } = mode.state;
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.accept();
    expect(mode.state).toMatchObject({ step: "choosing", asking: true });
    expect(mode.state.shown).toBe(shown);

    await server.request.fail(new RequestFailed({ reason: "unreachable" }));
    expect(mode.state).toMatchObject({ step: "choosing", problem: { reason: "failed" }, days: { from: "2024-04-01", to: "2024-04-02" } });
    mode.close();
    expect(mode.state.shown).toBe(shown);
  });

  test("tells a range with no Points, and leaves the Period shown", async () => {
    const { server, mode } = await showing();
    const { shown } = mode.state;
    mode.open();
    mode.choose({ from: "2023-01-01", to: "2023-01-31" });
    mode.accept();
    await server.request.answer(periodOf(0));

    expect(mode.state).toMatchObject({ step: "choosing", problem: { reason: "empty" } });
    expect(mode.state.shown).toBe(shown);
  });
});

// #81: a Period kept the Settings it was opened with, as they changed while it was shown.
describe("Drawing the Period shown again, as the Settings change", () => {
  const DAYS: DayRange = { from: "2024-05-01", to: "2024-05-02" };
  /** Other Settings than those the Period was first worked out with. */
  const WIDER: Settings = { ...SETTINGS, sightRadiusMeters: 400 };
  /** A walk of 5 Points, each stretch of it taking a minute of the Replay: 4 minutes in all. */
  const walk = () => periodOf(5, 1000);

  async function showingWalk() {
    const started = start();
    started.mode.open();
    started.mode.choose(DAYS);
    started.mode.accept();
    await started.server.request.answer(walk());
    return started;
  }

  test("asks for the Period shown again, the same days, and shows it with the Settings it was worked out with", async () => {
    const { server, mode } = await showingWalk();
    const before = mode.state.shown;
    mode.settingsChanged();

    expect(server.requests).toHaveLength(2);
    expect(server.request.days).toEqual(DAYS);
    // Meanwhile the Period stays as it is, and the dialog is told of nothing being prepared.
    expect(mode.state).toMatchObject({ step: "shown", asking: false, problem: null });
    expect(mode.state.shown).toBe(before);

    const period = walk();
    await server.request.answer(period, WIDER);
    expect(mode.state).toMatchObject({ step: "shown", asking: false, shown: { days: DAYS, period, settings: WIDER } });
    expect(mode.state.shown).not.toBe(before);
  });

  test("is still the same showing of a Period once it is drawn again, and not once other days are accepted", async () => {
    const { server, mode } = await showingWalk();
    const first = mode.state.shown?.showing;
    mode.settingsChanged();
    await server.request.answer(walk(), WIDER);
    expect(mode.state.shown?.showing).toBe(first);

    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.accept();
    await server.request.answer(walk());
    expect(mode.state.shown?.showing).not.toBe(first);
  });

  test("keeps the Replay's place while the Points are the same: the same moment of the Period, playing on, at its speed", async () => {
    const { server, mode } = await showingWalk();
    mode.faster();
    // Half way from the third Point to the fourth.
    mode.seek(150_000);
    mode.play();
    const { speedStep } = mode.state.replay ?? {};
    expect(mode.state.replay?.moment).toBe(2.5);
    mode.settingsChanged();

    // The Legs changed: nothing joins the first two Points any more, a stretch that now takes no time.
    const joinedLess = walk();
    await server.request.answer({ ...joinedLess, legs: joinedLess.legs.slice(1) }, WIDER);

    expect(mode.state.replay).toMatchObject({ moment: 2.5, at: 90_000, length: 180_000, playing: true, speedStep });
  });

  test("starts the Replay over, as a Period opens, once the Points change", async () => {
    const { server, mode } = await showingWalk();
    mode.seek(150_000);
    mode.play();
    mode.settingsChanged();

    // The accuracy threshold leaves out the last Point, say.
    await server.request.answer(periodOf(4, 1000), WIDER);
    expect(mode.state.replay).toMatchObject({ moment: 3, at: 180_000, length: 180_000, playing: false, held: false });
  });

  test("asks again for the Period being asked for, whose answer may be worked out with the Settings before", async () => {
    const { server, mode } = start();
    mode.open();
    mode.choose(DAYS);
    mode.accept();
    const first = server.request;
    mode.settingsChanged();

    expect(first.signal.aborted).toBe(true);
    expect(server.requests).toHaveLength(2);
    expect(server.request.days).toEqual(DAYS);
    expect(mode.state).toMatchObject({ step: "choosing", asking: true });
    await first.answer(walk());
    expect(mode.state.shown).toBeNull();

    await server.request.answer(walk(), WIDER);
    expect(mode.state).toMatchObject({ step: "shown", shown: { settings: WIDER } });
  });

  test("asks for nothing while no Period is shown nor asked for", async () => {
    const { server, mode, changes } = start();
    mode.settingsChanged();
    mode.open();
    await server.dayRequest.answer(SOME_DAYS);
    const told = changes();
    mode.settingsChanged();

    expect(server.requests).toEqual([]);
    expect(changes()).toBe(told);
  });

  test("asks only for the Settings last changed to, as they change again", async () => {
    const { server, mode } = await showingWalk();
    mode.settingsChanged();
    const first = server.request;
    mode.settingsChanged();

    expect(first.signal.aborted).toBe(true);
    expect(server.requests).toHaveLength(3);
    await first.answer(walk(), SETTINGS);
    await server.request.answer(walk(), WIDER);
    expect(mode.state.shown?.settings).toEqual(WIDER);
  });

  test("keeps drawing the Period again while the dialog over it changes its days, and drops it once others are shown", async () => {
    const { server, mode } = await showingWalk();
    mode.settingsChanged();
    const again = server.request;
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.close();
    expect(again.signal.aborted).toBe(false);
    await again.answer(walk(), WIDER);
    expect(mode.state).toMatchObject({ step: "shown", shown: { days: DAYS, settings: WIDER } });

    mode.settingsChanged();
    const dropped = server.request;
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.accept();
    expect(dropped.signal.aborted).toBe(false);
    await server.request.answer(walk());
    expect(dropped.signal.aborted).toBe(true);
    await dropped.answer(walk(), SETTINGS);
    expect(mode.state).toMatchObject({ step: "shown", shown: { days: { from: "2024-04-01", to: "2024-04-02" } } });
  });

  test("draws the Period shown again too while other days are asked for, as they may never be shown", async () => {
    const { server, mode } = await showingWalk();
    mode.open();
    mode.choose({ from: "2024-04-01", to: "2024-04-02" });
    mode.accept();
    mode.settingsChanged();

    const asked = server.requests.slice(2).map((request) => request.days);
    expect(asked).toEqual(expect.arrayContaining([{ from: "2024-04-01", to: "2024-04-02" }, DAYS]));
    const other = server.requests.find((request, index) => index >= 2 && request.days.from === "2024-04-01");
    const again = server.requests.find((request, index) => index >= 2 && request.days.from === DAYS.from);
    await other?.fail(new RequestFailed({ reason: "unreachable" }));
    await again?.answer(walk(), WIDER);
    mode.close();

    expect(mode.state).toMatchObject({ step: "shown", shown: { days: DAYS, settings: WIDER } });
  });

  test("drops the Period drawn again once it is left: the Full Map stays", async () => {
    const { server, mode } = await showingWalk();
    mode.settingsChanged();
    const again = server.request;
    mode.leave();

    expect(again.signal.aborted).toBe(true);
    await again.answer(walk(), WIDER);
    expect(mode.state).toMatchObject({ step: "off", shown: null, replay: null });
  });

  test("keeps the Period as it was when it can't be had again", async () => {
    const { server, mode } = await showingWalk();
    const { shown, replay } = mode.state;
    mode.settingsChanged();
    await server.request.fail(new RequestFailed({ reason: "unreachable" }));

    expect(mode.state).toMatchObject({ step: "shown", problem: null });
    expect(mode.state.shown).toBe(shown);
    expect(mode.state.replay).toBe(replay);
  });

  test("leaves for the Full Map once the Period has no Points that count, with the dialog over it still open", async () => {
    const { server, mode } = await showingWalk();
    mode.settingsChanged();
    await server.request.answer(periodOf(0), WIDER);
    expect(mode.state).toMatchObject({ step: "off", shown: null, replay: null });

    const other = await showingWalk();
    other.mode.settingsChanged();
    other.mode.open();
    await other.server.request.answer(periodOf(0), WIDER);
    expect(other.mode.state).toMatchObject({ step: "choosing", shown: null, replay: null });
    other.mode.close();
    expect(other.mode.state.step).toBe("off");
  });
});
