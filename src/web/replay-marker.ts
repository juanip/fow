/**
 * What the Replay's marker looks like as it plays, frame after frame: how opaque it is and where it is shown while it
 * fades out and in again where it jumps, the steps of its feet, and the short trail of footprints behind it. Pure logic
 * over a clock in milliseconds and the Replay's own state, which `main.ts` ticks and draws on the map. Like the Current
 * Position's footprints, the prints are decoration only: never stored, never sent.
 */

import { mercatorX, mercatorY, worldSizePx } from "../shared/web-mercator.ts";
import type { Print, Side, Stance } from "./footprints.ts";
import type { LatLon } from "./lat-lon.ts";
import { jumpedBetween } from "./replay.ts";

/** How long the marker takes to fade out where it jumped from, and to fade in where it goes, in milliseconds. */
export const FADE_OUT_MS = 225;
export const FADE_IN_MS = 225;
/** How far apart, in pixels of the map, the marker's footprints are: its step. */
export const STEP_PX = 15;
/** How long a footprint of the Replay shows, in milliseconds: a short trail. */
export const REPLAY_PRINT_LIFE = 1400;
/** The least time between two prints, in milliseconds: a marker that crosses the map in no time leaves a few, not a path. */
const PRINT_GAP_MS = 80;

/** What the Replay says each frame: the moment and whether it plays, its jumps, and the marker with the map's zoom. */
export interface Frame {
  /** The moment of the Replay shown, in replay time (milliseconds). */
  at: number;
  playing: boolean;
  /** Whether the user holds the moment, as while dragging the bar. */
  held: boolean;
  /** When the Replay's marker jumps, in replay time: the very same list all through a Period's Replay. */
  jumps: readonly number[];
  marker: { position: LatLon; heading: number };
  /** The map's zoom level, for measuring steps on the screen wherever the map is. */
  zoom: number;
}

/** What to draw this frame: the marker, as opaque as it is, and the prints behind it. */
export interface Appearance {
  position: LatLon;
  heading: number;
  stance: Stance;
  /** From 0 (out of sight) to 1. */
  opacity: number;
  /** The very same as in the frame before while none is left nor gone. */
  prints: readonly Print[];
}

/** The marker fading out where it was, as opaque as it was when it began, or in where it goes, from nothing. */
type Fade =
  | { phase: "out"; since: number; opacity: number; marker: Frame["marker"] }
  | { phase: "in"; since: number };

/** What the look remembers from one frame to the next. */
export interface MarkerLook {
  /** The list of jumps of the Replay last seen, which tells it from another Replay. */
  readonly replay: readonly number[] | null;
  readonly at: number;
  readonly playing: boolean;
  /** The marker as the Replay last said it was, wherever it was drawn. */
  readonly marker: Frame["marker"] | null;
  readonly fade: Fade | null;
  readonly prints: readonly Print[];
  readonly lastPrintAt: number;
  readonly nextId: number;
  readonly lastSide: Side;
  /** Where the step the marker is on began: where it last left a print, or began to walk. `null` while it doesn't walk. */
  readonly stepFrom: LatLon | null;
}

/** A look that has seen nothing yet. */
export function startLook(): MarkerLook {
  return {
    replay: null,
    at: 0,
    playing: false,
    marker: null,
    fade: null,
    prints: NO_PRINTS,
    lastPrintAt: -Infinity,
    nextId: 1,
    lastSide: "right",
    stepFrom: null,
  };
}

/** How far apart two places are on the screen of the map at this zoom, in pixels, wherever it is looking. */
function pixelsBetween(from: LatLon, to: LatLon, zoom: number): number {
  let dx = mercatorX(to.lon) - mercatorX(from.lon);
  if (dx > 0.5) dx -= 1;
  else if (dx < -0.5) dx += 1;
  const dy = mercatorY(to.lat) - mercatorY(from.lat);
  return Math.hypot(dx, dy) * worldSizePx(zoom);
}

/** No print at all: one list, so that a look with none is told apart from a look that left some by a glance. */
const NO_PRINTS: readonly Print[] = [];

const otherSide = (side: Side): Side => (side === "left" ? "right" : "left");

/**
 * The look at `now`, once the Replay shows this frame, and what to draw.
 *
 * - Where the marker jumps while the Replay plays, it stays where it was and fades out, and then shows where the Replay
 *   has got to, fading in. A jump while it fades out doesn't begin it anew; one while it fades in has it fade out again
 *   from as opaque as it is. Paused, held, or taken to another moment by the user, it shows the Replay's at once.
 * - It leaves a print each step it walks while it plays, alternating feet, at most a few at a time, and its feet step
 *   with them. The trail is cleared by a jump and by the user taking the Replay to another moment; paused, the prints
 *   there are go on fading.
 */
export function lookAt(look: MarkerLook, now: number, frame: Frame): { look: MarkerLook; appearance: Appearance } {
  const { marker, zoom } = frame;
  const continuing = look.replay === frame.jumps && look.marker !== null;
  // On from the frame before by playing, and not by the user taking the Replay somewhere.
  const ticking = continuing && frame.playing && !frame.held && frame.at >= look.at;
  const taken = continuing && (frame.held || frame.at < look.at || (!look.playing && !frame.playing && frame.at !== look.at));

  let { fade, prints, nextId, lastSide, lastPrintAt } = continuing ? look : startLook();
  if (taken) prints = NO_PRINTS;

  // The fade.
  if (!ticking) fade = null;
  else if (jumpedBetween(frame.jumps, look.at, frame.at)) {
    if (fade?.phase !== "out") {
      const opacity = fade?.phase === "in" ? Math.min(1, (now - fade.since) / FADE_IN_MS) : 1;
      fade = { phase: "out", since: now, opacity, marker: look.marker };
    }
    prints = NO_PRINTS;
  }
  let opacity = 1;
  let shown = marker;
  if (fade?.phase === "out") {
    const left = fade.opacity - (now - fade.since) / FADE_OUT_MS;
    if (left > 0) {
      opacity = left;
      shown = fade.marker;
    } else fade = { phase: "in", since: fade.since + fade.opacity * FADE_OUT_MS };
  }
  if (fade?.phase === "in") {
    opacity = (now - fade.since) / FADE_IN_MS;
    if (opacity >= 1) {
      opacity = 1;
      fade = null;
    }
  }

  // The prints that are gone, and the one the marker leaves.
  const living = prints.filter((print) => now - print.bornAt < (print.life ?? REPLAY_PRINT_LIFE));
  if (living.length !== prints.length) prints = living.length === 0 ? NO_PRINTS : living;
  let stepFrom: LatLon | null = null;
  let stance: Stance = "standing";
  if (ticking && fade === null) {
    stepFrom = look.stepFrom ?? look.marker.position;
    let steps = pixelsBetween(stepFrom, marker.position, zoom) / STEP_PX;
    if (steps >= 1 && now - lastPrintAt >= PRINT_GAP_MS) {
      steps = 0;
      lastSide = otherSide(lastSide);
      prints = [
        ...prints,
        { id: nextId++, position: marker.position, heading: marker.heading, side: lastSide, bornAt: now, life: REPLAY_PRINT_LIFE },
      ];
      lastPrintAt = now;
      stepFrom = marker.position;
    }
    // The foot that left the last print stands ahead, the two pass each other side by side, and the other foot stands
    // ahead as it is about to leave the next one.
    if (steps < 0.25 || steps > 0.75) {
      const ahead = steps < 0.25 ? lastSide : otherSide(lastSide);
      stance = ahead === "left" ? "leftAhead" : "rightAhead";
    }
  }

  return {
    look: {
      replay: frame.jumps,
      at: frame.at,
      playing: frame.playing,
      marker,
      fade,
      prints,
      lastPrintAt,
      nextId,
      lastSide,
      stepFrom,
    },
    appearance: { position: shown.position, heading: shown.heading, stance, opacity, prints },
  };
}

/** Whether nothing about the look will change on its own: no fade is on, and no print shows. */
export function settledLook(look: MarkerLook): boolean {
  return look.fade === null && look.prints.length === 0;
}
