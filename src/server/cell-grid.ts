/**
 * The grid of cells Exploration stores the zones by (ADR 0004). A cell of level L spans 180 / 2^L degrees of longitude
 * and of latitude, numbered from (-180, -90).
 */

/** The level of the cells the zones are stored by (about 10 km). */
export const CELL_LEVEL = 11;
/** How many degrees a cell the zones are stored by spans each way. */
export const CELL_DEGREES = 180 / 2 ** CELL_LEVEL;
