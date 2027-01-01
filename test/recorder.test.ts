import { beforeEach, describe, expect, test } from "vitest";
import { sendLivePoints } from "../src/web/connectors.ts";
import { MAX_LIVE_POINTS_IN_A_BATCH } from "../src/server/live-exploration.ts";
import type { LatLon } from "../src/web/lat-lon.ts";
import type { Fix } from "../src/web/current-position.ts";
import {
  RECORD_EVERY,
  RETRY_EVERY,
  startRecorder,
  type Recorder,
  type RecordedPoint,
} from "../src/web/recorder.ts";
import { json, serving, timingOut } from "./support/fake-fetch.ts";
import { spot } from "./support/spot.ts";

/** A moment of a synthetic day, in milliseconds. */
const START = Date.parse("2024-05-01T10:00:00.000Z");

const here: LatLon = { lat: spot.lat, lon: spot.lon };
const farther: LatLon = { lat: spot.lat + 0.001, lon: spot.lon };

/** Lets every promise pending settle: the device's answers, and what the recorder does with them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A clock whose time moves only when the test moves it, ticking what asked to be ticked on the way. */
class FakeClock {
  time = START;
  private timers: { every: number; next: number; tick: () => void }[] = [];

  now = (): number => this.time;

  every = (ms: number, tick: () => void): (() => void) => {
    const timer = { every: ms, next: this.time + ms, tick };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((each) => each !== timer);
    };
  };

  /** Stops every timer: the app closed. */
  stopAll(): void {
    this.timers = [];
  }

  /** Moves time on by this many milliseconds, ticking every timer due on the way, and lets what they started settle. */
  async advance(ms: number): Promise<void> {
    const until = this.time + ms;
    for (;;) {
      const due = this.timers.filter((timer) => timer.next <= until).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      this.time = due.next;
      due.next += due.every;
      due.tick();
      await settle();
    }
    this.time = until;
    await settle();
  }
}

/** A device whose position, visibility and connection the test sets, which keeps what it was asked to send. */
class FakeDevice {
  readonly clock = new FakeClock();
  fix: Fix | null = { position: here, accuracyMeters: 8 };
  shown = true;
  /** Whether the server can be reached now. */
  online = true;
  /** Whether the server, reached, refuses what is sent. */
  refusing = false;
  /** Whether the device takes its time to tell where it is: until the test answers for it. */
  slow = false;
  /** The device's pending searches for where it is, while slow. */
  private searches: ((fix: Fix | null) => void)[] = [];
  /** Whether the server takes its time to answer: until the test answers for it. */
  slowSends = false;
  /** The server's pending answers, while slow. */
  private answers: ((answer: "accepted" | "refused") => void)[] = [];
  /** Every batch sent, accepted or not. */
  readonly sent: RecordedPoint[][] = [];
  /** How many times the map was asked to redraw. */
  redraws = 0;
  /** What the device's durable storage holds of the Points not yet accepted: it outlives the app. */
  kept: RecordedPoint[] = [];
  private sessions = 0;
  private visibilityListeners: (() => void)[] = [];
  private reconnectListeners: (() => void)[] = [];

  /** What the recorder is given of the device. */
  readonly device = {
    clock: this.clock,
    locate: () =>
      this.slow
        ? new Promise<Fix | null>((resolve) => {
            this.searches.push(resolve);
          })
        : Promise.resolve(this.fix),
    visibility: {
      visible: () => this.shown,
      onChange: (listener: () => void) => {
        this.visibilityListeners.push(listener);
      },
    },
    newSession: () => `session-${String(++this.sessions)}`,
    send: (points: readonly RecordedPoint[]) => {
      this.sent.push([...points]);
      if (this.slowSends)
        return new Promise<"accepted" | "refused">((resolve) => {
          this.answers.push(resolve);
        });
      if (!this.online) return Promise.reject(new Error("No connection"));
      return Promise.resolve(this.refusing ? ("refused" as const) : ("accepted" as const));
    },
    accepted: () => {
      this.redraws += 1;
    },
    kept: {
      read: () => [...this.kept],
      keep: (points: readonly RecordedPoint[]) => {
        this.kept = [...points];
      },
    },
    onReconnect: (listener: () => void) => {
      this.reconnectListeners.push(listener);
    },
  };

  /** The server answers, at last, every batch still waiting. */
  async answerSends(answer: "accepted" | "refused"): Promise<void> {
    for (const resolve of this.answers.splice(0)) resolve(answer);
    await settle();
  }

  /** The connection comes back, and the device tells. */
  async reconnect(): Promise<void> {
    this.online = true;
    for (const listener of this.reconnectListeners) listener();
    await settle();
  }

  /**
   * The app is closed and opened again on this device: what was in memory is gone, what is in durable storage and the
   * clock stay. The new recorder is told nothing yet of Live Exploration. It sends as `send` does: by default, to the
   * server the test stands in for.
   */
  reopen(send = this.device.send): Recorder {
    this.sent.length = 0;
    this.visibilityListeners = [];
    this.reconnectListeners = [];
    this.clock.stopAll();
    return startRecorder({ ...this.device, send });
  }

  /** The device tells, at last, where the user is, to every search still pending. */
  async answer(fix: Fix | null): Promise<void> {
    for (const search of this.searches.splice(0)) search(fix);
    await settle();
  }

  /** The app goes out of view, or comes back into it. */
  async show(shown: boolean): Promise<void> {
    this.shown = shown;
    for (const listener of this.visibilityListeners) listener();
    await settle();
  }
}

let device: FakeDevice;
let recorder: Recorder;

beforeEach(() => {
  device = new FakeDevice();
  recorder = startRecorder(device.device);
});

/** Turns Live Exploration on, as the server tells it, and lets the first Point be recorded. */
async function turnOn(): Promise<void> {
  recorder.turn(true);
  await settle();
}

/** When the Points sent were recorded, as ISO 8601. */
const momentsSent = () => device.sent.flat().map((point) => point.recordedAt);

/** The Live Session of each Point sent. */
const sessionsSent = () => device.sent.flat().map((point) => point.liveSession);

const at = (ms: number) => new Date(START + ms).toISOString();

describe("while the app is in view and Live Exploration is on", () => {
  test("it records the Current Position at once, then every 10 seconds", async () => {
    await turnOn();
    await device.clock.advance(3 * RECORD_EVERY);

    expect(momentsSent()).toEqual([at(0), at(RECORD_EVERY), at(2 * RECORD_EVERY), at(3 * RECORD_EVERY)]);
  });

  test("each Point carries the position, the accuracy the device told, its moment and its Live Session", async () => {
    await turnOn();
    device.fix = { position: farther, accuracyMeters: 120 };
    await device.clock.advance(RECORD_EVERY);

    expect(device.sent.flat()).toEqual([
      { lat: here.lat, lon: here.lon, accuracyMeters: 8, recordedAt: at(0), liveSession: "session-1" },
      { lat: farther.lat, lon: farther.lon, accuracyMeters: 120, recordedAt: at(RECORD_EVERY), liveSession: "session-1" },
    ]);
  });

  test("it records even standing still", async () => {
    await turnOn();
    await device.clock.advance(5 * RECORD_EVERY);

    expect(device.sent.flat()).toHaveLength(6);
    expect(new Set(device.sent.flat().map(({ lat, lon }) => `${String(lat)},${String(lon)}`)).size).toBe(1);
  });

  test("it records nothing while the device can't tell where it is", async () => {
    device.fix = null;
    await turnOn();
    await device.clock.advance(2 * RECORD_EVERY);
    device.fix = { position: here, accuracyMeters: 8 };
    await device.clock.advance(RECORD_EVERY);

    expect(momentsSent()).toEqual([at(3 * RECORD_EVERY)]);
  });

  test("the map is redrawn after each batch the server accepts, and not after one it refuses", async () => {
    await turnOn();
    expect(device.redraws).toBe(1);

    device.online = false;
    await device.clock.advance(RECORD_EVERY);
    expect(device.redraws).toBe(1);

    device.online = true;
    await device.clock.advance(RECORD_EVERY);
    expect(device.redraws).toBe(2);
  });

  test("a Point the server didn't accept is sent again with the next, keeping its moment and Live Session", async () => {
    await turnOn();
    device.online = false;
    await device.clock.advance(RECORD_EVERY);
    device.online = true;
    await device.clock.advance(RECORD_EVERY);

    expect(device.sent.at(-1)?.map((point) => [point.recordedAt, point.liveSession])).toEqual([
      [at(RECORD_EVERY), "session-1"],
      [at(2 * RECORD_EVERY), "session-1"],
    ]);
  });

  test("a batch the server refuses is dropped, not sent again, and redraws nothing", async () => {
    device.refusing = true;
    await turnOn();
    device.refusing = false;
    await device.clock.advance(RECORD_EVERY);

    expect(device.sent.map((batch) => batch.map((point) => point.recordedAt))).toEqual([[at(0)], [at(RECORD_EVERY)]]);
    expect(device.redraws).toBe(1);
  });

  test("it never sends more Points at once than the server takes", async () => {
    await turnOn();
    device.online = false;
    await device.clock.advance(MAX_LIVE_POINTS_IN_A_BATCH * RECORD_EVERY);
    device.online = true;
    await device.clock.advance(RECORD_EVERY);

    const batches = device.sent.slice(-2);
    expect(batches.map((batch) => batch.length)).toEqual([MAX_LIVE_POINTS_IN_A_BATCH, 1]);
    expect(batches.flat().at(-1)?.recordedAt).toBe(at((MAX_LIVE_POINTS_IN_A_BATCH + 1) * RECORD_EVERY));
  });
});

describe("Live Sessions", () => {
  test("going out of view ends the Live Session, and nothing is recorded until the app is back", async () => {
    await turnOn();
    await device.show(false);
    await device.clock.advance(3 * RECORD_EVERY);

    expect(momentsSent()).toEqual([at(0)]);
  });

  test("coming back into view starts a new Live Session", async () => {
    await turnOn();
    await device.clock.advance(RECORD_EVERY);
    await device.show(false);
    await device.clock.advance(RECORD_EVERY / 2);
    await device.show(true);
    await device.clock.advance(RECORD_EVERY);

    expect(sessionsSent()).toEqual(["session-1", "session-1", "session-2", "session-2"]);
    expect(momentsSent()).toEqual([at(0), at(RECORD_EVERY), at(1.5 * RECORD_EVERY), at(2.5 * RECORD_EVERY)]);
  });

  test("a Point the device found after the app went out of view is not recorded", async () => {
    device.slow = true;
    recorder.turn(true);
    await device.show(false);
    await device.answer({ position: here, accuracyMeters: 8 });

    expect(device.sent).toEqual([]);
  });

  test("coming back into view while the device still looks for the last session's Point records the new one at once", async () => {
    device.slow = true;
    recorder.turn(true);
    await device.show(false);
    await device.show(true);
    await device.answer({ position: here, accuracyMeters: 8 });

    expect(sessionsSent()).toEqual(["session-2"]);
  });

  test("the app opening out of view starts no Live Session until it comes into view", async () => {
    device.shown = false;
    await turnOn();
    await device.clock.advance(RECORD_EVERY);
    await device.show(true);

    expect(momentsSent()).toEqual([at(RECORD_EVERY)]);
  });
});

describe("Live Exploration off", () => {
  test("nothing is recorded until the server tells it is on", async () => {
    await device.clock.advance(3 * RECORD_EVERY);

    expect(device.sent).toEqual([]);
  });

  test("turning it off stops recording and ends the Live Session; turning it on again starts another", async () => {
    await turnOn();
    recorder.turn(false);
    await device.clock.advance(3 * RECORD_EVERY);
    expect(momentsSent()).toEqual([at(0)]);

    await turnOn();
    expect(sessionsSent()).toEqual(["session-1", "session-2"]);
  });

  test("being told it is on again, while recording, keeps the Live Session", async () => {
    await turnOn();
    await turnOn();
    await device.clock.advance(RECORD_EVERY);

    expect(momentsSent()).toEqual([at(0), at(RECORD_EVERY)]);
    expect(sessionsSent()).toEqual(["session-1", "session-1"]);
  });
});

describe("without a connection", () => {
  /** Records two Points with no connection, the first while on and the second 10 seconds later. */
  async function recordOffline(): Promise<void> {
    device.online = false;
    await turnOn();
    await device.clock.advance(RECORD_EVERY);
  }

  test("the Points recorded are kept in the device's durable storage", async () => {
    await recordOffline();

    expect(device.kept.map((point) => [point.recordedAt, point.liveSession])).toEqual([
      [at(0), "session-1"],
      [at(RECORD_EVERY), "session-1"],
    ]);
  });

  test("they are sent as soon as the connection comes back, and leave the storage once accepted", async () => {
    await recordOffline();
    recorder.turn(false);
    device.sent.length = 0;
    await device.reconnect();

    expect(momentsSent()).toEqual([at(0), at(RECORD_EVERY)]);
    expect(device.kept).toEqual([]);
    expect(device.redraws).toBe(1);
  });

  test("a failed send is tried again every so often until it is accepted, even with Live Exploration off", async () => {
    await recordOffline();
    recorder.turn(false);
    device.sent.length = 0;

    await device.clock.advance(RETRY_EVERY);
    expect(device.sent).toHaveLength(1);
    await device.clock.advance(RETRY_EVERY);
    expect(device.sent).toHaveLength(2);

    device.online = true;
    await device.clock.advance(RETRY_EVERY);
    expect(device.sent).toHaveLength(3);
    expect(device.kept).toEqual([]);

    await device.clock.advance(3 * RETRY_EVERY);
    expect(device.sent).toHaveLength(3);
  });

  test("coming back into view tries again at once", async () => {
    await recordOffline();
    recorder.turn(false);
    await device.show(false);
    device.online = true;
    device.sent.length = 0;
    await device.show(true);

    expect(momentsSent()).toEqual([at(0), at(RECORD_EVERY)]);
  });

  test("a batch the server refuses leaves the storage", async () => {
    await recordOffline();
    device.online = true;
    device.refusing = true;
    recorder.turn(false);
    await device.reconnect();

    expect(device.kept).toEqual([]);
  });
});

describe("the app open twice on one device", () => {
  test("neither opening loses the Points the other keeps", async () => {
    device.online = false;
    await turnOn();
    const other = startRecorder(device.device);
    other.turn(true);
    await settle();
    await device.clock.advance(RECORD_EVERY);

    expect(device.kept.map((point) => [point.recordedAt, point.liveSession])).toEqual([
      [at(0), "session-1"],
      [at(0), "session-2"],
      [at(RECORD_EVERY), "session-1"],
      [at(RECORD_EVERY), "session-2"],
    ]);
  });

  test("one opening's accepted batch takes from storage only the Points it sent", async () => {
    device.online = false;
    await turnOn();
    const other = startRecorder(device.device);
    await settle();
    device.online = true;
    device.slowSends = true;
    other.turn(false);
    await device.reconnect();
    device.online = false;
    device.slowSends = false;
    await device.clock.advance(RECORD_EVERY);
    await device.answerSends("accepted");

    expect(device.kept.map((point) => point.recordedAt)).toEqual([at(RECORD_EVERY)]);
  });
});

describe("opening the app again", () => {
  test("the Points kept from before are sent at once, with their moments and Live Session", async () => {
    device.online = false;
    await turnOn();
    await device.clock.advance(RECORD_EVERY);
    device.online = true;
    device.reopen();
    await settle();

    expect(device.sent.flat().map((point) => [point.recordedAt, point.liveSession])).toEqual([
      [at(0), "session-1"],
      [at(RECORD_EVERY), "session-1"],
    ]);
    expect(device.kept).toEqual([]);
  });

  test("they are sent even when Live Exploration is now off", async () => {
    device.online = false;
    await turnOn();
    device.online = true;
    recorder = device.reopen();
    recorder.turn(false);
    await settle();

    expect(momentsSent()).toEqual([at(0)]);
  });

  test("Points recorded in the new opening go after the kept ones, in a new Live Session", async () => {
    device.online = false;
    await turnOn();
    recorder = device.reopen();
    await device.clock.advance(RECORD_EVERY / 2);
    recorder.turn(true);
    await settle();
    await device.reconnect();

    expect(device.sent.at(-1)?.map((point) => [point.recordedAt, point.liveSession])).toEqual([
      [at(0), "session-1"],
      [at(RECORD_EVERY / 2), "session-2"],
    ]);
  });
});

describe("sending a batch to the API", () => {
  /** The moments of the Points in each batch the API was sent, as ISO 8601. */
  const momentsIn = (seen: { body: unknown }[]) =>
    seen.map(({ body }) => (body as { points: RecordedPoint[] }).points.map((point) => point.recordedAt));

  const summary = { read: 1, new: 1, duplicates: 0, imprecise: 0, range: null };

  test("a batch that takes too long is taken as failed, and sent again later", async () => {
    const runOut = timingOut();
    let answering = false;
    const seen = serving(() => (answering ? json(summary) : new Promise<never>(() => undefined)));
    recorder = device.reopen(sendLivePoints);
    await turnOn();

    runOut();
    await settle();
    expect(device.kept.map((point) => point.recordedAt)).toEqual([at(0)]);

    answering = true;
    await device.clock.advance(RECORD_EVERY);

    expect(momentsIn(seen)).toEqual([[at(0)], [at(0), at(RECORD_EVERY)]]);
    expect(device.kept).toEqual([]);
    expect(device.redraws).toBe(1);
  });

  test("a batch the server refuses as invalid (400) is not sent again", async () => {
    let refusing = true;
    const seen = serving(() => (refusing ? json({ error: "Synthetic refusal" }, 400) : json(summary)));
    recorder = device.reopen(sendLivePoints);
    await turnOn();

    expect(device.kept).toEqual([]);
    refusing = false;
    await device.clock.advance(RECORD_EVERY);

    expect(momentsIn(seen)).toEqual([[at(0)], [at(RECORD_EVERY)]]);
    expect(device.redraws).toBe(1);
  });

  test("a batch the server fails with another status is kept, and sent again later", async () => {
    let failing = true;
    const seen = serving(() => (failing ? json({ error: "Synthetic failure" }, 500) : json(summary)));
    recorder = device.reopen(sendLivePoints);
    await turnOn();

    expect(device.kept.map((point) => point.recordedAt)).toEqual([at(0)]);
    failing = false;
    await device.clock.advance(RECORD_EVERY);

    expect(momentsIn(seen)).toEqual([[at(0)], [at(0), at(RECORD_EVERY)]]);
    expect(device.kept).toEqual([]);
  });
});
