import type { Rectangle } from "../../src/server/fog-query.ts";
import type { ZoneKind } from "../../src/shared/zone-kind.ts";
import { withClient } from "./database.ts";

/**
 * Stores zones of a kind straight into the database, each a Sight Radius circle (100 m) around a center. For states no
 * Import leaves: a Leg joins every two consecutive Points of an Import, so an Import never leaves two zones apart.
 */
export async function storeCircles(
  databaseUrl: string,
  kind: ZoneKind,
  centers: [lat: number, lon: number][],
): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    for (const [lat, lon] of centers) {
      await client.query(
        "INSERT INTO zone SELECT $1, ST_Multi(ST_Buffer(ST_MakePoint($2, $3)::geography, 100)::geometry)",
        [kind, lon, lat],
      );
    }
  });
}

/**
 * Stores a zone of a kind straight into the database, with its edges along a rectangle's. For states no Import leaves:
 * what an Import clears reaches the Sight Radius around a Point or a Leg, so its edges fall on no exact coordinates.
 */
export async function storeRectangle(
  databaseUrl: string,
  kind: ZoneKind,
  { west, south, east, north }: Rectangle,
): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    await client.query("INSERT INTO zone SELECT $1, ST_Multi(ST_MakeEnvelope($2, $3, $4, $5, 4326))", [
      kind,
      west,
      south,
      east,
      north,
    ]);
  });
}

/**
 * Marks the stored zones as outdated, so that the app computes everything again when it next starts. The app does that
 * after an upgrade that computes zones differently, or after its Settings change. No request asks for it with the same
 * Settings: through the API, that takes changing a Setting and changing it back, computing everything twice.
 */
export async function markZonesOutdated(databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    await client.query("DELETE FROM exploration");
  });
}

/**
 * Leaves the stored zones as a version from before there were Transit Zones did: everything they clear is Explored
 * Zone, and they are outdated. The app only ever runs as the current version, so no request leaves them like this.
 */
export async function leaveZonesFromBeforeTransitZones(databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    await client.query("UPDATE zone SET kind = 'explored'");
  });
  await markZonesOutdated(databaseUrl);
}

/**
 * Loses every stored zone behind the app's back, so that the map shows one again only if the app computes it again.
 * Through the API a recomputation of the same History with the same Settings can't be told from none: it gives the same
 * zones.
 */
export async function loseStoredZones(databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    await client.query("DELETE FROM zone");
  });
}
