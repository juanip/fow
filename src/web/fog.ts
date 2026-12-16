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
 * The Fog: the whole world, with a hole for each Explored Zone polygon.
 * For now only outer rings become holes and the Transit Zone is not drawn yet: drawing zones faithfully
 * (inner rings, the Transit Zone at 50%) is up to the tickets that create them.
 */
export function fogFrom(zones: FogQueryResult): Feature<Polygon> {
  const holes = zones.features
    .filter((feature) => feature.properties.zone === "explored")
    .flatMap((feature) =>
      feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates,
    )
    .flatMap((polygon) => (polygon[0] ? [polygon[0]] : []));
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [WORLD_RING, ...holes] } };
}
