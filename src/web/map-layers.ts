import type { Feature, FeatureCollection, Point, Polygon, Position } from "geojson";
import type * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { ageOf, type Print, type Stance } from "./footprints.ts";
import type { IgnoringPreview } from "../shared/ignoring-preview.ts";
import { exploredFrom, fogFrom, inferredFogFrom, transitFogFrom, type FogQueryResult } from "./fog.ts";
import type { Language } from "./i18n/locale.ts";
import { joiningLegs } from "./ignoring-preview.ts";
import type { KnownPlaces } from "./known-places.ts";
import type { LatLon } from "./lat-lon.ts";
import type { Circle } from "./map-editing.ts";
import type { ExplorerNameLook, LinePaint, Skin, StretchableImage } from "./skins/skin.ts";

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
/** The Skin's images of the Current Position, one for each stance of the feet, by the names the map knows them. */
const CURRENT_POSITION_IMAGE_PREFIX = "current-position-";
const EXPLORER_NAME = "explorer-name";
/** The Skin's ribbon the Explorer's Name is written on, by the name the map knows it, and the one while following. */
const EXPLORER_NAME_RIBBON = "explorer-name-ribbon";
const EXPLORER_NAME_RIBBON_FOLLOWING = "explorer-name-ribbon-following";
const FOOTPRINTS = "footprints";
/** The circle placed while editing the map: its outline and its centre. */
const EDIT_CIRCLE = "edit-circle";
/** What ignoring the Points chosen would do: the tint where the Fog would return, and the Legs joining what is left. */
const IGNORING_PREVIEW = "ignoring-preview";
const RETURNING_FOG = "returning-fog";
const JOINING_LEGS = "joining-legs";
/** The Skin's images of a footprint, one for each foot, by the names the map knows them. */
const FOOTPRINT_IMAGE_PREFIX = "footprint-";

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
 * base map, the wash on the Explored Zone, the Inferred Zone, the Transit Zone, the Fog and its frontier, the tint where
 * ignoring the Points chosen would bring the Fog back (`showIgnoringPreview`), the land's silhouette through the Fog, the
 * Legs that would join the Points left, the names: the streets' where `showZones` finds them explored, and the Known Places'
 * (`showKnownPlaces`), whole; the circle placed while editing the map (`showEditCircle`); the footprints the explorer
 * leaves as they move (`showFootprints`); the Skin's marker of the Current Position above everything
 * (`showCurrentPosition`); and beside it, where the Skin shows it, the Explorer's Name.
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
    {
      id: RETURNING_FOG,
      type: "fill",
      source: IGNORING_PREVIEW,
      filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
      paint: skin.ignoringPreview.returningFog,
    },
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
      id: JOINING_LEGS,
      type: "line",
      source: IGNORING_PREVIEW,
      filter: ["in", ["geometry-type"], ["literal", ["LineString", "MultiLineString"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: skin.ignoringPreview.joiningLegs,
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
      id: `${EDIT_CIRCLE}-fill`,
      type: "fill",
      source: EDIT_CIRCLE,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: skin.editCircle.fill,
    },
    {
      id: `${EDIT_CIRCLE}-edge`,
      type: "line",
      source: EDIT_CIRCLE,
      filter: ["==", ["geometry-type"], "Polygon"],
      layout: { "line-join": "round" },
      paint: skin.editCircle.edge,
    },
    {
      id: `${EDIT_CIRCLE}-centre`,
      type: "circle",
      source: EDIT_CIRCLE,
      filter: ["==", ["geometry-type"], "Point"],
      paint: skin.editCircle.centre,
    },
    {
      id: FOOTPRINTS,
      type: "symbol",
      source: FOOTPRINTS,
      layout: {
        "icon-image": ["concat", FOOTPRINT_IMAGE_PREFIX, ["get", "side"]],
        "icon-size": skin.footprints.size,
        "icon-rotate": ["get", "heading"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        // In the print's own frame, turned with it: towards the left of the path for a left foot.
        "icon-offset": [
          "match",
          ["get", "side"],
          "left",
          ["literal", [-skin.footprints.sideways, 0]],
          ["literal", [skin.footprints.sideways, 0]],
        ],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: skin.footprints.paint,
    },
    {
      id: CURRENT_POSITION,
      type: "symbol",
      source: CURRENT_POSITION,
      layout: {
        "icon-image": ["concat", CURRENT_POSITION_IMAGE_PREFIX, ["get", "stance"]],
        "icon-size": skin.currentPosition.size,
        "icon-rotate": ["get", "heading"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        // Always drawn, whatever names lie under it.
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: { "icon-opacity": opacityProperty },
    },
    ...(skin.explorerName ? [explorerNameLayer(skin.explorerName)] : []),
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
      [IGNORING_PREVIEW]: { type: "geojson", data: nowhere },
      [EDIT_CIRCLE]: { type: "geojson", data: nowhere },
      [FOOTPRINTS]: { type: "geojson", data: nowhere },
      [CURRENT_POSITION]: { type: "geojson", data: nowhere },
    },
    layers,
  };
}

/** How opaque the marker is, as the Current Position's feature tells it: as opaque as ever when it doesn't. */
const opacityProperty: ExpressionSpecification = ["coalesce", ["get", "opacity"], 1];

/** Whether the map follows the explorer, as the Current Position's feature tells it. */
const followingProperty: ExpressionSpecification = ["get", "following"];

/**
 * The Explorer's Name beside the Current Position, on the Skin's ribbon, upright on the screen, in the Skin's look for
 * whether the map follows the explorer; nowhere while it is empty. Always drawn, and hiding the names it would cover.
 */
function explorerNameLayer(look: ExplorerNameLook): LayerSpecification {
  return {
    id: EXPLORER_NAME,
    type: "symbol",
    source: CURRENT_POSITION,
    filter: ["!=", ["get", "name"], ""],
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["case", followingProperty, ["literal", look.font.following], ["literal", look.font.free]],
      "text-size": look.size,
      "text-anchor": "left",
      "text-offset": look.offset,
      // On one line, however long.
      "text-max-width": 1000,
      "text-rotation-alignment": "viewport",
      "text-pitch-alignment": "viewport",
      "text-allow-overlap": true,
      "icon-image": ["case", followingProperty, EXPLORER_NAME_RIBBON_FOLLOWING, EXPLORER_NAME_RIBBON],
      "icon-size": look.ribbonSize,
      "icon-text-fit": "both",
      "icon-rotation-alignment": "viewport",
      "icon-pitch-alignment": "viewport",
      "icon-allow-overlap": true,
    },
    // The ribbon and the name fade with the marker.
    paint: { ...look.paint, "icon-opacity": opacityProperty, "text-opacity": opacityProperty },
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

/**
 * The Current Position, which way the explorer faces there, in degrees clockwise from north, if known, how their
 * feet stand, the Explorer's Name (empty when they have given none), and whether the map follows them.
 */
export interface ExplorerOnMap {
  position: LatLon;
  heading: number | null;
  stance: Stance;
  name: string;
  following: boolean;
  /** From 0 (out of sight) to 1, as opaque as ever when not told: the Replay's marker fades where it jumps. */
  opacity?: number;
}

/**
 * Draws the Current Position where it is, turned to the explorer's heading (north while it is unknown), its feet in
 * their stance, with the Explorer's Name beside it where the Skin shows it, as the Skin shows whether the map follows
 * them; or nowhere once it is lost. The map draws it itself, as one of its layers: a marker of the page over the map
 * makes the map stutter while it moves, on a phone.
 */
export function showCurrentPosition(map: maplibregl.Map, explorer: ExplorerOnMap | null): void {
  const data: Feature<Point> | FeatureCollection<Point> = explorer
    ? {
        type: "Feature",
        properties: {
          heading: explorer.heading ?? 0,
          stance: explorer.stance,
          name: explorer.name,
          following: explorer.following,
          ...(explorer.opacity === undefined ? {} : { opacity: explorer.opacity }),
        },
        geometry: { type: "Point", coordinates: [explorer.position.lon, explorer.position.lat] },
      }
    : nowhere;
  void map.getSource<maplibregl.GeoJSONSource>(CURRENT_POSITION)?.setData(data);
}

/** How many sides the polygon drawing a circle has: enough to look round on a phone at any size. */
const CIRCLE_SIDES = 128;
/** The Earth's mean radius, as the server's distances on the globe take it within a hair. */
const EARTH_RADIUS_METERS = 6_371_009;

/**
 * The outline of a circle on the globe: the places at its radius from its centre, all around, the last one the first
 * again. Its longitudes run on past ±180° rather than jumping back, so that it stays one ring.
 */
function circleOutline({ centre, radiusMeters }: Circle): Position[] {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const degrees = (angle: number) => (angle * 180) / Math.PI;
  const lat = radians(centre.lat);
  const lon = radians(centre.lon);
  const angular = radiusMeters / EARTH_RADIUS_METERS;
  const ring: Position[] = [];
  for (let side = 0; side < CIRCLE_SIDES; side++) {
    const bearing = (2 * Math.PI * side) / CIRCLE_SIDES;
    const toLat = Math.asin(Math.sin(lat) * Math.cos(angular) + Math.cos(lat) * Math.sin(angular) * Math.cos(bearing));
    const toLon =
      lon +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat),
        Math.cos(angular) - Math.sin(lat) * Math.sin(toLat),
      );
    ring.push([degrees(toLon), degrees(toLat)]);
  }
  const [first] = ring;
  if (first) ring.push(first);
  return ring;
}

/**
 * Draws the circle placed while editing the map, as wide as its radius on the globe, and its centre; or nowhere once
 * editing ends. The map draws it itself, as its layers: a page element over the map makes it stutter on a phone.
 */
export function showEditCircle(map: maplibregl.Map, circle: Circle | null): void {
  const data: FeatureCollection<Polygon | Point> = circle
    ? {
        type: "FeatureCollection",
        features: [
          { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circleOutline(circle)] } },
          {
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [circle.centre.lon, circle.centre.lat] },
          },
        ],
      }
    : nowhere;
  void map.getSource<maplibregl.GeoJSONSource>(EDIT_CIRCLE)?.setData(data);
}

/** A preview of ignoring Points as the map shows it: over the map as it is, or as it would be left. */
export interface PreviewShown {
  readonly preview: IgnoringPreview;
  readonly asLeft: boolean;
}

/**
 * Draws what ignoring the Points chosen would do, as `shown.preview` tells it: over the map as it is, the tint where
 * the Fog would return; over the map as it would be left (`shown.asLeft`), without the names of the Known Places it
 * would lose; and over either, the Legs that would join the Points left, but those too short to tell. Nothing once
 * there is no preview, and every Known Place's name again. The map draws them itself, as its layers.
 */
export function showIgnoringPreview(map: maplibregl.Map, shown: PreviewShown | null): void {
  const features: Feature[] = [];
  if (shown) {
    if (!shown.asLeft) features.push(...shown.preview.areas.features.filter((area) => area.properties.zone === null));
    features.push(...joiningLegs(shown.preview).features);
  }
  void map.getSource<maplibregl.GeoJSONSource>(IGNORING_PREVIEW)?.setData({ type: "FeatureCollection", features });
  const lost = shown?.asLeft ? shown.preview.knownPlacesLost.map((place) => place.id) : [];
  map.setFilter(PLACE_NAMES, lost.length > 0 ? ["!", ["in", ["get", "id"], ["literal", lost]]] : null);
}

/** How far around a tap, in pixels of the screen, it still finds the explorer: about a fingertip. */
const TAP_TOLERANCE = 12;

/**
 * Whether the explorer's marker is drawn at this point of the screen, or a fingertip from it: their feet, or the
 * ribbon with their name, where the Skin shows it.
 */
export function markerAt(map: maplibregl.Map, point: { x: number; y: number }): boolean {
  const layers = [CURRENT_POSITION, EXPLORER_NAME].filter((id) => map.getLayer(id));
  const box: [maplibregl.PointLike, maplibregl.PointLike] = [
    [point.x - TAP_TOLERANCE, point.y - TAP_TOLERANCE],
    [point.x + TAP_TOLERANCE, point.y + TAP_TOLERANCE],
  ];
  return map.queryRenderedFeatures(box, { layers }).length > 0;
}

/**
 * Draws these footprints, each where it was left, in place of those drawn before. Their age, which changes every frame,
 * the map is told apart (`ageFootprints`), again after this: they show nothing until it is.
 */
export function showFootprints(map: maplibregl.Map, prints: readonly Print[]): void {
  const data: FeatureCollection<Point> = {
    type: "FeatureCollection",
    features: prints.map((print) => ({
      type: "Feature",
      id: print.id,
      properties: { heading: print.heading, side: print.side },
      geometry: { type: "Point", coordinates: [print.position.lon, print.position.lat] },
    })),
  };
  const source = map.getSource<maplibregl.GeoJSONSource>(FOOTPRINTS);
  if (!source) return;
  void source.setData(data);
  // The ages of the prints gone go with them; those still drawn are told theirs again before the next frame.
  map.removeFeatureState({ source: FOOTPRINTS });
}

/**
 * Tells the map how old each footprint is at `now`, for the Skin's paints to age it. Kept apart from the prints' data:
 * the map takes in a source's data again, in its worker, whenever it changes.
 */
export function ageFootprints(map: maplibregl.Map, prints: readonly Print[], now: number): void {
  if (!map.getSource(FOOTPRINTS)) return;
  for (const print of prints) map.setFeatureState({ source: FOOTPRINTS, id: print.id }, { age: ageOf(print, now) });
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

const STANCES: readonly Stance[] = ["standing", "leftAhead", "rightAhead"];

/** An image of the Skin, as the map takes it: its pixels and how the map is told to use them. */
interface SkinImage {
  image: ImageData;
  options: NonNullable<Parameters<maplibregl.Map["addImage"]>[2]>;
}

/** The image of the Skin the map knows by this name, built now; undefined for a name the Skin has no image for. */
function skinImage(skin: Skin, id: string): SkinImage | undefined {
  const stance = STANCES.find((name) => id === CURRENT_POSITION_IMAGE_PREFIX + name);
  if (stance) {
    const look = skin.currentPosition;
    return { image: look.image(stance), options: { pixelRatio: look.pixelRatio } };
  }
  const side = (["left", "right"] as const).find((name) => id === FOOTPRINT_IMAGE_PREFIX + name);
  if (side) {
    const look = skin.footprints;
    return { image: look.image(side), options: { pixelRatio: look.pixelRatio, sdf: true } };
  }
  const ribbon = skin.explorerName && ribbonFor(skin.explorerName, id);
  if (ribbon) {
    const { image, pixelRatio, stretchX, stretchY, content } = ribbon;
    return { image: image(), options: { pixelRatio, stretchX, stretchY, content } };
  }
  const build = skin.images[id];
  return build && { image: build(), options: {} };
}

/**
 * Builds the Skin's images, its patterns', its Current Position's, its footprints' and its Explorer's Name's ribbon,
 * when the map first asks for them: in the Skin that `skinNow` tells by then, which `dressMap` may have changed.
 */
export function provideImages(map: maplibregl.Map, skinNow: () => Skin): void {
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) return;
    const built = skinImage(skinNow(), id);
    if (built) map.addImage(id, built.image, built.options);
  });
}

/** Every name the map may know an image of the Skin by. */
function skinImageIds(skin: Skin): string[] {
  return [
    ...STANCES.map((stance) => CURRENT_POSITION_IMAGE_PREFIX + stance),
    ...(["left", "right"] as const).map((side) => FOOTPRINT_IMAGE_PREFIX + side),
    ...(skin.explorerName ? [EXPLORER_NAME_RIBBON, EXPLORER_NAME_RIBBON_FOLLOWING] : []),
    ...Object.keys(skin.images),
  ];
}

/** The name of a paint property of a layer, as the map takes it. */
type PaintName = Parameters<maplibregl.Map["setPaintProperty"]>[1];
type PaintValue = Parameters<maplibregl.Map["setPaintProperty"]>[2];

/**
 * Dresses the map already drawn in another Skin, or in the same one in another tone: every layer takes the paint the
 * Skin gives it, and the images the map holds are drawn again. The layers, their sources and their data stay as they
 * are. Images the map doesn't hold yet are built in the new Skin when it asks for them.
 */
export function dressMap(map: maplibregl.Map, skin: Skin, language: Language): void {
  for (const layer of styleFor(skin, language).layers) {
    for (const [name, value] of Object.entries(layer.paint ?? {})) map.setPaintProperty(layer.id, name as PaintName, value as PaintValue);
  }
  for (const id of skinImageIds(skin)) {
    if (!map.hasImage(id)) continue;
    const built = skinImage(skin, id);
    if (built) map.updateImage(id, built.image);
  }
}

/** The Skin's ribbon the map knows by this name, if it is one. */
function ribbonFor(look: ExplorerNameLook, id: string): StretchableImage | undefined {
  if (id === EXPLORER_NAME_RIBBON) return look.ribbon.free;
  if (id === EXPLORER_NAME_RIBBON_FOLLOWING) return look.ribbon.following;
  return undefined;
}

/**
 * Shows the zones a Fog Query found. A street's name shows whole above the Fog where its segment lies in the Explored
 * Zone, and not at all elsewhere; unless told to leave the names as they are, which spares the map working out again
 * which names to show.
 */
export function showZones(map: maplibregl.Map, zones: FogQueryResult, options: { names: boolean } = { names: true }): void {
  const explored = exploredFrom(zones);
  void map.getSource<maplibregl.GeoJSONSource>(FOG)?.setData(fogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(INFERRED_FOG)?.setData(inferredFogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(TRANSIT_FOG)?.setData(transitFogFrom(zones));
  void map.getSource<maplibregl.GeoJSONSource>(EXPLORED)?.setData(explored);
  if (!options.names) return;

  const within: FilterSpecification = explored.geometry.coordinates.length > 0 ? ["within", explored.geometry] : false;
  map.setFilter(STREET_NAMES, within);
}
