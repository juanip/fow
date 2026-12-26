import { setTimeout as sleep } from "node:timers/promises";
import type { Rectangle } from "../../src/server/fog-query.ts";
import { refreshZoneOverview } from "../../src/server/zone-overview.ts";
import type { ZoneKind } from "../../src/shared/zone-kind.ts";
import { withClient } from "./database.ts";

/** How often `whileTheOverviewIsBeingRefreshed` looks for someone waiting for the overview. */
const WAITING_POLL_MS = 20;

/**
 * Runs `work` while another connection is bringing the overview of the zones up to date, as the Fog Query does when it
 * finds it outdated, and tells what `work` gave. Should anything wait for that overview meanwhile, the other connection
 * lets go of it, and this throws: `work` was not to wait for the overview. Only that wait is told apart: `work` waiting
 * for anything else hangs until the test times out.
 */
export async function whileTheOverviewIsBeingRefreshed<T>(databaseUrl: string, work: () => Promise<T>): Promise<T> {
  return withClient(databaseUrl, async (refreshing) => {
    await refreshing.query("BEGIN");
    await refreshZoneOverview(refreshing);
    const outcome = work().then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    const someoneWaits = async () => {
      const { rows } = await refreshing.query<{ waiting: boolean }>(
        `SELECT EXISTS (SELECT FROM pg_locks AS held
                           JOIN pg_locks AS waiting USING (locktype, database, classid, objid, objsubid)
                         WHERE held.locktype = 'advisory' AND held.pid = pg_backend_pid() AND held.granted
                           AND NOT waiting.granted) AS waiting`,
      );
      return rows[0]?.waiting ?? false;
    };
    for (;;) {
      const settled = await Promise.race([outcome, sleep(WAITING_POLL_MS).then(() => undefined)]);
      if (settled) {
        await refreshing.query("ROLLBACK");
        if ("error" in settled) throw settled.error;
        return settled.value;
      }
      if (await someoneWaits()) {
        await refreshing.query("ROLLBACK");
        await outcome;
        throw new Error("It waited for the overview of the zones to be brought up to date");
      }
    }
  });
}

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
