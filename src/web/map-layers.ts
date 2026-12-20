import type { Feature, FeatureCollection, Point } from "geojson";
import type * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { exploredFrom, fogFrom, inferredFogFrom, transitFogFrom, type FogQueryResult } from "./fog.ts";
import type { Language } from "./i18n/locale.ts";
import type { KnownPlaces } from "./known-places.ts";
import type { LatLon } from "./lat-lon.ts";
import type { LinePaint, Skin } from "./skins/skin.ts";

/** Vector tiles in the OpenMapTiles schema (ADR 0005). Any source in that schema can replace it. */
const BASE_MAP = "openmaptiles";
const BASE_MAP_TILES = "https://tiles.openfreemap.org/planet";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';

const FOG = "fog";
const INFERRED_FOG = "inferred-fog";
const TRANSIT_FOG = "transit-fog";
const EXPLORED = "explored";
const KNOWN_PLACES = "known-places";
const CURRENT_POSITION = "current-position";
/** The Skin's image of the Current Position, by the name the map knows it. */
const CURRENT_POSITION_IMAGE = "current-position";

const STREET_NAMES = "street-names";
/**
 * The base map's tiles once more, for the street names alone. Their filter changes with the zones after every move of
 * the map, and MapLibre parses again every tile of a source when a filter of one of its layers changes: on their own
 * source, only the names are parsed again, not the base map's other layers, the heaviest the map has.
 */
const STREET_NAMES_SOURCE = "street-name-tiles";
/** The street names show from this zoom level on: their source fetches no tiles below it. */
const STREET_NAMES_MINZOOM = 14;
const PLACE_NAMES = "place-names";

const empty = { type: "FeatureCollection", features: [] } satisfies FogQueryResult;
const noPlaces = { type: "FeatureCollection", features: [] } satisfies KnownPlaces;
const nowhere: FeatureCollection<Point> = { type: "FeatureCollection", features: [] };

/**
 * The map's layers in the Skin's looks, their names in `language` where the base map has them. From the bottom up: the
 * base map, the wash on the Explored Zone, the Inferred Zone, the Transit Zone, the Fog and its frontier, the land's
 * silhouette through the Fog, the names: the streets' where `showZones` finds them explored, and the Known Places'
 * (`showKnownPlaces`), whole; and the Skin's marker of the Current Position above everything (`showCurrentPosition`).
 * The base map's own place names aren't shown.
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
    { id: "inferred-zone", type: "fill", source: INFERRED_FOG, paint: skin.inferredZone },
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
      source: STREET_NAMES_SOURCE,
      "source-layer": "transportation_name",
      minzoom: STREET_NAMES_MINZOOM,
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
      source: KNOWN_PLACES,
      layout: {
        "text-field": ["get", "name"],
        "text-font": look.names.placeFont,
        "text-size": look.names.placeSize,
        // The larger kinds win where names collide; within a kind, the API lists the most populated first.
        "symbol-sort-key": ["match", ["get", "kind"], "city", 0, "town", 1, "village", 2, 3],
      },
      paint: look.names.paint,
    },
    {
      id: CURRENT_POSITION,
      type: "symbol",
      source: CURRENT_POSITION,
      layout: {
        "icon-image": CURRENT_POSITION_IMAGE,
        "icon-size": skin.currentPosition.size,
        "icon-rotate": ["get", "heading"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        // Always drawn, whatever names lie under it.
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    },
  ];

  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      [BASE_MAP]: { type: "vector", url: BASE_MAP_TILES, attribution: ATTRIBUTION },
      [STREET_NAMES_SOURCE]: {
        type: "vector",
        url: BASE_MAP_TILES,
        attribution: ATTRIBUTION,
        minzoom: STREET_NAMES_MINZOOM,
      },
      [FOG]: { type: "geojson", data: fogFrom(empty) },
      [INFERRED_FOG]: { type: "geojson", data: inferredFogFrom(empty) },
      [TRANSIT_FOG]: { type: "geojson", data: transitFogFrom(empty) },
      [EXPLORED]: { type: "geojson", data: exploredFrom(empty) },
      [KNOWN_PLACES]: { type: "geojson", data: noPlaces },
      [CURRENT_POSITION]: { type: "geojson", data: nowhere },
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

/** Shows the base map's names (the streets') in `language`. */
export function showNamesIn(map: maplibregl.Map, language: Language): void {
  map.setLayoutProperty(STREET_NAMES, "text-field", nameIn(language));
}

/** Shows the names of these Known Places, as the API gave them, in place of those shown before. */
export function showKnownPlaces(map: maplibregl.Map, places: KnownPlaces): void {
  void map.getSource<maplibregl.GeoJSONSource>(KNOWN_PLACES)?.setData(places);
}

/** The Current Position, and which way the explorer faces there, in degrees clockwise from north, if known. */
export interface PositionAndHeading {
  position: LatLon;
  heading: number | null;
}

/**
 * Draws the Current Position where it is, turned to the explorer's heading (north while it is unknown), or nowhere once
 * it is lost. The map draws it itself, as one of its layers: a marker of the page over the map makes the map stutter
 * while it moves, on a phone.
 */
export function showCurrentPosition(map: maplibregl.Map, explorer: PositionAndHeading | null): void {
  const data: Feature<Point> | FeatureCollection<Point> = explorer
    ? {
        type: "Feature",
        properties: { heading: explorer.heading ?? 0 },
        geometry: { type: "Point", coordinates: [explorer.position.lon, explorer.position.lat] },
      }
    : nowhere;
  void map.getSource<maplibregl.GeoJSONSource>(CURRENT_POSITION)?.setData(data);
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

/** Builds the Skin's images, its patterns' and its Current Position's, when the map first asks for them. */
export function provideImages(map: maplibregl.Map, skin: Skin): void {
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) return;
    if (id === CURRENT_POSITION_IMAGE) {
      const look = skin.currentPosition;
      map.addImage(id, look.image(), { pixelRatio: look.pixelRatio });
      return;
    }
    const build = skin.images[id];
    if (build) map.addImage(id, build());
  });
}

/**
 * Shows the zones a Fog Query found. A street's name shows whole above the Fog where its segment lies in the Explored
 * Zone, and not at all elsewhere.
 */
export function showZones(map: maplibregl.Map, zones: FogQueryResult): void {
  const explored = exploredFrom(zones);
  void map.getSource<maplibregl.GeoJSONSource>(FOG)?.setData(fogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(INFERRED_FOG)?.setData(inferredFogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(TRANSIT_FOG)?.setData(transitFogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(EXPLORED)?.setData(explored);

  const within: FilterSpecification = explored.geometry.coordinates.length > 0 ? ["within", explored.geometry] : false;
  map.setFilter(STREET_NAMES, within);
}
