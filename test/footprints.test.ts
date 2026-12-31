import { describe, expect, test } from "vitest";
import {
  ageOf,
  emptyTrail,
  heard,
  nextTrail,
  PRINT_LIFE,
  settled,
  stanceOf,
  type Trail,
} from "../src/web/footprints.ts";
import { spot } from "./support/spot.ts";

const here = { lat: spot.lat, lon: spot.lon };
const further = { lat: spot.lat + 0.0001, lon: spot.lon };

/** A trail ticked at each of `ticks`, the device saying each time that it moves, with the explorer `here` facing east. */
function walked(ticks: number[], trail: Trail = emptyTrail()): Trail {
  let walking = trail;
  for (const now of ticks) walking = nextTrail(heard(walking, now, true), now, { position: here, heading: 90 });
  return walking;
}

describe("while the explorer moves", () => {
  test("a print is left where they stand, turned to their heading, at once", () => {
    const trail = walked([0]);

    expect(trail.prints).toMatchObject([{ position: here, heading: 90 }]);
  });

  test("one print is left a second, however often the trail is ticked", () => {
    const trail = walked([0, 16, 500, 999, 1000, 1016, 1500, 2000]);

    expect(trail.prints.map((print) => print.bornAt)).toEqual([0, 1000, 2000]);
  });

  test("the prints alternate feet, the left first", () => {
    const trail = walked([0, 1000, 2000]);

    expect(trail.prints.map((print) => print.side)).toEqual(["left", "right", "left"]);
  });

  test("each print is left where the explorer is when it is left", () => {
    let trail = walked([0]);
    trail = nextTrail(trail, 1000, { position: further, heading: 0 });

    expect(trail.prints.map((print) => [print.position, print.heading])).toEqual([
      [here, 90],
      [further, 0],
    ]);
  });

  test("every print has a name of its own", () => {
    const trail = walked([0, 1000, 2000]);

    expect(new Set(trail.prints.map((print) => print.id)).size).toBe(3);
  });
});

describe("a print", () => {
  test(`is gone ${String(PRINT_LIFE)} ms after it was left`, () => {
    let trail = walked([0]);
    trail = heard(trail, 0, false);

    expect(nextTrail(trail, PRINT_LIFE - 1, { position: here, heading: 90 }).prints).toHaveLength(1);
    expect(nextTrail(trail, PRINT_LIFE, { position: here, heading: 90 }).prints).toEqual([]);
  });

  test("is as old as the time since it was left", () => {
    const [print] = walked([500]).prints;

    expect(print && ageOf(print, 1700)).toBe(1200);
  });

  // The Replay's marker leaves prints that go sooner, which the Skin's paints read as ageing through their whole life.
  test("left to go sooner ages through the whole of a print's life in the time it is given", () => {
    const [print] = walked([500]).prints;
    const sooner = print && { ...print, life: PRINT_LIFE / 2 };

    expect(sooner && ageOf(sooner, 500 + 750)).toBe(1500);
    expect(sooner && ageOf(sooner, 500 + 1500)).toBe(PRINT_LIFE);
  });

  test("while moving, no more than three show at once", () => {
    const trail = walked([0, 1000, 2000, 3000, 4000]);

    expect(trail.prints.map((print) => print.bornAt)).toEqual([2000, 3000, 4000]);
  });
});

describe("standing still", () => {
  test("leaves no print", () => {
    let trail = heard(emptyTrail(), 0, false);
    trail = nextTrail(trail, 0, { position: here, heading: 90 });
    trail = nextTrail(trail, 1000, { position: here, heading: 90 });

    expect(trail.prints).toEqual([]);
  });

  test("once the device says so, no more prints are left", () => {
    let trail = walked([0]);
    trail = heard(trail, 500, false);
    trail = nextTrail(trail, 1000, { position: here, heading: 90 });

    expect(trail.prints.map((print) => print.bornAt)).toEqual([0]);
  });

  // The device tells nothing while it stays put, on some browsers: its last word that it moved goes stale.
  test("is assumed once the device hasn't said it moves for a few seconds", () => {
    let trail = heard(emptyTrail(), 0, true);
    for (const now of [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000]) {
      trail = nextTrail(trail, now, { position: here, heading: 90 });
    }

    expect(trail.prints).toEqual([]);
    expect(stanceOf(trail, 7000)).toBe("standing");
  });

  test("without a Current Position, no print is left", () => {
    let trail = heard(emptyTrail(), 0, true);
    trail = nextTrail(trail, 0, null);

    expect(trail.prints).toEqual([]);
  });
});

describe("the marker's feet", () => {
  test("stand side by side while the explorer stands still", () => {
    expect(stanceOf(emptyTrail(), 0)).toBe("standing");
  });

  test("put forward the foot that left the last print, pass each other, then put forward the one to leave the next", () => {
    const trail = walked([0, 1000]);

    expect(stanceOf(trail, 1000)).toBe("rightAhead");
    expect(stanceOf(trail, 1249)).toBe("rightAhead");
    expect(stanceOf(trail, 1250)).toBe("standing");
    expect(stanceOf(trail, 1749)).toBe("standing");
    expect(stanceOf(trail, 1750)).toBe("leftAhead");
    expect(stanceOf(walked([0]), 0)).toBe("leftAhead");
  });

  test("stand side by side again once the explorer stops", () => {
    const trail = heard(walked([0]), 100, false);

    expect(stanceOf(trail, 200)).toBe("standing");
  });
});

describe("the trail", () => {
  test("is settled with no print showing and the explorer still: nothing about it will change on its own", () => {
    expect(settled(emptyTrail(), 0)).toBe(true);
    expect(settled(heard(emptyTrail(), 0, true), 0)).toBe(false);

    const stopped = heard(walked([0]), 0, false);
    expect(settled(stopped, 0)).toBe(false);
    expect(settled(nextTrail(stopped, PRINT_LIFE, null), PRINT_LIFE)).toBe(true);
  });

  test("keeps its prints as they were while none is left nor gone, so that they needn't be drawn again", () => {
    const trail = walked([0]);

    expect(nextTrail(trail, 500, { position: further, heading: 0 }).prints).toBe(trail.prints);
  });
});
