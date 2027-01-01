import type * as maplibregl from "maplibre-gl";
import type { IgnoringPreview } from "../shared/ignoring-preview.ts";
import type { PeriodPlace } from "../shared/period.ts";
import { MAX_LATITUDE, mercatorX, mercatorY } from "../shared/web-mercator.ts";
import type { FogQueryResult } from "./fog.ts";
import type { Language } from "./i18n/locale.ts";
import { zonesAsLeft } from "./ignoring-preview.ts";
import type { KnownPlaces } from "./known-places.ts";
import type { LatLon } from "./lat-lon.ts";
import {
  dressMap,
  provideImages,
  showIgnoringPreview,
  showKnownPlaces,
  showNamesIn,
  showZones,
  type PreviewShown,
} from "./map-layers.ts";
import { periodFog, type MercatorView, type PeriodFog } from "./period-fog.ts";
import { periodNames, type PeriodNames, type PlaceNames } from "./period-names.ts";
import { PAGE_TIME, type DayRange, type ReplayState, type ReplayTime, type ShownPeriod } from "./rediscovering.ts";
import { startShownMarker, type Marker } from "./shown-marker.ts";
import { inThePast, type Skin } from "./skins/skin.ts";
import type { View } from "./view.ts";

export type { Marker };

/**
 * What the map shows, always whole, one of three things: the Full Map, with the preview of ignoring Points told while
 * editing the map, if any, drawn over it as it is; the map as ignoring the Points of a preview would leave it; or a
 * Period at a moment of its Replay, with the language its places were named in when the API told it. A Period's zones
 * are worked out with the Settings it was told with, those its Legs and Known Places were worked out with.
 */
export type Shown =
  | { readonly kind: "fullMap"; readonly preview?: IgnoringPreview }
  | { readonly kind: "asLeft"; readonly preview: IgnoringPreview }
  | {
      readonly kind: "period";
      readonly period: ShownPeriod;
      readonly namedIn: Language;
      readonly replay: ReplayState;
    };

/** The map as the rest of the page tells it what to show and what happened. */
export interface ShownMap {
  /**
   * Shows this on the map, in its tone. Told the same again, nothing changes; told another thing, only what differs
   * does. A Period is the same as long as it is the same `ShownPeriod`: its language is the one it was first told
   * with. Drawn again with other Settings, it is another `ShownPeriod`. A preview is the same as long as it is the same `IgnoringPreview`.
   */
  show(shown: Shown): void;
  /** The History changed (an Import, Live Exploration, the Settings, a link's kind, Points ignored). */
  historyChanged(): void;
  /**
   * The Points of the preview shown were ignored: the zones the map shows are the Full Map's from now on, rather than
   * those told before, until the Fog Query tells them anew, which may fail. Told before it is told what to show next,
   * and before the History changed.
   */
  pointsIgnored(): void;
  /** A Gazetteer was loaded, which may name places the map named none of. */
  gazetteerChanged(): void;
  /** The interface speaks `language` now. */
  speak(language: Language): void;
  /** The Current Position is known here now; or lost, null. */
  currentPosition(position: LatLon | null): void;
  /** The device said whether the explorer moves. */
  moving(moving: boolean): void;
  /** Which way the explorer faces, in degrees clockwise from north, or null while unknown. */
  facing(degrees: number | null): void;
  /** The Explorer's Name, empty when they have given none. */
  explorerNamed(name: string): void;
  /** Whether the map follows this marker now. */
  following(marker: Marker, on: boolean): void;
}

/** What the zones with the names are told: what is shown, and what happened that changes them. */
type ZonesAndNames = Pick<ShownMap, "show" | "historyChanged" | "pointsIgnored" | "gazetteerChanged" | "speak">;

/** What the tone is told: what is shown, and the language the interface speaks. */
type Tone = Pick<ShownMap, "show" | "speak">;

/**
 * How often, at most, the zones are worked out while the Replay plays, and the streets' names follow the Explored Zone,
 * in milliseconds. Paused, held or once it ends, they are shown at once.
 */
const PLAYING_ZONES_MS = 50;
const PLAYING_NAMES_MS = 1500;

/** No names of Known Places. */
const NO_NAMES: PlaceNames = { type: "FeatureCollection", features: [] };

/**
 * Keeps on `map` what it is told to show, and draws it in the tone of what is shown: the zones with the names, and the
 * one marker with its footprints, two parts that share only what is shown.
 *
 * The zones with the names: see `startZonesAndNames`. The marker: the explorer's at the Current Position, with the
 * Heading, the stance of its feet, the Explorer's Name and whether the map follows it, or hidden while the Current
 * Position is lost; or the Replay's, while a Period is shown, which fades where it jumps and leaves its short trail.
 * The Current Position's trail goes on meanwhile, without touching the Replay's footprints, and is back on the map once
 * the Period is left. Each time it draws the Replay's marker, it tells `drewReplayMarker` where, for Following to
 * centre the map there. The tone: see `startTone`; it tells `toneChanged` the Skin the map wears each time it changes,
 * for the page to dress the rest in it.
 *
 * It asks for frames only while something changes by itself, and listens to `map` itself, from now on: it is started
 * before the map loads its style.
 */
export function startShownMap(options: {
  map: maplibregl.Map;
  language: Language;
  askFog: (view: View, signal: AbortSignal) => Promise<FogQueryResult>;
  askKnownPlaces: (view: View, language: Language, signal: AbortSignal) => Promise<KnownPlaces>;
  askPeriodNames: (days: DayRange, language: Language, signal: AbortSignal) => Promise<readonly PeriodPlace[]>;
  cantShowAsLeft: () => void;
  drewReplayMarker: (position: LatLon) => void;
  skin: Skin;
  toneChanged: (skin: Skin) => void;
  time?: ReplayTime;
}): ShownMap {
  const { map, time = PAGE_TIME } = options;
  /** Whether the parts are being told what to show, and whether the page is to be told after that it can't be as left. */
  let showing = false;
  let cantShowOwed = false;
  const zones = startZonesAndNames({
    ...options,
    time,
    cantShowAsLeft() {
      if (showing) cantShowOwed = true;
      else options.cantShowAsLeft();
    },
  });
  const marker = startShownMarker({ map, time, drewReplayMarker: options.drewReplayMarker });
  const tone = startTone(options);
  return {
    ...zones,
    ...marker,
    show(shown) {
      showing = true;
      zones.show(shown);
      marker.show(shown);
      tone.show(shown);
      showing = false;
      // Told once every part shows the same: being told, the page may tell what to show anew.
      if (cantShowOwed) {
        cantShowOwed = false;
        options.cantShowAsLeft();
      }
    },
    speak(language) {
      zones.speak(language);
      tone.speak(language);
    },
  };
}

/**
 * Keeps on `map` the zones (the Explored, Inferred and Transit Zones and the Fog) and the names (of the Known Places and
 * of the streets) of what it is told to show, and never those of anything else: while a Period is shown, nothing of the
 * Full Map is asked for nor drawn, and once it is left, the Full Map's zones come back at once, as last told, until
 * they are told anew.
 *
 * The map as a preview of ignoring Points would leave it is the Full Map's zones told, as the preview leaves them,
 * without the names of the Known Places it would lose, and with the Legs that would join the Points left; the Full Map
 * with a preview shows, over it, the tint where the Fog would return and those Legs. Either holds as the map moves and
 * its zones are told anew, worked out again only as the preview, the zones told or the choice between the two change.
 * When what would be left can't be drawn, it shows the zones as they are, and tells `cantShowAsLeft`, for editing to go
 * back to showing the map as it is.
 *
 * It asks for the Full Map's zones and Known Places in view with `askFog` and `askKnownPlaces`, as the map moves and
 * as the History or the Gazetteer change, and for a Period's places named in another language with `askPeriodNames`,
 * cancelling what is no longer wanted and dropping late answers. A failed request leaves the map as it was.
 *
 * What it can't draw before the map has loaded its style, it draws once it has: it doesn't wait for tiles. A Period is
 * drawn at the next frame `time` gives: while its Replay plays, its zones are worked out at
 * most every 50 ms, and the streets' names follow at most every 1.5 s; what is the same as what the map holds is never
 * given to it again.
 *
 * `language` is the one the interface speaks as it starts, which the map's style names the streets in.
 *
 * It listens to `map` itself, from now on.
 */
function startZonesAndNames(options: {
  map: maplibregl.Map;
  language: Language;
  askFog: (view: View, signal: AbortSignal) => Promise<FogQueryResult>;
  askKnownPlaces: (view: View, language: Language, signal: AbortSignal) => Promise<KnownPlaces>;
  askPeriodNames: (days: DayRange, language: Language, signal: AbortSignal) => Promise<readonly PeriodPlace[]>;
  cantShowAsLeft: () => void;
  time: ReplayTime;
}): ZonesAndNames {
  const { map, time } = options;
  let shown: Shown = { kind: "fullMap" };
  let language = options.language;
  /**
   * Whether the map has loaded its style, and so can take zones. Not `isStyleLoaded()`, which also waits for every tile
   * in view: a Period must follow the map while it moves into places still loading.
   */
  let styleLoaded = false;

  /** The zones and the names last given to the map, and whether the streets' names follow those zones. */
  let zonesOnMap: FogQueryResult | null = null;
  let streetNamesFollow = false;
  let namesOnMap: PlaceNames | null = null;

  /**
   * The Full Map's zones in view, as last told, or as ignoring Points has left them since; and the requests for them
   * and for its Known Places.
   */
  let fullMapTold: FogQueryResult | null = null;
  const fogRequest = latestRequest<FogQueryResult>();
  const placesRequest = latestRequest<KnownPlaces>();

  /** The Full Map's zones last worked out as a preview leaves them, or null where it couldn't. */
  let asLeft: { told: FogQueryResult; preview: IgnoringPreview; zones: FogQueryResult | null } | null = null;
  /** The preview last given to the map, over the map as it is or as it would be left: null for none. */
  let previewOnMap: PreviewShown | null = null;

  /** The Period shown, its Fog, and the names of its places, in the language they are named in now. */
  let period: { shown: ShownPeriod; fog: PeriodFog; names: PeriodNames; namedIn: Language } | null = null;
  const namesRequest = latestRequest<readonly PeriodPlace[]>();
  let periodDrawPending = false;
  /** When the Period's zones were last worked out, and when the streets' names last followed them. */
  let zonesWorkedOutAt = -Infinity;
  let streetNamesAt = -Infinity;

  /** What the map shows now, within the one world it shows: a rectangle and a zoom level. */
  function viewNow(): View {
    const bounds = map.getBounds();
    return {
      west: Math.max(bounds.getWest(), -180),
      south: Math.max(bounds.getSouth(), -MAX_LATITUDE),
      east: Math.min(bounds.getEast(), 180),
      north: Math.min(bounds.getNorth(), MAX_LATITUDE),
      zoom: map.getZoom(),
    };
  }

  /** Gives the map these zones, with the streets' names following them, or left as they are. */
  function giveZones(zones: FogQueryResult, streetNames: boolean): void {
    showZones(map, zones, { names: streetNames });
    zonesOnMap = zones;
    streetNamesFollow = streetNames;
  }

  /** Gives the map these names of Known Places, unless it holds them already. */
  function giveNames(names: PlaceNames): void {
    if (names === namesOnMap) return;
    showKnownPlaces(map, names);
    namesOnMap = names;
  }

  /** Whether the map shows the zones the Fog Query tells, as they are or as a preview leaves them, not a Period's. */
  function toldZonesShown(): boolean {
    return shown.kind !== "period";
  }

  /**
   * The Full Map's zones told, as the preview shown leaves them, worked out only if they or the preview changed: null
   * where the clipping can't take them.
   */
  function zonesLeftBy(told: FogQueryResult, preview: IgnoringPreview): FogQueryResult | null {
    if (asLeft?.told !== told || asLeft.preview !== preview) {
      let zones: FogQueryResult | null;
      try {
        zones = zonesAsLeft(told, preview);
      } catch (error) {
        console.error(error);
        zones = null;
      }
      asLeft = { told, preview, zones };
    }
    return asLeft.zones;
  }

  /**
   * Draws the zones the Fog Query last told, if the map can take them: the Full Map's, or the map as the preview shown
   * would leave them, with the preview itself. When what would be left can't be drawn, it draws the zones as they
   * are, and tells it, last: being told, the page may tell what to show anew.
   */
  function drawToldZones(): void {
    if (!styleLoaded || shown.kind === "period") return;
    const { preview } = shown;
    // Undefined unless shown as left; null where the zones can't be left as the preview would leave them.
    const zonesLeft = shown.kind === "asLeft" && fullMapTold ? zonesLeftBy(fullMapTold, shown.preview) : undefined;
    const cantLeave = zonesLeft === null;
    const zones = zonesLeft ?? fullMapTold;
    if (zones && zones !== zonesOnMap) giveZones(zones, true);
    givePreview(preview ? { preview, asLeft: shown.kind === "asLeft" && !cantLeave } : null);
    if (cantLeave) options.cantShowAsLeft();
  }

  /** Gives the map this preview, over the map as it is or as it would be left, unless it holds it already. */
  function givePreview(next: PreviewShown | null): void {
    if (next?.preview === previewOnMap?.preview && next?.asLeft === previewOnMap?.asLeft) return;
    showIgnoringPreview(map, next);
    previewOnMap = next;
  }

  /** Asks for the Full Map's zones in view, and draws them once told: nothing while a Period is shown. */
  function askFullMapZones(): void {
    if (!toldZonesShown()) return;
    const view = viewNow();
    fogRequest.ask(
      (signal) => options.askFog(view, signal),
      (told) => {
        fullMapTold = told;
        drawToldZones();
      },
    );
  }

  /** Asks for the names of the Full Map's Known Places in view, and draws them once told: none while a Period is shown. */
  function askFullMapNames(): void {
    if (!toldZonesShown()) return;
    const view = viewNow();
    placesRequest.ask(
      (signal) => options.askKnownPlaces(view, language, signal),
      (told) => {
        if (styleLoaded) giveNames(told);
      },
    );
  }

  /** Asks for the Full Map's zones and names in view anew. */
  function askFullMap(): void {
    askFullMapZones();
    askFullMapNames();
  }

  /** Draws the Period's zones and names in view at the next frame: once, however often asked. */
  function drawPeriodSoon(): void {
    if (periodDrawPending) return;
    periodDrawPending = true;
    time.nextFrame(() => {
      periodDrawPending = false;
      drawPeriod();
    });
  }

  /** Draws the Period's zones and names in view, at the moment of its Replay, as the Replay's pace allows. */
  function drawPeriod(): void {
    if (shown.kind !== "period" || !period || !styleLoaded) return;
    const { replay } = shown;
    const now = time.now();
    // While the Replay plays, the zones are worked out only so often, at most, whether they changed or not: even the
    // same ones take a while to tell apart, and the map loads the tiles of new ones anew. A later frame draws them, as
    // they are then. Held, as while dragging, it draws no later frame by itself: every draw is the latest moment.
    const running = replay.playing && !replay.held;
    if (running && now - zonesWorkedOutAt < PLAYING_ZONES_MS) return;
    zonesWorkedOutAt = now;
    const view = viewNow();
    const zones = period.fog.zonesAt(mercatorOf(view), replay.moment);
    const streetNames = !running || now - streetNamesAt >= PLAYING_NAMES_MS;
    if (zones !== zonesOnMap || (streetNames && !streetNamesFollow)) {
      giveZones(zones, streetNames);
      if (streetNames) streetNamesAt = now;
    }
    // The Known Places the Replay has made known by this moment.
    giveNames(period.names.at(replay.moment, view));
  }

  /** Names the Period's places in the interface's language, if they are in another, as the API tells them. */
  function renamePeriod(): void {
    namesRequest.cancel();
    const drawn = period;
    if (!drawn || drawn.namedIn === language) return;
    const asked = language;
    namesRequest.ask(
      (signal) => options.askPeriodNames(drawn.shown.days, asked, signal),
      (told) => {
        drawn.names = drawn.names.named(told);
        drawn.namedIn = asked;
        drawPeriodSoon();
      },
    );
  }

  /** Shows this Period in place of the Full Map, or of another Period: nothing of the Full Map is asked for meanwhile. */
  function showPeriod(next: Extract<Shown, { kind: "period" }>, fromFullMap: boolean): void {
    fogRequest.cancel();
    placesRequest.cancel();
    const { period: shownPeriod, namedIn } = next;
    const { period: points, settings } = shownPeriod;
    period = { shown: shownPeriod, fog: periodFog(points, settings), names: periodNames(points.places, points), namedIn };
    // None of the Full Map's names, nor of its preview, stays while the Period's are worked out.
    if (fromFullMap && styleLoaded) {
      giveNames(NO_NAMES);
      givePreview(null);
    }
    renamePeriod();
    drawPeriodSoon();
  }

  /** Shows the Full Map once the Period is left. */
  function showFullMap(): void {
    namesRequest.cancel();
    period = null;
    // The Full Map's zones as last told, at once, until those in view now are.
    drawToldZones();
    askFullMap();
  }

  map.on("move", () => {
    if (shown.kind === "period") drawPeriodSoon();
  });
  map.on("moveend", askFullMap);
  map.on("load", () => {
    styleLoaded = true;
    if (shown.kind === "period") drawPeriodSoon();
    else {
      drawToldZones();
      askFullMap();
    }
  });

  return {
    show(next) {
      const before = shown;
      shown = next;
      if (next.kind !== "period") {
        if (before.kind === "period") showFullMap();
        // The Full Map as it is, or as a preview leaves it: only what differs from what the map holds is given to it.
        else drawToldZones();
        return;
      }
      if (before.kind === "period" && before.period === next.period) {
        if (before.replay !== next.replay) drawPeriodSoon();
        return;
      }
      showPeriod(next, before.kind !== "period");
    },
    historyChanged: askFullMap,
    pointsIgnored() {
      // The zones told before still count the Points ignored; those the map shows are the nearest to what will be told.
      if (toldZonesShown() && zonesOnMap) fullMapTold = zonesOnMap;
    },
    gazetteerChanged: askFullMapNames,
    speak(next) {
      if (next === language) return;
      language = next;
      // The style takes the streets' names' language from its start; until it is loaded, it can't take another.
      if (map.isStyleLoaded()) showNamesIn(map, next);
      else {
        map.once("idle", () => {
          showNamesIn(map, language);
        });
      }
      askFullMapNames();
      renamePeriod();
    },
  };
}

/**
 * Dresses `map` in the tone of what is shown: the past's tone of `skin` while a Period is shown, the Skin's own colours
 * otherwise. Each time the tone changes, as a Period is shown and as it is left, but not from one Period to another,
 * it dresses the map and tells `toneChanged` the Skin it wears now. Dressing gives the map its paints and redraws the
 * images it holds, nothing else: no layer's data, nor the language of the names. Images the map asks for later are
 * built in the tone in use by then. Before the map has loaded its style, it is dressed once it has.
 *
 * `language` is the one the interface speaks as it starts.
 */
function startTone(options: {
  map: maplibregl.Map;
  skin: Skin;
  language: Language;
  toneChanged: (skin: Skin) => void;
}): Tone {
  const { map, skin } = options;
  const past = inThePast(skin);
  /** The Skin the map wears now: the Skin itself, or its tone of the past. */
  let worn = skin;
  /** The language the interface speaks now, which the map's style names the streets in. */
  let language = options.language;
  /** Whether the map has loaded its style, and so can be dressed. */
  let styleLoaded = false;

  provideImages(map, () => worn);
  map.on("load", () => {
    styleLoaded = true;
    // The style is in the Skin's own colours.
    if (worn !== skin) dressMap(map, worn, language);
  });

  return {
    show(shown) {
      const next = shown.kind === "period" ? past : skin;
      if (next === worn) return;
      worn = next;
      if (styleLoaded) dressMap(map, next, language);
      options.toneChanged(next);
    },
    speak(next) {
      language = next;
    },
  };
}

/** Keeps one request at a time: asking again cancels the one before, and a cancelled request's answer is dropped. */
function latestRequest<T>(): {
  /** Asks with `request`, and tells `told` the answer, unless cancelled meanwhile; a failure is logged. */
  ask(request: (signal: AbortSignal) => Promise<T>, told: (answer: T) => void): void;
  cancel(): void;
} {
  let asking: AbortController | undefined;
  return {
    ask(request, told) {
      asking?.abort();
      const controller = new AbortController();
      asking = controller;
      request(controller.signal).then(
        (answer) => {
          if (!controller.signal.aborted) told(answer);
        },
        (error: unknown) => {
          if (!controller.signal.aborted) console.error(error);
        },
      );
    },
    cancel() {
      asking?.abort();
    },
  };
}

/** A view in normalized Web Mercator. */
function mercatorOf({ west, south, east, north, zoom }: View): MercatorView {
  return { x0: mercatorX(west), y0: mercatorY(north), x1: mercatorX(east), y1: mercatorY(south), zoom };
}
