import { vi } from "vitest";
import { buildApp, type App } from "../../src/server/app.ts";
import { writeGeoNames, type SyntheticName, type SyntheticPlace } from "./geonames.ts";
import { metersAway } from "./spot.ts";

/** The Gazetteer as the API reports it. */
export interface GazetteerReport {
  loadedAt: string | null;
  places: number;
  refreshing: boolean;
  failed: boolean;
}

async function gazetteer(app: App): Promise<GazetteerReport> {
  const response = await app.inject({ method: "GET", url: "/api/gazetteer" });
  return response.json<GazetteerReport>();
}

/** Waits until the Gazetteer is loaded with `places` places, and no longer being loaded. */
export async function gazetteerLoaded(app: App, places: number): Promise<void> {
  await vi.waitFor(
    async () => {
      const report = await gazetteer(app);
      if (report.refreshing || report.places < places) throw new Error("Still loading");
    },
    { timeout: 4_000, interval: 20 },
  );
}

/**
 * Starts the app over the database, with a Gazetteer of these places written to `geoNames`, and waits for it to be
 * loaded.
 */
export async function startWithGazetteer(
  databaseUrl: string,
  geoNames: URL,
  places: SyntheticPlace[],
  names: SyntheticName[] = [],
): Promise<App> {
  await writeGeoNames(geoNames, { places, names });
  const app = await buildApp({ databaseUrl, geoNames });
  await gazetteerLoaded(app, places.length);
  return app;
}

/** Writes these places to `geoNames`, refreshes the Gazetteer from them, and waits for the refresh to be over. */
export async function refreshGazetteer(
  app: App,
  geoNames: URL,
  places: SyntheticPlace[],
  names: SyntheticName[] = [],
): Promise<void> {
  const before = await gazetteer(app);
  await writeGeoNames(geoNames, { places, names });
  const response = await app.inject({ method: "POST", url: "/api/gazetteer/refresh" });
  if (response.statusCode !== 202) throw new Error(`The refresh was refused: ${response.body}`);
  await vi.waitFor(
    async () => {
      const report = await gazetteer(app);
      if (report.refreshing || report.loadedAt === before.loadedAt) throw new Error("Still loading");
      if (report.failed) throw new Error("The refresh failed");
    },
    { timeout: 4_000, interval: 20 },
  );
}

/** An invented place this many meters north and east of the spot (ADR 0003). */
export function place(
  id: number,
  name: string,
  northMeters: number,
  eastMeters: number,
  rest: Partial<SyntheticPlace> = {},
): SyntheticPlace {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return { id, name, lat, lon, ...rest };
}

export const asCity = { population: 500_000 };
export const asTown = { population: 40_000 };
export const asVillage = { population: 2_000 };
export const asNeighbourhood = { featureCode: "PPLX", population: 8_000 };
