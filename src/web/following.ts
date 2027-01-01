import type * as maplibregl from "maplibre-gl";
import type { LatLon } from "./lat-lon.ts";
import { markerAt } from "./map-layers.ts";
import type { Marker } from "./shown-marker.ts";

/**
 * Following, as the page tells it what happened: where the markers are, which one the map shows, and when the page
 * moved the map away by itself.
 */
export interface Following {
  /**
   * The Current Position is known here now; or lost, null, which stops Following it. Learnt while a Period is shown
   * too, without moving the map, so that a tap on the explorer's marker follows it once the Period is left.
   */
  currentPosition(position: LatLon | null): void;
  /** The Replay's marker was drawn here, where the map goes with it at once while it follows it. */
  drewReplayMarker(position: LatLon): void;
  /**
   * The map shows this marker now: the Replay's while a Period is shown, else the explorer's. Showing the other one
   * stops Following.
   */
  shows(marker: Marker): void;
  /** The page moved the map away by itself (a Journal Entry, editing the map, another Period framed): it stops. */
  movedAway(): void;
}

/**
 * The user's own gesture moving the map now: whether it dragged the map, and whether two fingers or more were on the
 * screen at any moment. It may go on, gliding, after the fingers leave the screen.
 */
interface Gesture {
  dragged: boolean;
  pinched: boolean;
}

/**
 * Following: the map keeping the marker it shows at its centre as it moves, the explorer's at the Current Position,
 * or the Replay's while a Period is shown. At most one marker is followed at a time, and only the user starts it, by
 * tapping the marker (or within a fingertip of it, or the ribbon with the Explorer's Name) when `tapsFollow` says a
 * tap does, which it doesn't while a tap chooses a spot. The opening and the compass never start it, and a Period
 * shown or left stops it.
 * A drag stops it; a zoom or a turn keeps it, around the marker, which is centred again once the gesture ends.
 *
 * It never interrupts a move, neither the user's nor a flight of the map: the map is centred, on the latest place the
 * marker was, only once the map is still, after the listeners of the move that ended are done, since the end of a turn
 * may snap the map north. The explorer's marker is centred gliding; the Replay's, which moves at every frame, at once,
 * but for a tap on it and the end of a gesture, which glide. The map keeps its zoom and its bearing.
 *
 * It listens to `map` itself, from now on, and tells `changed` each time Following starts or stops, and for which
 * marker, which the marker shows.
 */
export function startFollowing(options: {
  map: maplibregl.Map;
  tapsFollow: () => boolean;
  changed: (marker: Marker, on: boolean) => void;
}): Following {
  const { map } = options;
  /** The marker the map shows, and whether the map follows it. */
  let shownMarker: Marker = "currentPosition";
  let on = false;
  /** Where each marker was last told to be: null while unknown. */
  const positions: Record<Marker, LatLon | null> = { currentPosition: null, replay: null };
  let gesture: Gesture | null = null;
  /** Where the map is to be centred once it is still, and whether gliding. */
  let centreWhenStill: { position: LatLon; glide: boolean } | null = null;

  /** Starts following the marker shown. */
  function start(): void {
    on = true;
    zoomAroundCentre(true);
    options.changed(shownMarker, true);
  }

  /** Stops following, with no centring left over. */
  function stop(): void {
    if (!on) return;
    on = false;
    centreWhenStill = null;
    zoomAroundCentre(false);
    options.changed(shownMarker, false);
  }

  /** Has the wheel and the pinch zoom the map around its centre, where the marker is, or around the pointer. */
  function zoomAroundCentre(aroundCentre: boolean): void {
    const zoomOptions = aroundCentre ? { around: "center" as const } : undefined;
    // The wheel's handler keeps the options it was first enabled with.
    map.scrollZoom.disable();
    map.scrollZoom.enable(zoomOptions);
    map.touchZoomRotate.enable(zoomOptions);
  }

  /** Whether the map is still: no gesture of the user's goes on, nor a glide or a flight. */
  const still = (): boolean => !gesture && !map.isMoving();

  /** Centres the map on `position`, keeping its zoom and bearing: now if the map is still, else once it is. */
  function centreOn(position: LatLon, glide: boolean): void {
    if (still()) moveTo(position, glide);
    else centreWhenStill = { position, glide };
  }

  /** Moves the map's centre to `position`, gliding or at once. */
  function moveTo({ lat, lon }: LatLon, glide: boolean): void {
    if (glide) map.easeTo({ center: [lon, lat] });
    else map.jumpTo({ center: [lon, lat] });
  }

  /** A tap on the marker shown: starts Following it, if it is somewhere, and glides the map to it. */
  function tapped(): void {
    const position = positions[shownMarker];
    if (!position) return;
    if (!on) start();
    centreOn(position, true);
  }

  /** Centres the map where it waits to be, once it is still: not while a gesture, or a snap to north, goes on. */
  function centreIfStill(): void {
    if (!centreWhenStill || !still()) return;
    const { position, glide } = centreWhenStill;
    centreWhenStill = null;
    moveTo(position, glide);
  }

  // Only the user's own moves come with the event that caused them (a drag, a pinch, a wheel, a zoom button).
  map.on("movestart", (event) => {
    if (event.originalEvent) gesture ??= { dragged: false, pinched: false };
  });
  map.on("move", (event) => {
    const original = event.originalEvent;
    if (gesture && original && "touches" in original && original.touches.length > 1) gesture.pinched = true;
  });
  map.on("dragstart", (event) => {
    if (event.originalEvent && gesture) gesture.dragged = true;
  });
  map.on("moveend", () => {
    const ended = gesture;
    gesture = null;
    // A drag with one finger, or the mouse, moved the map away from the marker. Two fingers pan the map as they pinch
    // or turn it, and may land one after the other: a gesture with two of them on the screen at any moment is a
    // pinch, which keeps Following, as do the wheel and the zoom buttons. The marker is centred again, gliding, once
    // the map is still, never at once: not even when it is still already.
    const position = positions[shownMarker];
    if (ended?.dragged && !ended.pinched) stop();
    else if (ended && on && position) centreWhenStill = { position, glide: true };
    // The map is still only once the move's listeners are done: the end of a turn may snap it north, and the user's
    // gesture may have interrupted a flight.
    queueMicrotask(centreIfStill);
  });
  map.on("click", (event) => {
    if (options.tapsFollow() && markerAt(map, event.point)) tapped();
  });

  return {
    currentPosition(position) {
      positions.currentPosition = position;
      if (shownMarker !== "currentPosition") return;
      if (!position) stop();
      else if (on) centreOn(position, true);
    },
    drewReplayMarker(position) {
      positions.replay = position;
      if (shownMarker === "replay" && on) centreOn(position, false);
    },
    shows(marker) {
      if (marker === shownMarker) return;
      stop();
      shownMarker = marker;
      positions.replay = null;
    },
    movedAway: stop,
  };
}
