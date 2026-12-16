import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { fogFrom, MAX_LATITUDE, transitFogFrom, type FogQueryResult } from "./fog.ts";
import { setUpImportForm } from "./import-form.ts";
import { showImports } from "./imports-list.ts";

const FOG_COLOR = "#14171f";
// Fully opaque: nothing of the base map shows outside the Explored Zone and the Transit Zone.
const FOG_OPACITY = 1;
const TRANSIT_FOG_OPACITY = 0.5;

// MapLibre looks for its worker next to its own module, which bundling moves; point it at the emitted asset.
maplibregl.setWorkerUrl(workerUrl);

const map = new maplibregl.Map({
  container: "map",
  // A single world, so that one Fog polygon covers everything that can be shown.
  renderWorldCopies: false,
  center: [0, 20],
  zoom: 1.5,
  style: {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
      fog: { type: "geojson", data: fogFrom({ type: "FeatureCollection", features: [] }) },
      "transit-fog": { type: "geojson", data: transitFogFrom({ type: "FeatureCollection", features: [] }) },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": FOG_COLOR } },
      { id: "osm", type: "raster", source: "osm" },
      { id: "fog", type: "fill", source: "fog", paint: { "fill-color": FOG_COLOR, "fill-opacity": FOG_OPACITY } },
      {
        id: "transit-fog",
        type: "fill",
        source: "transit-fog",
        paint: { "fill-color": FOG_COLOR, "fill-opacity": TRANSIT_FOG_OPACITY },
      },
    ],
  },
});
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
    void map.getSource<maplibregl.GeoJSONSource>("fog")?.setData(fogFrom(zones));
    void map.getSource<maplibregl.GeoJSONSource>("transit-fog")?.setData(transitFogFrom(zones));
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
