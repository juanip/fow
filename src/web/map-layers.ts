import type * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { exploredFrom, fogFrom, transitFogFrom, type FogQueryResult } from "./fog.ts";
import type { Language } from "./i18n/locale.ts";
import type { LinePaint, Skin } from "./skins/skin.ts";

/** Vector tiles in the OpenMapTiles schema (ADR 0005). Any source in that schema can replace it. */
const BASE_MAP = "openmaptiles";
const BASE_MAP_TILES = "https://tiles.openfreemap.org/planet";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';

const FOG = "fog";
const TRANSIT_FOG = "transit-fog";
const EXPLORED = "explored";

const STREET_NAMES = "street-names";
const PLACE_NAMES = "place-names";

const PLACE_KINDS: ExpressionSpecification = [
  "in",
  ["get", "class"],
  ["literal", ["city", "town", "village", "suburb", "neighbourhood"]],
];

const empty = { type: "FeatureCollection", features: [] } satisfies FogQueryResult;

/**
 * The map's layers in the Skin's looks, their names in `language` where the base map has them. From the bottom up: the
 * base map, the wash on the Explored Zone, the Transit Zone, the Fog and its frontier, the land's silhouette through the
 * Fog, and the names above everything, shown only where `showZones` finds them explored.
 */
export function styleFor(skin: Skin, language: Language): StyleSpecification {
  const look = skin.baseMap;
  const name = nameIn(language);
  const layers: LayerSpecification[] = [
    { id: "land", type: "background", paint: { "background-color": look.land } },
    {
      id: "landcover",
      type: "fill",
      source: BASE_MAP,
      "source-layer": "landcover",
      filter: ["in", ["get", "class"], ["literal", ["wood", "forest", "grass", "farmland"]]],
      paint: look.landcover,
    },
    { id: "park", type: "fill", source: BASE_MAP, "source-layer": "park", paint: look.park },
    {
      id: "landuse",
      type: "fill",
      source: BASE_MAP,
      "source-layer": "landuse",
      filter: ["in", ["get", "class"], ["literal", ["residential", "commercial", "industrial"]]],
      paint: look.urban,
    },
    { id: "water", type: "fill", source: BASE_MAP, "source-layer": "water", paint: look.water },
    { id: "waterway", type: "line", source: BASE_MAP, "source-layer": "waterway", paint: look.waterway },
    { id: "building", type: "fill", source: BASE_MAP, "source-layer": "building", minzoom: 13, paint: look.building },
    road("minor-road", ["minor", "service", "track", "path"], look.minorRoad, 12),
    road("major-road", ["secondary", "tertiary", "primary", "trunk"], look.majorRoad),
    road("motorway", ["motorway"], look.motorway),
    {
      id: "boundary",
      type: "line",
      source: BASE_MAP,
      "source-layer": "boundary",
      // Some boundaries have no admin level: they aren't drawn.
      filter: ["all", ["<=", ["coalesce", ["get", "admin_level"], 99], 4], ["!=", ["get", "maritime"], 1]],
      paint: look.boundary,
    },
    { id: "wash", type: "fill", source: EXPLORED, paint: skin.wash.fill },
    { id: "wash-bleed", type: "line", source: EXPLORED, paint: skin.wash.bleed },
    { id: "transit-zone", type: "fill", source: TRANSIT_FOG, paint: skin.transitZone },
    { id: "fog", type: "fill", source: FOG, paint: skin.fog },
    ...skin.fogEdge.map(
      (paint, i): LayerSpecification => ({
        id: `fog-edge-${String(i)}`,
        type: "line",
        source: FOG,
        layout: { "line-join": "round" },
        paint,
      }),
    ),
    { id: "silhouette-water", type: "fill", source: BASE_MAP, "source-layer": "water", paint: skin.silhouette.water },
    {
      id: "silhouette-borders",
      type: "line",
      source: BASE_MAP,
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
      paint: skin.silhouette.borders,
    },
    {
      id: STREET_NAMES,
      type: "symbol",
      source: BASE_MAP,
      "source-layer": "transportation_name",
      minzoom: 14,
      filter: false,
      layout: {
        "symbol-placement": "line",
        "text-field": name,
        "text-font": look.names.streetFont,
        "text-size": look.names.streetSize,
      },
      paint: look.names.paint,
    },
    {
      id: PLACE_NAMES,
      type: "symbol",
      source: BASE_MAP,
      "source-layer": "place",
      filter: false,
      layout: { "text-field": name, "text-font": look.names.placeFont, "text-size": look.names.placeSize },
      paint: look.names.paint,
    },
  ];

  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      [BASE_MAP]: { type: "vector", url: BASE_MAP_TILES, attribution: ATTRIBUTION },
      [FOG]: { type: "geojson", data: fogFrom(empty) },
      [TRANSIT_FOG]: { type: "geojson", data: transitFogFrom(empty) },
      [EXPLORED]: { type: "geojson", data: exploredFrom(empty) },
    },
    layers,
  };
}

/** A feature's name in `language`, or in the local one where the base map has none in it. */
const nameIn = (language: Language): ExpressionSpecification => [
  "coalesce",
  ["get", `name:${language}`],
  ["get", "name"],
];

/** Shows the base map's names in `language`. */
export function showNamesIn(map: maplibregl.Map, language: Language): void {
  for (const layer of [STREET_NAMES, PLACE_NAMES]) map.setLayoutProperty(layer, "text-field", nameIn(language));
}

function road(id: string, classes: string[], paint: LinePaint, minzoom = 0): LayerSpecification {
  return {
    id,
    type: "line",
    source: BASE_MAP,
    "source-layer": "transportation",
    minzoom,
    filter: ["in", ["get", "class"], ["literal", classes]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint,
  };
}

/** Builds the Skin's pattern images when the map first asks for them. */
export function provideImages(map: maplibregl.Map, skin: Skin): void {
  map.setMissingStyleImageResolver((id) => {
    const build = skin.images[id];
    if (build && !map.hasImage(id)) map.addImage(id, build());
  });
}

/**
 * Shows the zones a Fog Query found. Names show whole above the Fog where they lie in the Explored Zone, and not at all
 * elsewhere: a street's where its segment lies in it, and (until Known Places) a place's where its point lies in it.
 */
export function showZones(map: maplibregl.Map, zones: FogQueryResult): void {
  const explored = exploredFrom(zones);
  void map.getSource<maplibregl.GeoJSONSource>(FOG)?.setData(fogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(TRANSIT_FOG)?.setData(transitFogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(EXPLORED)?.setData(explored);

  const within: FilterSpecification = explored.geometry.coordinates.length > 0 ? ["within", explored.geometry] : false;
  map.setFilter(STREET_NAMES, within);
  map.setFilter(PLACE_NAMES, within === false ? false : ["all", PLACE_KINDS, within]);
}
