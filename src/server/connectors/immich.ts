/**
 * Immich, read through its public, versioned HTTP API (never its database): the contract between the two apps.
 * https://api.immich.app/
 */
import type { ImportRange } from "../imports.ts";
import { InvalidEntry, type SourcePoint } from "../sources/source-reader.ts";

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

/** How reading from Immich failed: as testing a connection tells it. */
export type ImmichFailure = Exclude<ConnectionOutcome, { outcome: "authorized" }>;

/** Reading from Immich failed: no Immich answered, it refused the key, or it failed otherwise. */
export class ImmichError extends Error {
  readonly failure: ImmichFailure;

  constructor(failure: ImmichFailure, options?: ErrorOptions) {
    super(`Reading from Immich failed: ${JSON.stringify(failure)}`, options);
    this.failure = failure;
  }
}

/** The part of an asset, as Immich describes it with its EXIF, that makes it a Point. */
interface ImmichAsset {
  fileCreatedAt?: unknown;
  /** When it was taken, in the local time where it was (by the time zone Immich reports for it), written as UTC. */
  localDateTime?: unknown;
  exifInfo?: { latitude?: unknown; longitude?: unknown; dateTimeOriginal?: unknown } | null;
}

/** The part of a page of a metadata search that the Connector reads. */
interface SearchPage {
  assets?: { items?: unknown; nextPage?: unknown };
}

/** The largest page Immich serves: the library is read this many assets at a time, never whole. */
const PAGE_SIZE = 1000;

/** How long a page may take before Immich counts as unreachable: a page of assets with their EXIF is no ping. */
const PAGE_TIMEOUT_MS = 120_000;

/**
 * Where an asset may show, each read in turn: on the timeline, archived and hidden (as the video of a live photo is).
 * Assets in the locked folder take a PIN no key can give.
 */
const VISIBILITIES = ["timeline", "archive", "hidden"] as const;

/** Whether a value is a number within ±bound: a latitude (90) or a longitude (180) on the globe. */
const isWithin = (value: unknown, bound: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= bound;

/**
 * The Point an asset makes, if its file has GPS: where it was taken, at the original date and time of its EXIF (or,
 * without one, when Immich takes it to have been taken), with no estimated accuracy and the whole asset as Immich gave
 * it. An asset with GPS but no understandable date is an Invalid Entry.
 */
function pointOf(asset: ImmichAsset): SourcePoint | InvalidEntry | null {
  const { latitude, longitude, dateTimeOriginal } = asset.exifInfo ?? {};
  if (!isWithin(latitude, 90) || !isWithin(longitude, 180)) return null;
  const taken = typeof dateTimeOriginal === "string" ? dateTimeOriginal : asset.fileCreatedAt;
  const recordedAt = typeof taken === "string" ? new Date(taken) : null;
  if (!recordedAt || Number.isNaN(recordedAt.getTime())) return new InvalidEntry("An asset with GPS but no date");
  return { lat: latitude, lon: longitude, recordedAt, accuracyMeters: null, metadata: { dataType: "asset", asset } };
}

/** A day (`YYYY-MM-DD`) this many days after another. */
function daysAfter(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * What to ask Immich for so that every asset taken on a range's days, wherever it was, is found: the moments from a
 * day before its first day to a day after its last, in UTC, wider than any time zone's offset.
 */
function takenAround(range: ImportRange): { takenAfter: string; takenBefore: string } {
  return { takenAfter: `${daysAfter(range.from, -1)}T00:00:00.000Z`, takenBefore: `${daysAfter(range.to, 2)}T00:00:00.000Z` };
}

/**
 * The day an asset was taken on, in the local time where it was, as Immich reports it; for an asset whose Point it
 * reports no local time of, the day in UTC. Null for an asset without a day.
 */
function localDayOf(asset: ImmichAsset, point: SourcePoint | InvalidEntry): string | null {
  const local = typeof asset.localDateTime === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(asset.localDateTime)?.[0] : undefined;
  if (local !== undefined) return local;
  return point instanceof InvalidEntry ? null : point.recordedAt.toISOString().slice(0, 10);
}

/** Asks Immich for a page of the assets of a visibility, trashed ones left out, with their EXIF. */
async function searchPage(
  address: string,
  apiKey: string,
  visibility: (typeof VISIBILITIES)[number],
  page: number,
  range: ImportRange | null,
  signal: AbortSignal,
): Promise<{ items: ImmichAsset[]; nextPage: number | null }> {
  let response: Response;
  try {
    response = await fetch(endpoint(address, "api/search/metadata"), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "x-api-key": apiKey },
      body: JSON.stringify({
        page,
        size: PAGE_SIZE,
        visibility,
        withDeleted: false,
        withExif: true,
        ...(range ? takenAround(range) : {}),
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(PAGE_TIMEOUT_MS)]),
    });
  } catch (error) {
    signal.throwIfAborted();
    throw new ImmichError({ outcome: "unreachable" }, { cause: error });
  }
  if (response.status === 401) throw new ImmichError({ outcome: "rejected" });
  if (response.status === 403) throw new ImmichError({ outcome: "forbidden" });
  const body = response.ok ? ((await response.json().catch(() => null)) as SearchPage | null) : null;
  signal.throwIfAborted();
  const items = body?.assets?.items;
  const nextPage = Number(body?.assets?.nextPage ?? Number.NaN);
  if (!Array.isArray(items)) throw new ImmichError({ outcome: "failed", status: response.status });
  return { items: items as ImmichAsset[], nextPage: Number.isInteger(nextPage) ? nextPage : null };
}

/**
 * Reads the Points of an Immich library, a page at a time, never holding it whole: one for each photo and video with
 * GPS, archived and hidden ones included, trashed ones not; with an Import Range, only those taken on its days, in the
 * local time where each was taken, whenever they reached Immich. Assets without GPS, or outside the range, are skipped,
 * and aren't Invalid Entries. After each page, `onRead` gets how many assets have been read so far. Throws ImmichError
 * when Immich can't be read, and the signal's reason when it is aborted.
 */
export async function* readImmichLibrary(
  address: string,
  apiKey: string,
  {
    range = null,
    signal,
    onRead,
  }: { range?: ImportRange | null; signal: AbortSignal; onRead: (assets: number) => void },
): AsyncIterable<SourcePoint | InvalidEntry> {
  let read = 0;
  for (const visibility of VISIBILITIES) {
    for (let page: number | null = 1; page !== null; ) {
      const { items, nextPage } = await searchPage(address, apiKey, visibility, page, range, signal);
      for (const asset of items) {
        const point = pointOf(asset);
        if (!point) continue;
        if (range) {
          // Days written alike compare as text.
          const day = localDayOf(asset, point);
          if (day === null || day < range.from || day > range.to) continue;
        }
        yield point;
      }
      read += items.length;
      onRead(read);
      page = nextPage;
    }
  }
}
