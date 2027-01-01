import { describe, expect, test } from "vitest";
import { startFollowing } from "../src/web/following.ts";
import type { LatLon } from "../src/web/lat-lon.ts";
import type { Marker } from "../src/web/shown-marker.ts";
import { recordingMap } from "./support/recording-map.ts";

/** Synthetic places, near the equator. */
const HERE: LatLon = { lat: 0.001, lon: 0.002 };
const LATER: LatLon = { lat: 0.003, lon: 0.004 };
const LATEST: LatLon = { lat: 0.005, lon: 0.006 };

/** Where the marker is drawn on the screen, as the map's layers draw it. */
const MARKER = { x: 200, y: 300 };

/** The centre a move of the map asks for, as MapLibre takes it. */
const centre = ({ lat, lon }: LatLon): [number, number] => [lon, lat];

/** Lets the listeners queued after a move's end run, as MapLibre's own do before the map is still. */
const afterListeners = () => Promise.resolve();

/**
 * The user's original events, as the browser gives them to MapLibre: a touch with these many fingers on the screen,
 * the fingers lifting, the mouse, the wheel, a zoom button.
 */
const touch = (fingers: number) => ({ type: "touchmove", touches: Array.from({ length: fingers }, () => ({})) });
const LIFTED = { type: "touchend", touches: [] };
const MOUSE = { type: "mousemove" };
const WHEEL = { type: "wheel" };
const BUTTON = { type: "click" };

/**
 * Following on a recording map that loaded its style, with the explorer's marker drawn at `MARKER`, and what it told
 * the page: each time Following started or stopped, and for which marker. Taps on a marker follow it unless the test
 * says they don't.
 */
function started() {
  const map = recordingMap();
  map.styleLoaded = true;
  map.drawn = [{ layer: "current-position", ...MARKER }];
  const told: { marker: Marker; on: boolean }[] = [];
  let tapsFollow = true;
  const following = startFollowing({
    map: map.map,
    tapsFollow: () => tapsFollow,
    changed(marker, on) {
      told.push({ marker, on });
    },
  });
  return {
    map,
    following,
    told,
    /** Whether a tap on a marker follows it now. */
    tapsFollow(follows: boolean) {
      tapsFollow = follows;
    },
    /** Forgets what Following told and asked of the map so far. */
    forget() {
      told.length = 0;
      map.cameraMoves.length = 0;
    },
    /** A tap at this point of the screen, with a finger or the mouse. */
    tap(point = MARKER) {
      map.fire("click", { point, originalEvent: { type: "click" } });
    },
    /** The map starts moving with the user's gesture, as MapLibre tells it: `movestart`, then the gesture's own starts. */
    begin(original: object, ...starts: ("drag" | "zoom" | "rotate")[]) {
      map.moving = true;
      map.fire("movestart", { originalEvent: original });
      for (const start of starts) map.fire(`${start}start`, { originalEvent: original });
    },
    /** The map moves on with the gesture, and its starts that came later. */
    move(original: object, ...starts: ("drag" | "zoom" | "rotate")[]) {
      for (const start of starts) map.fire(`${start}start`, { originalEvent: original });
      map.fire("move", { originalEvent: original });
    },
    /** The map is still: the move ends, with the user's event if they moved it. */
    end(original?: object) {
      map.moving = false;
      map.fire("moveend", { originalEvent: original });
    },
  };
}

/** Following the explorer, the map glided to them: what it was told and asked so far is forgotten. */
function followingTheExplorer(at = HERE) {
  const page = started();
  page.following.currentPosition(at);
  page.tap();
  page.forget();
  return page;
}

describe("starting and stopping Following", () => {
  test("a tap on the explorer's marker starts Following and glides the map to the Current Position", () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.tap();
    expect(page.told).toEqual([{ marker: "currentPosition", on: true }]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("the map glides to each new Current Position while it follows the explorer", () => {
    const page = followingTheExplorer();
    page.following.currentPosition(LATER);
    page.following.currentPosition(LATEST);
    expect(page.map.cameraMoves).toEqual([
      { kind: "ease", center: centre(LATER) },
      { kind: "ease", center: centre(LATEST) },
    ]);
  });

  test("the map moves on its own neither before a tap, nor when the Current Position is first known", () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.following.currentPosition(LATER);
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("a tap within a fingertip of the marker, or on the ribbon with the Explorer's Name, counts as a tap on it", () => {
    const near = started();
    near.following.currentPosition(HERE);
    near.tap({ x: MARKER.x + 10, y: MARKER.y - 10 });
    expect(near.told).toEqual([{ marker: "currentPosition", on: true }]);

    const ribbon = started();
    ribbon.map.drawn = [{ layer: "explorer-name", x: 100, y: 100 }];
    ribbon.following.currentPosition(HERE);
    ribbon.tap({ x: 100, y: 100 });
    expect(ribbon.told).toEqual([{ marker: "currentPosition", on: true }]);
  });

  test("a tap away from the marker doesn't start Following", () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.tap({ x: MARKER.x + 40, y: MARKER.y });
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("a tap on the marker before the Current Position is known does nothing", () => {
    const page = started();
    page.tap();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("dragging the map with one finger stops Following, and leaves the map where the user put it", async () => {
    const page = followingTheExplorer();
    page.begin(touch(1), "drag");
    page.move(touch(1));
    page.move(touch(1));
    page.end(touch(1));
    await afterListeners();
    page.following.currentPosition(LATER);
    expect(page.told).toEqual([{ marker: "currentPosition", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("dragging the map with the mouse stops Following", async () => {
    const page = followingTheExplorer();
    page.begin(MOUSE, "drag");
    page.move(MOUSE);
    page.end(MOUSE);
    await afterListeners();
    page.following.currentPosition(LATER);
    expect(page.told).toEqual([{ marker: "currentPosition", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("the page moving the map away by itself stops Following", () => {
    const page = followingTheExplorer();
    page.following.movedAway();
    page.following.currentPosition(LATER);
    expect(page.told).toEqual([{ marker: "currentPosition", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("another tap on the marker, after moving the map away, starts Following again", () => {
    const page = followingTheExplorer();
    page.following.movedAway();
    page.tap();
    page.following.currentPosition(LATER);
    expect(page.told).toEqual([
      { marker: "currentPosition", on: false },
      { marker: "currentPosition", on: true },
    ]);
    expect(page.map.cameraMoves).toEqual([
      { kind: "ease", center: centre(HERE) },
      { kind: "ease", center: centre(LATER) },
    ]);
  });

  test("losing the Current Position stops Following, which doesn't start again as it comes back", () => {
    const page = followingTheExplorer();
    page.following.currentPosition(null);
    page.following.currentPosition(LATER);
    expect(page.told).toEqual([{ marker: "currentPosition", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("a tap on the marker does nothing while taps don't follow it, as while editing the map", () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.tapsFollow(false);
    page.tap();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("the moves of the map that aren't the user's, as the opening's and the compass's, don't start Following", async () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.map.moving = true;
    page.map.fire("movestart");
    page.map.fire("move");
    page.end();
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });
});

describe("the gestures that keep Following", () => {
  test("zooming with the wheel keeps Following, around the map's centre, and centres the explorer once it ends", async () => {
    const page = started();
    expect([page.map.wheelZoomsAround, page.map.pinchZoomsAround]).toEqual(["pointer", "pointer"]);
    page.following.currentPosition(HERE);
    page.tap();
    expect([page.map.wheelZoomsAround, page.map.pinchZoomsAround]).toEqual(["center", "center"]);
    page.forget();
    page.begin(WHEEL, "zoom");
    page.move(WHEEL);
    page.end(WHEEL);
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("the zoom buttons keep Following", async () => {
    const page = followingTheExplorer();
    page.begin(BUTTON, "zoom");
    page.move(BUTTON);
    page.end(BUTTON);
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("a pinch whose fingers land together keeps Following, though it pans the map as MapLibre's pinches do", async () => {
    const page = followingTheExplorer();
    page.begin(touch(2), "drag", "zoom");
    page.move(touch(2));
    page.end(touch(2));
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("a pinch whose fingers land one after the other, starting as a drag, keeps Following", async () => {
    const page = followingTheExplorer();
    page.begin(touch(1), "drag");
    page.move(touch(1));
    page.move(touch(2), "zoom");
    page.move(touch(2));
    page.end(touch(1));
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("a pinch that pans the map a little keeps Following", async () => {
    const page = followingTheExplorer();
    page.begin(touch(2), "drag", "zoom");
    page.move(touch(2));
    page.move(touch(2));
    page.end(touch(2));
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("turning the map keeps Following, and centres the explorer again once the map is still, after a snap to north", async () => {
    const page = followingTheExplorer();
    // The end of a turn close to north snaps the map there, as MapLibre does right after the turn's end.
    page.map.map.once("moveend", () => {
      page.map.moving = true;
      page.map.fire("movestart");
    });
    page.begin(touch(2), "drag", "rotate");
    page.move(touch(2));
    page.end(touch(2));
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([]);
    page.end();
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
  });

  test("a zoom or a turn doesn't start Following", async () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.begin(WHEEL, "zoom");
    page.end(WHEEL);
    page.begin(touch(2), "rotate");
    page.move(touch(2));
    page.end(touch(2));
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("once Following stops, the wheel and the pinch zoom around the pointer again", () => {
    const page = followingTheExplorer();
    page.following.movedAway();
    expect([page.map.wheelZoomsAround, page.map.pinchZoomsAround]).toEqual(["pointer", "pointer"]);
  });
});

describe("moving the map while it follows", () => {
  test("a Current Position arriving mid-gesture waits until the gesture ends, and only the latest counts", async () => {
    const page = followingTheExplorer();
    page.begin(touch(2), "zoom");
    page.move(touch(2));
    page.following.currentPosition(LATER);
    page.following.currentPosition(LATEST);
    expect(page.map.cameraMoves).toEqual([]);
    page.end(touch(2));
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATEST) }]);
  });

  test("a gesture that glides on after the fingers lift ends before the map is centred again", async () => {
    const page = followingTheExplorer();
    page.begin(touch(2), "zoom");
    page.move(touch(2));
    // The fingers lift: MapLibre glides on, as a move of its own, and tells the move's end once the map is still.
    page.map.fire("movestart", { originalEvent: LIFTED });
    page.move(LIFTED);
    page.following.currentPosition(LATER);
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([]);
    page.end(LIFTED);
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATER) }]);
  });

  test("a Current Position arriving while Following's own glide goes on waits until the map is still", async () => {
    const page = started();
    page.following.currentPosition(HERE);
    page.tap();
    // The tap's glide, which moves the map without the user.
    page.map.moving = true;
    page.map.fire("movestart");
    page.following.currentPosition(LATER);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(HERE) }]);
    page.end();
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([
      { kind: "ease", center: centre(HERE) },
      { kind: "ease", center: centre(LATER) },
    ]);
  });

  test("a Current Position arriving during a flight of the map waits until it lands", async () => {
    const page = followingTheExplorer();
    page.map.moving = true;
    page.map.fire("movestart");
    page.following.currentPosition(LATER);
    expect(page.map.cameraMoves).toEqual([]);
    page.end();
    await afterListeners();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATER) }]);
  });

  test("a gesture that interrupts a flight is never interrupted: the map is centred once the gesture ends", async () => {
    const page = followingTheExplorer();
    page.map.moving = true;
    page.map.fire("movestart");
    page.following.currentPosition(LATER);
    // The user's pinch stops the flight, which ends, and moves the map on at once.
    page.map.moving = false;
    page.map.fire("moveend");
    page.begin(touch(2), "zoom");
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([]);
    page.move(touch(2));
    page.end(touch(2));
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATER) }]);
  });

  test("stopping Following mid-gesture leaves no centring over to move the map afterwards", async () => {
    const page = followingTheExplorer();
    page.begin(touch(2), "zoom");
    page.following.currentPosition(LATER);
    page.following.movedAway();
    page.move(touch(2));
    page.end(touch(2));
    await afterListeners();
    expect(page.told).toEqual([{ marker: "currentPosition", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("a Current Position arriving mid-drag waits, and the drag stops Following with no centring left over", async () => {
    const page = followingTheExplorer();
    page.begin(touch(1), "drag");
    page.following.currentPosition(LATER);
    page.move(touch(1));
    page.end(touch(1));
    await afterListeners();
    expect(page.told).toEqual([{ marker: "currentPosition", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });
});

describe("following the Replay's marker", () => {
  /** A Period shown, with the Replay's marker drawn at `HERE`, where a tap finds it, and the Current Position known. */
  function periodShown() {
    const page = started();
    page.following.currentPosition(LATEST);
    page.following.shows("replay");
    page.following.drewReplayMarker(HERE);
    return page;
  }

  test("a tap on the Replay's marker follows it: the tap glides the map, and the map goes with each frame at once", () => {
    const page = periodShown();
    page.tap();
    page.following.drewReplayMarker(LATER);
    expect(page.told).toEqual([{ marker: "replay", on: true }]);
    expect(page.map.cameraMoves).toEqual([
      { kind: "ease", center: centre(HERE) },
      { kind: "jump", center: centre(LATER) },
    ]);
  });

  test("the Replay's marker waits for a gesture by the same rules, is centred gliding once it ends, and at once after", async () => {
    const page = periodShown();
    page.tap();
    page.forget();
    page.begin(touch(2), "zoom");
    page.following.drewReplayMarker(LATER);
    page.move(touch(2));
    page.following.drewReplayMarker(LATEST);
    page.end(touch(2));
    await afterListeners();
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATEST) }]);
    page.following.drewReplayMarker(HERE);
    expect(page.map.cameraMoves.at(-1)).toEqual({ kind: "jump", center: centre(HERE) });
  });

  test("a drag stops following the Replay's marker", async () => {
    const page = periodShown();
    page.tap();
    page.forget();
    page.begin(touch(1), "drag");
    page.move(touch(1));
    page.end(touch(1));
    await afterListeners();
    page.following.drewReplayMarker(LATER);
    expect(page.told).toEqual([{ marker: "replay", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("the Current Position never moves the map while a Period is shown, and its loss doesn't stop following the Replay", () => {
    const page = periodShown();
    page.tap();
    page.forget();
    page.following.currentPosition(LATER);
    page.following.currentPosition(null);
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("showing a Period stops following the explorer, and following the Replay's marker never starts following them", () => {
    const page = followingTheExplorer();
    page.following.shows("replay");
    page.following.drewReplayMarker(LATER);
    page.tap();
    page.following.currentPosition(LATEST);
    expect(page.told).toEqual([
      { marker: "currentPosition", on: false },
      { marker: "replay", on: true },
    ]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATER) }]);
  });

  test("leaving the Period stops following the Replay's marker, and the map doesn't follow the explorer until tapped", () => {
    const page = periodShown();
    page.tap();
    page.forget();
    page.following.shows("currentPosition");
    page.following.drewReplayMarker(LATER);
    page.following.currentPosition(HERE);
    expect(page.told).toEqual([{ marker: "replay", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("the Current Position is known at once on leaving a Period, so that a tap on the explorer's marker follows it", () => {
    const page = periodShown();
    page.following.shows("currentPosition");
    page.tap();
    expect(page.told).toEqual([{ marker: "currentPosition", on: true }]);
    expect(page.map.cameraMoves).toEqual([{ kind: "ease", center: centre(LATEST) }]);
  });

  test("a tap on the Replay's marker of another Period, before it is drawn, doesn't follow where the last one was", () => {
    const page = periodShown();
    page.following.shows("currentPosition");
    page.following.shows("replay");
    page.tap();
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("another Period shown, as the page moves the map away to frame it, stops following the Replay's marker", () => {
    const page = periodShown();
    page.tap();
    page.forget();
    page.following.movedAway();
    page.following.drewReplayMarker(LATER);
    expect(page.told).toEqual([{ marker: "replay", on: false }]);
    expect(page.map.cameraMoves).toEqual([]);
  });

  test("the same marker shown again, as a Period drawn again with other Settings, goes on following it", () => {
    const page = periodShown();
    page.tap();
    page.forget();
    page.following.shows("replay");
    page.following.drewReplayMarker(LATER);
    expect(page.told).toEqual([]);
    expect(page.map.cameraMoves).toEqual([{ kind: "jump", center: centre(LATER) }]);
  });
});
