/** Facts of Web Mercator (EPSG:3857), the projection the map is drawn in. */

/** The Web Mercator limit, where the map ends. */
export const MAX_LATITUDE = 85.051_128_78;
/** The sphere Web Mercator projects. */
export const EARTH_RADIUS_METERS = 6_378_137;
/** MapLibre's zoom levels: the whole world is 512 px wide at zoom 0, and doubles at each level. */
const WORLD_SIZE_AT_ZOOM_0_PX = 512;

/** Web Mercator x, normalized to the world (0 at 180° W, 1 at 180° E), of a longitude. */
export function mercatorX(lon: number): number {
  return (lon + 180) / 360;
}

/** Web Mercator y, normalized to the world (0 at the north end of the map, 1 at its foot), of a latitude. */
export function mercatorY(lat: number): number {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  return (1 - Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360)) / Math.PI) / 2;
}

/** How many pixels wide the whole world is at a zoom level. */
export function worldSizePx(zoom: number): number {
  return WORLD_SIZE_AT_ZOOM_0_PX * 2 ** zoom;
}

/** How many Web Mercator meters one pixel spans at a zoom level, the same everywhere on the map. */
export function mercatorMetersPerPixel(zoom: number): number {
  return (2 * Math.PI * EARTH_RADIUS_METERS) / worldSizePx(zoom);
}
