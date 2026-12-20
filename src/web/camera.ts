/**
 * Where the map looks, and when it moves on its own: pure logic over an abstract view, which `main.ts` applies to the
 * map. It knows nothing of MapLibre.
 */

import type { LatLon } from "./lat-lon.ts";

/**
 * Where the map looks from: the place at its centre, its zoom level, and its bearing in degrees (0 faces north). Not
 * to be confused with the `View`, the rectangle the map shows.
 */
export interface Camera {
  center: LatLon;
  zoom: number;
  bearing: number;
}

/** A move of the map's camera: animated (a flight), or at once. */
export interface CameraMove {
  to: Camera;
  animate: boolean;
}

/** Close enough to see the streets around the explorer. */
export const NEIGHBOURHOOD_ZOOM = 14;
/** Far enough to see the country around a place. */
export const COUNTRY_ZOOM = 5;

/** The whole world, facing north: what the map shows when it knows nothing better. */
export const WORLD: Camera = { center: { lat: 20, lon: 0 }, zoom: 1.5, bearing: 0 };

/** The camera centred on the Current Position. */
export function cameraOnPosition(position: LatLon): Camera {
  return { center: position, zoom: NEIGHBOURHOOD_ZOOM, bearing: 0 };
}

/** The camera while the Current Position is unknown: on the last Point of the History, or the world when it is empty. */
export function cameraWithoutPosition(lastPoint: LatLon | null): Camera {
  return lastPoint ? { center: lastPoint, zoom: COUNTRY_ZOOM, bearing: 0 } : WORLD;
}

/**
 * How far the map's opening has gone: it shows the world until the History tells where it ends (`waiting`), then the
 * camera without a Current Position (`fallback`), until it reaches the Current Position (`onPosition`), where the map
 * stops moving on its own. Once the user moves the map, it never moves on its own either.
 */
export interface Opening {
  phase: "waiting" | "fallback" | "onPosition";
  userMoved: boolean;
}

/** What happens while the map opens: the History tells its last Point, the Current Position is known, the user moves the map. */
export type OpeningEvent = { lastPoint: LatLon | null } | { position: LatLon } | "userMoved";

/** The map as it opens, on the world. */
export function opening(): Opening {
  return { phase: "waiting", userMoved: false };
}

/** The opening after the event, and the move it asks of the map, if any. */
export function nextOpening(state: Opening, event: OpeningEvent): { state: Opening; move: CameraMove | null } {
  if (event === "userMoved") return { state: { ...state, userMoved: true }, move: null };
  if (state.userMoved || state.phase === "onPosition") return { state, move: null };
  if ("position" in event) {
    // Flying from a place already shown; straight there while the map shows nothing meaningful yet.
    const move = { to: cameraOnPosition(event.position), animate: state.phase === "fallback" };
    return { state: { ...state, phase: "onPosition" }, move };
  }
  // The camera is on the world already when the History is empty.
  const move = event.lastPoint ? { to: cameraWithoutPosition(event.lastPoint), animate: false } : null;
  return { state: { ...state, phase: "fallback" }, move };
}
