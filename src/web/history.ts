import type { LatLon } from "./lat-lon.ts";

/** What the server tells of the History: whether it has no Points, and where its latest Point lies. */
export interface HistorySummary {
  empty: boolean;
  lastPoint: LatLon | null;
}

/** What the server tells of the History. */
export async function fetchHistory(): Promise<HistorySummary> {
  const response = await fetch("/api/history");
  if (!response.ok) throw new Error(`Reading the History failed (${String(response.status)})`);
  return (await response.json()) as HistorySummary;
}
