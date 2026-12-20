import { describe, expect, test } from "vitest";
import {
  COUNTRY_ZOOM,
  NEIGHBOURHOOD_ZOOM,
  nextOpening,
  opening,
  type CameraMove,
  type Opening,
  type OpeningEvent,
} from "../src/web/camera.ts";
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
