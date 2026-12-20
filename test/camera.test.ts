import { describe, expect, test } from "vitest";
import {
  compassMove,
  COUNTRY_ZOOM,
  NEIGHBOURHOOD_ZOOM,
  nextFollowing,
  nextHeading,
  nextOpening,
  notFollowing,
  opening,
  turnedVisibly,
  unknownHeading,
  WORLD,
  type CameraMove,
  type Following,
  type FollowingEvent,
  type HeadingReading,
  type Opening,
  type OpeningEvent,
} from "../src/web/camera.ts";
import type { LatLon } from "../src/web/lat-lon.ts";
import { spot } from "./support/spot.ts";

const here = { lat: spot.lat, lon: spot.lon };
const elsewhere = { lat: -31.4201, lon: -64.1888 };
const later = { lat: -34.6, lon: -58.38 };

/** The moves the map is asked for as the events happen, one per event (none when it stays put), from the opening. */
function movesAfter(...events: OpeningEvent[]): (CameraMove | null)[] {
  let state: Opening = opening();
  return events.map((event) => {
    const next = nextOpening(state, event);
    state = next.state;
    return next.move;
  });
}

describe("where the map opens", () => {
  test("with a Current Position, it is centred there at neighbourhood zoom, facing north", () => {
    expect(movesAfter({ position: here })).toEqual([
      { to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 }, animate: false },
    ]);
  });

  test("a Current Position known before the History answers leaves the last Point aside", () => {
    expect(movesAfter({ position: here }, { lastPoint: elsewhere })).toEqual([
      { to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 }, animate: false },
      null,
    ]);
  });

  test("without a Current Position yet, it shows the last Point of the History at country zoom, facing north", () => {
    expect(movesAfter({ lastPoint: elsewhere })).toEqual([
      { to: { center: elsewhere, zoom: COUNTRY_ZOOM, bearing: 0 }, animate: false },
    ]);
  });

  test("with an empty History and no Current Position, it stays on the whole world", () => {
    expect(movesAfter({ lastPoint: null })).toEqual([null]);
  });
});

describe("a Current Position arriving after the map opened", () => {
  test("flies the map there from the last Point", () => {
    expect(movesAfter({ lastPoint: elsewhere }, { position: here })).toEqual([
      { to: { center: elsewhere, zoom: COUNTRY_ZOOM, bearing: 0 }, animate: false },
      { to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 }, animate: true },
    ]);
  });

  test("flies the map there from the whole world, with an empty History", () => {
    expect(movesAfter({ lastPoint: null }, { position: here })).toEqual([
      null,
      { to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 }, animate: true },
    ]);
  });

  test("leaves the map where the user moved it", () => {
    expect(movesAfter({ lastPoint: elsewhere }, "userMoved", { position: here })).toEqual([
      { to: { center: elsewhere, zoom: COUNTRY_ZOOM, bearing: 0 }, animate: false },
      null,
      null,
    ]);
  });

  test("leaves the map where the user moved it before the History answered, too", () => {
    expect(movesAfter("userMoved", { lastPoint: elsewhere }, { position: here })).toEqual([null, null, null]);
  });
});

describe("after the map is on the Current Position", () => {
  test("a new Current Position doesn't pan the map", () => {
    expect(movesAfter({ lastPoint: elsewhere }, { position: here }, { position: later })).toEqual([
      { to: { center: elsewhere, zoom: COUNTRY_ZOOM, bearing: 0 }, animate: false },
      { to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 }, animate: true },
      null,
    ]);
  });

  test("the History answering late doesn't move it either", () => {
    expect(movesAfter({ position: here }, { position: later }, { lastPoint: elsewhere })).toEqual([
      { to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 }, animate: false },
      null,
      null,
    ]);
  });
});

describe("tapping the compass", () => {
  test("with a Current Position, flies the map there at neighbourhood zoom, facing north", () => {
    expect(compassMove({ position: here, lastPoint: elsewhere })).toEqual({
      to: { center: here, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 },
      animate: true,
    });
  });

  test("without a Current Position, flies the map to the last Point of the History at country zoom, facing north", () => {
    expect(compassMove({ position: null, lastPoint: elsewhere })).toEqual({
      to: { center: elsewhere, zoom: COUNTRY_ZOOM, bearing: 0 },
      animate: true,
    });
  });

  test("without a Current Position nor a History, flies the map to the whole world, facing north", () => {
    expect(compassMove({ position: null, lastPoint: null })).toEqual({ to: WORLD, animate: true });
  });
});

/**
 * Whether the map follows the explorer after each event, from the opening, and where each event asks the map to be
 * centred (null when it stays put).
 */
function followingAfter(...events: FollowingEvent[]): { following: boolean; centres: (LatLon | null)[] } {
  let state: Following = notFollowing();
  const centres = events.map((event) => {
    const next = nextFollowing(state, event);
    state = next.state;
    return next.centre;
  });
  return { following: state.on, centres };
}

describe("following the explorer", () => {
  test("is off as the map opens, even once the Current Position is known", () => {
    expect(followingAfter()).toEqual({ following: false, centres: [] });
    expect(followingAfter({ position: here }, { position: later })).toEqual({ following: false, centres: [null, null] });
  });

  test("starts with a tap on the marker, centring the map on the Current Position", () => {
    expect(followingAfter({ position: here }, "markerTapped")).toEqual({ following: true, centres: [null, here] });
  });

  test("keeps the map centred on the Current Position as it moves", () => {
    expect(followingAfter({ position: here }, "markerTapped", { position: later })).toEqual({
      following: true,
      centres: [null, here, later],
    });
  });

  test("stops once the user moves the map away, which then stays where they left it", () => {
    expect(followingAfter({ position: here }, "markerTapped", "movedAway", { position: later })).toEqual({
      following: false,
      centres: [null, here, null, null],
    });
  });

  test("goes on through a zoom or a turn of the map, centring it on the Current Position again", () => {
    expect(followingAfter({ position: here }, "markerTapped", "zoomed", "rotated", { position: later })).toEqual({
      following: true,
      centres: [null, here, here, here, later],
    });
  });

  test("doesn't start with a zoom or a turn of the map", () => {
    expect(followingAfter({ position: here }, "zoomed", "rotated")).toEqual({
      following: false,
      centres: [null, null, null],
    });
  });

  test("starts again with another tap on the marker, after the user moved the map away", () => {
    expect(followingAfter({ position: here }, "markerTapped", "movedAway", "markerTapped")).toEqual({
      following: true,
      centres: [null, here, null, here],
    });
  });

  test("stops once the Current Position is lost, with nothing to follow", () => {
    expect(followingAfter({ position: here }, "markerTapped", "lost", { position: later })).toEqual({
      following: false,
      centres: [null, here, null, null],
    });
  });

  test("doesn't start without a Current Position", () => {
    expect(followingAfter("markerTapped")).toEqual({ following: false, centres: [null] });
  });
});

/** Which way the explorer faces after the readings arrive, from a Heading never known. */
function headingAfter(...readings: HeadingReading[]): number | null {
  return readings.reduce(nextHeading, unknownHeading()).degrees;
}

describe("which way the explorer faces", () => {
  test("is unknown until something tells it", () => {
    expect(headingAfter()).toBeNull();
  });

  test("is the device's compass, when it has one", () => {
    expect(headingAfter({ compass: 80 })).toBe(80);
  });

  test("follows the compass as the explorer turns", () => {
    expect(headingAfter({ compass: 80 }, { compass: 95 })).toBe(95);
  });

  test("is the compass, not the direction of movement, while the device has a compass", () => {
    expect(headingAfter({ compass: 80 }, { movement: 200 })).toBe(80);
    expect(headingAfter({ movement: 200 }, { compass: 80 }, { movement: 210 })).toBe(80);
  });

  test("without a compass, is the direction the explorer is moving in", () => {
    expect(headingAfter({ movement: 200 }, { movement: 210 })).toBe(210);
  });

  test("standing still, is the last one known", () => {
    expect(headingAfter({ movement: 200 }, "still")).toBe(200);
    expect(headingAfter({ compass: 80 }, "still")).toBe(80);
  });

  test("standing still before ever moving, stays unknown", () => {
    expect(headingAfter("still")).toBeNull();
  });
});

// The compass tells many times a second, a little each time: the marker turns only when the turn would show.
describe("whether the explorer turned enough to turn the marker", () => {
  test("a turn of a degree or so doesn't show", () => {
    expect(turnedVisibly(80, 81)).toBe(false);
  });

  test("a turn of a few degrees shows", () => {
    expect(turnedVisibly(80, 84)).toBe(true);
    expect(turnedVisibly(84, 80)).toBe(true);
  });

  test("a small turn across north doesn't show either", () => {
    expect(turnedVisibly(359, 0.5)).toBe(false);
    expect(turnedVisibly(0.5, 359)).toBe(false);
  });

  test("a heading first known, or lost, shows", () => {
    expect(turnedVisibly(null, 0)).toBe(true);
    expect(turnedVisibly(0, null)).toBe(true);
    expect(turnedVisibly(null, null)).toBe(false);
  });
});
