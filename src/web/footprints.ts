/**
 * The footprints the explorer leaves behind as they move: one a second, alternating feet, each gone a few seconds
 * later; and how the marker's own feet stand meanwhile. Pure logic over a clock in milliseconds, which `main.ts` ticks
 * and draws on the map. The prints are decoration only: never stored, never sent, never part of the History.
 */

import type { LatLon } from "./lat-lon.ts";

/** How often a print is left while the explorer moves, in milliseconds. */
export const PRINT_EVERY = 1000;
/** How long a print shows, in milliseconds, from when it is left. */
export const PRINT_LIFE = 3000;
/**
 * How long the device's word that it moves holds, in milliseconds: some browsers tell nothing while the device stays
 * put, so after this long without hearing it, the explorer is taken to stand still.
 */
const MOVEMENT_HOLDS = 3000;

export type Side = "left" | "right";

/** One footprint on the map. */
export interface Print {
  /** Its own, among every print of the trail. */
  id: number;
  position: LatLon;
  /** Which way the toes point, in degrees clockwise from north. */
  heading: number;
  side: Side;
  /** When it was left. */
  bornAt: number;
  /** How long it shows, in milliseconds, when it goes sooner than the usual: it ages through its whole life in that. */
  life?: number;
}

/** How the marker's two feet stand: side by side, or one of them a step ahead. */
export type Stance = "standing" | "leftAhead" | "rightAhead";

/** The prints showing, and what the trail needs to know to leave the next one. */
export interface Trail {
  /** The oldest first. */
  readonly prints: readonly Print[];
  /** Until when the explorer is taken to be moving, from the device's last word on it; `null` once still. */
  readonly movingUntil: number | null;
  /** The last print left, which may be gone already. */
  readonly last: Pick<Print, "side" | "bornAt" | "id"> | null;
}

/** Where the explorer stands, and which way they face. */
export interface Explorer {
  position: LatLon;
  heading: number;
}

/** No print yet, and the explorer still. */
export function emptyTrail(): Trail {
  return { prints: [], movingUntil: null, last: null };
}

/** The trail after the device said, at `at`, whether it is moving. */
export function heard(trail: Trail, at: number, moving: boolean): Trail {
  return { ...trail, movingUntil: moving ? at + MOVEMENT_HOLDS : null };
}

/** Whether the explorer is taken to be moving at `now`. */
const isMoving = (trail: Trail, now: number): boolean => trail.movingUntil !== null && now < trail.movingUntil;

/**
 * How old the print is at `now`, in milliseconds, as the Skin reads it: a print that shows for less than the usual
 * time is as old as it would be at the usual pace, so that it still ages through all of its look.
 */
export const ageOf = (print: Print, now: number): number =>
  print.life === undefined ? now - print.bornAt : ((now - print.bornAt) * PRINT_LIFE) / print.life;

/**
 * The trail at `now`, with the explorer where they are (`null` while the Current Position is unknown): the prints gone
 * by now are dropped, and a new one is left where the explorer stands if they are moving and it is time to. Its prints
 * are the very same as before while none is left nor gone, so that they needn't be drawn again.
 */
export function nextTrail(trail: Trail, now: number, explorer: Explorer | null): Trail {
  const living = trail.prints.filter((print) => ageOf(print, now) < PRINT_LIFE);
  let prints = living.length === trail.prints.length ? trail.prints : living;
  let last = trail.last;
  const due = last === null || now - last.bornAt >= PRINT_EVERY;
  if (explorer && isMoving(trail, now) && due) {
    const print: Print = {
      id: (last?.id ?? 0) + 1,
      position: explorer.position,
      heading: explorer.heading,
      side: last ? otherSide(last.side) : "left",
      bornAt: now,
    };
    prints = [...prints, print];
    last = print;
  }
  return prints === trail.prints && last === trail.last ? trail : { ...trail, prints, last };
}

/**
 * How the marker's feet stand at `now`: while the explorer moves, the foot that left the last print stands ahead, the
 * two pass each other side by side, and the foot to leave the next print stands ahead as it is left; still, they stand
 * side by side.
 */
export function stanceOf(trail: Trail, now: number): Stance {
  const { last } = trail;
  if (!isMoving(trail, now) || last === null) return "standing";
  const stride = (now - last.bornAt) / PRINT_EVERY;
  if (stride >= 0.25 && stride < 0.75) return "standing";
  const ahead = stride < 0.25 ? last.side : otherSide(last.side);
  return ahead === "left" ? "leftAhead" : "rightAhead";
}

const otherSide = (side: Side): Side => (side === "left" ? "right" : "left");

/** Whether nothing about the trail will change on its own: no print shows, and the explorer is still. */
export function settled(trail: Trail, now: number): boolean {
  return trail.prints.length === 0 && !isMoving(trail, now);
}
