import { describe, expect, test } from "vitest";
import { mercatorMetersPerPixel } from "../src/shared/web-mercator.ts";
import { ageOf, PRINT_LIFE } from "../src/web/footprints.ts";
import type { LatLon } from "../src/web/lat-lon.ts";
import {
  FADE_IN_MS,
  FADE_OUT_MS,
  lookAt,
  REPLAY_PRINT_LIFE,
  settledLook,
  startLook,
  STEP_PX,
  type Appearance,
  type Frame,
  type MarkerLook,
} from "../src/web/replay-marker.ts";

const ZOOM = 14;
const MINUTE = 60_000;
const EARTH_RADIUS_METERS = 6_378_137;

/** The place this many meters east of where the Period starts, on the equator. */
const eastOf = (meters: number): LatLon => ({ lat: 0, lon: (meters / EARTH_RADIUS_METERS) * (180 / Math.PI) });
/** The meters that make this many pixels of the map, at the zoom the tests look from. */
const pixels = (count: number) => count * mercatorMetersPerPixel(ZOOM);
/** A step of the marker, a little over: it leaves a print. */
const STEP = pixels(STEP_PX) * 1.01;

/** A Replay's marker watched as it plays: each `show` is a frame, a time after the one before, as the Replay says. */
class Watched {
  look: MarkerLook = startLook();
  now = 0;
  east = 0;
  shown: Appearance;
  frame: Frame;

  /** Its first frame, shown at once: from there, each frame is told from the one before. */
  constructor(jumps: readonly number[] = []) {
    this.frame = {
      at: 0,
      playing: true,
      held: false,
      jumps,
      marker: { position: eastOf(0), heading: 90 },
      zoom: ZOOM,
    };
    this.shown = this.show(0);
  }

  /** Lets `ms` go by, then shows a frame with the Replay as `changes` say, its marker `east` meters from the start. */
  show(ms: number, changes: Partial<Pick<Frame, "at" | "playing" | "held">> & { east?: number } = {}): Appearance {
    this.now += ms;
    const { east = this.east, ...rest } = changes;
    this.east = east;
    this.frame = { ...this.frame, ...rest, marker: { position: eastOf(east), heading: 90 } };
    const next = lookAt(this.look, this.now, this.frame);
    this.look = next.look;
    this.shown = next.appearance;
    return next.appearance;
  }

  /** Plays on `frames` frames of 100 ms, the marker walking `meters` east at each, a second of the Replay going by. */
  walk(meters: number, frames: number): Appearance {
    for (let frame = 0; frame < frames; frame++) this.show(100, { at: this.frame.at + 1000, east: this.east + meters });
    return this.shown;
  }

  get settled(): boolean {
    return settledLook(this.look);
  }
}

describe("the marker", () => {
  test("is where the Replay says, opaque, with its feet side by side while it is paused", () => {
    const watched = new Watched();

    const shown = watched.show(0, { east: 100, playing: false });

    expect(shown).toMatchObject({ position: eastOf(100), heading: 90, opacity: 1, stance: "standing", prints: [] });
  });

  test("is opaque while it moves where nothing jumps", () => {
    const watched = new Watched([10 * MINUTE]);

    expect(watched.show(16, { at: MINUTE, east: 100 }).opacity).toBe(1);
    expect(watched.show(16, { at: 5 * MINUTE, east: 500 }).opacity).toBe(1);
  });
});

describe("on a jump, while playing", () => {
  const JUMP = 10 * MINUTE;
  // Two jumps, the same list as every frame of a Replay has.
  const jumps = [JUMP, 20 * MINUTE];
  /** Walking to 900 m east at 9 minutes, and ready to jump to 500 km east once past the 10th. */
  const walking = () => {
    const watched = new Watched(jumps);
    watched.show(16, { at: 9 * MINUTE, east: 900 });
    return watched;
  };
  const jump = (watched: Watched) => watched.show(16, { at: 11 * MINUTE, east: 500_000 });

  test("the marker stays where it was, fading out", () => {
    const watched = walking();

    const first = jump(watched);
    expect(first.position).toEqual(eastOf(900));
    expect(first.opacity).toBeGreaterThan(0.9);

    const half = watched.show(FADE_OUT_MS / 2, { at: 11 * MINUTE + 1 });
    expect(half.position).toEqual(eastOf(900));
    expect(half.opacity).toBeCloseTo(0.5, 1);
  });

  test("it is out of sight when it has faded out, and shows where it goes, fading in", () => {
    const watched = walking();
    jump(watched);

    const gone = watched.show(FADE_OUT_MS, { at: 11 * MINUTE + 1 });
    expect(gone.opacity).toBeCloseTo(0, 1);
    expect(gone.position).toEqual(eastOf(500_000));

    const half = watched.show(FADE_IN_MS / 2, { at: 11 * MINUTE + 2 });
    expect(half.position).toEqual(eastOf(500_000));
    expect(half.opacity).toBeCloseTo(0.5, 1);
  });

  test("it is opaque again once it has faded in, and nothing goes on changing", () => {
    const watched = walking();
    jump(watched);
    watched.show(FADE_OUT_MS, { at: 11 * MINUTE + 1 });
    expect(watched.settled).toBe(false);

    const done = watched.show(FADE_IN_MS, { at: 11 * MINUTE + 2 });

    expect(done.opacity).toBe(1);
    expect(watched.settled).toBe(true);
  });

  test("it shows where the Replay has got to by the time it fades in", () => {
    const watched = walking();
    jump(watched);

    const shown = watched.show(FADE_OUT_MS + 100, { at: 12 * MINUTE, east: 500_300 });

    expect(shown.position).toEqual(eastOf(500_300));
  });

  test("a jump while it fades out doesn't begin it anew", () => {
    const watched = walking();
    jump(watched);
    const during = watched.show(FADE_OUT_MS / 2, { at: 12 * MINUTE, east: 500_100 });
    expect(during.opacity).toBeCloseTo(0.5, 1);

    const again = watched.show(1, { at: 21 * MINUTE, east: 900_000 });

    expect(again.position).toEqual(eastOf(900));
    expect(again.opacity).toBeCloseTo(0.5, 1);
  });

  test("a jump while it fades in has it fade out again, from as opaque as it is, where it is", () => {
    const watched = walking();
    jump(watched);
    watched.show(FADE_OUT_MS, { at: 11 * MINUTE + 1 });
    const fadingIn = watched.show(FADE_IN_MS / 2, { at: 12 * MINUTE, east: 500_100 });
    expect(fadingIn.opacity).toBeCloseTo(0.5, 1);

    const jumped = watched.show(1, { at: 21 * MINUTE, east: 900_000 });

    expect(jumped.position).toEqual(eastOf(500_100));
    expect(jumped.opacity).toBeCloseTo(0.5, 1);
    // It is out of sight in the half of the time, as it had half as much to fade.
    expect(watched.show(FADE_OUT_MS / 2, { at: 21 * MINUTE + 1 }).opacity).toBeCloseTo(0, 1);
  });

  test("several jumps in one frame are one fade", () => {
    const watched = new Watched([JUMP, JUMP, JUMP]);
    watched.show(16, { at: 9 * MINUTE, east: 900 });

    const shown = watched.show(16, { at: 11 * MINUTE, east: 900_000 });

    expect(shown.position).toEqual(eastOf(900));
    expect(watched.show(FADE_OUT_MS, { at: 11 * MINUTE + 1 }).position).toEqual(eastOf(900_000));
  });

  test("it is where the Replay says, opaque, as soon as it is paused", () => {
    const watched = walking();
    jump(watched);

    const paused = watched.show(50, { at: 11 * MINUTE, playing: false });

    expect(paused).toMatchObject({ position: eastOf(500_000), opacity: 1 });
    expect(watched.settled).toBe(true);
  });
});

describe("a jump the marker doesn't fade over", () => {
  const JUMP = 10 * MINUTE;

  test("when the user took the Replay over it while it was paused, as by tapping the bar", () => {
    const watched = new Watched([JUMP]);
    watched.show(16, { at: 9 * MINUTE, east: 900, playing: false });

    const shown = watched.show(16, { at: 11 * MINUTE, east: 500_000 });

    expect(shown).toMatchObject({ position: eastOf(500_000), opacity: 1 });
  });

  test("when the user took the Replay over it while holding the bar, as while dragging it", () => {
    const watched = new Watched([JUMP]);
    watched.show(16, { at: 9 * MINUTE, east: 900, held: true });

    const shown = watched.show(16, { at: 11 * MINUTE, east: 500_000 });

    expect(shown).toMatchObject({ position: eastOf(500_000), opacity: 1 });
  });

  test("when the user took the Replay back over it", () => {
    const watched = new Watched([JUMP]);
    watched.show(16, { at: 11 * MINUTE, east: 500_000 });
    watched.show(FADE_OUT_MS + FADE_IN_MS, { at: 12 * MINUTE });

    const shown = watched.show(16, { at: 9 * MINUTE, east: 900 });

    expect(shown).toMatchObject({ position: eastOf(900), opacity: 1 });
  });

  test("when it is that of another Replay's first frame, which has no frame before it", () => {
    // A Replay opens at its end, after the jump, and the first frame shown has nothing before it.
    const frame: Frame = {
      at: 11 * MINUTE,
      playing: false,
      held: false,
      jumps: [JUMP],
      marker: { position: eastOf(500_000), heading: 90 },
      zoom: ZOOM,
    };

    const { appearance } = lookAt(startLook(), 0, { ...frame, playing: true });

    expect(appearance).toMatchObject({ position: eastOf(500_000), opacity: 1 });
  });
});

describe("the trail of footprints behind the marker", () => {
  test("a print is left behind each step the marker walks, turned the way it heads", () => {
    const watched = new Watched();

    const { prints } = { prints: watched.walk(STEP, 1).prints };

    expect(prints).toHaveLength(1);
    expect(prints[0]).toMatchObject({ position: eastOf(STEP), heading: 90, side: "left" });
  });

  test("none is left until it has walked a step, in as many frames as it takes", () => {
    const watched = new Watched();

    expect(watched.walk(STEP / 4, 3).prints).toEqual([]);
    expect(watched.walk(STEP / 4, 1).prints).toHaveLength(1);
  });

  test("the prints alternate feet, the left first, each where its step ended", () => {
    const watched = new Watched();

    const { prints } = { prints: watched.walk(STEP, 3).prints };

    expect(prints.map((print) => print.side)).toEqual(["left", "right", "left"]);
    expect(prints.map((print) => print.position)).toEqual([eastOf(STEP), eastOf(2 * STEP), eastOf(3 * STEP)]);
  });

  test("every print has a name of its own", () => {
    const watched = new Watched();

    expect(new Set(watched.walk(STEP, 4).prints.map((print) => print.id)).size).toBe(4);
  });

  test("a step is the same on the map wherever it is looked from: it counts pixels of the map's zoom", () => {
    const near = new Watched();
    const far = new Watched();
    far.frame = { ...far.frame, zoom: ZOOM - 3 };

    // Walks 6 steps of a print at zoom 14, which at zoom 11 are about 2 pixels each: not a step of a print altogether.
    expect(near.walk(STEP, 6).prints.length).toBeGreaterThan(2);
    expect(far.walk(STEP, 6).prints).toEqual([]);
  });

  test("a print is gone a short while after it was left, sooner than one of the Current Position", () => {
    const watched = new Watched();
    const [print] = watched.walk(STEP, 1).prints;
    expect(REPLAY_PRINT_LIFE).toBeLessThan(PRINT_LIFE);
    const born = print?.bornAt ?? Number.NaN;

    expect(watched.show(0, { playing: false }).prints).toHaveLength(1);
    expect(watched.show(born + REPLAY_PRINT_LIFE - 1 - watched.now, {}).prints).toHaveLength(1);
    expect(watched.show(1, {}).prints).toEqual([]);
  });

  test("a print ages, as the Skin reads it, through its whole look in the time it shows", () => {
    const watched = new Watched();
    const [print] = watched.walk(STEP, 1).prints;

    expect(print && ageOf(print, print.bornAt + REPLAY_PRINT_LIFE)).toBe(PRINT_LIFE);
  });

  test("at the fastest, a few are left at a time, not a print at every frame", () => {
    const watched = new Watched();
    const crossing = pixels(300);

    const { prints } = { prints: watched.walk(crossing, 100).prints };

    expect(prints.length).toBeGreaterThan(2);
    expect(prints.length).toBeLessThanOrEqual(20);
  });

  test("none is left while the marker stands still, nor while it is paused", () => {
    const standing = new Watched();
    expect(standing.walk(0, 5).prints).toEqual([]);

    const paused = new Watched();
    paused.show(16, { playing: false });
    expect(paused.show(16, { east: STEP * 5 }).prints).toEqual([]);
  });

  test("the ones it left go on fading while it is paused, until none shows", () => {
    const watched = new Watched();
    const left = watched.walk(STEP, 2).prints;
    expect(left).toHaveLength(2);

    expect(watched.show(100, { playing: false }).prints).toEqual(left);
    expect(watched.settled).toBe(false);
    watched.show(REPLAY_PRINT_LIFE, {});
    expect(watched.settled).toBe(true);
  });

  test("the very same prints are given while none is left nor gone, for the map not to draw them again", () => {
    const watched = new Watched();
    const { prints } = { prints: watched.walk(STEP, 1).prints };

    expect(watched.show(16, { east: watched.east + 1 }).prints).toBe(prints);
  });

  test("they are cleared by a jump", () => {
    const watched = new Watched([5 * MINUTE]);
    expect(watched.walk(STEP, 3).prints).toHaveLength(3);

    expect(watched.show(16, { at: 6 * MINUTE, east: 500_000 }).prints).toEqual([]);
  });

  test("none is left while the marker fades, and walking goes on from where it appears", () => {
    const watched = new Watched([5 * MINUTE]);
    watched.show(16, { at: 6 * MINUTE, east: 500_000 });

    for (let frame = 0; frame < 4; frame++) {
      expect(watched.show(50, { at: 6 * MINUTE + frame, east: 500_000 + 10 * STEP * (frame + 1) }).prints).toEqual([]);
    }
    watched.show(FADE_OUT_MS + FADE_IN_MS, {});
    expect(watched.walk(STEP, 2).prints).toHaveLength(2);
  });

  test("they are cleared by dragging the bar", () => {
    const watched = new Watched();
    watched.walk(STEP, 3);

    expect(watched.show(16, { held: true, at: 1000, east: 100 }).prints).toEqual([]);
    expect(watched.show(16, { held: true, at: 2000, east: 200 }).prints).toEqual([]);
  });

  test("they are cleared by tapping the bar while it is paused, and by going back while it plays", () => {
    const paused = new Watched();
    paused.walk(STEP, 3);
    paused.show(16, { playing: false });
    expect(paused.shown.prints).toHaveLength(3);
    expect(paused.show(16, { at: 500, east: 0 }).prints).toEqual([]);

    const back = new Watched();
    back.walk(STEP, 3);
    expect(back.show(16, { at: 0, east: 0 }).prints).toEqual([]);
  });

  test("they are kept when it pauses or ends by itself", () => {
    const watched = new Watched();
    const { prints } = { prints: watched.walk(STEP, 3).prints };

    expect(watched.show(16, { playing: false, at: watched.frame.at + 1000 }).prints).toBe(prints);
  });
});

describe("the marker's feet", () => {
  test("step as it walks: the foot that left the last print ahead, side by side, then the other ahead", () => {
    const watched = new Watched();
    // A fifth of a step each frame: after one, two, three and four of them.
    const stances = [1, 2, 3, 4].map(() => watched.show(100, { at: watched.frame.at + 1000, east: watched.east + STEP / 5 }).stance);

    // From rest, with no print left yet, the right foot is the one ahead, as the next print is of the left.
    expect(stances).toEqual(["rightAhead", "standing", "standing", "leftAhead"]);
  });

  test("the foot that left the last print stands ahead right after it", () => {
    const watched = new Watched();

    expect(watched.walk(STEP, 1).stance).toBe("leftAhead");
  });

  test("stand side by side while the marker is paused", () => {
    const watched = new Watched();
    watched.walk(STEP, 1);

    expect(watched.show(100, { playing: false }).stance).toBe("standing");
  });
});

describe("a Replay that goes on to another", () => {
  test("starts afresh: nothing is left of its trail, nor of its fade", () => {
    const first = new Watched([5 * MINUTE]);
    first.walk(STEP, 2);
    first.show(16, { at: 6 * MINUTE, east: 500_000 });

    // Its own frames: told by their list of jumps, which another Period's Replay doesn't share.
    const next = lookAt(first.look, first.now + 16, { ...first.frame, at: 0, jumps: [], marker: { position: eastOf(0), heading: 90 } });

    expect(next.appearance).toMatchObject({ position: eastOf(0), opacity: 1, prints: [] });
    expect(settledLook(next.look)).toBe(true);
  });
});
