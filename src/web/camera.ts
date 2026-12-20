/**
 * Where the map looks, and when it moves on its own; and which way the explorer faces, which the map shows. Pure logic
 * over an abstract view, which `main.ts` applies to the map: it knows nothing of MapLibre nor of the device.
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

/** What the map knows of where the explorer is: the Current Position, and the last Point of the History. */
export interface Whereabouts {
  position: LatLon | null;
  lastPoint: LatLon | null;
}

/**
 * The flight a tap on the compass asks for: to the Current Position, facing north; while it is unknown, north over the
 * place the map opens on. It never starts following the explorer.
 */
export function compassMove({ position, lastPoint }: Whereabouts): CameraMove {
  return { to: position ? cameraOnPosition(position) : cameraWithoutPosition(lastPoint), animate: true };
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

/**
 * Whether the map follows the explorer, keeping the Current Position at its centre as it moves, and the Current
 * Position it follows, as last known. The map never starts following on its own: only a tap on the explorer's marker
 * starts it, and the user moving the map away from them stops it.
 */
export interface Following {
  on: boolean;
  position: LatLon | null;
}

/**
 * What happens to the following: the Current Position is known, or has changed, or is lost; the user taps the
 * explorer's marker, moves the map away from them (a drag, a tap on a Journal Entry), or zooms or turns it with a
 * gesture (once the gesture ends).
 */
export type FollowingEvent = { position: LatLon } | "lost" | "markerTapped" | "movedAway" | "zoomed" | "rotated";

/** The map as it opens: not following, which neither the opening nor the compass change. */
export function notFollowing(): Following {
  return { on: false, position: null };
}

/**
 * The following after the event, and where it asks the map to be centred, if anywhere, keeping its zoom and bearing:
 * on the Current Position while the map follows it, after each change of either.
 */
export function nextFollowing(state: Following, event: FollowingEvent): { state: Following; centre: LatLon | null } {
  if (event === "lost") return { state: notFollowing(), centre: null };
  if (event === "movedAway") return { state: { ...state, on: false }, centre: null };
  if (typeof event === "object") {
    return { state: { ...state, position: event.position }, centre: state.on ? event.position : null };
  }
  // A tap on the marker, a zoom or a turn: each centres the map on the Current Position, if it follows it.
  const on = state.position !== null && (state.on || event === "markerTapped");
  return { state: { ...state, on }, centre: on ? state.position : null };
}

/**
 * Which way the explorer faces, in degrees clockwise from north (`null` until something tells it), and whether the
 * device's compass told it.
 */
export interface Heading {
  degrees: number | null;
  fromCompass: boolean;
}

/**
 * What tells which way the explorer faces: the device's compass, the direction the device is moving in as its GPS
 * reports it, or the device standing still (or not telling which way it moves), which tells nothing new.
 */
export type HeadingReading = { compass: number } | { movement: number } | "still";

/** Which way the explorer faces before anything told it. */
export function unknownHeading(): Heading {
  return { degrees: null, fromCompass: false };
}

/**
 * Which way the explorer faces after the reading: the compass, once the device has shown it has one, for as long as
 * the app is open; else the direction of movement; standing still, the last one known.
 */
export function nextHeading(heading: Heading, reading: HeadingReading): Heading {
  if (reading === "still") return heading;
  if ("compass" in reading) return { degrees: reading.compass, fromCompass: true };
  return heading.fromCompass ? heading : { degrees: reading.movement, fromCompass: false };
}

/** The smallest turn of the explorer, in degrees, that the marker shows. */
const VISIBLE_TURN = 2;

/** Whether the explorer turned enough, from the heading the marker shows, for the marker to show the turn. */
export function turnedVisibly(shown: number | null, now: number | null): boolean {
  if (shown === null || now === null) return shown !== now;
  const turn = normalized(now - shown);
  return Math.min(turn, 360 - turn) >= VISIBLE_TURN;
}

/** A direction in degrees, from 0 up to 360. */
export const normalized = (degrees: number): number => ((degrees % 360) + 360) % 360;
