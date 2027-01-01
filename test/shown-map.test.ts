import type { Feature, FeatureCollection, MultiPolygon, Point, Position } from "geojson";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { compactPeriod, expandPeriod, type Period, type PeriodPlace, type ToldPlace } from "../src/shared/period.ts";
import { mercatorX, mercatorY } from "../src/shared/web-mercator.ts";
import type { IgnoringPreview } from "../src/shared/ignoring-preview.ts";
import { exploredFrom, type FogQueryResult } from "../src/web/fog.ts";
import type { Language } from "../src/web/i18n/locale.ts";
import { zonesAsLeft } from "../src/web/ignoring-preview.ts";
import type { KnownPlaces } from "../src/web/known-places.ts";
import type { Stance } from "../src/web/footprints.ts";
import type { LatLon } from "../src/web/lat-lon.ts";
import { periodFog } from "../src/web/period-fog.ts";
import {
  startRediscovering,
  type DayRange,
  type Rediscovering,
  type RediscoveringState,
  type ToldPeriod,
} from "../src/web/rediscovering.ts";
import type { Settings } from "../src/web/settings.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import { startShownMap, type Shown, type ShownMap } from "../src/web/shown-map.ts";
import { styleFor } from "../src/web/map-layers.ts";
import { cartographer } from "../src/web/skins/cartographer.ts";
import { inThePast, type Skin } from "../src/web/skins/skin.ts";
import type { View } from "../src/web/view.ts";
import { FakeTime } from "./support/fake-time.ts";
import { StubImageData } from "./support/image-data.ts";
import { recordingMap, type RecordingMap } from "./support/recording-map.ts";

/** The Earth's mean radius, as the distances of the Replay take it. */
const GLOBE_RADIUS_METERS = 6_371_009;
/** Degrees of longitude along the equator, or of latitude anywhere, that `meters` span. */
const degrees = (meters: number) => (meters / GLOBE_RADIUS_METERS) * (180 / Math.PI);

/** The Settings a Period is worked out with, unless told. */
const SETTINGS: Settings = { ...DEFAULT_SETTINGS, sightRadiusMeters: 100, minimumVisibleSizePx: 12 };

/** The view around where the synthetic Periods lie, on the equator, close enough to tell streets. */
const CLOSE: View = { west: -0.02, south: -0.02, east: 0.04, north: 0.04, zoom: 14 };

/**
 * A synthetic Period: a walk east along the equator, `northMeters` north of it, one Point every 10 minutes from 08:00,
 * `metersApart` apart, joined by Legs, but for the Point `unjoinedAt`, which nothing joins with the one before: the
 * Replay's marker jumps there. Each Point but the last makes a city known, named after it in `language`.
 */
function walk(
  points: number,
  options: { metersApart?: number; northMeters?: number; language?: Language; unjoinedAt?: number } = {},
): Period {
  const { metersApart = 1000, northMeters = 0, language = "es", unjoinedAt } = options;
  const indexes = Array.from({ length: points }, (_, index) => index);
  const places = indexes.slice(0, -1).map(
    (index): ToldPlace => ({
      id: 100 + index,
      kind: "city",
      lat: degrees(northMeters),
      lon: degrees(index * metersApart),
      name: placeName(index, language),
      madeBy: { point: index },
    }),
  );
  return expandPeriod(
    compactPeriod(
      {
        lat: indexes.map(() => degrees(northMeters)),
        lon: indexes.map((index) => degrees(index * metersApart)),
        seconds: indexes.map((index) => Date.parse("2024-05-01T08:00:00-03:00") / 1000 + index * 600),
        day: indexes.map(() => "2024-05-01"),
        timeZone: indexes.map(() => "America/Argentina/Buenos_Aires"),
      },
      indexes.slice(1).flatMap((index) => (index === unjoinedAt ? [] : [{ from: index - 1, to: index, kind: "explored" as const }])),
      places,
    ),
  );
}

/** The name of the place the Point `index` of a synthetic Period makes known, in `language`. */
const placeName = (index: number, language: Language) => `${language === "es" ? "Lugar" : "Place"} ${String(index)}`;

/** The places of a Period, named in another language. */
const renamed = (period: Period, language: Language): PeriodPlace[] =>
  period.places.map((place, index) => ({ ...place, name: placeName(index, language) }));

/** A Fog Query's answer for the Full Map: an Explored Zone far from the Periods, at `lon` degrees east. */
function fullMapZones(lon = 100): FogQueryResult {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { zone: "explored" },
        geometry: { type: "Polygon", coordinates: [[[lon, 0], [lon + 1, 0], [lon + 1, 1], [lon, 1], [lon, 0]]] },
      },
    ],
  };
}

/** The Known Places in view on the Full Map, as the API names them. */
function fullMapPlaces(name = "Corvel"): KnownPlaces {
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: [100.5, 0.5] }, properties: { id: 7, kind: "town", name } }],
  };
}

/** A request the module made, which the test answers when it wants. */
interface Asked<T> {
  readonly view?: View;
  readonly language?: Language;
  readonly days?: DayRange;
  readonly signal: AbortSignal;
  answer(value: T): void;
  fail(error: unknown): void;
}

/** Records a request the module makes, and gives it a promise the test settles. */
function asking<T>(list: Asked<T>[], about: Omit<Asked<T>, "answer" | "fail">): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    list.push({ ...about, answer: resolve, fail: reject });
  });
}

/** Lets every promise pending settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What the map shows, as told to the module, for the state of rediscovering. */
function shownOf(state: RediscoveringState, namedIn: Language): Shown {
  return state.shown && state.replay
    ? { kind: "period", period: state.shown, namedIn, replay: state.replay }
    : { kind: "fullMap" };
}

/**
 * The shown map on a recording map, with requests the test answers, a time it lets go by, and rediscovering, whose
 * state the module is told at each change, as the page does. The style loads at once, unless told not to.
 */
function started(options: { styleLoaded?: boolean; cantShowAsLeft?: () => void; skin?: Skin } = {}) {
  const map = recordingMap();
  map.view = CLOSE;
  const time = new FakeTime();
  const fogs: Asked<FogQueryResult>[] = [];
  const places: Asked<KnownPlaces>[] = [];
  const names: Asked<readonly PeriodPlace[]>[] = [];
  const periods: ((told: ToldPeriod) => void)[] = [];
  /** Where the module told it drew the Replay's marker, each time. */
  const replayMarkerAt: LatLon[] = [];
  /** The tone the module told the page it wears, each time it changed. */
  const tones: Skin[] = [];
  /** The language each Period shown was asked in. */
  let askedIn: Language = "es";
  const shownMap: ShownMap = startShownMap({
    map: map.map,
    language: "es",
    skin: options.skin ?? cartographer,
    time: time.time,
    askFog: (view, signal) => asking(fogs, { view, signal }),
    askKnownPlaces: (view, language, signal) => asking(places, { view, language, signal }),
    askPeriodNames: (days, language, signal) => asking(names, { days, language, signal }),
    cantShowAsLeft: options.cantShowAsLeft ?? (() => undefined),
    drewReplayMarker(position) {
      replayMarkerAt.push(position);
    },
    toneChanged(skin) {
      tones.push(skin);
    },
  });
  const mode: Rediscovering = startRediscovering({
    askDays: () => Promise.resolve([]),
    askPeriod: () =>
      new Promise<ToldPeriod>((resolve) => {
        periods.push(resolve);
      }),
    today: () => "2024-05-20",
    time: time.time,
    onChange() {
      shownMap.show(shownOf(mode.state, askedIn));
    },
  });
  if (options.styleLoaded ?? true) map.load();

  return {
    map,
    time,
    fogs,
    places,
    names,
    replayMarkerAt,
    tones,
    shownMap,
    mode,
    periods,
    /**
     * Shows this Period, asked for in `language`, as the user does from the dialog, with its days: the server worked it
     * out with `settings`.
     */
    async showPeriod(
      period: Period,
      days: DayRange = { from: "2024-05-01", to: "2024-05-01" },
      language: Language = "es",
      settings: Settings = SETTINGS,
    ) {
      askedIn = language;
      mode.open();
      mode.choose(days);
      mode.accept();
      periods.at(-1)?.({ period, settings });
      await settle();
    },
    /** Lets a frame come. */
    frame() {
      time.pass(10);
    },
    /** Answers the Full Map's requests last made, with these zones and places. */
    async answerFullMap(zones = fullMapZones(), named = fullMapPlaces()) {
      fogs.at(-1)?.answer(zones);
      places.at(-1)?.answer(named);
      await settle();
    },
  };
}

/** The Explored Zone the map was last given. */
const exploredOn = (map: RecordingMap) => map.data.get("explored") as Feature<MultiPolygon> | undefined;

/** Which zones the map shows: the Full Map's (far east), a Period's (near the equator's start), or none. */
function zonesShown(map: RecordingMap): "fullMap" | "period" | "none" {
  return zonesIn(exploredOn(map));
}

/** Whose Explored Zone this is: the Full Map's, a Period's, or nobody's. */
function zonesIn(explored: Feature<MultiPolygon> | undefined): "fullMap" | "period" | "none" {
  const first = explored?.geometry.coordinates[0]?.[0]?.[0];
  if (!first) return "none";
  return (first[0] ?? 0) > 50 ? "fullMap" : "period";
}

/** Whose zones, and which names, the map was given since it had been given `since` things, in order. */
function givenSince(map: RecordingMap, since: number): { zones: ("fullMap" | "period" | "none")[]; names: string[][] } {
  const given = map.given.slice(since);
  return {
    zones: given.flatMap((each) => (each.kind === "data" && each.source === "explored" ? [zonesIn(each.value as Feature<MultiPolygon>)] : [])),
    names: given.flatMap((each) =>
      each.kind === "data" && each.source === "known-places" ? [(each.value as KnownPlaces).features.map((place) => place.properties.name)] : [],
    ),
  };
}

/** The names of the Known Places the map was last given. */
const namesOn = (map: RecordingMap) => ((map.data.get("known-places") as KnownPlaces | undefined)?.features ?? []).map((place) => place.properties.name);

/** The Explored Zone a Period clears by `moment`, in `view`, as its own Fog works it out with these Settings. */
function exploredAt(period: Period, moment: number, view: View, settings: Settings = SETTINGS): Feature<MultiPolygon> {
  const mercator = { x0: mercatorX(view.west), y0: mercatorY(view.north), x1: mercatorX(view.east), y1: mercatorY(view.south), zoom: view.zoom };
  return exploredFrom(periodFog(period, settings).zonesAt(mercator, moment));
}

/** The Replay of the Period shown. */
function replayOf(mode: Rediscovering) {
  const { replay } = mode.state;
  if (!replay) throw new Error("No Replay");
  return replay;
}

// Failed requests are logged.
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the Full Map", () => {
  test("shows the zones and the names of the Known Places the requests tell for the view, in the interface's language", async () => {
    const page = started();

    expect(page.fogs.map((asked) => asked.view)).toEqual([CLOSE]);
    expect(page.places.map((asked) => [asked.view, asked.language])).toEqual([[CLOSE, "es"]]);
    await page.answerFullMap();

    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones()));
    expect(namesOn(page.map)).toEqual(["Corvel"]);
  });

  test("follows the view as the map moves, keeping the latest answer: a slow one for an earlier view never replaces it", async () => {
    const page = started();
    await page.answerFullMap();
    const earlier = { ...CLOSE, zoom: 10 };
    const latest = { ...CLOSE, zoom: 12 };

    page.map.moveTo(earlier);
    page.map.moveTo(latest);
    expect(page.fogs.map((asked) => asked.view)).toEqual([CLOSE, earlier, latest]);
    page.fogs[2]?.answer(fullMapZones(120));
    page.places[2]?.answer(fullMapPlaces("Latest"));
    page.fogs[1]?.answer(fullMapZones(110));
    page.places[1]?.answer(fullMapPlaces("Earlier"));
    await settle();

    expect(page.fogs[1]?.signal.aborted).toBe(true);
    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones(120)));
    expect(namesOn(page.map)).toEqual(["Latest"]);
  });

  test("is drawn anew as the History changes, and its names as a Gazetteer is loaded", async () => {
    const page = started();
    await page.answerFullMap();

    page.shownMap.historyChanged();
    expect([page.fogs.length, page.places.length]).toEqual([2, 2]);
    await page.answerFullMap(fullMapZones(120), fullMapPlaces("Again"));
    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones(120)));
    expect(namesOn(page.map)).toEqual(["Again"]);

    page.shownMap.gazetteerChanged();
    expect([page.fogs.length, page.places.length]).toEqual([2, 3]);
    await page.answerFullMap(fullMapZones(130), fullMapPlaces("Named"));
    expect(namesOn(page.map)).toEqual(["Named"]);
  });

  test("keeps on the map what it showed when a request fails", async () => {
    const page = started();
    await page.answerFullMap();

    page.shownMap.historyChanged();
    page.fogs.at(-1)?.fail(new Error("Fog Query failed: 500"));
    page.places.at(-1)?.fail(new Error("Asking for the Known Places failed: 500"));
    await settle();

    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones()));
    expect(namesOn(page.map)).toEqual(["Corvel"]);
  });
});

describe("going to a Period and back", () => {
  test("shows only what the Period's own Points clear, and none of the Full Map's names, at once", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);

    await page.showPeriod(period);
    expect(namesOn(page.map)).toEqual([]);
    page.frame();

    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE));
    expect(namesOn(page.map)).toEqual([placeName(0, "es"), placeName(1, "es")]);
  });

  // fecddc3: an answer on its way as the Period was shown drew the Full Map's names over it.
  test("draws no answer about the Full Map that arrives once a Period is shown", async () => {
    const page = started();
    await page.answerFullMap();
    page.map.moveTo({ ...CLOSE, zoom: 13 });

    await page.showPeriod(walk(3));
    page.frame();
    const since = page.map.given.length;
    await page.answerFullMap(fullMapZones(120), fullMapPlaces("Late"));
    page.frame();

    expect(givenSince(page.map, since)).toEqual({ zones: [], names: [] });
    expect(zonesShown(page.map)).toBe("period");
    expect(namesOn(page.map)).toEqual([placeName(0, "es"), placeName(1, "es")]);
  });

  // fecddc3: a Gazetteer refresh while a Period was shown put the Full Map's names on it.
  test("lets nothing that happens while a Period is shown draw the Full Map over it", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();
    const since = page.map.given.length;

    page.shownMap.historyChanged();
    page.shownMap.gazetteerChanged();
    page.map.moveTo({ ...CLOSE, zoom: 13 });
    for (const asked of page.fogs) asked.answer(fullMapZones(120));
    for (const asked of page.places) asked.answer(fullMapPlaces("Meanwhile"));
    await settle();
    page.frame();

    const given = givenSince(page.map, since);
    expect(given.zones).not.toContain("fullMap");
    expect(given.names).not.toContainEqual(["Meanwhile"]);
    expect(zonesShown(page.map)).toBe("period");
  });

  // fecddc3: the Period's zones stayed on the Full Map until the Fog Query answered.
  test("brings the Full Map's zones back at once on leaving, as last told, then brings them up to date", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();

    page.mode.leave();

    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones()));
    expect(page.fogs).toHaveLength(2);
    await page.answerFullMap(fullMapZones(120), fullMapPlaces("Now"));
    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones(120)));
    expect(namesOn(page.map)).toEqual(["Now"]);
  });

  test("never shows the Full Map between one Period and another", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();
    const since = page.map.given.length;
    const other = walk(3, { northMeters: 1000 });

    await page.showPeriod(other, { from: "2024-05-02", to: "2024-05-02" });
    page.frame();

    expect(givenSince(page.map, since).zones).not.toContain("fullMap");
    expect(exploredOn(page.map)).toEqual(exploredAt(other, other.size - 1, CLOSE));
    expect(page.fogs).toHaveLength(1);
  });

  // 3edcb15: every change of the dialog took the way back from a Period, asking for the Full Map again.
  test("asks for nothing and redraws nothing while only the dialog choosing a Period changes", async () => {
    const page = started();
    await page.answerFullMap();
    const given = page.map.given.length;

    page.mode.open();
    page.mode.choose({ from: "2024-05-01", to: "2024-05-03" });
    page.mode.shortcut("month");
    await settle();
    page.mode.close();
    page.frame();

    expect([page.fogs.length, page.places.length]).toEqual([1, 1]);
    expect(page.map.given).toHaveLength(given);
  });

  test("gives the map nothing again as the same Period is told again, nor as it moves without changing what it shows", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();
    const given = page.map.given.length;

    page.shownMap.show(shownOf(page.mode.state, "es"));
    page.map.fire("move");
    page.frame();

    expect(page.map.given).toHaveLength(given);
  });

  test("draws what it is told before the style has loaded once it has, the Full Map's and a Period's", async () => {
    const page = started({ styleLoaded: false });
    page.map.moveTo(CLOSE);
    await page.answerFullMap();
    expect(page.map.given).toEqual([]);
    const period = walk(3);
    await page.showPeriod(period);
    page.frame();
    expect(page.map.given).toEqual([]);

    page.map.load();
    page.frame();

    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE));
    page.mode.leave();
    expect(exploredOn(page.map)).toEqual(exploredFrom(fullMapZones()));
  });

  // 82cd2d8: the Period's zones waited for every tile in view, which load all along the flight that frames it.
  test("draws a Period while the map still loads tiles", async () => {
    const page = started();
    await page.answerFullMap();
    page.map.tilesLoading = true;
    const period = walk(3);

    await page.showPeriod(period);
    page.frame();

    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE));
  });
});

// #81: a Period kept the Settings the page knew as it was opened, whatever the server worked it out with, and as they
// changed while it was shown.
describe("a Period's Settings", () => {
  /** Other Settings than those a Period is worked out with to begin with: a wider Fog, and fewer Known Places. */
  const CHANGED: Settings = { ...SETTINGS, sightRadiusMeters: 400, knownCityDistanceMeters: 100 };

  test("draws a Period's Fog with the Settings its Legs and Known Places were worked out with, whatever the page knew", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);
    await page.showPeriod(period, undefined, "es", CHANGED);
    page.frame();

    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE, CHANGED));
    expect(exploredOn(page.map)).not.toEqual(exploredAt(period, period.size - 1, CLOSE));
  });

  test("draws the Period shown again with the new Settings once they change, its Fog and its Known Places, asked for anew", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);
    await page.showPeriod(period);
    page.frame();
    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE));

    page.mode.settingsChanged();
    expect(page.periods).toHaveLength(2);
    // With a shorter distance for a city, only the first place is known now.
    const again = walk(3);
    const redrawn: Period = { ...again, places: again.places.slice(0, 1) };
    page.periods.at(-1)?.({ period: redrawn, settings: CHANGED });
    await settle();
    page.frame();

    expect(exploredOn(page.map)).toEqual(exploredAt(redrawn, redrawn.size - 1, CLOSE, CHANGED));
    expect(namesOn(page.map)).toEqual([placeName(0, "es")]);
  });

  test("still brings the Full Map back at once on leaving a Period being drawn again", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();
    page.mode.settingsChanged();
    page.mode.leave();
    expect(zonesShown(page.map)).toBe("fullMap");

    page.periods.at(-1)?.({ period: walk(3), settings: CHANGED });
    await settle();
    page.frame();
    expect(zonesShown(page.map)).toBe("fullMap");
  });
});

describe("previewing ignoring Points", () => {
  /**
   * A synthetic preview over the Full Map's zones: the Fog would return over their west half, unless told from and to
   * which longitude, where the Known Place 7 (Corvel) would be lost, and a Leg would join what is left across their east
   * half. Its area can be one the clipping can't take.
   */
  function previewOf(options: { clippable?: boolean; west?: number; east?: number } = {}): IgnoringPreview {
    const { west = 100, east = 100.5 } = options;
    const returning: Position[][] = [[[west, 0], [east, 0], [east, 1], [west, 1], [west, 0]]];
    // A position without its latitude, which the clipping refuses.
    if (options.clippable === false) returning[0]?.splice(4, 0, [100]);
    return {
      points: 12,
      changesTheMap: true,
      areas: {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: { zone: null }, geometry: { type: "Polygon", coordinates: returning } }],
      },
      legs: {
        type: "FeatureCollection",
        features: [
          { type: "Feature", properties: { zone: "explored" }, geometry: { type: "LineString", coordinates: [[100.6, 0.5], [100.9, 0.5]] } },
        ],
      },
      fogReturnsSquareMeters: 1,
      knownPlacesLost: [{ id: 7, name: "Corvel", kind: "town" }],
    };
  }

  /** What the map shows of the preview itself: the tint where the Fog would return, and the Legs that would join. */
  function previewDrawn(map: RecordingMap): { tint: boolean; legs: boolean } {
    const drawn = (map.data.get("ignoring-preview") as FeatureCollection | undefined)?.features ?? [];
    return {
      tint: drawn.some((feature) => feature.geometry.type === "Polygon"),
      legs: drawn.some((feature) => feature.geometry.type === "LineString"),
    };
  }

  /** The ids of the Known Places whose names the map hides. */
  function namesHidden(map: RecordingMap): number[] {
    const filter = map.filters.get("place-names") as ["!", ["in", unknown, ["literal", number[]]]] | null | undefined;
    return filter ? filter[1][2][1] : [];
  }

  /** What the map shows: its zones, as told or as `preview` leaves them, the names it hides, and the preview's marks. */
  function mapShows(map: RecordingMap, told: FogQueryResult, preview: IgnoringPreview) {
    const explored = exploredOn(map);
    const zones = explored?.geometry.coordinates.length === 0 ? "none" : undefined;
    return {
      zones:
        zones ??
        (JSON.stringify(explored) === JSON.stringify(exploredFrom(told))
          ? "asTheyAre"
          : JSON.stringify(explored) === JSON.stringify(exploredFrom(zonesAsLeft(told, preview)))
            ? "asLeft"
            : "other"),
      hidden: namesHidden(map),
      ...previewDrawn(map),
    };
  }

  const AS_THEY_ARE = { zones: "asTheyAre", hidden: [], tint: false, legs: false };
  const WITH_PREVIEW = { zones: "asTheyAre", hidden: [], tint: true, legs: true };
  const AS_LEFT = { zones: "asLeft", hidden: [7], tint: false, legs: true };

  test("shows the map as ignoring the Points would leave it: its zones, the Legs that would join what is left, and not the names lost", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();

    page.shownMap.show({ kind: "asLeft", preview });

    expect(mapShows(page.map, told, preview)).toEqual(AS_LEFT);
    expect(namesOn(page.map)).toEqual(["Corvel"]);
  });

  test("shows the Full Map with the preview, as it is: the tint where the Fog would return and the Legs that would join", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();

    page.shownMap.show({ kind: "fullMap", preview });

    expect(mapShows(page.map, told, preview)).toEqual(WITH_PREVIEW);
  });

  test("switches between the Full Map and the map as it would be left, each way, redrawing the zones and the names", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();
    const steps: [Shown, object][] = [
      [{ kind: "fullMap", preview }, WITH_PREVIEW],
      [{ kind: "asLeft", preview }, AS_LEFT],
      [{ kind: "fullMap", preview }, WITH_PREVIEW],
      [{ kind: "fullMap" }, AS_THEY_ARE],
      [{ kind: "asLeft", preview }, AS_LEFT],
      [{ kind: "fullMap", preview }, WITH_PREVIEW],
      [{ kind: "asLeft", preview }, AS_LEFT],
      [{ kind: "fullMap" }, AS_THEY_ARE],
    ];

    for (const [shown, shows] of steps) {
      page.shownMap.show(shown);
      expect({ shown, shows: mapShows(page.map, told, preview) }).toEqual({ shown, shows });
    }
    expect([page.fogs.length, page.places.length]).toEqual([1, 1]);
  });

  test("holds the map as it would be left as the view moves and new zones are told", async () => {
    const page = started();
    await page.answerFullMap();
    const preview = previewOf();
    page.shownMap.show({ kind: "asLeft", preview });

    page.map.moveTo({ ...CLOSE, zoom: 13 });
    const told = fullMapZones();
    await page.answerFullMap(told, fullMapPlaces("Corvel"));

    expect(mapShows(page.map, told, preview)).toEqual(AS_LEFT);
    page.shownMap.historyChanged();
    const again = fullMapZones();
    await page.answerFullMap(again);
    expect(mapShows(page.map, again, preview)).toEqual(AS_LEFT);
  });

  test("works the zones out again only as the preview, the zones told or the choice between the two change", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();
    page.shownMap.show({ kind: "asLeft", preview });
    const given = page.map.given.length;

    page.shownMap.show({ kind: "asLeft", preview });
    page.map.fire("move");
    page.map.moveTo({ ...CLOSE, zoom: 13 });
    page.frame();
    expect(page.map.given).toHaveLength(given);

    const other = previewOf();
    page.shownMap.show({ kind: "asLeft", preview: other });
    expect(givenSince(page.map, given).zones).toEqual(["fullMap"]);
    expect(mapShows(page.map, told, other)).toEqual(AS_LEFT);
  });

  test("shows another preview over the Full Map in place of the one before, the zones as they are", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    page.shownMap.show({ kind: "fullMap", preview: previewOf() });
    const given = page.map.given.length;

    const other = previewOf();
    page.shownMap.show({ kind: "fullMap", preview: other });

    expect(givenSince(page.map, given).zones).toEqual([]);
    expect(page.map.given.slice(given).map((each) => (each.kind === "data" ? each.source : each.kind))).toEqual(["ignoring-preview", "filter"]);
    expect(mapShows(page.map, told, other)).toEqual(WITH_PREVIEW);
  });

  test("draws the map as it would be left once the style has loaded, when told before", async () => {
    const page = started({ styleLoaded: false });
    const preview = previewOf();
    page.shownMap.show({ kind: "asLeft", preview });
    page.map.moveTo(CLOSE);
    const told = fullMapZones();
    await page.answerFullMap(told);
    expect(page.map.given).toEqual([]);

    page.map.load();

    expect(mapShows(page.map, told, preview)).toEqual(AS_LEFT);
  });

  test("shows the zones as they are, and tells it, when what would be left can't be drawn", async () => {
    const cantShowAsLeft = vi.fn();
    const page = started({ cantShowAsLeft });
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf({ clippable: false });

    page.shownMap.show({ kind: "asLeft", preview });

    expect(mapShows(page.map, told, preview)).toEqual(WITH_PREVIEW);
    expect(cantShowAsLeft).toHaveBeenCalledTimes(1);
    // Editing goes back to showing the map as it is, which it already shows.
    const given = page.map.given.length;
    page.shownMap.show({ kind: "fullMap", preview });
    expect(page.map.given).toHaveLength(given);
  });

  test("tells it too when zones told later can't be left as the preview would leave them, as editing shows them as they are", async () => {
    const page = started({
      cantShowAsLeft() {
        page.shownMap.show({ kind: "fullMap", preview });
      },
    });
    const preview = previewOf({ clippable: false });
    page.shownMap.show({ kind: "asLeft", preview });

    const told = fullMapZones();
    await page.answerFullMap(told);

    expect(mapShows(page.map, told, preview)).toEqual(WITH_PREVIEW);
  });

  test("once the Points are ignored, keeps the map as it was left until the new Fog arrives", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();
    page.shownMap.show({ kind: "asLeft", preview });
    // An answer on its way from before ignoring, which still tells the Points ignored, is dropped.
    page.map.moveTo({ ...CLOSE, zoom: 13 });

    page.shownMap.pointsIgnored();
    page.shownMap.show({ kind: "fullMap" });
    page.shownMap.historyChanged();
    page.fogs.at(-2)?.answer(fullMapZones());
    await settle();

    expect(mapShows(page.map, told, preview).zones).toBe("asLeft");
    const now = fullMapZones(120);
    await page.answerFullMap(now, fullMapPlaces("Left"));
    expect(exploredOn(page.map)).toEqual(exploredFrom(now));
    expect(namesOn(page.map)).toEqual(["Left"]);
    expect(previewDrawn(page.map)).toEqual({ tint: false, legs: false });
  });

  test("once the Points are ignored and the new Fog fails, previews ignoring others over the map as it was left", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const ignored = previewOf();
    page.shownMap.show({ kind: "asLeft", preview: ignored });
    page.shownMap.pointsIgnored();
    page.shownMap.show({ kind: "fullMap" });
    page.shownMap.historyChanged();
    page.fogs.at(-1)?.fail(new Error("No Fog"));
    await settle();
    const left = zonesAsLeft(told, ignored);
    expect(exploredOn(page.map)).toEqual(exploredFrom(left));

    // Others, in the east quarter of what the first ones left.
    const others = previewOf({ west: 100.75, east: 101 });
    page.shownMap.show({ kind: "fullMap", preview: others });
    expect(mapShows(page.map, left, others)).toEqual(WITH_PREVIEW);
    page.shownMap.show({ kind: "asLeft", preview: others });

    expect(mapShows(page.map, left, others)).toEqual(AS_LEFT);
    page.shownMap.show({ kind: "fullMap" });
    expect(mapShows(page.map, left, others)).toEqual(AS_THEY_ARE);
  });

  test("shows, whole, what it is told to show anew on telling that what would be left can't be drawn", async () => {
    let anew: Shown | null = null;
    const page = started({
      cantShowAsLeft() {
        if (anew) page.shownMap.show(anew);
      },
    });
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    anew = shownOf(page.mode.state, "es");
    page.mode.leave();
    await page.answerFullMap();
    const tones = page.tones.length;

    page.shownMap.show({ kind: "asLeft", preview: previewOf({ clippable: false }) });
    page.frame();

    expect(zonesShown(page.map)).toBe("period");
    expect(page.tones.slice(tones).map((skin) => skin.themeColor)).toEqual([inThePast(cartographer).themeColor]);
  });

  test("brings the Full Map back at once on leaving editing, with every Known Place's name, asking for nothing", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();
    page.shownMap.show({ kind: "asLeft", preview });

    page.shownMap.show({ kind: "fullMap" });

    expect(mapShows(page.map, told, preview)).toEqual(AS_THEY_ARE);
    expect(namesOn(page.map)).toEqual(["Corvel"]);
    expect([page.fogs.length, page.places.length]).toEqual([1, 1]);
  });

  test("shows nothing of the preview in a Period shown after it, and the Full Map's zones as they are once it is left", async () => {
    const page = started();
    const told = fullMapZones();
    await page.answerFullMap(told);
    const preview = previewOf();
    page.shownMap.show({ kind: "asLeft", preview });

    const period = walk(3);
    await page.showPeriod(period);
    page.frame();
    expect({ zones: zonesShown(page.map), hidden: namesHidden(page.map), ...previewDrawn(page.map) }).toEqual({
      zones: "period",
      hidden: [],
      tint: false,
      legs: false,
    });

    page.mode.leave();
    expect(mapShows(page.map, told, preview)).toEqual(AS_THEY_ARE);
  });
});

describe("the Replay", () => {
  test("shows what it has cleared by each moment, the zones and the names, covering them again going back", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);
    await page.showPeriod(period);
    page.frame();

    page.mode.seek(0);
    page.frame();

    expect(exploredOn(page.map)).toEqual(exploredAt(period, 0, CLOSE));
    expect(namesOn(page.map)).toEqual([placeName(0, "es")]);
    page.mode.seek(replayOf(page.mode).length);
    page.frame();
    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE));
    expect(namesOn(page.map)).toEqual([placeName(0, "es"), placeName(1, "es")]);
  });

  // e2d6de7: the zones were worked out at every frame while nothing changed on screen, which the cap didn't count.
  // Nothing is given to the map then: what tells it is how often the map is asked what it shows, as working them out
  // starts with that.
  test("while it plays, works the zones out at most every 50 ms, even while nothing changes on screen", async () => {
    const page = started();
    await page.answerFullMap();
    // So far out that the walk clears too little to change anything on screen.
    const far: View = { west: -90, south: -60, east: 90, north: 60, zoom: 1 };
    page.map.moveTo(far);
    await page.showPeriod(walk(40));
    page.frame();
    page.mode.seek(0);
    page.mode.play();
    page.frame();
    const read = page.map.viewsRead;

    page.time.pass(500);

    expect(replayOf(page.mode).playing).toBe(true);
    expect(page.map.viewsRead - read).toBeLessThanOrEqual(500 / 50 + 1);
  });

  test("while it plays, has the streets' names follow the zones at most every 1.5 s", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(40, { metersApart: 100 }));
    page.frame();
    page.mode.seek(0);
    page.mode.play();
    page.frame();
    const since = page.map.given.length;

    page.time.pass(3000);

    expect(replayOf(page.mode).playing).toBe(true);
    const given = page.map.given.slice(since);
    const zones = given.filter((each) => each.kind === "data" && each.source === "explored");
    const streetNames = given.filter((each) => each.kind === "filter" && each.layer === "street-names");
    expect(zones.length).toBeGreaterThan(10);
    expect(streetNames.length).toBeLessThanOrEqual(3000 / 1500);
  });

  test("draws the exact moment at once, with the streets' names, when paused, held or ended", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(40, { metersApart: 100 });
    await page.showPeriod(period);
    page.frame();
    page.mode.seek(0);
    page.mode.play();
    page.time.pass(300);

    page.mode.pause();
    page.frame();
    const paused = replayOf(page.mode).moment;
    expect(exploredOn(page.map)).toEqual(exploredAt(period, paused, CLOSE));
    expect(page.map.given.filter((each) => each.kind !== "data" || each.source === "explored").at(-1)).toMatchObject({
      kind: "filter",
      layer: "street-names",
    });

    page.mode.play();
    page.frame();
    page.mode.grab();
    page.mode.seek(replayOf(page.mode).length / 2);
    page.frame();
    page.mode.seek(replayOf(page.mode).length / 3);
    page.frame();
    expect(exploredOn(page.map)).toEqual(exploredAt(period, replayOf(page.mode).moment, CLOSE));
    page.mode.release();

    page.mode.seek(replayOf(page.mode).length);
    page.frame();
    expect(replayOf(page.mode).playing).toBe(false);
    expect(exploredOn(page.map)).toEqual(exploredAt(period, period.size - 1, CLOSE));
  });

  test("leaves the map alone while nothing on screen changes, asking for no frames", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();

    expect(page.time.waiting).toBe(0);
  });
});

/** Where the explorer is, far from the synthetic Periods. */
const HERE: LatLon = { lat: 0.5, lon: 50 };

/** A view so close that the Replay's marker steps, and leaves prints, frame after frame. */
const CLOSER: View = { west: -0.001, south: -0.001, east: 0.002, north: 0.002, zoom: 17 };

/** The shown map, as `started` gives it, looking at the map so close that the Replay's marker steps as it plays. */
function closer() {
  const page = started();
  page.map.moveTo(CLOSER);
  return page;
}

/** A marker on the map, where it is and how it looks there. */
interface MarkerOnMap {
  position: LatLon;
  heading: number;
  stance: Stance;
  name: string;
  following: boolean;
  opacity?: number;
}

/** The marker the map shows, as it was last given: null for none. */
function markerOn(map: RecordingMap): MarkerOnMap | null {
  const data = map.data.get("current-position") as Feature<Point> | FeatureCollection<Point> | undefined;
  if (data?.type !== "Feature") return null;
  const [lon = 0, lat = 0] = data.geometry.coordinates;
  return { position: { lat, lon }, ...(data.properties as Omit<MarkerOnMap, "position">) };
}

/** Where the footprints the map shows were left, as it was last given them. */
function printsOn(map: RecordingMap): LatLon[] {
  const data = map.data.get("footprints") as FeatureCollection<Point> | undefined;
  return (data?.features ?? []).map(({ geometry: { coordinates: [lon = 0, lat = 0] } }) => ({ lat, lon }));
}

/** How old the map was told each footprint it shows is, by its id: undefined for a print not told yet. */
function printAges(map: RecordingMap): (number | undefined)[] {
  const data = map.data.get("footprints") as FeatureCollection<Point> | undefined;
  const states = map.featureStates.get("footprints");
  return (data?.features ?? []).map((print) => states?.get(print.id ?? "")?.age as number | undefined);
}

/** Whether every footprint the map shows was left by the Replay's marker, along the Period's walk, not at `HERE`. */
const replayPrintsOnly = (map: RecordingMap) => printsOn(map).every((print) => print.lon < 10);

describe("the marker and its footprints", () => {
  test("shows the explorer's marker at the Current Position on the Full Map, with the Heading, the Explorer's Name and whether the map follows it", () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.shownMap.facing(90);
    page.shownMap.explorerNamed("Ana");
    page.frame();

    expect(markerOn(page.map)).toEqual({ position: HERE, heading: 90, stance: "standing", name: "Ana", following: false });
    page.shownMap.following("currentPosition", true);
    page.shownMap.facing(180);
    page.frame();
    expect(markerOn(page.map)).toEqual({ position: HERE, heading: 180, stance: "standing", name: "Ana", following: true });
    expect(page.replayMarkerAt).toEqual([]);
  });

  test("draws the marker and the footprints told before the style has loaded once it has", () => {
    const page = started({ styleLoaded: false });
    page.shownMap.currentPosition(HERE);
    page.shownMap.moving(true);
    page.time.pass(1500);
    expect(page.map.given).toEqual([]);

    page.map.load();
    page.frame();

    expect(markerOn(page.map)).toMatchObject({ position: HERE });
    expect(printsOn(page.map)).toEqual([HERE, HERE]);
    expect(printAges(page.map).every((age) => age !== undefined && age > 0)).toBe(true);
  });

  test("turns the marker only once the explorer turned enough to be seen", () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.shownMap.facing(90);
    page.frame();

    page.shownMap.facing(91);
    expect(page.time.waiting).toBe(0);
    page.shownMap.facing(95);
    page.frame();
    expect(markerOn(page.map)).toMatchObject({ heading: 95 });
  });

  test("hides the marker when the Current Position is lost, and shows it again once it is known", async () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.frame();

    page.shownMap.currentPosition(null);
    page.frame();
    expect(markerOn(page.map)).toBeNull();
    const elsewhere = { lat: 1, lon: 51 };
    page.shownMap.currentPosition(elsewhere);
    page.frame();
    expect(markerOn(page.map)).toMatchObject({ position: elsewhere });

    // The Replay's marker tells where the explorer was, not where they are.
    await page.showPeriod(walk(3));
    page.shownMap.currentPosition(null);
    page.frame();
    expect(markerOn(page.map)).toMatchObject({ position: replayOf(page.mode).marker.position });
  });

  test("leaves footprints behind the explorer as they move, aging them, as the marker's feet step", () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.shownMap.moving(true);
    const stances = new Set<unknown>();

    for (let frame = 0; frame < 150; frame++) {
      page.frame();
      stances.add(markerOn(page.map)?.stance);
    }

    expect(printsOn(page.map)).toEqual([HERE, HERE]);
    expect(printAges(page.map).every((age) => age !== undefined && age > 0)).toBe(true);
    expect(stances).toEqual(new Set(["leftAhead", "standing", "rightAhead"]));
  });

  test("asks for no frames once the explorer stands still and the last print is gone", () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.frame();
    expect(page.time.waiting).toBe(0);

    page.shownMap.moving(true);
    page.time.pass(1500);
    page.shownMap.moving(false);
    page.time.pass(3000);

    expect(printsOn(page.map)).toEqual([]);
    expect(markerOn(page.map)).toMatchObject({ stance: "standing" });
    expect(page.time.waiting).toBe(0);
  });

  test("shows only the Replay's marker while a Period is shown, with the Explorer's Name and whether the map follows it, and the explorer's once it is left", async () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.shownMap.explorerNamed("Ana");
    page.shownMap.following("currentPosition", true);
    page.frame();

    await page.showPeriod(walk(3));
    page.frame();
    const { marker } = replayOf(page.mode);
    expect(markerOn(page.map)).toEqual({ ...marker, stance: "standing", name: "Ana", following: false, opacity: 1 });
    page.shownMap.following("replay", true);
    page.shownMap.explorerNamed("Bea");
    page.frame();
    expect(markerOn(page.map)).toEqual({ ...marker, stance: "standing", name: "Bea", following: true, opacity: 1 });

    page.shownMap.following("replay", false);
    page.mode.leave();
    page.frame();
    expect(markerOn(page.map)).toEqual({ position: HERE, heading: 0, stance: "standing", name: "Bea", following: true });
  });

  test("steps the Replay's marker's feet, leaving its short trail, as it plays", async () => {
    const page = closer();
    await page.showPeriod(walk(40, { metersApart: 100 }));
    page.mode.seek(0);
    page.mode.play();
    const stances = new Set<unknown>();

    for (let frame = 0; frame < 50; frame++) {
      page.frame();
      stances.add(markerOn(page.map)?.stance);
    }

    expect(printsOn(page.map).length).toBeGreaterThan(1);
    expect(printAges(page.map).every((age) => age !== undefined)).toBe(true);
    expect(stances.has("leftAhead") || stances.has("rightAhead")).toBe(true);
  });

  // 627561b: every print the Current Position left while a Period was shown emptied the footprints the Replay's marker
  // shares: its trail flickered as it played, and vanished at once when paused.
  test("leaves the Replay's footprints alone while the Current Position goes on leaving its own, playing or paused", async () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.shownMap.moving(true);
    page.time.pass(500);
    await page.showPeriod(walk(40, { metersApart: 100 }));
    expect(printsOn(page.map)).toEqual([]);
    page.mode.seek(0);
    page.mode.play();
    page.time.pass(300);
    expect(printsOn(page.map).length).toBeGreaterThan(0);

    for (let frame = 0; frame < 200; frame++) {
      if (frame % 100 === 0) page.shownMap.moving(true);
      page.frame();
      expect(replayOf(page.mode).playing).toBe(true);
      expect(printsOn(page.map).length).toBeGreaterThan(0);
      expect(replayPrintsOnly(page.map)).toBe(true);
    }
    page.mode.pause();
    for (let frame = 0; frame < 110; frame++) {
      if (frame % 100 === 0) page.shownMap.moving(true);
      page.frame();
      expect(printsOn(page.map).length).toBeGreaterThan(0);
      expect(replayPrintsOnly(page.map)).toBe(true);
    }
  });

  test("shows the Current Position's footprints again once the Period is left, as they are by then", async () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    page.shownMap.moving(true);
    page.time.pass(500);
    await page.showPeriod(walk(3));
    page.shownMap.moving(true);
    page.time.pass(1000);

    page.mode.leave();

    expect(printsOn(page.map)).toEqual([HERE, HERE]);
    page.frame();
    expect(printAges(page.map).every((age) => age !== undefined && age > 0)).toBe(true);
  });

  test("drops the last Replay's footprints and fade at once, changing the Period or leaving it", async () => {
    const page = closer();
    const period = walk(8, { unjoinedAt: 4 });
    await page.showPeriod(period);
    page.mode.seek(0);
    page.mode.play();
    page.time.pass(300);
    expect(printsOn(page.map).length).toBeGreaterThan(0);

    await page.showPeriod(walk(8, { unjoinedAt: 4, northMeters: 500 }), { from: "2024-05-02", to: "2024-05-02" });
    expect(printsOn(page.map)).toEqual([]);

    const [jump = 0] = replayOf(page.mode).jumps;
    page.mode.seek(0);
    page.mode.play();
    page.frame();
    page.mode.seek(jump - 1);
    page.time.pass(50);
    expect(markerOn(page.map)?.opacity).toBeLessThan(1);
    await page.showPeriod(period, { from: "2024-05-03", to: "2024-05-03" });
    page.frame();
    expect(markerOn(page.map)).toMatchObject({ position: replayOf(page.mode).marker.position, opacity: 1 });

    page.mode.play();
    page.time.pass(300);
    expect(printsOn(page.map).length).toBeGreaterThan(0);
    page.mode.leave();
    expect(printsOn(page.map)).toEqual([]);
  });

  test("tells where it draws the Replay's marker, each time, also while it fades where it jumps", async () => {
    const page = closer();
    await page.showPeriod(walk(8, { unjoinedAt: 4 }));
    page.frame();
    const [jump = 0] = replayOf(page.mode).jumps;
    page.mode.seek(0);
    page.mode.play();
    page.frame();
    page.mode.seek(jump - 1);
    let fadedAway = false;

    const told = page.replayMarkerAt.length;
    for (let frame = 0; frame < 60; frame++) {
      page.frame();
      const drawn = markerOn(page.map);
      expect(page.replayMarkerAt.at(-1)).toEqual(drawn?.position);
      if ((drawn?.opacity ?? 1) < 1 && drawn?.position.lon !== replayOf(page.mode).marker.position.lon) fadedAway = true;
    }
    expect(page.replayMarkerAt.length - told).toBeGreaterThan(30);
    expect(fadedAway).toBe(true);
  });

  test("asks for no frames once the Replay's marker settles, paused, while the Current Position stands still", async () => {
    const page = closer();
    page.shownMap.currentPosition(HERE);
    await page.showPeriod(walk(40, { metersApart: 100 }));
    page.mode.seek(0);
    page.mode.play();
    page.time.pass(300);
    page.mode.pause();

    page.time.pass(1500);

    expect(printsOn(page.map)).toEqual([]);
    expect(page.time.waiting).toBe(0);
  });
});

describe("the names' language", () => {
  test("shows the streets' and the Full Map's Known Places' names in the language chosen", async () => {
    const page = started();
    await page.answerFullMap();

    page.shownMap.speak("en");

    expect(page.map.layouts.get("street-names")?.["text-field"]).toEqual(["coalesce", ["get", "name:en"], ["get", "name"]]);
    expect(page.places.map((asked) => asked.language)).toEqual(["es", "en"]);
    expect(page.fogs).toHaveLength(1);
    await page.answerFullMap(fullMapZones(), fullMapPlaces("Corvel (en)"));
    expect(namesOn(page.map)).toEqual(["Corvel (en)"]);
  });

  test("shows the streets' names in the language chosen while the map loads once it is done", () => {
    const page = started({ styleLoaded: false });

    page.shownMap.speak("en");
    page.map.tilesLoading = true;
    page.map.load();
    expect(page.map.layouts.get("street-names")).toBeUndefined();
    page.map.tilesLoading = false;
    page.map.fire("idle");

    expect(page.map.layouts.get("street-names")?.["text-field"]).toEqual(["coalesce", ["get", "name:en"], ["get", "name"]]);
  });

  test("drops the Full Map's names told in a language no longer in use", async () => {
    const page = started();
    await page.answerFullMap();

    page.shownMap.speak("en");
    page.places[0]?.answer(fullMapPlaces("Corvel (late)"));
    await settle();

    expect(page.places[0]?.signal.aborted).toBe(true);
    expect(namesOn(page.map)).toEqual(["Corvel"]);
    page.places[1]?.answer(fullMapPlaces("Corvel (en)"));
    await settle();
    expect(namesOn(page.map)).toEqual(["Corvel (en)"]);
  });

  test("names a Period asked for in another language in the interface's, at the moment of the Replay shown", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3, { language: "en" });
    await page.showPeriod(period, { from: "2024-05-01", to: "2024-05-01" }, "en");
    page.mode.seek(0);
    page.frame();
    expect(namesOn(page.map)).toEqual([placeName(0, "en")]);

    expect(page.names.map((asked) => [asked.days, asked.language])).toEqual([[{ from: "2024-05-01", to: "2024-05-01" }, "es"]]);
    page.names[0]?.answer(renamed(period, "es"));
    await settle();
    page.frame();

    expect(namesOn(page.map)).toEqual([placeName(0, "es")]);
  });

  test("names the Period shown anew as the language changes, keeping the moment of its Replay", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);
    await page.showPeriod(period);
    page.mode.seek(0);
    page.frame();

    page.shownMap.speak("en");
    expect(page.names.map((asked) => asked.language)).toEqual(["en"]);
    page.names[0]?.answer(renamed(period, "en"));
    await settle();
    page.frame();

    expect(namesOn(page.map)).toEqual([placeName(0, "en")]);
    expect(replayOf(page.mode).moment).toBe(0);
  });

  test("keeps the Period's names as they were when naming them anew fails", async () => {
    const page = started();
    await page.answerFullMap();
    await page.showPeriod(walk(3));
    page.frame();

    page.shownMap.speak("en");
    page.names[0]?.fail(new Error("Asking for the Period failed: 500"));
    await settle();
    page.frame();

    expect(namesOn(page.map)).toEqual([placeName(0, "es"), placeName(1, "es")]);
    expect(zonesShown(page.map)).toBe("period");
  });

  test("drops the names of a Period that arrive once it was left or changed", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);
    await page.showPeriod(period);
    page.frame();
    page.shownMap.speak("en");

    const other = walk(3, { northMeters: 1000 });
    await page.showPeriod(other, { from: "2024-05-02", to: "2024-05-02" }, "en");
    page.names[0]?.answer(renamed(period, "en").map((place) => ({ ...place, name: "Late" })));
    await settle();
    page.frame();
    expect(page.names[0]?.signal.aborted).toBe(true);
    expect(namesOn(page.map)).toEqual([placeName(0, "es"), placeName(1, "es")]);

    page.mode.leave();
    await page.answerFullMap(fullMapZones(), fullMapPlaces("Corvel (en)"));
    page.frame();
    expect(namesOn(page.map)).toEqual(["Corvel (en)"]);
  });

  test("drops the names of a Period told in a language no longer in use", async () => {
    const page = started();
    await page.answerFullMap();
    const period = walk(3);
    await page.showPeriod(period);
    page.frame();

    page.shownMap.speak("en");
    page.shownMap.speak("es");
    page.names[0]?.answer(renamed(period, "en"));
    await settle();
    page.frame();

    expect(page.names).toHaveLength(1);
    expect(namesOn(page.map)).toEqual([placeName(0, "es"), placeName(1, "es")]);
  });
});

describe("the past's tone", () => {
  /** The map's paints of every layer as `skin` gives them. */
  const paintsOf = (skin: Skin) =>
    new Map(styleFor(skin, "es").layers.flatMap((layer) => (layer.paint ? [[layer.id, layer.paint as Record<string, unknown>]] : [])));
  /** Which tone the map's paints are in: the Skin's own, the past's, or none yet. */
  function paintedIn(map: RecordingMap): "skin" | "past" | "none" {
    if (map.paints.size === 0) return "none";
    const painted = JSON.stringify([...map.paints]);
    if (painted === JSON.stringify([...paintsOf(inThePast(cartographer))])) return "past";
    if (painted === JSON.stringify([...paintsOf(cartographer)])) return "skin";
    throw new Error("The map is painted in neither tone");
  }
  /** Which tone a Skin the page was told is in. */
  const toneOf = (skin: Skin | undefined) =>
    skin?.themeColor === cartographer.themeColor ? "skin" : skin?.themeColor === inThePast(cartographer).themeColor ? "past" : "other";

  test("is worn as a Period is shown, and the Skin's own colours once it is left: told once each way, not between Periods", async () => {
    const page = started();
    await page.answerFullMap();
    expect(page.tones).toEqual([]);
    expect(paintedIn(page.map)).toBe("none");

    await page.showPeriod(walk(3));
    expect(page.tones.map(toneOf)).toEqual(["past"]);
    expect(paintedIn(page.map)).toBe("past");

    page.frame();
    page.mode.seek(0);
    page.frame();
    await page.showPeriod(walk(3, { northMeters: 1000 }), { from: "2024-05-02", to: "2024-05-02" });
    page.frame();
    expect(page.tones.map(toneOf)).toEqual(["past"]);

    page.mode.leave();
    expect(page.tones.map(toneOf)).toEqual(["past", "skin"]);
    expect(paintedIn(page.map)).toBe("skin");

    page.shownMap.show({ kind: "fullMap" });
    expect(page.tones).toHaveLength(2);
  });

  test("leaves the Skin's own colours while only the dialog changes", async () => {
    const page = started();
    await page.answerFullMap();

    page.mode.open();
    page.mode.choose({ from: "2024-05-01", to: "2024-05-01" });
    page.mode.close();

    expect(page.tones).toEqual([]);
    expect(paintedIn(page.map)).toBe("none");
  });

  test("dresses the map in it once the style has loaded, for a Period shown before", async () => {
    const page = started({ styleLoaded: false });

    await page.showPeriod(walk(3));
    expect(page.tones.map(toneOf)).toEqual(["past"]);
    expect(paintedIn(page.map)).toBe("none");
    page.map.tilesLoading = true;
    page.map.load();

    expect(paintedIn(page.map)).toBe("past");
  });

  test("leaves the map undressed as it loads once the Period shown before was left", async () => {
    const page = started({ styleLoaded: false });
    await page.showPeriod(walk(3));
    page.mode.leave();

    page.map.load();

    expect(page.tones.map(toneOf)).toEqual(["past", "skin"]);
    expect(paintedIn(page.map)).toBe("none");
  });

  describe("and the map's images", () => {
    beforeEach(() => {
      vi.stubGlobal("ImageData", StubImageData);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** The one reddish pixel of the Skin's own images in these tests. */
    const OWN = [200, 100, 30, 255];
    const reddish = () => new ImageData(new Uint8ClampedArray(OWN), 1);
    /** The cartographer with two images of its own, built without a canvas: one the map asks for early, one late. */
    const withImages: Skin = { ...cartographer, images: { ...cartographer.images, early: reddish, late: reddish } };
    /** The pixels of the image the map holds by this name. */
    const pixelsOf = (map: RecordingMap, id: string) => [...(map.images.get(id)?.data ?? [])];

    test("builds those asked for late in the tone in use by then, and dresses anew those the map holds", async () => {
      const page = started({ skin: withImages });
      page.map.askImage("early");
      expect(pixelsOf(page.map, "early")).toEqual(OWN);

      await page.showPeriod(walk(3));
      const past = [...(inThePast(withImages).images.late?.().data ?? [])];
      expect(past).not.toEqual(OWN);
      expect(pixelsOf(page.map, "early")).toEqual(past);
      page.map.askImage("late");
      expect(pixelsOf(page.map, "late")).toEqual(past);

      page.mode.leave();
      expect(pixelsOf(page.map, "early")).toEqual(OWN);
      expect(pixelsOf(page.map, "late")).toEqual(OWN);
    });
  });

  test("changes no layer's data, nor the language of the names", async () => {
    const page = started({ styleLoaded: false });
    page.shownMap.speak("en");
    await page.showPeriod(walk(3));
    const since = page.map.given.length;

    page.map.load();

    expect(paintedIn(page.map)).toBe("past");
    expect(page.map.given.slice(since)).toEqual([]);
    page.map.fire("idle");
    page.frame();
    page.mode.leave();
    expect(paintedIn(page.map)).toBe("skin");
    expect(page.map.layouts.get("street-names")?.["text-field"]).toEqual(["coalesce", ["get", "name:en"], ["get", "name"]]);
  });
});
