import { describe, expect, test } from "vitest";
import { expandPeriod, type Period } from "../src/shared/period.ts";
import { PeriodRequestFailed, startRediscovering, type DayRange, type Rediscovering } from "../src/web/rediscovering.ts";

/** Lets every promise pending settle: the server's answers, and what the mode does with them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A Period of `size` Points, joined one after the other by Legs. */
function periodOf(size: number): Period {
  return expandPeriod({
    points: {
      lat: Array.from({ length: size }, (_, index) => (index === 0 ? -34_603_700 : 100)),
      lon: Array.from({ length: size }, (_, index) => (index === 0 ? -58_381_600 : 100)),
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
    answer: (period: Period) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  askPeriod = (days: DayRange, signal: AbortSignal) =>
    new Promise<Period>((resolve, reject) => {
      this.requests.push({
        days,
        signal,
        answer: async (period) => {
          resolve(period);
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

function start(today = "2024-05-20"): { server: FakeServer; mode: Rediscovering; changes: () => number } {
  const server = new FakeServer();
  let changes = 0;
  const mode = startRediscovering({
    askPeriod: server.askPeriod,
    today: () => today,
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

  test("opens the dialog with the last 7 days up to today, asking nothing yet", () => {
    const { server, mode, changes } = start("2024-05-20");
    mode.open();
    expect(mode.state).toMatchObject({ step: "choosing", days: { from: "2024-05-14", to: "2024-05-20" }, asking: false });
    expect(server.requests).toEqual([]);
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
    ["the server can't be reached", new PeriodRequestFailed({ reason: "unreachable" }), { reason: "unreachable" }],
    ["the server fails", new PeriodRequestFailed({ reason: "failed", status: 500 }), { reason: "failed", status: 500 }],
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
