import { apiRequest } from "./api-request.ts";
import type { LatLon } from "./lat-lon.ts";

/** What the server tells of the History: whether it has no Points, and where its latest Point lies. */
export interface HistorySummary {
  empty: boolean;
  lastPoint: LatLon | null;
}

/** What the server tells of the History. Fails with a RequestFailed. */
export const fetchHistory = (): Promise<HistorySummary> => apiRequest<HistorySummary>("GET", "/api/history");
