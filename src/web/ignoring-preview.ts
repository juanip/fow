import type { Feature, FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon, Position } from "geojson";
import polygonClipping, { type Geom, type MultiPolygon as Clipped } from "polygon-clipping";
import type { IgnoringPreview } from "../shared/ignoring-preview.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import { polygonsOf, uncoveredBy, type FogQueryResult } from "./fog.ts";
import type { Language } from "./i18n/locale.ts";
import { PreviewRequestFailed, type PointChoice } from "./map-editing.ts";

/** What ignoring the Points of `choice` would do, with the names of the Known Places lost in `language`. */
export async function fetchIgnoringPreview(choice: PointChoice, language: Language, signal: AbortSignal): Promise<IgnoringPreview> {
  let response: Response;
  try {
    response = await fetch("/api/ignored-points/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        lat: choice.circle.centre.lat,
        lon: choice.circle.centre.lon,
        radiusMeters: choice.circle.radiusMeters,
        days: choice.days,
        lang: language,
      }),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PreviewRequestFailed({ reason: "unreachable" });
  }
  if (!response.ok) throw new PreviewRequestFailed({ reason: "failed", status: response.status });
  return (await response.json()) as IgnoringPreview;
}

/** Legs joining what is left shorter than this aren't shown nor told: they are noise. */
const SHORTEST_JOINING_LEG_METERS = 150;
/** The Earth's mean radius, as the server's distances on the globe take it within a hair. */
const EARTH_RADIUS_METERS = 6_371_009;

/** The distance on the globe between two places, as longitude and latitude. */
function distanceMeters([lon1 = 0, lat1 = 0]: Position, [lon2 = 0, lat2 = 0]: Position): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const sinLat = Math.sin(radians(lat2 - lat1) / 2);
  const sinLon = Math.sin(radians(lon2 - lon1) / 2);
  const a = sinLat ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * sinLon ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** How long a line is on the globe. */
function lengthMeters(line: LineString | MultiLineString): number {
  const parts = line.type === "LineString" ? [line.coordinates] : line.coordinates;
  let meters = 0;
  for (const part of parts) {
    for (let i = 1; i < part.length; i++) {
      const from = part[i - 1];
      const to = part[i];
      if (from && to) meters += distanceMeters(from, to);
    }
  }
  return meters;
}

/** A Leg joining what is left, with the zone it clears and how long it is. */
export type JoiningLegs = FeatureCollection<LineString | MultiLineString, { zone: ZoneKind; meters: number }>;

/**
 * The Legs and Inferred Legs that would join the Points left, each with its length on the globe: those shorter than
 * 150 m are left out, being noise.
 */
export function joiningLegs(preview: IgnoringPreview): JoiningLegs {
  return {
    type: "FeatureCollection",
    features: preview.legs.features.flatMap((leg) => {
      const meters = lengthMeters(leg.geometry);
      return meters < SHORTEST_JOINING_LEG_METERS ? [] : [{ ...leg, properties: { ...leg.properties, meters } }];
    }),
  };
}

/** Polygons as the clipping takes them: their positions as pairs. */
const clippable = (polygons: Position[][][]): Clipped => polygons as Clipped;

/** A bounding box, as west, south, east and north. */
type Box = [number, number, number, number];

function boxOf(polygons: Position[][][]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) {
    for (const [lon = 0, lat = 0] of polygon[0] ?? []) {
      box[0] = Math.min(box[0], lon);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], lon);
      box[3] = Math.max(box[3], lat);
    }
  }
  return box;
}

const overlap = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * What the map would show, `zones` being what it shows now in view, once ignoring the Points of `preview`: within
 * each area that would change, the zone it would show, or the Fog; elsewhere, the zones as they are. The zones of the
 * preview are those stored, which the Fog Query grows and merges for its zoom, so seen from far the result may look
 * slightly otherwise.
 */
export function zonesAsLeft(zones: FogQueryResult, preview: IgnoringPreview): FogQueryResult {
  const areas = preview.areas.features;
  if (!preview.changesTheMap || areas.length === 0) return zones;
  const region = areas.flatMap((area) => polygonsOf(area.geometry));
  const regionBox = boxOf(region);
  /** `polygons`, less the areas that would change. */
  const outside = (polygons: Position[][][]): Position[][][] =>
    overlap(boxOf(polygons), regionBox) ? polygonClipping.difference(clippable(polygons), clippable(region)) : polygons;
  const ofZone = (zone: ZoneKind | null): Geom[] =>
    areas.filter((area) => area.properties.zone === zone).map((area) => clippable(polygonsOf(area.geometry)));

  const features: Feature<Polygon | MultiPolygon, { zone: ZoneKind }>[] = zones.features.flatMap((feature) => {
    const left = outside(polygonsOf(feature.geometry));
    return left.length === 0 ? [] : [{ ...feature, geometry: { type: "MultiPolygon", coordinates: left } }];
  });
  for (const zone of ["explored", "inferred", "transit"] as const) {
    const gained = ofZone(zone);
    if (gained.length > 0) {
      features.push({ type: "Feature", properties: { zone }, geometry: { type: "MultiPolygon", coordinates: polygonClipping.union(...(gained as [Geom, ...Geom[]])) } });
    }
  }

  // The Fog is what no zone uncovers: its outline, less the areas that would change, and with those that would clear.
  const uncovered = uncoveredBy(zones);
  const cleared = areas.filter((area) => area.properties.zone !== null).map((area) => clippable(polygonsOf(area.geometry)));
  const outline = polygonClipping.union(clippable(outside(uncovered)), ...cleared);
  return { type: "FeatureCollection", features, outline: { type: "MultiPolygon", coordinates: outline } };
}
