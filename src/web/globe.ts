import type { LatLon } from "./lat-lon.ts";

/** The Earth's mean radius, as the server's distances on the globe take it within a hair. */
export const GLOBE_RADIUS_METERS = 6_371_009;

/** The distance on the globe between two places, along their great circle, in meters. */
export function metersBetween(a: LatLon, b: LatLon): number {
  const radians = Math.PI / 180;
  const lat1 = a.lat * radians;
  const lat2 = b.lat * radians;
  const haversine =
    Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(((b.lon - a.lon) * radians) / 2) ** 2;
  return 2 * GLOBE_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}
