import { describe, expect, test } from "vitest";
import { compactPeriod, expandPeriod, type Period, type PeriodLeg } from "../src/shared/period.ts";
import type { ZoneKind } from "../src/shared/zone-kind.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import { startRediscovering, type Rediscovering, type ReplayState, type ToldPeriod } from "../src/web/rediscovering.ts";
import { MINUTE, HOUR, DAY, jumpedBetween } from "../src/web/replay.ts";
import { FakeTime } from "./support/fake-time.ts";

/** The Earth's mean radius, as the distances of the Replay take it. */
const GLOBE_RADIUS_METERS = 6_371_009;
/** Degrees of longitude along the equator, or of latitude anywhere, that `meters` span. */
const degrees = (meters: number) => (meters / GLOBE_RADIUS_METERS) * (180 / Math.PI);

const BUENOS_AIRES = "America/Argentina/Buenos_Aires";
const MADRID = "Europe/Madrid";

/** A synthetic Point: how far east of where the Period starts, on the equator, and when, in Buenos Aires' time. */
interface SyntheticPoint {
  eastMeters: number;
  northMeters?: number;
  /** As `HH:MM` on 1 May 2024, Buenos Aires' time (UTC−3), or a whole moment as `toISOString` writes it. */
  at: string;
  timeZone?: string;
  /** The local day, as `YYYY-MM-DD`: 1 May 2024 when not told. */
  day?: string;
}

/** The moment a synthetic Point was recorded, in milliseconds since 1970. */
const momentOf = (at: string) => Date.parse(at.length === 5 ? `2024-05-01T${at}:00-03:00` : at);

/** A synthetic Period of these Points, joined by these Legs and Inferred Legs (`[from, to, kind]`). */
function periodOf(points: readonly SyntheticPoint[], legs: readonly (readonly [number, number, ZoneKind])[] = []): Period {
  return expandPeriod(
    compactPeriod(
      {
        lat: points.map((point) => degrees(point.northMeters ?? 0)),
        lon: points.map((point) => degrees(point.eastMeters)),
        seconds: points.map((point) => momentOf(point.at) / 1000),
        day: points.map((point) => point.day ?? "2024-05-01"),
        timeZone: points.map((point) => point.timeZone ?? BUENOS_AIRES),
      },
      legs.map(([from, to, kind]): PeriodLeg => ({ from, to, kind })),
    ),
  );
}

/** Joins each Point of `count` with the one before it, by a Leg of this kind. */
const chained = (count: number, kind: ZoneKind = "explored") =>
  Array.from({ length: count - 1 }, (_, index) => [index, index + 1, kind] as const);

/** Lets every promise pending settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The mode, with this Period shown, as it opens, and a way to draw it again as the Settings change, with this Period
 * told in its place.
 */
async function shown(period: Period): Promise<{
  mode: Rediscovering;
  time: FakeTime;
  replay: () => ReplayState;
  redrawn: (period: Period) => Promise<void>;
}> {
  const time = new FakeTime();
  const answers: ((told: ToldPeriod) => void)[] = [];
  const mode = startRediscovering({
    askDays: () => Promise.resolve([]),
    askPeriod: () =>
      new Promise<ToldPeriod>((resolve) => {
        answers.push(resolve);
      }),
    today: () => "2024-05-20",
    time: time.time,
  });
  mode.open();
  mode.choose({ from: "2024-05-01", to: "2024-05-01" });
  mode.accept();
  answers.at(-1)?.({ period, settings: DEFAULT_SETTINGS });
  await settle();
  const replay = () => {
    const { replay } = mode.state;
    if (!replay) throw new Error("No Replay");
    return replay;
  };
  const redrawn = async (again: Period) => {
    mode.settingsChanged();
    answers.at(-1)?.({ period: again, settings: { ...DEFAULT_SETTINGS, sightRadiusMeters: 400 } });
    await settle();
  };
  return { mode, time, replay, redrawn };
}

/** Lets `replayMs` of the Replay go by, at the speed it plays at. */
function playOn(time: FakeTime, replay: ReplayState, replayMs: number): void {
  const speed = replay.speeds[replay.speedStep] ?? Number.NaN;
  time.pass((replayMs / speed) * 1000);
}

/** How far east of where the Period starts the marker is, in meters. */
const eastOf = (replay: ReplayState) => (replay.marker.position.lon * Math.PI * GLOBE_RADIUS_METERS) / 180;

describe("Playing the Replay", () => {
  // Home, then a walk of 1 km east in 10 minutes.
  const walk = () =>
    periodOf(
      [
        { eastMeters: 0, at: "08:00" },
        { eastMeters: 1000, at: "08:10" },
      ],
      chained(2),
    );

  test("opens all cleared and paused, at its last Point", async () => {
    const { replay } = await shown(walk());
    expect(replay()).toMatchObject({ playing: false, at: 10 * MINUTE, length: 10 * MINUTE, moment: 1 });
    expect(eastOf(replay())).toBeCloseTo(1000, 0);
    expect(replay().clock).toEqual({ time: momentOf("08:10"), timeZone: BUENOS_AIRES });
  });

  test("play covers the map and starts from the first Point", async () => {
    const { mode, replay } = await shown(walk());
    mode.play();
    expect(replay()).toMatchObject({ playing: true, at: 0, moment: 0 });
    expect(eastOf(replay())).toBeCloseTo(0, 0);
    expect(replay().clock.time).toBe(momentOf("08:00"));
  });

  test("advances the marker gradually along a Leg, clearing as it goes, the clock running with it", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.play();
    playOn(time, replay(), 5 * MINUTE);
    expect(replay().moment).toBeCloseTo(0.5, 6);
    expect(eastOf(replay())).toBeCloseTo(500, 0);
    expect(replay().marker.heading).toBeCloseTo(90, 3);
    expect(replay().clock.time).toBeCloseTo(momentOf("08:05"), -1);
  });

  test("ends all cleared and paused, asking for no more frames, and play then starts again", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.play();
    playOn(time, replay(), 15 * MINUTE);
    expect(replay()).toMatchObject({ playing: false, at: 10 * MINUTE, moment: 1 });
    expect(time.waiting).toBe(0);

    mode.play();
    expect(replay()).toMatchObject({ playing: true, at: 0, moment: 0 });
  });

  test("pausing keeps the moment, and play goes on from it", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.play();
    playOn(time, replay(), 3 * MINUTE);
    mode.pause();
    const paused = replay();
    expect(paused.playing).toBe(false);
    expect(paused.moment).toBeCloseTo(0.3, 6);
    time.pass(60_000);
    expect(replay()).toBe(paused);
    expect(time.waiting).toBe(0);

    mode.play();
    expect(replay().moment).toBeCloseTo(0.3, 6);
    playOn(time, replay(), 2 * MINUTE);
    expect(replay().moment).toBeCloseTo(0.5, 6);
  });

  test("skips a Point within 50 m of where the marker stopped: it clears at once, without moving the marker", async () => {
    const { mode, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 45, at: "08:30" },
          { eastMeters: 1000, at: "08:40" },
        ],
        chained(3),
      ),
    );
    // Only the walk from the second Point: 10 minutes.
    expect(replay().length).toBe(10 * MINUTE);
    mode.play();
    expect(replay().moment).toBe(1);
    expect(eastOf(replay())).toBeCloseTo(0, 0);
  });

  test("goes to a Point past 50 m from where the marker stopped, as walked", async () => {
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 55, at: "08:30" },
          { eastMeters: 1000, at: "08:40" },
        ],
        chained(3),
      ),
    );
    // 55 m at 3 km/h, and then 10 minutes.
    expect(replay().length).toBeCloseTo((55 / 3000) * HOUR + 10 * MINUTE, -3);
  });

  test("counts a departure from the last Point where the marker stopped, not the first, the clock jumping over the stay", async () => {
    const { mode, time, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 10, at: "08:30" },
          { eastMeters: 5, at: "08:50" },
          { eastMeters: 1000, at: "09:00" },
        ],
        chained(4),
      ),
    );
    // Not the 20 minutes of walking 1 km: the explorer left at 08:50.
    expect(replay().length).toBe(10 * MINUTE);
    mode.play();
    expect(replay().clock.time).toBe(momentOf("08:50"));
    playOn(time, replay(), 5 * MINUTE);
    expect(replay().clock.time).toBeCloseTo(momentOf("08:55"), -1);
  });

  test("never takes a stretch longer than walking it at 3 km/h, the clock jumping over the rest", async () => {
    const { mode, time, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 300, at: "10:00" },
        ],
        chained(2),
      ),
    );
    expect(replay().length).toBeCloseTo(6 * MINUTE, -2);
    mode.play();
    playOn(time, replay(), 3 * MINUTE);
    expect(replay().moment).toBeCloseTo(0.5, 4);
    expect(replay().clock.time).toBeCloseTo(momentOf("09:57"), -2);
  });

  test("takes a flight as long as it took, telling the time where the marker is", async () => {
    const { mode, time, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "2024-05-01T12:00:00Z" },
          { eastMeters: 1_000_000, at: "2024-05-01T14:00:00Z", timeZone: MADRID },
        ],
        chained(2, "transit"),
      ),
    );
    expect(replay().length).toBe(2 * HOUR);
    mode.play();
    playOn(time, replay(), 30 * MINUTE);
    expect(replay().clock).toEqual({ time: expect.closeTo(Date.parse("2024-05-01T12:30:00Z"), -1) as number, timeZone: BUENOS_AIRES });
    playOn(time, replay(), 60 * MINUTE);
    expect(replay().clock.timeZone).toBe(MADRID);
    expect(eastOf(replay())).toBeCloseTo(750_000, -3);
  });

  test("moves the marker along a Transit Leg however short", async () => {
    const { mode, time, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 20, at: "08:01" },
        ],
        chained(2, "transit"),
      ),
    );
    expect(replay().length).toBeCloseTo((20 / 3000) * HOUR, -2);
    mode.play();
    playOn(time, replay(), replay().length / 2);
    expect(eastOf(replay())).toBeCloseTo(10, 0);
  });

  test("jumps where nothing joins two Points, taking no time", async () => {
    const { mode, time, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 2000, at: "09:00" },
          { eastMeters: 3000, at: "09:10" },
        ],
        [[1, 2, "explored"]],
      ),
    );
    expect(replay().length).toBe(10 * MINUTE);
    mode.play();
    expect(replay().moment).toBe(1);
    expect(eastOf(replay())).toBeCloseTo(2000, 0);
    expect(replay().clock.time).toBe(momentOf("09:00"));
    playOn(time, replay(), 5 * MINUTE);
    expect(eastOf(replay())).toBeCloseTo(2500, 0);
  });

  test("goes along Inferred Legs, and reaches the end of a Leg skipping Points as it reaches its last Point", async () => {
    // A walk with a photo taken halfway, aside: the Leg skips it, and Inferred Legs join it.
    const { mode, time, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 500, northMeters: 100, at: "08:05" },
          { eastMeters: 1000, at: "08:10" },
        ],
        [
          [0, 1, "inferred"],
          [1, 2, "inferred"],
          [0, 2, "explored"],
        ],
      ),
    );
    expect(replay().length).toBe(10 * MINUTE);
    mode.play();
    playOn(time, replay(), 5 * MINUTE);
    expect(replay().moment).toBeCloseTo(1, 6);
    expect(eastOf(replay())).toBeCloseTo(500, 0);
    playOn(time, replay(), 2.5 * MINUTE);
    // Halfway to the last Point: the Leg that skips the photo clears only once it is reached.
    expect(replay().moment).toBeCloseTo(1.5, 6);
    playOn(time, replay(), 5 * MINUTE);
    expect(replay().moment).toBe(2);
  });

  describe("goes along a Leg that skips Points, on each stretch it covers that nothing of its own joins", () => {
    // A flight of 1000 km east, from 10:00 to 14:00, skipping a photo, which nothing else joins.
    const flight = (photo: SyntheticPoint, arrival: string) =>
      periodOf([{ eastMeters: 0, at: "2024-05-01T10:00:00Z" }, photo, { eastMeters: 1_000_000, at: arrival }], [[0, 2, "transit"]]);

    test("with a photo near the departure", async () => {
      const { mode, time, replay } = await shown(
        flight({ eastMeters: 0, northMeters: 300, at: "2024-05-01T11:30:00Z" }, "2024-05-01T14:00:00Z"),
      );
      // To the gate, 300 m as walked, then the flight as long as it took from there.
      expect(replay().length).toBeCloseTo((300 / 3000) * HOUR + 2.5 * HOUR, -3);
      mode.play();
      expect(replay().moment).toBe(0);
      playOn(time, replay(), (300 / 3000) * HOUR + 1.25 * HOUR);
      expect(replay().moment).toBeCloseTo(1.5, 4);
      expect(eastOf(replay())).toBeCloseTo(500_000, -3);
    });

    test("with a photo near the arrival", async () => {
      const { mode, time, replay } = await shown(
        flight({ eastMeters: 1_000_000, northMeters: 300, at: "2024-05-01T14:05:00Z" }, "2024-05-01T14:10:00Z"),
      );
      // The flight as long as it took, then 5 minutes on, quicker than walking 300 m.
      expect(replay().length).toBeCloseTo(4 * HOUR + 10 * MINUTE, -3);
      mode.play();
      playOn(time, replay(), (4 * HOUR + 5 * MINUTE) / 2);
      expect(replay().moment).toBeCloseTo(0.5, 4);
      expect(eastOf(replay())).toBeCloseTo(500_000, -3);
    });

    test("with two photos on the way", async () => {
      const { mode, time, replay } = await shown(
        periodOf(
          [
            { eastMeters: 0, at: "08:00" },
            { eastMeters: 1000, at: "08:10" },
            { eastMeters: 2000, at: "08:20" },
            { eastMeters: 3000, at: "08:30" },
          ],
          [[0, 3, "explored"]],
        ),
      );
      expect(replay().length).toBe(30 * MINUTE);
      mode.play();
      playOn(time, replay(), 15 * MINUTE);
      expect(replay().moment).toBeCloseTo(1.5, 4);
      expect(eastOf(replay())).toBeCloseTo(1500, 0);
    });

    test("a stretch keeping what joins it of its own", async () => {
      // A photo 30 m from the departure, joined to it by an Inferred Leg: skipped, as it would be without the flight.
      const { mode, replay } = await shown(
        periodOf(
          [
            { eastMeters: 0, at: "2024-05-01T10:00:00Z" },
            { eastMeters: 0, northMeters: 30, at: "2024-05-01T10:10:00Z" },
            { eastMeters: 1_000_000, at: "2024-05-01T14:00:00Z" },
          ],
          [
            [0, 1, "inferred"],
            [0, 2, "transit"],
          ],
        ),
      );
      expect(replay().length).toBeCloseTo(3 * HOUR + 50 * MINUTE, -3);
      mode.play();
      expect(replay().moment).toBe(1);
      expect(eastOf(replay())).toBeCloseTo(0, 0);
    });
  });

  test("a Period of a single Point plays at once to its end", async () => {
    const { mode, time, replay } = await shown(periodOf([{ eastMeters: 0, at: "08:00" }]));
    expect(replay()).toMatchObject({ length: 0, at: 0, moment: 0, playing: false });
    mode.play();
    time.pass(100);
    expect(replay()).toMatchObject({ at: 0, moment: 0, playing: false });
    expect(time.waiting).toBe(0);
  });

  test("leaving stops it", async () => {
    const { mode, time } = await shown(walk());
    mode.play();
    mode.leave();
    expect(mode.state.replay).toBeNull();
    expect(time.waiting).toBe(0);
  });
});

describe("The Replay's starting speed", () => {
  /**
   * A Replay that lasts `length`: flights back and forth, each of a day at most, which take as long as they took
   * (walking 1000 km would take longer).
   */
  const lasting = (length: number) => {
    const flights = Math.ceil(length / DAY);
    const start = Date.parse("2024-05-01T12:00:00Z");
    const points = Array.from({ length: flights + 1 }, (_, index) => ({
      eastMeters: index % 2 === 0 ? 0 : 1_000_000,
      at: new Date(start + (index * length) / flights).toISOString(),
    }));
    return periodOf(points, chained(points.length, "transit"));
  };

  test.each([
    ["half an hour", 30 * MINUTE, 1 * MINUTE],
    ["half a day", 12 * HOUR, 30 * MINUTE],
    ["a day", DAY, HOUR],
    ["a week", 7 * DAY, 6 * HOUR],
    ["a month", 30 * DAY, DAY],
    ["a year", 365 * DAY, 7 * DAY],
    ["ten years", 3650 * DAY, 90 * DAY],
  ])("brings a Replay of %s nearest to 30 seconds", async (_case, length, speed) => {
    const { replay } = await shown(lasting(length));
    expect(replay().speeds[replay().speedStep]).toBe(speed);
  });

  test("is one of the spec's steps, with one more at an end only when it is far from them", async () => {
    const steps = [5, 15, 30].map((minutes) => minutes * MINUTE).concat([1, 3, 6, 12].map((hours) => hours * HOUR), [DAY, 3 * DAY, 7 * DAY, 30 * DAY]);
    expect((await shown(lasting(DAY))).replay().speeds).toEqual(steps);
    expect((await shown(lasting(10 * MINUTE))).replay().speeds).toEqual([MINUTE, ...steps]);
    expect((await shown(lasting(3650 * DAY))).replay().speeds).toEqual([...steps, 90 * DAY]);
  });
});

describe("Moving through the Replay", () => {
  // Home, then a walk of 1 km east in 10 minutes, then 1 km more in the next 10.
  const walk = () =>
    periodOf(
      [
        { eastMeters: 0, at: "08:00" },
        { eastMeters: 1000, at: "08:10" },
        { eastMeters: 2000, at: "08:20" },
      ],
      chained(3),
    );

  test("goes to any moment, the marker, the clock and the Fog's moment with it, and stays paused", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.seek(5 * MINUTE);
    expect(replay()).toMatchObject({ at: 5 * MINUTE, playing: false });
    expect(replay().moment).toBeCloseTo(0.5, 6);
    expect(eastOf(replay())).toBeCloseTo(500, 0);
    expect(replay().clock.time).toBeCloseTo(momentOf("08:05"), -1);
    time.pass(60_000);
    expect(replay().at).toBe(5 * MINUTE);
  });

  test("goes back to cover what was cleared later", async () => {
    const { mode, replay } = await shown(walk());
    expect(replay().moment).toBe(2);
    mode.seek(15 * MINUTE);
    expect(replay().moment).toBeCloseTo(1.5, 6);
    mode.seek(3 * MINUTE);
    expect(replay().moment).toBeCloseTo(0.3, 6);
    mode.seek(0);
    expect(replay()).toMatchObject({ moment: 0, at: 0 });
  });

  test("never goes past either end", async () => {
    const { mode, replay } = await shown(walk());
    mode.seek(-5);
    expect(replay().at).toBe(0);
    mode.seek(10 * HOUR);
    expect(replay().at).toBe(20 * MINUTE);
  });

  test("goes on playing from there when it was playing", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.play();
    playOn(time, replay(), 2 * MINUTE);
    mode.seek(12 * MINUTE);
    expect(replay()).toMatchObject({ playing: true, at: 12 * MINUTE });
    playOn(time, replay(), 3 * MINUTE);
    expect(replay().at).toBeCloseTo(15 * MINUTE, 3);
    expect(replay().moment).toBeCloseTo(1.5, 3);
  });

  test("stops at the end when taken there while it plays", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.play();
    playOn(time, replay(), MINUTE);
    mode.seek(20 * MINUTE);
    expect(replay()).toMatchObject({ playing: false, at: 20 * MINUTE, moment: 2 });
    expect(time.waiting).toBe(0);
  });

  test("does nothing before a Period is shown", () => {
    const mode = startRediscovering({
      askPeriod: () => new Promise<ToldPeriod>(() => undefined),
      askDays: () => Promise.resolve([]),
      today: () => "2024-05-20",
    });
    mode.seek(1000);
    expect(mode.state.replay).toBeNull();
  });

  describe("while it is held, as when dragging", () => {
    test("stands still, playing, and goes on from where it was left once let go", async () => {
      const { mode, time, replay } = await shown(walk());
      mode.play();
      playOn(time, replay(), 2 * MINUTE);
      mode.grab();
      mode.seek(10 * MINUTE);
      time.pass(30_000);
      expect(replay()).toMatchObject({ playing: true, at: 10 * MINUTE, held: true });
      expect(time.waiting).toBe(0);
      mode.seek(6 * MINUTE);
      mode.release();
      expect(replay()).toMatchObject({ playing: true, at: 6 * MINUTE, held: false });
      playOn(time, replay(), 2 * MINUTE);
      expect(replay().at).toBeCloseTo(8 * MINUTE, 3);
    });

    test("stays paused when it was paused", async () => {
      const { mode, time, replay } = await shown(walk());
      mode.grab();
      mode.seek(4 * MINUTE);
      mode.release();
      time.pass(30_000);
      expect(replay()).toMatchObject({ playing: false, at: 4 * MINUTE, held: false });
      expect(time.waiting).toBe(0);
    });

    test("stops at the end when let go there", async () => {
      const { mode, time, replay } = await shown(walk());
      mode.play();
      mode.grab();
      mode.seek(20 * MINUTE);
      mode.release();
      expect(replay()).toMatchObject({ playing: false, at: 20 * MINUTE });
      expect(time.waiting).toBe(0);
    });

    test("pausing meanwhile pauses it for good", async () => {
      const { mode, time, replay } = await shown(walk());
      mode.play();
      mode.grab();
      mode.pause();
      mode.release();
      time.pass(30_000);
      expect(replay().playing).toBe(false);
      expect(time.waiting).toBe(0);
    });

    test("is let go when the user leaves", async () => {
      const { mode } = await shown(walk());
      mode.grab();
      mode.leave();
      expect(mode.state.replay).toBeNull();
    });
  });
});

describe("Changing the Replay's speed", () => {
  // A flight of a day: it starts at an hour of replay time per second, with steps on either side.
  const walk = () =>
    periodOf(
      [
        { eastMeters: 0, at: "2024-05-01T12:00:00Z" },
        { eastMeters: 1_000_000, at: "2024-05-02T12:00:00Z" },
      ],
      chained(2, "transit"),
    );

  test("goes through the steps, one at a time, keeping the moment", async () => {
    const { mode, replay } = await shown(walk());
    mode.seek(4 * MINUTE);
    const { speeds, speedStep } = replay();
    mode.faster();
    expect(replay().speedStep).toBe(speedStep + 1);
    expect(replay().speeds[replay().speedStep]).toBe(speeds[speedStep + 1]);
    mode.slower();
    mode.slower();
    expect(replay().speedStep).toBe(speedStep - 1);
    expect(replay().at).toBe(4 * MINUTE);
    expect(replay().speeds).toBe(speeds);
  });

  test("stops at the ends of the steps", async () => {
    const { mode, replay } = await shown(walk());
    for (let count = 0; count < 30; count++) mode.slower();
    expect(replay().speedStep).toBe(0);
    for (let count = 0; count < 30; count++) mode.faster();
    expect(replay().speedStep).toBe(replay().speeds.length - 1);
  });

  test("changes the pace while it plays, from the moment it was at", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.play();
    const before = replay().speeds[replay().speedStep] ?? Number.NaN;
    time.pass(1000);
    const at = replay().at;
    expect(at).toBeCloseTo(before, 3);
    mode.slower();
    expect(replay()).toMatchObject({ playing: true, at });
    const after = replay().speeds[replay().speedStep] ?? Number.NaN;
    expect(after).toBeLessThan(before);
    time.pass(1000);
    expect(replay().at - at).toBeCloseTo(after, 3);
  });

  test("changes it while paused, and nothing moves", async () => {
    const { mode, time, replay } = await shown(walk());
    mode.seek(MINUTE);
    mode.faster();
    time.pass(5000);
    expect(replay()).toMatchObject({ at: MINUTE, playing: false });
  });

  test("does nothing before a Period is shown", () => {
    const mode = startRediscovering({
      askPeriod: () => new Promise<ToldPeriod>(() => undefined),
      askDays: () => Promise.resolve([]),
      today: () => "2024-05-20",
    });
    mode.faster();
    mode.slower();
    expect(mode.state.replay).toBeNull();
  });
});

describe("Where the marker jumps", () => {
  // Home, a walk of 1 km east in 10 minutes; then a Point 500 km away that nothing joins; then a walk of 1 km from it.
  const far = (eastMeters: number) => 500_000 + eastMeters;

  test("is where it reaches a Point that nothing joins with the one before", async () => {
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 1000, at: "08:10" },
          { eastMeters: far(0), at: "09:00" },
          { eastMeters: far(1000), at: "09:10" },
        ],
        [
          [0, 1, "explored"],
          [2, 3, "explored"],
        ],
      ),
    );
    // The marker is at the first Point of the far place the moment it has walked the 10 minutes.
    expect(replay().jumps).toEqual([10 * MINUTE]);
    expect(replay().length).toBe(20 * MINUTE);
  });

  test("is nowhere along a Replay whose Points are all joined", async () => {
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 1000, at: "08:10" },
          { eastMeters: 2000, at: "08:20" },
        ],
        chained(3),
      ),
    );
    expect(replay().jumps).toEqual([]);
  });

  test("is not where a Point nothing joins is within 50 m of the marker: that one is skipped", async () => {
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 1000, at: "08:10" },
          { eastMeters: 1030, at: "08:20" },
        ],
        [[0, 1, "explored"]],
      ),
    );
    expect(replay().jumps).toEqual([]);
  });

  test("is not where a Leg that skips Points passes over both", async () => {
    // A flight with a photo on the way: the Leg from the first Point to the last joins what nothing else does.
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 400_000, at: "09:00" },
          { eastMeters: 800_000, at: "10:00" },
        ],
        [[0, 2, "transit"]],
      ),
    );
    expect(replay().jumps).toEqual([]);
  });

  test("tells every jump, in order, those at one moment included", async () => {
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: 1000, at: "08:10" },
          { eastMeters: far(0), at: "09:00" },
          { eastMeters: far(100_000), at: "09:05" },
          { eastMeters: far(1000), at: "09:10" },
          { eastMeters: far(1000) + 100_000, at: "09:20" },
        ],
        [
          [0, 1, "explored"],
          [4, 5, "explored"],
        ],
      ),
    );
    // Three Points in a row that nothing joins: three jumps at the moment the walk of the first 10 minutes ends.
    expect(replay().jumps).toEqual([10 * MINUTE, 10 * MINUTE, 10 * MINUTE]);
    expect(replay().length).toBe(20 * MINUTE);
  });

  test("is the same list all through the Period's Replay", async () => {
    const { mode, replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "08:00" },
          { eastMeters: far(0), at: "09:00" },
        ],
        [],
      ),
    );
    const { jumps } = replay();
    mode.seek(0);
    mode.faster();
    mode.play();
    expect(replay().jumps).toBe(jumps);
  });
});

describe("Telling whether the marker jumped between two moments", () => {
  const jumps = [10 * MINUTE, 10 * MINUTE, 30 * MINUTE];

  test("counts a jump after the first moment, up to the second one included", () => {
    expect(jumpedBetween(jumps, 5 * MINUTE, 10 * MINUTE)).toBe(true);
    expect(jumpedBetween(jumps, 10 * MINUTE - 1, 10 * MINUTE + 1)).toBe(true);
    expect(jumpedBetween(jumps, 20 * MINUTE, 40 * MINUTE)).toBe(true);
  });

  test("leaves out one at the first moment, as the marker was already over it", () => {
    expect(jumpedBetween(jumps, 10 * MINUTE, 20 * MINUTE)).toBe(false);
  });

  test("tells none where there is none, and where the moments are the same or go back", () => {
    expect(jumpedBetween([], 0, HOUR)).toBe(false);
    expect(jumpedBetween(jumps, 12 * MINUTE, 12 * MINUTE)).toBe(false);
    expect(jumpedBetween(jumps, 40 * MINUTE, 5 * MINUTE)).toBe(false);
  });
});

describe("Where each day starts in the Replay", () => {
  test("is where the Replay reaches the day's first Point, skipped time taking no room", async () => {
    // A walk of 1 km on the 1st; a night at the same place; a walk of 1 km back on the 2nd, in 5 minutes.
    const { replay } = await shown(
      periodOf(
        [
          { eastMeters: 0, at: "2024-05-01T11:00:00Z", day: "2024-05-01" },
          { eastMeters: 1000, at: "2024-05-01T11:10:00Z", day: "2024-05-01" },
          { eastMeters: 1010, at: "2024-05-02T11:00:00Z", day: "2024-05-02" },
          { eastMeters: 0, at: "2024-05-02T11:05:00Z", day: "2024-05-02" },
        ],
        chained(4),
      ),
    );
    expect(replay().dayStarts).toEqual([
      { day: "2024-05-01", at: 0 },
      // The first Point of the 2nd is 10 m from where the marker stopped: skipped, at the moment the walk ended.
      { day: "2024-05-02", at: 10 * MINUTE },
    ]);
    expect(replay().length).toBe(15 * MINUTE);
  });

  test("has a Period of one day start at its beginning", async () => {
    const { replay } = await shown(periodOf([{ eastMeters: 0, at: "08:00" }]));
    expect(replay().dayStarts).toEqual([{ day: "2024-05-01", at: 0 }]);
  });
});

// #81: the Period shown is drawn again as the Settings change.
describe("The Replay of a Period drawn again", () => {
  // A walk of 3 km east, a km every 10 minutes: 30 minutes of the Replay.
  const walk = () =>
    periodOf(
      [
        { eastMeters: 0, at: "08:00" },
        { eastMeters: 1000, at: "08:10" },
        { eastMeters: 2000, at: "08:20" },
        { eastMeters: 3000, at: "08:30" },
      ],
      chained(4),
    );

  test("plays on from where it was, one frame after another, as it did", async () => {
    const { mode, time, replay, redrawn } = await shown(walk());
    mode.seek(0);
    mode.play();
    playOn(time, replay(), 5 * MINUTE);
    const before = replay();
    await redrawn(walk());

    expect(replay()).toMatchObject({ playing: true, held: false, at: before.at, moment: before.moment, speedStep: before.speedStep });
    expect(time.waiting).toBe(1);
    playOn(time, replay(), 5 * MINUTE);
    expect(Math.abs(replay().at - (before.at + 5 * MINUTE))).toBeLessThan(1000);
    expect(time.waiting).toBe(1);
  });

  test("stands still while held, and plays on from there once let go", async () => {
    const { mode, time, replay, redrawn } = await shown(walk());
    mode.seek(0);
    mode.play();
    mode.grab();
    mode.seek(12 * MINUTE);
    await redrawn(walk());

    expect(replay()).toMatchObject({ playing: true, held: true, at: 12 * MINUTE });
    time.pass(2000);
    expect(replay().at).toBe(12 * MINUTE);
    expect(time.waiting).toBe(0);

    mode.release();
    playOn(time, replay(), 5 * MINUTE);
    expect(Math.abs(replay().at - 17 * MINUTE)).toBeLessThan(1000);
  });

  test("stays paused where it was, asking for no frames", async () => {
    const { mode, time, replay, redrawn } = await shown(walk());
    mode.seek(12 * MINUTE);
    await redrawn(walk());

    expect(replay()).toMatchObject({ playing: false, at: 12 * MINUTE, moment: 1.2 });
    expect(time.waiting).toBe(0);
  });
});
