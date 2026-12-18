import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { setUpConnectorsSection } from "./connectors.ts";
import { MAX_LATITUDE, type FogQueryResult } from "./fog.ts";
import { setUpGazetteerSection } from "./gazetteer.ts";
import { chosenLanguage, localeFor, type Language } from "./i18n/locale.ts";
import { textsFor, type Texts } from "./i18n/texts.ts";
import { setUpImportAction } from "./import-action.ts";
import { fetchKnownPlaces } from "./known-places.ts";
import { fetchHistoryIsEmpty } from "./history.ts";
import type { Import } from "./imports.ts";
import { fetchImports, showImports } from "./imports-list.ts";
import { fetchJournal, setUpJournalList } from "./journal.ts";
import { setUpLanguageSelector } from "./language-selector.ts";
import { setUpMapControls } from "./map-controls.ts";
import { provideImages, showKnownPlaces, showNamesIn, showZones, styleFor } from "./map-layers.ts";
import { showTexts } from "./page-texts.ts";
import { setUpPanels } from "./panels.ts";
import { setUpSettingSliders } from "./setting-sliders.ts";
import { fetchSettings } from "./settings.ts";
import { applyToInterface, DEFAULT_SKIN } from "./skins/index.ts";
import { viewQuery, type View } from "./view.ts";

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
  center: [0, 20],
  zoom: 1.5,
  style: styleFor(skin, language),
  locale: texts.mapControls,
  attributionControl: false,
});
provideImages(map, skin);
const mapControls = setUpMapControls(map);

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

// The compass shows where north is, and tapping it turns the map back to north.
const compass = required("#compass");
map.on("rotate", () => {
  compass.style.setProperty("--bearing", `${String(-map.getBearing())}deg`);
});
compass.addEventListener("click", () => map.resetNorth());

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
    map.fitBounds(entry.bounds, { padding: 40, maxZoom: 12 });
  },
);

/** Whether the History is empty, as the server tells, and whether the Journal has entries. */
let historyEmpty = false;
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

/** Shows the guide to the first Import while the History is empty. Returns whether it is. */
async function refreshGuide(): Promise<boolean> {
  historyEmpty = await fetchHistoryIsEmpty();
  showJournalOrGuide();
  return historyEmpty;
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
    refreshGuide().catch(console.error);
  },
);

// A change of Settings recomputes the map and the Journal without a new Import.
const settingSliders = setUpSettingSliders(
  required("#settings .exploration"),
  () => texts,
  redrawFromHistory,
);
fetchSettings()
  .then((settings) => {
    settingSliders.show(settings);
  })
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

// The Import action offers the links the Connectors section lists, as they change. A change of a link's kind
// recomputes the map and the Journal without a new Import, like a change of Settings.
const connectorsSection = setUpConnectorsSection(
  required("#settings section.connectors"),
  () => texts,
  (links) => {
    importAction.offer(links);
  },
  redrawFromHistory,
);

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

// With an empty History, the Journal greets the user with how to make the first Import.
refreshGuide()
  .then((empty) => {
    if (empty && !panels.open) panels.dispatch({ flap: "journal" });
  })
  .catch(console.error);

// Installable as an app, where the browser allows it: only in a secure context (HTTPS, or localhost) is there a
// service worker to register. The development server builds none.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(console.error);
}
