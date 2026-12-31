import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { MAX_LATITUDE, mercatorX, mercatorY } from "../shared/web-mercator.ts";
import type { Period } from "../shared/period.ts";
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
import { ConnectorRequestFailed, sendLivePoints, setUpConnectorsSection, type LiveValues } from "./connectors.ts";
import { locateCurrentPosition, positionAvailable, watchCurrentPosition } from "./current-position.ts";
import { setUpEditingSheet } from "./editing-sheet.ts";
import { ExplorerRequestFailed, fetchExplorer, saveExplorer, sameExplorerName, setUpExplorerSection, type ExplorerValues } from "./explorer.ts";
import { emptyTrail, heard, nextTrail, settled, stanceOf, type Print, type Stance } from "./footprints.ts";
import type { FogQueryResult } from "./fog.ts";
import { setUpGazetteerSection } from "./gazetteer.ts";
import { chosenLanguage, localeFor, type Language } from "./i18n/locale.ts";
import { textsFor, type Texts } from "./i18n/texts.ts";
import { dayOf, setUpImportAction } from "./import-action.ts";
import { keptPointsIn } from "./kept-points.ts";
import { fetchKnownPlaces } from "./known-places.ts";
import { fetchHistory, type HistorySummary } from "./history.ts";
import type { LatLon } from "./lat-lon.ts";
import type { Import } from "./imports.ts";
import { fetchImports, showImports } from "./imports-list.ts";
import { fetchJournal, setUpJournalList } from "./journal.ts";
import { setUpLanguageSelector, type LanguageValues } from "./language-selector.ts";
import { setUpMapControls } from "./map-controls.ts";
import type { IgnoringPreview } from "../shared/ignoring-preview.ts";
import { fetchIgnoringPreview, zonesAsLeft } from "./ignoring-preview.ts";
import { fetchIgnoring, fetchPointsAround, startingRadius, startMapEditing, type EditingStep } from "./map-editing.ts";
import {
  ageFootprints,
  markerAt,
  dressMap,
  provideImages,
  showCurrentPosition,
  showEditCircle,
  showIgnoringPreview,
  showFootprints,
  showKnownPlaces,
  showNamesIn,
  showZones,
  styleFor,
} from "./map-layers.ts";
import { showTexts } from "./page-texts.ts";
import { boundsOf, periodFog, type MercatorView, type PeriodFog } from "./period-fog.ts";
import { periodNames, type PeriodNames, type PlaceNames } from "./period-names.ts";
import { setUpRediscoverView } from "./rediscover-view.ts";
import { lookAt, settledLook, startLook, type MarkerLook } from "./replay-marker.ts";
import { fetchDaysWithPoints, fetchPeriod, PeriodRequestFailed, startRediscovering, type ReplayState, type ShownPeriod } from "./rediscovering.ts";
import { setUpPanels } from "./panels.ts";
import { setUpPendingBar } from "./pending-bar.ts";
import { startPendingChanges, type ValueStore } from "./pending-changes.ts";
import { RECORD_EVERY, startRecorder } from "./recorder.ts";
import { screenChoiceIn, startScreenKeeper } from "./screen-keeper.ts";
import { setUpScreenSwitch, type ScreenValues } from "./screen-switch.ts";
import { setUpSettingSliders } from "./setting-sliders.ts";
import { fetchSettings, saveSettings, SETTING_SLIDERS, SettingsFailed, type SettingName, type Settings } from "./settings.ts";
import { applyToInterface, DEFAULT_SKIN } from "./skins/index.ts";
import { inThePast, type Skin } from "./skins/skin.ts";
import { viewQuery, type View } from "./view.ts";
import type { Visibility } from "./visibility.ts";

const skin = DEFAULT_SKIN;
applyToInterface(skin, document);

/** The Skin in its tone of the past, which the map and the interface wear while a Period is shown. */
const skinInThePast = inThePast(skin);
/** The Skin the map, the marker and the interface wear now: the Skin itself, or its tone of the past. */
let skinShown: Skin = skin;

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
provideImages(map, () => skinShown);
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
// a flight of the map: it centres the map on the explorer once the map is still. While a Period is shown, the Replay's
// marker takes the Current Position's place: tapping it makes the map keep it at its centre as the Replay plays, by the
// same rules, and the two followings never mix.
let following = notFollowing();
/** The following of the Replay's marker, while a Period is shown: off as one is shown, and when it is left. */
let replayFollowing = notFollowing();
/**
 * The user's own gesture moving the map now, if any: whether it dragged the map, whether two fingers or more were on
 * the screen, and whether it zoomed or turned the map. It may go on, gliding, after the fingers leave the screen.
 */
let gesture: { dragged: boolean; pinched: boolean; zoomed: boolean; rotated: boolean } | null = null;
/** Where the following asked the map to be centred while it moved, which waits until it is still. */
let centreWhenStill: LatLon | null = null;

/** What the map follows: the Current Position, or the Replay's marker. */
type Followed = "currentPosition" | "replay";

/** Whether the map follows what it shows now: the Replay's marker while a Period is shown, else the Current Position. */
const followingNow = (): boolean => (periodShown() ? replayFollowing.on : following.on);

/**
 * Tells the following of what the map shows (or of `followed`, as the Current Position's own news is for its following
 * whatever the map shows) what happened, centres the map as it asks, and shows when it starts or stops.
 */
function duringFollowing(event: FollowingEvent, followed: Followed = periodShown() ? "replay" : "currentPosition"): void {
  const before = followed === "replay" ? replayFollowing : following;
  const next = nextFollowing(before, event);
  if (followed === "replay") replayFollowing = next.state;
  else following = next.state;
  // The Replay's marker moves at every frame, and the map goes with it at once: only a tap on it flies.
  if (next.centre) centreOn(next.centre, followed === "currentPosition" || typeof event !== "object");
  if (next.state.on !== before.on) {
    if (!next.state.on) centreWhenStill = null;
    zoomAroundCentre(next.state.on);
    drawCurrentPosition();
  }
}

/**
 * Centres the map on what it follows, keeping its zoom and bearing: now if the map is still, else once it is. In a
 * flight, or at once.
 */
function centreOn(position: LatLon, animated: boolean): void {
  if (gesture || map.isMoving()) centreWhenStill = position;
  else if (animated) map.easeTo({ center: [position.lon, position.lat] });
  else map.jumpTo({ center: [position.lon, position.lat] });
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
    if (!followingNow()) return;
    if (periodShown()) map.jumpTo({ center: [centre.lon, centre.lat] });
    else map.easeTo({ center: [centre.lon, centre.lat] });
  });
});
map.on("click", (event) => {
  if (!editingMap() && markerAt(map, event.point)) duringFollowing("markerTapped");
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
    // While a Period is shown, the Current Position is hidden, and its Replay's marker shows where the explorer was:
    // only one marker is ever on the map.
    const { replay } = rediscovering.state;
    if (replay) {
      drawReplayMarker(replay, now);
      return;
    }
    showCurrentPosition(
      map,
      currentPosition && !periodShown()
        ? {
            position: currentPosition,
            heading: heading.degrees,
            stance: drawnStance,
            name: explorerName,
            following: following.on,
          }
        : null,
    );
  });
}

/** What the Replay's marker looked like last, and the prints it left, which are drawn only when they change. */
let replayLook: MarkerLook = startLook();
let replayPrintsDrawn: readonly Print[] = [];

/**
 * Draws the Replay's marker as the Skin's, as it looks this frame: faded where it jumps, its feet stepping, with the
 * short trail of footprints behind it, and the map centred on it while it follows it. Drawn at the next frames for as
 * long as something about it changes by itself.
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
  const { position, heading, stance, opacity, prints } = next.appearance;
  if (prints !== replayPrintsDrawn) {
    replayPrintsDrawn = prints;
    showFootprints(map, prints);
  }
  ageFootprints(map, prints, now);
  showCurrentPosition(map, { position, heading, stance, name: explorerName, following: replayFollowing.on, opacity });
  // The map goes where the marker is drawn, which isn't where the Replay says while it fades out, so that it never
  // leaves the marker behind.
  duringFollowing({ position }, "replay");
  if (!settledLook(replayLook)) drawCurrentPosition();
}

/** Forgets what the Replay's marker looked like and followed, as a Period is shown or left. */
function resetReplayMarker(): void {
  const wasFollowing = replayFollowing.on;
  replayFollowing = notFollowing();
  replayLook = startLook();
  replayPrintsDrawn = [];
  if (wasFollowing) {
    centreWhenStill = null;
    zoomAroundCentre(false);
  }
}

/** Moves the trail on to this frame: leaves and drops prints, ages them, and steps the marker's feet. */
function animateTrail(now: number): void {
  trail = nextTrail(trail, now, currentPosition && { position: currentPosition, heading: heading.degrees ?? 0 });
  // While a Period is shown, the prints on the map are its Replay's marker's, left as they are: the Current Position's
  // come back once it is left.
  if (trail.prints !== drawnPrints) {
    drawnPrints = trail.prints;
    if (!periodShown()) showFootprints(map, drawnPrints);
  }
  if (!periodShown()) ageFootprints(map, trail.prints, now);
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
  compassDrawing.innerHTML = skinShown.compass.drawing(dimmed);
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
    duringFollowing({ position }, "currentPosition");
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
    duringFollowing("lost", "currentPosition");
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
/** The zones in view, as the Fog Query last told them. */
let fogZones: FogQueryResult | null = null;

/**
 * Shows the zones in view: as they are, or, while editing the map shows it so, as ignoring the Points chosen would
 * leave them.
 */
function drawZones(): void {
  if (!fogZones) return;
  const { preview } = editing.state;
  let shown = fogZones;
  if (preview.status === "told" && preview.asLeft) {
    try {
      shown = zonesAsLeft(fogZones, preview.told);
    } catch (error) {
      // Geometry the clipping can't take: the map is shown as it is, and told so, rather than showing something wrong.
      console.error(error);
      editing.showAsLeft(false);
      return;
    }
  }
  showZones(map, shown);
}

/** Shows the full map's zones in view, as the Fog Query tells them; none while a Period is shown. */
async function refreshFog(): Promise<void> {
  inFlightFogQuery?.abort();
  if (periodShown()) return;
  const controller = new AbortController();
  inFlightFogQuery = controller;

  try {
    const response = await fetch(`/api/fog?${viewQuery(currentView()).toString()}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`Fog Query failed: ${String(response.status)}`);
    const told = (await response.json()) as FogQueryResult;
    if (periodShown()) return;
    fogZones = told;
    drawZones();
  } catch (error) {
    if (!controller.signal.aborted) console.error(error);
  }
}

let inFlightKnownPlaces: AbortController | undefined;

/** Shows the names of the Known Places in view, in the interface's language; none while a Period is shown. */
async function refreshKnownPlaces(): Promise<void> {
  inFlightKnownPlaces?.abort();
  if (periodShown()) return;
  const controller = new AbortController();
  inFlightKnownPlaces = controller;
  try {
    const told = await fetchKnownPlaces(currentView(), language, controller.signal);
    if (periodShown()) return;
    showKnownPlaces(map, told);
  } catch (error) {
    if (!controller.signal.aborted) console.error(error);
  }
}

/**
 * Shows the map anew, as the History, the Settings or the Gazetteer now make it; once back on the full map, while a
 * Period is shown.
 */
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

/** Whether the History is empty, as the server tells, once it has told; and whether the Journal has entries. */
let historyKnown = false;
let historyEmpty = false;
/** The last Point of the History, as the server last told it: null while it is empty or untold. */
let lastPoint: LatLon | null = null;
let journalHasEntries = false;

/** The Journal's list makes way for the guide to the first Import, unless it has something to tell. */
function showJournalOrGuide(): void {
  guide.hidden = !historyEmpty;
  entriesSection.hidden = historyEmpty && !journalHasEntries;
  // Editing an empty History's map, or rediscovering any of its days, would have no effect.
  editMapButton.hidden = !historyKnown || historyEmpty;
  rediscoverButton.hidden = !historyKnown || historyEmpty;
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
  historyKnown = true;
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

// Editing the map: "Edit map", in the Journal, closes the panel and asks for a tap on the map, which places a circle
// there, or moves it, and does nothing else it usually does; the map can still be moved and zoomed. The days with Points
// within the circle are then chosen in a sheet at the map's foot, which the panels, their flaps and the compass give way
// to. The circle is one of the map's layers. Leaving, in any way, drops it all, and gives the map back as it was.
// Once the Points chosen are ignored, editing ends, and the map, its Known Places and the Journal are loaded again.
const editMapButton = required("#journal .edit-map");
/** The preview of ignoring the Points chosen that the map shows the zones as left by, if any. */
let zonesLeftBy: IgnoringPreview | null = null;
/** The step of editing the map last shown. */
let editingStepShown: EditingStep = "off";
const editing = startMapEditing({
  askDays: fetchPointsAround,
  askPreview: (choice, signal) => fetchIgnoringPreview(choice, language, signal),
  ignore: fetchIgnoring,
  onChange() {
    const { state } = editing;
    // Editing ends after ignoring only once the Points are ignored.
    const ignored = editingStepShown === "ignoring" && state.step === "off";
    editingStepShown = state.step;
    document.body.toggleAttribute("data-editing", state.step !== "off");
    editingSheet.show(state);
    showEditCircle(map, state.circle);
    const { preview } = state;
    showIgnoringPreview(map, preview.status === "told" ? { preview: preview.told, asLeft: preview.asLeft } : null);
    // The zones are worked out again only as the map shows them otherwise: as left, by another preview, or as they are.
    // Once ignored, the map stays as it was left until the Fog Query tells it anew, rather than showing the zones before.
    const leftBy = preview.status === "told" && preview.asLeft ? preview.told : null;
    if (leftBy !== zonesLeftBy) {
      zonesLeftBy = leftBy;
      if (!ignored) drawZones();
    }
  },
  onIgnored(points) {
    tellBriefly(texts.editIgnored(points));
    required('#drawer .flap[data-panel="journal"]').focus();
    redrawFromHistory();
    // Live Exploration's Points in the Connectors list leave the Ignored Points out.
    connectorsSection.relist();
    // Ignoring all of it leaves the History empty: the app shows what it shows for an empty one, as on opening.
    learnHistory()
      .then((history) => {
        if (history.empty && !panels.open) panels.dispatch({ flap: "journal" });
      })
      .catch(console.error);
  },
});
const editingSheet = setUpEditingSheet(required("#editing"), () => texts, editing, leaveEditing);

/** Whether the map is being edited: a tap on it places the circle, and does nothing else. */
function editingMap(): boolean {
  return editing.state.step !== "off";
}

/** Leaves editing the map, dropping everything, with the focus back on the Journal's flap; not while ignoring. */
function leaveEditing(): void {
  if (editing.state.step === "ignoring") return;
  editing.leave();
  required('#drawer .flap[data-panel="journal"]').focus();
}

const toldBriefly = required("#told-briefly");
/** How long a brief message stays, in milliseconds. */
const BRIEFLY_MS = 5000;
let brieflyTimer: ReturnType<typeof setTimeout> | undefined;

/** Tells `text` for a few seconds at the map's foot, and to screen readers. */
function tellBriefly(text: string): void {
  clearTimeout(brieflyTimer);
  toldBriefly.textContent = text;
  brieflyTimer = setTimeout(() => {
    toldBriefly.textContent = "";
  }, BRIEFLY_MS);
}

editMapButton.addEventListener("click", () => {
  // Editing the map and rediscovering a Period are never on at once.
  if (rediscovering.state.step !== "off") return;
  panels.dispatch("close");
  // The user is about to choose a place: the Current Position mustn't take the map away from it.
  duringOpening("userMoved");
  duringFollowing("movedAway");
  editing.begin();
  editingSheet.focus();
});
map.on("click", (event) => {
  // While confirming or ignoring, the choice stays as it is: a tap does nothing.
  const { step } = editing.state;
  if (step !== "placing" && step !== "choosing") return;
  const { lng, lat } = event.lngLat.wrap();
  const metersPerPixel = event.lngLat.distanceTo(map.unproject([event.point.x + 1, event.point.y]));
  editing.tap({ lat, lon: lng }, startingRadius(metersPerPixel));
  // On a phone, the sheet at the map's foot leaves the circle in view.
  const shift = editingSheet.uncovering(event.point, map.getContainer().getBoundingClientRect());
  if (shift) map.panBy(shift);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && editingMap()) leaveEditing();
});

// Rediscovering a Period: "Rediscover", in the Journal, opens a dialog choosing a first and a last day; once their
// Period is told, the map shows only what its Points clear, as if the rest of the History didn't exist, all of it
// cleared and framed, with a bar at its foot holding the Period's days and the way back to the full map. The panels,
// their flaps and the compass give way to the bar, the Current Position is hidden, and Following stops; Live
// Exploration goes on recording, and what it records shows once back on the full map. The Period is kept in memory
// only: reloading the page opens the full map.
const rediscoverButton = required("#journal .rediscover");
/** The Settings in force, as the server last told them: what the zones of a Period follow. */
let settingsInForce: Settings | null = null;

/**
 * The Settings in force, asked for again if they aren't known yet: a Period is shown only with them. Failing to have
 * them fails as asking for the Period does.
 */
async function knownSettings(): Promise<Settings> {
  if (settingsInForce) return settingsInForce;
  try {
    settingsInForce = await fetchSettings();
  } catch (error) {
    throw new PeriodRequestFailed(
      error instanceof SettingsFailed && error.status !== null
        ? { reason: "failed", status: error.status }
        : { reason: "unreachable" },
    );
  }
  return settingsInForce;
}
/**
 * The Period shown, its Fog, and the names of its Known Places (told anew in another language as it changes), once
 * drawn; and the moment of its Replay last asked to be drawn.
 */
let periodDrawn: { shown: ShownPeriod; fog: PeriodFog; names: PeriodNames } | null = null;
let drawnReplay: ReplayState | null = null;
/** The language each Period's places were named in when the API told it. */
const periodLanguages = new WeakMap<Period, Language>();
/** The names of the Known Places last given to the map for the Period, and the request that tells them in another language. */
let periodNamesShown: PlaceNames | null = null;
let inFlightPeriodNames: AbortController | undefined;
/**
 * The Period's zones last given to the map, whether the streets' names were shown for them, and when the names last
 * followed them and the zones were last worked out. While the Replay plays, the names follow the zones only now and
 * then: working them out at every frame would slow the map down.
 */
let periodZonesShown: FogQueryResult | null = null;
let periodStreetNamesShown = false;
let periodStreetNamesShownAt = -Infinity;
let periodZonesAskedAt = -Infinity;
/**
 * How often, at most, the zones are worked out while the Replay plays, and the streets' names follow the Explored
 * Zone, in milliseconds. Paused, or once it ends, they are shown at once.
 */
const PLAYING_ZONES_MS = 50;
const PLAYING_NAMES_MS = 1500;
let periodDrawPending = false;
/**
 * Whether the map has loaded its style, and so can take zones. Not `isStyleLoaded()`, which also waits for every tile
 * in view: the Period must follow the map while it moves into places still loading.
 */
let mapLoaded = false;

/** Whether the map shows a Period rather than the full map. */
function periodShown(): boolean {
  return rediscovering.state.shown !== null;
}

/** What the map shows now, in normalized Web Mercator. */
function mercatorView(): MercatorView {
  const { west, south, east, north, zoom } = currentView();
  return { x0: mercatorX(west), y0: mercatorY(north), x1: mercatorX(east), y1: mercatorY(south), zoom };
}

/**
 * Draws the Period's zones in view at the next frame: once, however often asked. Before the map has loaded its style,
 * it can't take them: they are drawn once it has.
 */
function drawPeriod(): void {
  if (periodDrawPending) return;
  periodDrawPending = true;
  requestAnimationFrame(() => {
    periodDrawPending = false;
    if (!periodDrawn || !mapLoaded) return;
    const { shown, fog, names: placeNames } = periodDrawn;
    const { replay } = rediscovering.state;
    const now = performance.now();
    // While the Replay plays, the zones are worked out only so often, at most, whether they changed or not: even the
    // same ones take a while to tell apart, and the map loads the tiles of new ones anew. A later frame draws them, as
    // they are then.
    // Held, as while dragging, it draws no later frame by itself: every draw is the latest moment, at once.
    const running = replay?.playing === true && !replay.held;
    if (running && now - periodZonesAskedAt < PLAYING_ZONES_MS) return;
    periodZonesAskedAt = now;
    const moment = replay?.moment ?? shown.period.size - 1;
    const zones = fog.zonesAt(mercatorView(), moment);
    // Zones that show what was shown already aren't given to the map again.
    const streetNames = !running || now - periodStreetNamesShownAt >= PLAYING_NAMES_MS;
    if (zones !== periodZonesShown || (streetNames && !periodStreetNamesShown)) {
      showZones(map, zones, { names: streetNames });
      periodZonesShown = zones;
      periodStreetNamesShown = streetNames;
      if (streetNames) periodStreetNamesShownAt = now;
    }
    // The Known Places the Replay has made known by this moment: the same names aren't given to the map again.
    const told = placeNames.at(moment, currentView());
    if (told !== periodNamesShown) {
      showKnownPlaces(map, told);
      periodNamesShown = told;
    }
  });
}

/** The room the bar takes at the map's foot, in pixels, for framing what lies above it. */
function barHeight(): number {
  return required("#period-bar").getBoundingClientRect().height;
}

/** Frames everything the Period clears, above the bar. */
function framePeriod(period: Period): void {
  const bounds = boundsOf(period);
  if (!bounds) return;
  const [west, south, east, north] = bounds;
  map.fitBounds(
    [
      [west, south],
      [east, north],
    ],
    { padding: { top: 48, right: 32, bottom: 32 + barHeight(), left: 32 }, maxZoom: 16 },
  );
}

/**
 * Dresses the map, the marker, the compass and the interface in this Skin: the Skin itself, or its tone of the past. Before
 * the map has loaded its style, it is dressed once it has.
 */
function dressIn(next: Skin): void {
  if (next === skinShown) return;
  skinShown = next;
  applyToInterface(next, document);
  compassDimmed = null;
  drawCompass();
  if (mapLoaded) dressMap(map, next, language);
}

/** Shows the map as rediscovering now asks: a Period alone, or the full map once more. */
function followRediscovering(): void {
  const { shown, replay } = rediscovering.state;
  // The same Period as drawn, or still none: while only the dialog changes, the full map stays as it is.
  if (shown === (periodDrawn?.shown ?? null)) {
    // The Replay moved on: its marker and the Fog it has cleared, drawn at the next frame, as it is then.
    if (replay !== drawnReplay) {
      drawnReplay = replay;
      drawPeriod();
      drawCurrentPosition();
    }
    return;
  }
  drawnReplay = replay;
  resetReplayMarker();
  document.body.toggleAttribute("data-rediscovering", shown !== null);
  // The past reads in its own tone, which the full map brings back as it is left.
  dressIn(shown ? skinInThePast : skin);
  inFlightPeriodNames?.abort();
  periodNamesShown = null;
  const before = periodDrawn;
  // A Period is told only once the Settings are known (see `knownSettings`).
  if (shown && !settingsInForce) throw new Error("A Period is shown before the Settings are known");
  periodDrawn = shown &&
    settingsInForce && {
      shown,
      fog: periodFog(shown.period, settingsInForce),
      names: periodNames(shown.period.places, shown.period),
    };
  if (shown) {
    // Asked in a language the interface has left since, its places are named again in the one it speaks now.
    if (periodLanguages.get(shown.period) !== language) renamePeriodPlaces();
    panels.dispatch("close");
    // The user asked for these days: the Current Position mustn't take the map away from them, nor the following,
    // which this stops.
    duringOpening("userMoved");
    duringFollowing("movedAway", "currentPosition");
    if (!before) {
      inFlightFogQuery?.abort();
      inFlightKnownPlaces?.abort();
      showKnownPlaces(map, { type: "FeatureCollection", features: [] });
    }
    // The Current Position's prints, or the last Period's Replay's.
    showFootprints(map, []);
    framePeriod(shown.period);
    drawPeriod();
    drawCurrentPosition();
    // The Journal, where the dialog was opened from, gives way to the bar: the focus goes to its play button. A Period
    // changed from the bar leaves it on the bar.
    if (!before) required("#period-bar .play").focus();
  } else {
    showFootprints(map, drawnPrints);
    drawCurrentPosition();
    // The full map's zones as last told, at once, until the Fog Query tells those in view now.
    drawZones();
    refreshMap();
  }
}

const rediscovering = startRediscovering({
  async askPeriod(days, signal) {
    const asked = language;
    const [period] = await Promise.all([fetchPeriod(days, asked, signal), knownSettings()]);
    periodLanguages.set(period, asked);
    return period;
  },
  askDays: fetchDaysWithPoints,
  today: () => dayOf(new Date()),
  onChange() {
    rediscoverView.show(rediscovering.state);
    followRediscovering();
  },
});
const rediscoverView = setUpRediscoverView(
  required("#rediscover") as HTMLDialogElement,
  required("#period-bar"),
  () => texts,
  rediscovering,
  leaveRediscovering,
);

/**
 * Names the Known Places of the Period shown in the interface's language, as the API tells them for its days: the
 * places and the moments they become known at stay as they were.
 */
function renamePeriodPlaces(): void {
  inFlightPeriodNames?.abort();
  const drawn = periodDrawn;
  if (!drawn) return;
  const controller = new AbortController();
  inFlightPeriodNames = controller;
  const asked = language;
  fetchPeriod(drawn.shown.days, asked, controller.signal).then(
    (told) => {
      if (controller.signal.aborted || periodDrawn !== drawn) return;
      drawn.names = drawn.names.named(told.places);
      drawPeriod();
    },
    (error: unknown) => {
      if (!controller.signal.aborted) console.error(error);
    },
  );
}

/** Leaves the Period for the full map, with the focus back on the Journal's flap. */
function leaveRediscovering(): void {
  const wasShown = periodShown();
  rediscovering.leave();
  if (wasShown) required('#drawer .flap[data-panel="journal"]').focus();
}

rediscoverButton.addEventListener("click", () => {
  if (editingMap()) return;
  rediscovering.open();
});
map.on("move", () => {
  if (periodDrawn) drawPeriod();
});
map.on("load", () => {
  mapLoaded = true;
  if (skinShown !== skin) dressMap(map, skinShown, language);
  if (periodDrawn) drawPeriod();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && rediscovering.state.step === "shown") leaveRediscovering();
});

const importAction = setUpImportAction(
  required("#journal .import"),
  () => texts,
  () => {
    redrawFromHistory();
    refreshImports().catch(console.error);
    learnHistory().catch(console.error);
    // The file's Import Range is suggested from the day of the last Point the phone Timeline brought, which may have
    // moved.
    connectorsSection.relist();
  },
);

/** Every value the Settings panel shows: the Settings, the Explorer's Name, the language, the screen's and Live Exploration's switches. */
type PanelValues = Settings & ExplorerValues & LanguageValues & ScreenValues & LiveValues;

/** Which of the panel's values a store failed to store, and the HTTP status the server failed with, or null. */
class StoreFailed extends Error {
  readonly values: "settings" | "explorerName" | "liveExploration";
  readonly status: number | null;
  constructor(values: StoreFailed["values"], status: number | null) {
    super(`Storing ${values} failed`);
    this.values = values;
    this.status = status;
  }
}

/**
 * Stores some of the panel's values as `store` does: failing, with why as `statusOf` tells it, or as the server not
 * answering where it can't tell (undefined), which is logged.
 */
async function storing<T>(
  values: StoreFailed["values"],
  statusOf: (error: unknown) => number | null | undefined,
  store: () => Promise<T>,
): Promise<T> {
  try {
    return await store();
  } catch (error) {
    const status = statusOf(error);
    if (status === undefined) console.error(error);
    throw new StoreFailed(values, status ?? null);
  }
}

/** Why a failure to store some of the panel's values happened, in `now`'s texts. */
function reasonOf(failure: unknown, now: Texts): string {
  if (!(failure instanceof StoreFailed)) return String(failure);
  switch (failure.values) {
    case "settings":
      return now.settingsFailure(failure.status);
    case "explorerName":
      return now.explorerNameFailure(failure.status);
    case "liveExploration":
      return now.liveExplorationFailure(failure.status);
  }
}

const SETTING_NAMES: readonly SettingName[] = SETTING_SLIDERS.map(({ name }) => name);

/** The Settings, kept on the server and stored in one request, which recomputes the map and the Journal. */
const settingsStore: ValueStore<PanelValues, SettingName> = {
  keys: SETTING_NAMES,
  store: (changes, inForce) =>
    storing("settings", (error) => (error instanceof SettingsFailed ? error.status : undefined), async () => {
      // Every Setting is known before any can be changed.
      const settings = await saveSettings({ ...(inForce as Settings), ...changes });
      settingsInForce = settings;
      redrawFromHistory();
      return settings;
    }),
};

/** The Explorer's Name, kept on the server for every device: storing it redraws the Current Position. */
const explorerStore: ValueStore<PanelValues, "explorerName"> = {
  keys: ["explorerName"],
  store: ({ explorerName: name = "" }) =>
    storing("explorerName", (error) => (error instanceof ExplorerRequestFailed ? error.status : undefined), async () => {
      const kept = await saveExplorer({ name: name.trim() });
      showExplorerName(kept.name);
      return { explorerName: kept.name };
    }),
};

/** The interface's language, kept on this device. */
const languageStore: ValueStore<PanelValues, "language"> = {
  keys: ["language"],
  store({ language: chosen }) {
    if (chosen) switchLanguage(chosen);
    return Promise.resolve(undefined);
  },
};

/** Whether to keep the screen on, kept on this device: there only where the browser can. */
const screenStore: ValueStore<PanelValues, "keepScreenOn"> = {
  keys: ["keepScreenOn"],
  store({ keepScreenOn: on }) {
    if (on !== undefined) screenKeeping?.turn(on);
    return Promise.resolve(undefined);
  },
};

/** Whether Live Exploration records, kept on the server for every device, which the recorder follows. */
const liveStore: ValueStore<PanelValues, "liveExploration"> = {
  keys: ["liveExploration"],
  store: ({ liveExploration: on = true }) =>
    storing("liveExploration", liveFailureStatus, async () => {
      const live = await connectorsSection.turnLive(on);
      recorder?.turn(live.on);
      return { liveExploration: live.on };
    }),
};

/**
 * The HTTP status a request about Live Exploration failed with, or null if the server couldn't be reached: the
 * Connectors' failures name the statuses 400 and 409 by their reasons.
 */
function liveFailureStatus(error: unknown): number | null | undefined {
  if (!(error instanceof ConnectorRequestFailed)) return undefined;
  const { failure } = error;
  switch (failure.reason) {
    case "unreachable":
      return null;
    case "failed":
      return failure.status;
    case "invalid":
      return 400;
    case "aliasTaken":
      return 409;
  }
}

// A value changed in the Settings panel is only a Pending Change, until applied from the bar at the panel's foot, and is
// dropped when the panel closes. Applying stores each value where it is kept, with today's effects once stored.
const pendingChanges = startPendingChanges<PanelValues>({
  stores: [settingsStore, explorerStore, languageStore, screenStore, liveStore],
  same: { explorerName: sameExplorerName },
  onChange() {
    const { state } = pendingChanges;
    settingSliders.show(state);
    explorerSection.show(state);
    languageSelector.show(state);
    screenSwitch.show(state);
    connectorsSection.show(state);
    pendingBar.show(state);
  },
});
const settingSliders = setUpSettingSliders(required("#settings .exploration"), () => texts, pendingChanges);
const pendingBar = setUpPendingBar<PanelValues>(
  required("#settings > .pending"),
  required("#settings > .pending-told"),
  () => texts,
  pendingChanges,
  {
    redraws: (changes) => SETTING_NAMES.some((name) => name in changes),
    reasonOf,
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
    settingsInForce = settings;
    pendingChanges.know(settings);
  })
  .catch(console.error);

// The Explorer's Name is no Setting: a change of it redraws the Current Position alone.
const explorerSection = setUpExplorerSection(required("#settings .explorer"), () => texts, pendingChanges);

/** Shows the Explorer's Name in force beside the Current Position. */
function showExplorerName(name: string): void {
  explorerName = name;
  drawCurrentPosition();
}

fetchExplorer()
  .then((explorer) => {
    showExplorerName(explorer.name);
    pendingChanges.know({ explorerName: explorer.name });
  })
  // Without the name in force, its field stays disabled: nothing is shown that might not be kept.
  .catch(console.error);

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

// The Import action offers the links the Connectors section lists, as they change, and suggests the file's Import Range
// from the day of the last Point its Source brought. A change of a link's kind recomputes the map and the Journal
// without a new Import, like a change of Settings. Live Exploration's row tells whether this device can record at all,
// and the recorder records as it is turned, here or on another device.
const connectorsSection = setUpConnectorsSection(
  required("#settings section.connectors"),
  () => texts,
  positionAvailable(),
  pendingChanges,
  (connectors) => {
    importAction.offer(connectors);
  },
  // Listed anew, Live Exploration's switch keeps its Pending Change, unless it now equals the value in force.
  (live) => {
    recorder?.turn(live.on);
    pendingChanges.know({ liveExploration: live.on });
  },
  redrawFromHistory,
);

// Back in view, the Connectors are listed anew: Live Exploration may have been turned off or on on another device,
// and has recorded more. Meanwhile, and without a connection to ask, the recorder goes on as it was last told: at
// worst, a Point or two recorded after Live Exploration was turned off elsewhere.
document.addEventListener("visibilitychange", () => {
  if (inView()) connectorsSection.relist();
});

// Keeps the screen on while the app is in view, where the browser can (only in a secure context: HTTPS, or localhost),
// unless the switch is off on this device. Elsewhere the switch stays disabled, and says why.
const screenAvailable = "wakeLock" in navigator;
const screenChoice = screenChoiceIn(storage());
const screenKeeping = screenAvailable
  ? (() => {
      const keeper = startScreenKeeper(
        {
          keepScreenOn: () => navigator.wakeLock.request("screen"),
          visibility,
          onTouch(listener) {
            // Captured, so that whatever handles the touch can't keep it from being heard.
            document.addEventListener("pointerdown", listener, { capture: true });
          },
        },
        screenChoice.read(),
      );
      return {
        turn(on: boolean) {
          screenChoice.keep(on);
          keeper.turn(on);
        },
      };
    })()
  : null;
const screenSwitch = setUpScreenSwitch(required("#settings .screen"), () => texts, screenAvailable, pendingChanges);

/** Switches the whole interface, and the map's names, to `chosen`, and keeps the choice on this device where it can. */
function switchLanguage(chosen: Language): void {
  language = chosen;
  try {
    storage()?.setItem(LANGUAGE_KEY, chosen);
  } catch (error) {
    // Without storage that takes it, the choice lasts until the app closes.
    console.error(error);
  }
  texts = textsIn(chosen);
  showTexts(document, texts);
  showImports(importsSection, imports, texts);
  importAction.retell();
  journalList.retell();
  editingSheet.retell();
  rediscoverView.retell();
  // The bar and the marks are told anew as the Pending Changes are shown once the language is in force.
  settingSliders.retell();
  explorerSection.retell();
  languageSelector.retell();
  screenSwitch.retell();
  gazetteerSection.retell();
  connectorsSection.retell();
  mapControls.localize(texts);
  void refreshKnownPlaces();
  if (periodShown()) renamePeriodPlaces();
  void refreshJournal();
  // The style takes the names' language from its start; until it is loaded, it can't take another.
  if (map.isStyleLoaded()) showNamesIn(map, chosen);
  else map.once("idle", () => {
    showNamesIn(map, language);
  });
}

const languageSelector = setUpLanguageSelector(
  required("#settings .language select") as HTMLSelectElement,
  () => texts,
  pendingChanges,
);

// The values this device keeps are known at once, now that every section shows them; the screen's only where it can
// be kept on, so that its switch stays disabled elsewhere.
pendingChanges.know(screenAvailable ? { language, keepScreenOn: screenChoice.read() } : { language });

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
