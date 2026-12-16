import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { MAX_LATITUDE, type FogQueryResult } from "./fog.ts";
import { setUpImportForm } from "./import-form.ts";
import { showImports } from "./imports-list.ts";
import { provideImages, showZones, styleFor } from "./map-layers.ts";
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

const importForm = document.querySelector<HTMLFormElement>("#import");
if (!importForm) throw new Error("The Import form is missing");
const importsSection = document.querySelector<HTMLElement>("#imports");
if (!importsSection) throw new Error("The Imports list is missing");
const refreshImports = () => showImports(importsSection).catch(console.error);

setUpImportForm(importForm, () => {
  void refreshFog();
  void refreshImports();
});
void refreshImports();
