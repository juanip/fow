/**
 * The grid of cells Exploration stores the zones by (ADR 0004). A cell of level L spans 180 / 2^L degrees of longitude
 * and of latitude, numbered from (-180, -90).
 */

/** The level of the cells the zones are stored by (about 10 km). */
export const CELL_LEVEL = 11;
/** How many degrees a cell the zones are stored by spans each way. */
export const CELL_DEGREES = 180 / 2 ** CELL_LEVEL;

/** The cell of the grid that a longitude or a latitude (SQL expressions) lies in. */
export const cellX = (lon: string) =>
  `least(${String(360 / CELL_DEGREES - 1)}, floor((${lon} + 180) / ${String(CELL_DEGREES)}))::int`;
export const cellY = (lat: string) =>
  `least(${String(180 / CELL_DEGREES - 1)}, floor((${lat} + 90) / ${String(CELL_DEGREES)}))::int`;
