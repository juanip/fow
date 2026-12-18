import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * How the fake Immich answers a request with a key: accepting it with permission to read assets, rejecting it, or
 * accepting it without permission to read assets.
 */
export type FakeImmichMode = "authorized" | "rejecting" | "forbidding";

/** A request the fake Immich received. */
export interface ReceivedRequest {
  method: string;
  path: string;
  apiKey: string | undefined;
  /** The JSON body, if it had one. */
  body: unknown;
}

/** Where an asset shows in Immich: on the timeline, archived, hidden (as the video of a live photo is) or locked away. */
export type Visibility = "timeline" | "archive" | "hidden" | "locked";

/** A photo or video, shaped like Immich's AssetResponseDto with its EXIF: synthetic data only (ADR 0003). */
export interface FakeAsset {
  id: string;
  type: "IMAGE" | "VIDEO";
  originalFileName: string;
  fileCreatedAt: string;
  localDateTime: string;
  visibility: Visibility;
  isArchived: boolean;
  isTrashed: boolean;
  exifInfo: {
    latitude: number | null;
    longitude: number | null;
    dateTimeOriginal: string | null;
    timeZone: string | null;
    city: string | null;
  };
}

/** What a synthetic asset is like: where (if its file has GPS) and when it was taken, and how Immich keeps it. */
export interface AssetSpec {
  /** Absent for a file without GPS. */
  lat?: number;
  lon?: number;
  /** When it was taken: ISO 8601 with an offset. */
  takenAt: string;
  /** The time zone Immich reports for it, as an IANA name or `UTC±H`. */
  timeZone?: string;
  type?: FakeAsset["type"];
  visibility?: Visibility;
  trashed?: boolean;
}

/** A synthetic asset, as Immich would describe it. */
export function syntheticAsset({
  lat,
  lon,
  takenAt,
  timeZone = "UTC-3",
  type = "IMAGE",
  visibility = "timeline",
  trashed = false,
}: AssetSpec): FakeAsset {
  const taken = new Date(takenAt);
  const offset = /([+-]\d\d):(\d\d)$/.exec(takenAt);
  const offsetMinutes = offset ? Math.sign(Number(offset[1])) * (Math.abs(Number(offset[1])) * 60 + Number(offset[2])) : 0;
  // Immich writes the local time as if it were UTC.
  const local = new Date(taken.getTime() + offsetMinutes * 60_000).toISOString();
  return {
    id: randomUUID(),
    type,
    originalFileName: type === "IMAGE" ? "synthetic.jpg" : "synthetic.mp4",
    fileCreatedAt: taken.toISOString(),
    localDateTime: local,
    visibility,
    isArchived: visibility === "archive",
    isTrashed: trashed,
    exifInfo: {
      latitude: lat ?? null,
      longitude: lon ?? null,
      dateTimeOriginal: taken.toISOString(),
      timeZone,
      city: null,
    },
  };
}

/**
 * What the fake Immich does when asked for a page of a search, before answering it: nothing, fail with an HTTP status,
 * or wait for a promise.
 */
export type PageHook = (page: number) => Promise<void> | number | undefined;

/** A fake Immich, serving the part of Immich's public API the app uses, from synthetic data only. */
export interface FakeImmich {
  /** Where it is reached, as the user would give it when linking. */
  readonly address: string;
  /** The API key it accepts. */
  readonly apiKey: string;
  /** How it answers a request with a key. */
  mode: FakeImmichMode;
  /** The library's assets. */
  assets: FakeAsset[];
  /** Called for each page of a search asked for. */
  beforePage: PageHook | undefined;
  /** Every request it received, in order. */
  readonly requests: readonly ReceivedRequest[];
  /** The requests for a page of a search whose client went away before the answer. */
  readonly abandoned: number;
  close(): Promise<void>;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** Immich's own error bodies. */
const UNAUTHORIZED = { message: "Invalid API key", error: "Unauthorized", statusCode: 401 };
const FORBIDDEN = { message: "Missing required permission: asset.read", error: "Forbidden", statusCode: 403 };

/** The largest page Immich serves. */
const MAX_PAGE_SIZE = 1000;

/** Reads a request's JSON body, if it has one. */
async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  return text === "" ? undefined : (JSON.parse(text) as unknown);
}

/** The part of Immich's MetadataSearchDto the fake understands. */
interface MetadataSearch {
  page?: number;
  size?: number;
  visibility?: Visibility;
  withDeleted?: boolean;
  withExif?: boolean;
}

/**
 * The assets a metadata search finds, as Immich finds them: newest first, on the timeline or archived unless a
 * visibility is asked for, and trashed ones only when asked for.
 */
function found(assets: readonly FakeAsset[], search: MetadataSearch): FakeAsset[] {
  return assets
    .filter((asset) =>
      search.visibility === undefined
        ? asset.visibility === "timeline" || asset.visibility === "archive"
        : asset.visibility === search.visibility,
    )
    .filter((asset) => search.withDeleted === true || !asset.isTrashed)
    .toSorted((a, b) => b.fileCreatedAt.localeCompare(a.fileCreatedAt));
}

/** Starts a fake Immich on a free port of the loopback interface. */
export async function startFakeImmich(apiKey = "synthetic-api-key"): Promise<FakeImmich> {
  const requests: ReceivedRequest[] = [];
  const fake = {
    mode: "authorized" as FakeImmichMode,
    assets: [] as FakeAsset[],
    beforePage: undefined as PageHook | undefined,
    abandoned: 0,
  };

  const search = async (response: ServerResponse, body: MetadataSearch) => {
    const page = body.page ?? 1;
    const size = body.size ?? 250;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1 || size > MAX_PAGE_SIZE) {
      send(response, 400, { message: ["Invalid page or size"], error: "Bad Request", statusCode: 400 });
      return;
    }
    const hooked = fake.beforePage?.(page);
    if (typeof hooked === "number") {
      send(response, hooked, { message: "Synthetic failure", statusCode: hooked });
      return;
    }
    if (hooked) {
      response.once("close", () => {
        if (!response.writableFinished) fake.abandoned += 1;
      });
      await hooked;
      if (response.destroyed) return;
    }
    const all = found(fake.assets, body);
    const items = all
      .slice((page - 1) * size, page * size)
      .map((asset) => (body.withExif === true ? asset : { ...asset, exifInfo: undefined }));
    send(response, 200, {
      albums: { total: 0, count: 0, items: [], facets: [] },
      assets: {
        total: items.length,
        count: items.length,
        items,
        facets: [],
        nextPage: page * size < all.length ? String(page + 1) : null,
      },
    });
  };

  const server: Server = createServer((request, response) => {
    void bodyOf(request).then(async (body) => {
      const path = new URL(request.url ?? "/", "http://fake").pathname;
      const header = request.headers["x-api-key"];
      const key = Array.isArray(header) ? header[0] : header;
      requests.push({ method: request.method ?? "GET", path, apiKey: key, body });

      if (request.method === "GET" && path === "/api/server/ping") {
        send(response, 200, { res: "pong" });
        return;
      }
      if (request.method === "POST" && path === "/api/search/metadata") {
        if (key !== apiKey || fake.mode === "rejecting") {
          send(response, 401, UNAUTHORIZED);
          return;
        }
        if (fake.mode === "forbidding") {
          send(response, 403, FORBIDDEN);
          return;
        }
        await search(response, body ?? {});
        return;
      }
      send(response, 404, { message: `Cannot ${request.method ?? "GET"} ${path}`, error: "Not Found", statusCode: 404 });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return Object.assign(fake, {
    address: `http://127.0.0.1:${String(port)}`,
    apiKey,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  });
}

/** An address where nothing answers: a port that was free a moment ago. */
export async function unreachableAddress(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  return `http://127.0.0.1:${String(port)}`;
}
