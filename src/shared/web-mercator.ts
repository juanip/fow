/** Facts of Web Mercator (EPSG:3857), the projection the map is drawn in. */

/** The Web Mercator limit, where the map ends. */
export const MAX_LATITUDE = 85.051_128_78;
/** The sphere Web Mercator projects. */
export const EARTH_RADIUS_METERS = 6_378_137;
/** MapLibre's zoom levels: the whole world is 512 px wide at zoom 0, and doubles at each level. */
const WORLD_SIZE_AT_ZOOM_0_PX = 512;

/** How many pixels wide the whole world is at a zoom level. */
export function worldSizePx(zoom: number): number {
  return WORLD_SIZE_AT_ZOOM_0_PX * 2 ** zoom;
}

/** How many Web Mercator meters one pixel spans at a zoom level, the same everywhere on the map. */
export function mercatorMetersPerPixel(zoom: number): number {
  return (2 * Math.PI * EARTH_RADIUS_METERS) / worldSizePx(zoom);
}
