/**
 * Immich, read through its public, versioned HTTP API (never its database): the contract between the two apps.
 * https://api.immich.app/
 */

/**
 * How testing a connection to Immich went: a server that is reachable and accepts the key with permission to read
 * assets; no Immich answering at the address; the key rejected; the key accepted without permission to read assets; or
 * Immich failing otherwise, with its HTTP status.
 */
export type ConnectionOutcome =
  | { outcome: "authorized" }
  | { outcome: "unreachable" }
  | { outcome: "rejected" }
  | { outcome: "forbidden" }
  | { outcome: "failed"; status: number };

/** How long a request to Immich may take before the server counts as unreachable. */
const TIMEOUT_MS = 10_000;

/** The URL of one of Immich's endpoints, for a server reached at `address` (perhaps under a path of its own). */
function endpoint(address: string, path: string): URL {
  return new URL(path, address.endsWith("/") ? address : `${address}/`);
}

/**
 * Tests a connection to Immich with read-only requests only, changing nothing on either side: a ping proves an Immich
 * answers at `address`, and a search for a single asset proves the key is accepted and may read assets.
 */
export async function testImmichConnection(address: string, apiKey: string): Promise<ConnectionOutcome> {
  try {
    const ping = await fetch(endpoint(address, "api/server/ping"), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const pong = ping.ok ? ((await ping.json().catch(() => null)) as { res?: unknown } | null) : null;
    if (pong?.res !== "pong") return { outcome: "unreachable" };

    const search = await fetch(endpoint(address, "api/search/metadata"), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "x-api-key": apiKey },
      body: JSON.stringify({ size: 1 }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await search.body?.cancel();
    if (search.ok) return { outcome: "authorized" };
    if (search.status === 401) return { outcome: "rejected" };
    if (search.status === 403) return { outcome: "forbidden" };
    return { outcome: "failed", status: search.status };
  } catch {
    // Refused, unknown host, timed out: no Immich answers there.
    return { outcome: "unreachable" };
  }
}
