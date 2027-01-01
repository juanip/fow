import type * as maplibregl from "maplibre-gl";
import { turnedVisibly } from "./camera.ts";
import { emptyTrail, heard, nextTrail, settled, stanceOf, type Print, type Stance } from "./footprints.ts";
import type { LatLon } from "./lat-lon.ts";
import { ageFootprints, showCurrentPosition, showFootprints } from "./map-layers.ts";
import { lookAt, settledLook, startLook, type MarkerLook } from "./replay-marker.ts";
import type { ReplayState, ReplayTime, ShownPeriod } from "./rediscovering.ts";
import type { ShownMap } from "./shown-map.ts";

/** The markers the map may show, one at a time: the explorer's at the Current Position, or the Replay's. */
export type Marker = "currentPosition" | "replay";

/** The marker and its footprints, told what is shown and the facts about the explorer, as `ShownMap` is. */
export type ShownMarker = Pick<ShownMap, "show" | "currentPosition" | "moving" | "facing" | "explorerNamed" | "following">;

/** No footprints. */
const NO_PRINTS: readonly Print[] = [];

/**
 * Keeps on `map` the one marker of what is shown, with its own footprints: the explorer's at the Current Position, on
 * the Full Map, or the Replay's, while a Period is shown. The Current Position's trail goes on all the while, and its
 * prints are back on the map once the Period is left; going to a Period, changing it or leaving it drops the Replay's
 * footprints and fade at once.
 *
 * It draws at the next frame `time` gives, and animates frame by frame only while something changes by itself: the
 * trail while the explorer moves or a print still shows, and the Replay's marker while it fades or its prints do. Each
 * time it draws the Replay's marker, it tells `drewReplayMarker` where.
 */
export function startShownMarker(options: {
  map: maplibregl.Map;
  time: ReplayTime;
  drewReplayMarker: (position: LatLon) => void;
}): ShownMarker {
  const { map, time } = options;
  /** The Period shown, and the moment of its Replay: null on the Full Map. */
  let period: { shown: ShownPeriod; replay: ReplayState } | null = null;

  let position: LatLon | null = null;
  let heading: number | null = null;
  let name = "";
  const followed: Record<Marker, boolean> = { currentPosition: false, replay: false };

  /**
   * Whether the map has loaded its style, and so can take the marker and the footprints. Not `isStyleLoaded()`, which
   * also waits for every tile in view.
   */
  let styleLoaded = false;
  /** Whether the map holds a marker, and the footprints it holds: the Current Position's, or the Replay's marker's. */
  let markerOnMap = false;
  let printsOnMap: readonly Print[] = NO_PRINTS;
  let drawPending = false;

  // The footprints the explorer leaves as they move, and the steps of the marker's feet.
  let trail = emptyTrail();
  let trailAnimating = false;
  /** The heading and the stance of the feet the explorer's marker was last drawn with. */
  let drawnHeading: number | null = null;
  let drawnStance: Stance = "standing";

  /** What the Replay's marker looked like last. */
  let replayLook: MarkerLook = startLook();

  /** Gives the map these footprints, unless it holds them already, or can't take them yet. */
  function givePrints(prints: readonly Print[]): void {
    if (!styleLoaded || prints === printsOnMap || (prints.length === 0 && printsOnMap.length === 0)) return;
    showFootprints(map, prints);
    printsOnMap = prints;
  }

  /** Draws the marker shown as it is then, at the next frame: once, however often asked. */
  function drawSoon(): void {
    if (drawPending) return;
    drawPending = true;
    time.nextFrame(() => {
      drawPending = false;
      draw();
    });
  }

  /** Draws the marker shown as it is now, if the map can take it: the Replay's, or the explorer's, if known. */
  function draw(): void {
    if (!styleLoaded) return;
    const now = time.now();
    if (period) {
      drawReplayMarker(period.replay, now);
      return;
    }
    drawnHeading = heading;
    drawnStance = stanceOf(trail, now);
    if (!position && !markerOnMap) return;
    showCurrentPosition(
      map,
      position && { position, heading, stance: drawnStance, name, following: followed.currentPosition },
    );
    markerOnMap = position !== null;
  }

  /**
   * Draws the Replay's marker as it looks this frame: faded where it jumps, its feet stepping, with the short trail of
   * footprints behind it. Drawn at the next frames for as long as something about it changes by itself.
   */
  function drawReplayMarker(replay: ReplayState, now: number): void {
    const next = lookAt(replayLook, now, {
      at: replay.at,
      playing: replay.playing,
      held: replay.held,
      jumps: replay.jumps,
      marker: replay.marker,
      zoom: map.getZoom(),
    });
    replayLook = next.look;
    const { position: drawnAt, heading: facing, stance, opacity, prints } = next.appearance;
    givePrints(prints);
    ageFootprints(map, prints, now);
    showCurrentPosition(map, { position: drawnAt, heading: facing, stance, name, following: followed.replay, opacity });
    markerOnMap = true;
    // Where the marker is drawn, which isn't where the Replay says while it fades out.
    options.drewReplayMarker(drawnAt);
    if (!settledLook(replayLook)) drawSoon();
  }

  /** Moves the trail on to this frame: leaves and drops prints, ages them, and steps the marker's feet. */
  function animateTrail(): void {
    const now = time.now();
    trail = nextTrail(trail, now, position && { position, heading: heading ?? 0 });
    // While a Period is shown, the prints on the map are its Replay's marker's, left as they are: the Current Position's
    // come back once it is left.
    if (!period && styleLoaded) {
      givePrints(trail.prints);
      ageFootprints(map, trail.prints, now);
      if (stanceOf(trail, now) !== drawnStance) drawSoon();
    }
    trailAnimating = !settled(trail, now);
    if (trailAnimating) time.nextFrame(animateTrail);
  }

  /** The marker shown: the Replay's while a Period is shown, else the explorer's. */
  const markerShown = (): Marker => (period ? "replay" : "currentPosition");

  /** Draws the explorer's marker anew, if it is the one shown. */
  function explorerChanged(): void {
    if (markerShown() === "currentPosition") drawSoon();
  }

  map.on("load", () => {
    styleLoaded = true;
    if (!period) givePrints(trail.prints);
    drawSoon();
  });

  return {
    show(shown) {
      const next = shown.kind === "period" ? { shown: shown.period, replay: shown.replay } : null;
      if (next?.shown === period?.shown) {
        if (period && next && next.replay !== period.replay) {
          period = next;
          drawSoon();
        }
        return;
      }
      period = next;
      // The last Replay's prints and fade go at once: a Period starts with none, and the Full Map has its own.
      replayLook = startLook();
      givePrints(period ? NO_PRINTS : trail.prints);
      drawSoon();
    },
    currentPosition(next) {
      position = next;
      explorerChanged();
    },
    moving(moving) {
      const now = time.now();
      trail = heard(trail, now, moving);
      if (!trailAnimating && !settled(trail, now)) {
        trailAnimating = true;
        time.nextFrame(animateTrail);
      }
    },
    facing(degrees) {
      heading = degrees;
      if (position && turnedVisibly(drawnHeading, degrees)) explorerChanged();
    },
    explorerNamed(next) {
      if (next === name) return;
      name = next;
      drawSoon();
    },
    following(marker, on) {
      if (followed[marker] === on) return;
      followed[marker] = on;
      if (marker === markerShown()) drawSoon();
    },
  };
}
