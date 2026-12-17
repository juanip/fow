/** What the map shows: a rectangle in WGS 84 degrees, within the one world the map shows, and a zoom level. */
export interface View {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
}

/** The view as the API's query parameters take it. */
export function viewQuery(view: View): URLSearchParams {
  return new URLSearchParams({
    west: String(view.west),
    south: String(view.south),
    east: String(view.east),
    north: String(view.north),
    zoom: String(view.zoom),
  });
}
