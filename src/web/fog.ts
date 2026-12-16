import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from "geojson";

/** The Mercator limit: everything the map can show. */
export const MAX_LATITUDE = 85.0511;
const WORLD_RING: Position[] = [
  [-180, -MAX_LATITUDE],
  [180, -MAX_LATITUDE],
  [180, MAX_LATITUDE],
  [-180, MAX_LATITUDE],
  [-180, -MAX_LATITUDE],
];

export type ZoneKind = "explored" | "transit";
export type FogQueryResult = FeatureCollection<Polygon | MultiPolygon, { zone: ZoneKind }>;

/**
 * The Fog: the whole world minus the Explored Zone. That is the world with a hole for each Explored Zone polygon,
 * plus a patch of Fog for each unexplored area that a polygon encloses (its inner rings).
 * The Transit Zone is not drawn yet.
 */
export function fogFrom(zones: FogQueryResult): Feature<MultiPolygon> {
  const explored = zones.features
    .filter((feature) => feature.properties.zone === "explored")
    .flatMap((feature) =>
      feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates,
    );
  const world = { outer: WORLD_RING, holes: [] as Position[][] };
  const enclosed = explored.flatMap((polygon) => polygon.slice(1).map((ring) => ({ outer: ring, holes: [] as Position[][] })));

  for (const [outer] of explored) {
    if (!outer) continue;
    // An Explored Zone polygon can lie inside another one's inner ring: it is a hole in the innermost patch around it.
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
