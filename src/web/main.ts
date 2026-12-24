import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { MAX_LATITUDE } from "../shared/web-mercator.ts";
import {
  compassMove,
  nextFollowing,
  nextHeading,
  nextOpening,
  notFollowing,
  opening,
  turnedVisibly,
  unknownHeading,
  WORLD,
  type Camera,
  type CameraMove,
  type FollowingEvent,
  type HeadingReading,
  type OpeningEvent,
} from "./camera.ts";
import { watchCompass } from "./compass.ts";
import { sendLivePoints, setUpConnectorsSection } from "./connectors.ts";
import { locateCurrentPosition, positionAvailable, watchCurrentPosition } from "./current-position.ts";
import { setUpExplorerSection } from "./explorer.ts";
import { emptyTrail, heard, nextTrail, settled, stanceOf, type Stance } from "./footprints.ts";
import type { FogQueryResult } from "./fog.ts";
import { setUpGazetteerSection } from "./gazetteer.ts";
import { chosenLanguage, localeFor, type Language } from "./i18n/locale.ts";
import { textsFor, type Texts } from "./i18n/texts.ts";
import { setUpImportAction } from "./import-action.ts";
import { keptPointsIn } from "./kept-points.ts";
import { fetchKnownPlaces } from "./known-places.ts";
import { fetchHistory, type HistorySummary } from "./history.ts";
import type { LatLon } from "./lat-lon.ts";
import type { Import } from "./imports.ts";
import { fetchImports, showImports } from "./imports-list.ts";
import { fetchJournal, setUpJournalList } from "./journal.ts";
import { setUpLanguageSelector } from "./language-selector.ts";
import { setUpMapControls } from "./map-controls.ts";
import {
  ageFootprints,
  markerAt,
  provideImages,
  showCurrentPosition,
  showFootprints,
  showKnownPlaces,
  showNamesIn,
  showZones,
  styleFor,
} from "./map-layers.ts";
import { showTexts } from "./page-texts.ts";
import { setUpPanels } from "./panels.ts";
import { setUpPendingBar } from "./pending-bar.ts";
import { startPendingChanges } from "./pending-changes.ts";
import { RECORD_EVERY, startRecorder } from "./recorder.ts";
import { screenChoiceIn, startScreenKeeper } from "./screen-keeper.ts";
import { setUpSettingSliders } from "./setting-sliders.ts";
import { fetchSettings, saveSettings, SETTING_SLIDERS, SettingsFailed, type Settings } from "./settings.ts";
import { applyToInterface, DEFAULT_SKIN } from "./skins/index.ts";
import { viewQuery, type View } from "./view.ts";
import type { Visibility } from "./visibility.ts";

const skin = DEFAULT_SKIN;
applyToInterface(skin, document);

/** Where this device keeps the language chosen for the interface. */
const LANGUAGE_KEY = "fow.language";

/** Browser storage, where the browser allows it. */
function storage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

/** The interface's texts in `language`, in the browser's regional variant of it, under the Skin's Thematic Names. */
const textsIn = (language: Language): Texts => textsFor(localeFor(language, navigator.languages), skin.thematicNames);

let language = chosenLanguage(storage()?.getItem(LANGUAGE_KEY) ?? null);
let texts = textsIn(language);
showTexts(document, texts);

// MapLibre looks for its worker next to its own module, which bundling moves; point it at the emitted asset.
maplibregl.setWorkerUrl(workerUrl);

const map = new maplibregl.Map({
  container: "map",
  // A single world, so that one Fog polygon covers everything that can be shown.
  renderWorldCopies: false,
  ...mapOptionsFor(WORLD),
  style: styleFor(skin, language),
  locale: texts.mapControls,
  attributionControl: false,
});
provideImages(map, skin);
const mapControls = setUpMapControls(map);

/** The camera as MapLibre's camera options take it. */
function mapOptionsFor(camera: Camera): Pick<maplibregl.CameraOptions, "center" | "zoom" | "bearing"> {
  return { center: [camera.center.lon, camera.center.lat], zoom: camera.zoom, bearing: camera.bearing };
}

/** Moves the map's camera as asked. */
function moveMap({ to, animate }: CameraMove): void {
  if (animate) map.flyTo(mapOptionsFor(to));
  else map.jumpTo(mapOptionsFor(to));
}

// The map opens on the world, then on the last Point of the History, and on the Current Position once it is known,
// unless the user moved it meanwhile.
let openingState = opening();

/** Tells the opening what happened, and moves the map as it asks. */
function duringOpening(event: OpeningEvent): void {
  const next = nextOpening(openingState, event);
  openingState = next.state;
  if (next.move) moveMap(next.move);
}

// Only the user's own moves come with the event that caused them (a drag, a pinch, a wheel, a zoom button).
map.on("movestart", (event) => {
  if (event.originalEvent) duringOpening("userMoved");
});

// Tapping the explorer's marker makes the map follow them, keeping the Current Position at its centre as it moves,
// which the Skin shows. A drag stops it; a zoom or a turn keeps it, around the explorer, who is centred again once the
// gesture ends. The opening and the compass never start it, and it never interrupts a move, neither the user's nor
// a flight of the map: it centres the map on the explorer once the map is still.
let following = notFollowing();
/**
 * The user's own gesture moving the map now, if any: whether it dragged the map, whether two fingers or more were on
 * the screen, and whether it zoomed or turned the map. It may go on, gliding, after the fingers leave the screen.
 */
let gesture: { dragged: boolean; pinched: boolean; zoomed: boolean; rotated: boolean } | null = null;
/** Where the following asked the map to be centred while it moved, which waits until it is still. */
let centreWhenStill: LatLon | null = null;

/** Tells the following what happened, centres the map as it asks, and shows when it starts or stops. */
function duringFollowing(event: FollowingEvent): void {
  const wasOn = following.on;
  const next = nextFollowing(following, event);
  following = next.state;
  if (next.centre) centreOn(next.centre);
  if (following.on !== wasOn) {
    if (!following.on) centreWhenStill = null;
    zoomAroundCentre(following.on);
    drawCurrentPosition();
  }
}

/** Centres the map on the explorer, keeping its zoom and bearing: now if the map is still, else once it is. */
function centreOn(position: LatLon): void {
  if (gesture || map.isMoving()) centreWhenStill = position;
  else map.easeTo({ center: [position.lon, position.lat] });
}

/** Has the wheel and the pinch zoom the map around its centre, where the explorer is, or around the pointer. */
function zoomAroundCentre(aroundCentre: boolean): void {
  const options = aroundCentre ? { around: "center" as const } : undefined;
  // The wheel's handler keeps the options it was first enabled with.
  map.scrollZoom.disable();
  map.scrollZoom.enable(options);
  map.touchZoomRotate.enable(options);
}

/**
 * What the user's gesture did to the following, once it ended. A drag with one finger, or the mouse, moved the map away
 * from the explorer. Two fingers pan the map as they pinch or turn it, and may land one after the other: a gesture
 * with two of them on the screen at any moment is a pinch, which keeps it, as do the wheel and the zoom buttons.
 */
function followingEventOf(ended: NonNullable<typeof gesture>): FollowingEvent {
  if (ended.dragged && !ended.pinched) return "movedAway";
  return ended.rotated && !ended.zoomed ? "rotated" : "zoomed";
}

map.on("movestart", (event) => {
  if (event.originalEvent) gesture ??= { dragged: false, pinched: false, zoomed: false, rotated: false };
});
map.on("move", (event) => {
  const original = event.originalEvent;
  if (gesture && original && "touches" in original && original.touches.length > 1) gesture.pinched = true;
});
map.on("dragstart", (event) => {
  if (event.originalEvent && gesture) gesture.dragged = true;
});
map.on("zoomstart", (event) => {
  if (event.originalEvent && gesture) gesture.zoomed = true;
});
map.on("rotatestart", (event) => {
  if (event.originalEvent && gesture) gesture.rotated = true;
});
map.on("moveend", () => {
  const ended = gesture;
  gesture = null;
  if (ended) duringFollowing(followingEventOf(ended));
  // The map is still only once the move's listeners are done: the end of a turn may snap it north, and the user's
  // gesture may have interrupted a flight.
  queueMicrotask(() => {
    if (!centreWhenStill || gesture || map.isMoving()) return;
    const centre = centreWhenStill;
    centreWhenStill = null;
    if (following.on) map.easeTo({ center: [centre.lon, centre.lat] });
  });
});
map.on("click", (event) => {
  if (markerAt(map, event.point)) duringFollowing("markerTapped");
});

// The Current Position, drawn where it is known for as long as the app is open, turned to where the explorer faces:
// it moves the drawing, never the map, once the map opened on it. One known before the map is loaded is drawn as it
// loads.
let currentPosition: LatLon | null = null;
let heading = unknownHeading();
/** The Explorer's Name, which the Skin may show beside the Current Position: empty until the server tells it. */
let explorerName = "";
/** The heading the marker was last drawn with. */
let drawnHeading: number | null = null;
let markerDrawPending = false;

// The footprints the explorer leaves as they move, and the steps of the marker's feet: animated frame by frame while
// the explorer moves or a print still shows, and not at all once the trail settles.
let trail = emptyTrail();
/** The prints last drawn, and the stance the marker's feet were last drawn in. */
let drawnPrints = trail.prints;
let drawnStance: Stance = "standing";
let trailAnimating = false;

/**
 * Draws the Skin's marker as the Current Position, the heading, the feet's stance and the Explorer's Name now are, at
 * the next frame: once, however often asked.
 */
function drawCurrentPosition(): void {
  if (markerDrawPending) return;
  markerDrawPending = true;
  requestAnimationFrame((now) => {
    markerDrawPending = false;
    drawnHeading = heading.degrees;
    drawnStance = stanceOf(trail, now);
    showCurrentPosition(
      map,
      currentPosition && {
        position: currentPosition,
        heading: heading.degrees,
        stance: drawnStance,
        name: explorerName,
        following: following.on,
      },
    );
  });
}

/** Moves the trail on to this frame: leaves and drops prints, ages them, and steps the marker's feet. */
function animateTrail(now: number): void {
  trail = nextTrail(trail, now, currentPosition && { position: currentPosition, heading: heading.degrees ?? 0 });
  if (trail.prints !== drawnPrints) {
    drawnPrints = trail.prints;
    showFootprints(map, drawnPrints);
  }
  ageFootprints(map, trail.prints, now);
  if (stanceOf(trail, now) !== drawnStance) drawCurrentPosition();
  trailAnimating = !settled(trail, now);
  if (trailAnimating) requestAnimationFrame(animateTrail);
}

/** Learns whether the explorer is moving, and animates the trail while it is unsettled. */
function learnMovement(moving: boolean): void {
  trail = heard(trail, performance.now(), moving);
  if (!trailAnimating && !settled(trail, performance.now())) {
    trailAnimating = true;
    requestAnimationFrame(animateTrail);
  }
}

/** Learns which way the explorer faces, and turns the marker when it has turned enough to be seen. */
function learnHeading(reading: HeadingReading): void {
  heading = nextHeading(heading, reading);
  if (currentPosition && turnedVisibly(drawnHeading, heading.degrees)) drawCurrentPosition();
}

// The compass shows where north is, as the Skin draws it, and tapping it finds the explorer: it flies the map to the
// Current Position, facing north, or north over where the map opens while the Current Position is unknown, which
// the Skin's drawing dims. The tap leaves the opening alone: it asked to find the explorer, so a Current Position
// arriving later still flies the map there.
const compass = required("#compass");
const compassDrawing = required("#compass svg");
/** Whether the compass was last drawn dimmed; null until it is drawn. */
let compassDimmed: boolean | null = null;

/** Draws the compass as the Skin does, dimmed while the Current Position is unknown: only when that changes. */
function drawCompass(): void {
  const dimmed = currentPosition === null;
  if (dimmed === compassDimmed) return;
  compassDimmed = dimmed;
  compassDrawing.innerHTML = skin.compass.drawing(dimmed);
}

drawCompass();
map.on("rotate", () => {
  compass.style.setProperty("--bearing", `${String(-map.getBearing())}deg`);
});
compass.addEventListener("click", () => {
  moveMap(compassMove({ position: currentPosition, lastPoint }));
});

let deviceCompassWatched = false;
watchCurrentPosition({
  known(position, movement) {
    currentPosition = position;
    heading = nextHeading(heading, movement);
    learnMovement(movement !== "still");
    drawCurrentPosition();
    drawCompass();
    duringOpening({ position });
    duringFollowing({ position });
    // The device's compass only matters where the explorer is: on iOS, it is asked for once the Current Position is
    // known.
    if (!deviceCompassWatched) {
      deviceCompassWatched = true;
      watchCompass((degrees) => {
        learnHeading({ compass: degrees });
      });
    }
  },
  lost() {
    currentPosition = null;
    duringFollowing("lost");
    learnMovement(false);
    drawCurrentPosition();
    drawCompass();
  },
});
map.on("load", drawCurrentPosition);

/** What the map shows now, within the one world it shows: a rectangle and a zoom level. */
function currentView(): View {
  const bounds = map.getBounds();
  return {
    west: Math.max(bounds.getWest(), -180),
    south: Math.max(bounds.getSouth(), -MAX_LATITUDE),
    east: Math.min(bounds.getEast(), 180),
    north: Math.min(bounds.getNorth(), MAX_LATITUDE),
    zoom: map.getZoom(),
  };
}

let inFlightFogQuery: AbortController | undefined;

async function refreshFog(): Promise<void> {
  inFlightFogQuery?.abort();
  const controller = new AbortController();
  inFlightFogQuery = controller;

  try {
    const response = await fetch(`/api/fog?${viewQuery(currentView()).toString()}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`Fog Query failed: ${String(response.status)}`);
    const zones = (await response.json()) as FogQueryResult;
    showZones(map, zones);
  } catch (error) {
    if (!controller.signal.aborted) console.error(error);
  }
}

let inFlightKnownPlaces: AbortController | undefined;

/** Shows the names of the Known Places in view, in the interface's language. */
async function refreshKnownPlaces(): Promise<void> {
  inFlightKnownPlaces?.abort();
  const controller = new AbortController();
  inFlightKnownPlaces = controller;
  try {
    showKnownPlaces(map, await fetchKnownPlaces(currentView(), language, controller.signal));
  } catch (error) {
    if (!controller.signal.aborted) console.error(error);
  }
}

/** Shows the map anew, as the History, the Settings or the Gazetteer now make it. */
function refreshMap(): void {
  void refreshFog();
  void refreshKnownPlaces();
}

map.on("load", refreshMap);
map.on("moveend", refreshMap);

/** Finds an element the page is built with. */
function required(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`The page is missing ${selector}`);
  return element;
}

const panels = setUpPanels(required("#drawer"));
// Tapping the map closes the open panel.
map.on("click", () => {
  panels.dispatch("close");
});

const guide = required("#journal .guide");
const entriesSection = required("#journal .entries");
const importsSection = required("#settings .imports");

// Tapping a Journal Entry flies the map to it, with the panel out of the way.
const journalList = setUpJournalList(
  entriesSection,
  () => texts,
  (entry) => {
    panels.dispatch("close");
    // The user asked for this place: the Current Position, if it arrives later, mustn't take the map away from it,
    // nor the following, which this stops.
    duringOpening("userMoved");
    duringFollowing("movedAway");
    map.fitBounds(entry.bounds, { padding: 40, maxZoom: 12 });
  },
);

/** Whether the History is empty, as the server tells, and whether the Journal has entries. */
let historyEmpty = false;
/** The last Point of the History, as the server last told it: null while it is empty or untold. */
let lastPoint: LatLon | null = null;
let journalHasEntries = false;

/** The Journal's list makes way for the guide to the first Import, unless it has something to tell. */
function showJournalOrGuide(): void {
  guide.hidden = !historyEmpty;
  entriesSection.hidden = historyEmpty && !journalHasEntries;
}

let inFlightJournal: AbortController | undefined;

/** Shows the Journal, in the interface's language. */
async function refreshJournal(): Promise<void> {
  inFlightJournal?.abort();
  const controller = new AbortController();
  inFlightJournal = controller;
  try {
    const entries = await fetchJournal(language, controller.signal);
    journalList.show(entries);
    journalHasEntries = entries.length > 0;
    showJournalOrGuide();
  } catch (error) {
    if (!controller.signal.aborted) console.error(error);
  }
}

let imports: readonly Import[] = [];

/** Shows the Imports done. */
async function refreshImports(): Promise<void> {
  imports = await fetchImports();
  showImports(importsSection, imports, texts);
  importAction.know(imports);
}

/**
 * Learns from the server whether the History is empty, showing the guide to the first Import while it is, and where
 * it ends, where the compass takes the map while the Current Position is unknown.
 */
async function learnHistory(): Promise<HistorySummary> {
  const history = await fetchHistory();
  historyEmpty = history.empty;
  lastPoint = history.lastPoint;
  showJournalOrGuide();
  return history;
}

/** Shows the map and the Journal anew, as the History and the Settings now make them. */
function redrawFromHistory(): void {
  refreshMap();
  void refreshJournal();
}

const importAction = setUpImportAction(
  required("#journal .import"),
  () => texts,
  () => {
    redrawFromHistory();
    refreshImports().catch(console.error);
    learnHistory().catch(console.error);
  },
);

// A value changed in the Settings panel is only a Pending Change, until applied from the bar at the panel's foot, and is
// dropped when the panel closes. Applying the Settings stores them in one request, and recomputes the map and the
// Journal without a new Import.
const pendingChanges = startPendingChanges<Settings>({
  stores: [
    {
      keys: SETTING_SLIDERS.map(({ name }) => name),
      async store(changes, inForce) {
        try {
          // Every Setting is known before any can be changed.
          const settings = await saveSettings({ ...(inForce as Settings), ...changes });
          redrawFromHistory();
          return settings;
        } catch (error) {
          if (!(error instanceof SettingsFailed)) console.error(error);
          throw error;
        }
      },
    },
  ],
  onChange() {
    settingSliders.show(pendingChanges.state);
    pendingBar.show(pendingChanges.state);
  },
});
const settingSliders = setUpSettingSliders(required("#settings .exploration"), () => texts, pendingChanges);
const pendingBar = setUpPendingBar<Settings>(
  required("#settings > .pending"),
  required("#settings > .pending-told"),
  () => texts,
  pendingChanges,
  {
    redraws: (changes) => SETTING_SLIDERS.some(({ name }) => name in changes),
    reasonOf: (failure, t) => t.settingsFailure(failure instanceof SettingsFailed ? failure.status : null),
    focusWhenGone: required("#settings-heading"),
  },
);
panels.onChange((open, before) => {
  if (open === "settings") {
    pendingChanges.opened();
    // What happened while the panel was closed (a failure, say) is told again now that it can be heard.
    pendingBar.retell();
  } else if (before === "settings") pendingChanges.closed();
});
fetchSettings()
  .then((settings) => {
    pendingChanges.know(settings);
  })
  .catch(console.error);

// The Explorer's Name is no Setting: a change of it redraws the Current Position alone.
const explorerSection = setUpExplorerSection(required("#settings .explorer"), () => texts, (name) => {
  explorerName = name;
  drawCurrentPosition();
});

// A Gazetteer just loaded may know places the map and the Journal named none of.
const gazetteerSection = setUpGazetteerSection(
  required("#settings .gazetteer"),
  () => texts,
  () => {
    void refreshKnownPlaces();
    void refreshJournal();
  },
);

/** Whether the app is in view. */
const inView = (): boolean => document.visibilityState === "visible";

/** The app's visibility, as the recorder and the screen's keeper are given it. */
const visibility: Visibility = {
  visible: inView,
  onChange(listener) {
    document.addEventListener("visibilitychange", listener);
  },
};

// Live Exploration, where the browser gives this device's position: while the app is in view and Live Exploration is
// on, the Current Position is recorded every 10 seconds, in Live Sessions, and the Fog and the Known Places are redrawn
// after each batch the server accepts, so the explorer watches the map clear as they go. The Journal follows when it
// is next shown. What couldn't be sent yet is kept in browser storage, to be sent when the connection comes back, or
// when the app next opens.
const recorder = positionAvailable()
  ? startRecorder({
      clock: {
        now: () => Date.now(),
        every(ms, tick) {
          const timer = setInterval(tick, ms);
          return () => {
            clearInterval(timer);
          };
        },
      },
      // A fix measured within half the interval, so that no two Points recorded share one.
      locate: () => locateCurrentPosition(RECORD_EVERY / 2),
      visibility,
      newSession: () => crypto.randomUUID(),
      send: sendLivePoints,
      accepted: refreshMap,
      kept: keptPointsIn(storage()),
      onReconnect(listener) {
        window.addEventListener("online", listener);
      },
    })
  : null;

// The Import action offers the links the Connectors section lists, as they change. A change of a link's kind
// recomputes the map and the Journal without a new Import, like a change of Settings. Live Exploration's row tells
// whether this device can record at all, and the recorder records as it is turned, here or on another device.
const connectorsSection = setUpConnectorsSection(
  required("#settings section.connectors"),
  () => texts,
  positionAvailable(),
  (links) => {
    importAction.offer(links);
  },
  (live) => {
    recorder?.turn(live.on);
  },
  redrawFromHistory,
);

// Back in view, the Connectors are listed anew: Live Exploration may have been turned off or on on another device,
// and has recorded more. Meanwhile, and without a connection to ask, the recorder goes on as it was last told: at
// worst, a Point or two recorded after Live Exploration was turned off elsewhere.
document.addEventListener("visibilitychange", () => {
  if (inView()) connectorsSection.relist();
});

/**
 * Keeps the screen on while the app is in view, where the browser can (only in a secure context: HTTPS, or localhost),
 * unless the switch is off on this device. Elsewhere the switch stays disabled, and says why.
 */
function setUpScreenSwitch(section: HTMLElement): void {
  const input = section.querySelector("input");
  const hint = section.querySelector<HTMLElement>(".hint");
  const unavailable = section.querySelector<HTMLElement>(".unavailable");
  if (!input || !hint || !unavailable) throw new Error("The screen's section is missing its switch or what it says");
  if (!("wakeLock" in navigator)) {
    // Why it can't be used takes the place of what it does, also for a screen reader.
    hint.hidden = true;
    unavailable.hidden = false;
    input.setAttribute("aria-describedby", unavailable.id);
    return;
  }
  const choice = screenChoiceIn(storage());
  const keeper = startScreenKeeper(
    {
      keepScreenOn: () => navigator.wakeLock.request("screen"),
      visibility,
      onTouch(listener) {
        // Captured, so that whatever handles the touch can't keep it from being heard.
        document.addEventListener("pointerdown", listener, { capture: true });
      },
    },
    choice.read(),
  );
  input.checked = choice.read();
  input.disabled = false;
  input.addEventListener("change", () => {
    choice.keep(input.checked);
    keeper.turn(input.checked);
  });
}

setUpScreenSwitch(required("#settings .screen"));

/** Switches the whole interface, and the map's names, to `chosen`, and keeps the choice on this device. */
function switchLanguage(chosen: Language): void {
  language = chosen;
  storage()?.setItem(LANGUAGE_KEY, chosen);
  texts = textsIn(chosen);
  showTexts(document, texts);
  showImports(importsSection, imports, texts);
  importAction.retell();
  journalList.retell();
  settingSliders.retell();
  pendingBar.retell();
  explorerSection.retell();
  gazetteerSection.retell();
  connectorsSection.retell();
  mapControls.localize(texts);
  void refreshKnownPlaces();
  void refreshJournal();
  // The style takes the names' language from its start; until it is loaded, it can't take another.
  if (map.isStyleLoaded()) showNamesIn(map, chosen);
  else map.once("idle", () => {
    showNamesIn(map, language);
  });
}

setUpLanguageSelector(required("#settings .language select") as HTMLSelectElement, language, switchLanguage);

void refreshJournal();

refreshImports().catch(console.error);

// With an empty History, the Journal greets the user with how to make the first Import. Until the Current Position is
// known, the map shows the last Point of the History.
learnHistory()
  .then((history) => {
    if (history.empty && !panels.open) panels.dispatch({ flap: "journal" });
    duringOpening({ lastPoint: history.lastPoint });
  })
  .catch((error: unknown) => {
    console.error(error);
    // Without knowing where the History ends, the map stays on the world, and flies to the Current Position from it.
    duringOpening({ lastPoint: null });
  });

// Installable as an app, where the browser allows it: only in a secure context (HTTPS, or localhost) is there a
// service worker to register. The development server builds none.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(console.error);
}
