import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from "geojson";
import { MAX_LATITUDE } from "../shared/web-mercator.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import { apiRequest } from "./api-request.ts";
import { viewQuery, type View } from "./view.ts";

const WORLD_RING: Position[] = [
  [-180, -MAX_LATITUDE],
  [180, -MAX_LATITUDE],
  [180, MAX_LATITUDE],
  [-180, MAX_LATITUDE],
  [-180, -MAX_LATITUDE],
];

export type FogQueryResult = FeatureCollection<Polygon | MultiPolygon, { zone: ZoneKind }> & {
  /**
   * The outline of the Explored, Inferred and Transit Zones together; present only when there is Inferred or Transit
   * Zone.
   */
  outline?: Polygon | MultiPolygon;
};

/**
 * The Explored, Inferred and Transit Zones in view, as the Fog Query tells them. Fails with a RequestFailed; cancelled
 * by `signal`, it rejects with the cancellation.
 */
export const fetchFog = (view: View, signal: AbortSignal): Promise<FogQueryResult> =>
  apiRequest<FogQueryResult>("GET", `/api/fog?${viewQuery(view).toString()}`, { signal });

/** The polygons of a geometry, one or many. */
export const polygonsOf = (geometry: Polygon | MultiPolygon): Position[][][] =>
  geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;

function polygonsOfZone(zones: FogQueryResult, kind: ZoneKind): Position[][][] {
  return zones.features
    .filter((feature) => feature.properties.zone === kind)
    .flatMap((feature) => polygonsOf(feature.geometry));
}

/** The Inferred Zone, which the map shows half-cleared (Fog at about 50%). */
export function inferredFogFrom(zones: FogQueryResult): Feature<MultiPolygon> {
  return zoneFrom(zones, "inferred");
}

/** The Transit Zone, which the map shows faintly cleared (Fog at about 70%). */
export function transitFogFrom(zones: FogQueryResult): Feature<MultiPolygon> {
  return zoneFrom(zones, "transit");
}

/** The Explored Zone alone. */
export function exploredFrom(zones: FogQueryResult): Feature<MultiPolygon> {
  return zoneFrom(zones, "explored");
}

function zoneFrom(zones: FogQueryResult, kind: ZoneKind): Feature<MultiPolygon> {
  return {
    type: "Feature",
    properties: {},
    geometry: { type: "MultiPolygon", coordinates: polygonsOfZone(zones, kind) },
  };
}

/** What the zones uncover of the Fog: their outline, or the Explored Zone while there is no other. */
export function uncoveredBy(zones: FogQueryResult): Position[][][] {
  return zones.outline ? polygonsOf(zones.outline) : polygonsOfZone(zones, "explored");
}

/**
 * The opaque Fog: the whole world minus the Explored, Inferred and Transit Zones. That is the world with a hole for each
 * polygon of those zones, plus a patch of Fog for each area that a polygon encloses (its inner rings).
 */
export function fogFrom(zones: FogQueryResult): Feature<MultiPolygon> {
  const uncovered = uncoveredBy(zones);
  const world = { outer: WORLD_RING, holes: [] as Position[][] };
  const enclosed = uncovered.flatMap((polygon) => polygon.slice(1).map((ring) => ({ outer: ring, holes: [] as Position[][] })));

  for (const [outer] of uncovered) {
    if (!outer) continue;
    // A hole can lie inside another one's inner ring: it is a hole in the innermost patch around it.
    const around = enclosed
      .filter((patch) => isInside(outer, patch.outer))
      .reduce((innermost, patch) => (innermost === world || isInside(patch.outer, innermost.outer) ? patch : innermost), world);
    around.holes.push(outer);
  }

  return {
    type: "Feature",
    properties: {},
    geometry: { type: "MultiPolygon", coordinates: [world, ...enclosed].map(({ outer, holes }) => [outer, ...holes]) },
  };
}

/** Whether `ring` lies inside `container`, for rings that don't cross each other (they may touch at vertices). */
function isInside(ring: Position[], container: Position[]): boolean {
  const vertex = ring.find((position) => !container.some((other) => other[0] === position[0] && other[1] === position[1]));
  if (!vertex) return false;
  const [x = 0, y = 0] = vertex;
  let inside = false;
  for (let i = 0, j = container.length - 1; i < container.length; j = i++) {
    const [xi = 0, yi = 0] = container[i] ?? [];
    const [xj = 0, yj = 0] = container[j] ?? [];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
