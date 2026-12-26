import pg from "pg";
import { setTimeout as sleep } from "node:timers/promises";

/** Runs `work` in a transaction on the given connection: committed if it returns, rolled back if it throws. */
export async function withinTransaction<T>(client: pg.ClientBase, work: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/** Runs `work` in a transaction on a connection from the pool. */
export async function inTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await withinTransaction(client, () => work(client));
  } finally {
    client.release();
  }
}

/** How often a statement is cancelled again once the work it is part of is abandoned. */
const CANCEL_INTERVAL_MS = 100;

/**
 * Runs `work` in a transaction on a connection from the pool, and rolls it back whatever happens: for changes made only
 * to be looked at. Abandoning it through `signal` cancels the statement it runs, and any it runs after, so that it fails
 * soon and lets go of its locks. A connection that failed, or was abandoned, is closed rather than handed to anyone
 * else; closing it rolls back whatever it left.
 */
export async function inRolledBackTransaction<T>(
  pool: pg.Pool,
  signal: AbortSignal,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const client = await pool.connect();
  let over = false;
  let failed = false;
  let abandon = (): void => undefined;
  try {
    const { rows } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const pid = rows[0]?.pid ?? 0;
    abandon = () => {
      void cancelUntil(pool, pid, () => over);
    };
    signal.addEventListener("abort", abandon, { once: true });
    signal.throwIfAborted();
    await client.query("BEGIN");
    const result = await work(client);
    if (!signal.aborted) await client.query("ROLLBACK");
    return result;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    over = true;
    signal.removeEventListener("abort", abandon);
    client.release(failed || signal.aborted);
  }
}

/**
 * Cancels the statement a server process runs, and again every little while, until `isOver`. Over a connection of its
 * own: those of the pool may all be waiting for the very lock the process holds.
 */
async function cancelUntil(pool: pg.Pool, pid: number, isOver: () => boolean): Promise<void> {
  const canceller = new pg.Client(pool.options);
  try {
    await canceller.connect();
    while (!isOver()) {
      await canceller.query("SELECT pg_cancel_backend($1)", [pid]);
      await sleep(CANCEL_INTERVAL_MS);
    }
  } catch {
    // The process is gone, or the server can't be reached: there is nothing left to cancel.
  } finally {
    await canceller.end().catch(() => undefined);
  }
}
