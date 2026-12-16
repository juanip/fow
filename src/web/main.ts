import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { MAX_LATITUDE, type FogQueryResult } from "./fog.ts";
import { setUpImportAction } from "./import-action.ts";
import { historyIsEmpty } from "./imports.ts";
import { fetchImports, showImports } from "./imports-list.ts";
import { provideImages, showZones, styleFor } from "./map-layers.ts";
import { setUpPanels } from "./panels.ts";
import { applyToInterface, DEFAULT_SKIN } from "./skins/index.ts";

const skin = DEFAULT_SKIN;
// Spanish is the interface's default language; choosing it comes later.
const LANGUAGE = "es";
applyToInterface(skin, document);

// MapLibre looks for its worker next to its own module, which bundling moves; point it at the emitted asset.
maplibregl.setWorkerUrl(workerUrl);

const map = new maplibregl.Map({
  container: "map",
  // A single world, so that one Fog polygon covers everything that can be shown.
  renderWorldCopies: false,
  center: [0, 20],
  zoom: 1.5,
  style: styleFor(skin, LANGUAGE),
});
provideImages(map, skin);
// The Skin styles the zoom controls; the compass is the interface's own.
map.addControl(new maplibregl.NavigationControl({ showCompass: false }));

let inFlightFogQuery: AbortController | undefined;

async function refreshFog(): Promise<void> {
  inFlightFogQuery?.abort();
  const controller = new AbortController();
  inFlightFogQuery = controller;

  const bounds = map.getBounds();
  const params = new URLSearchParams({
    west: String(Math.max(bounds.getWest(), -180)),
    south: String(Math.max(bounds.getSouth(), -MAX_LATITUDE)),
    east: String(Math.min(bounds.getEast(), 180)),
    north: String(Math.min(bounds.getNorth(), MAX_LATITUDE)),
    zoom: String(map.getZoom()),
  });
  try {
    const response = await fetch(`/api/fog?${params.toString()}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`Fog Query failed: ${String(response.status)}`);
    const zones = (await response.json()) as FogQueryResult;
    showZones(map, zones);
  } catch (error) {
    if (!controller.signal.aborted) console.error(error);
  }
}

map.on("load", () => void refreshFog());
map.on("moveend", () => void refreshFog());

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
const importsSection = required("#settings .imports");

/** Shows the Imports done, and the guide to the first Import while the History is empty. Returns whether it is. */
async function refreshImports(): Promise<boolean> {
  const imports = await fetchImports();
  showImports(importsSection, imports, LANGUAGE);
  const empty = historyIsEmpty(imports);
  guide.hidden = !empty;
  return empty;
}

setUpImportAction(required("#journal .import"), LANGUAGE, () => {
  void refreshFog();
  refreshImports().catch(console.error);
});

// With an empty History, the Bitácora greets the user with how to make the first Import.
refreshImports()
  .then((empty) => {
    if (empty && !panels.open) panels.dispatch({ flap: "journal" });
  })
  .catch(console.error);
