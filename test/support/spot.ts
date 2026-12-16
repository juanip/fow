import type { Position } from "geojson";

// At the Obelisco's latitude a degree is ~110,925 m north-south and ~91,720 m east-west.
const METERS_PER_DEGREE_NORTH = 110_925;
const METERS_PER_DEGREE_EAST = 91_720;

/** A Point at the Obelisco, in Buenos Aires: a public landmark, not anyone's History. */
export const spot = { lat: -34.6037, lon: -58.3816, time: "2024-05-01T10:05:00.000-03:00" };

/** The latitude and longitude of the place this many meters north and east of the spot (negative: south, west). */
export function metersAway(northMeters: number, eastMeters: number): [lat: number, lon: number] {
  return [spot.lat + northMeters / METERS_PER_DEGREE_NORTH, spot.lon + eastMeters / METERS_PER_DEGREE_EAST];
}

/** How far a GeoJSON position lies from the spot, in meters, for places near it. */
export function metersFromSpot([lon = Number.NaN, lat = Number.NaN]: Position): number {
  return Math.hypot((lat - spot.lat) * METERS_PER_DEGREE_NORTH, (lon - spot.lon) * METERS_PER_DEGREE_EAST);
}
