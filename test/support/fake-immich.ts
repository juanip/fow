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
}

/** A fake Immich, serving the part of Immich's public API the app uses, from synthetic data only. */
export interface FakeImmich {
  /** Where it is reached, as the user would give it when linking. */
  readonly address: string;
  /** The API key it accepts. */
  readonly apiKey: string;
  /** How it answers a request with a key. */
  mode: FakeImmichMode;
  /** Every request it received, in order. */
  readonly requests: readonly ReceivedRequest[];
  close(): Promise<void>;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** Immich's own error bodies. */
const UNAUTHORIZED = { message: "Invalid API key", error: "Unauthorized", statusCode: 401 };
const FORBIDDEN = { message: "Missing required permission: asset.read", error: "Forbidden", statusCode: 403 };

/** Reads a request's body to its end, ignoring it: no endpoint served needs it. */
async function drain(request: IncomingMessage): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for await (const _chunk of request);
}

/** Starts a fake Immich on a free port of the loopback interface. */
export async function startFakeImmich(apiKey = "synthetic-api-key"): Promise<FakeImmich> {
  const requests: ReceivedRequest[] = [];
  const fake = { mode: "authorized" as FakeImmichMode };

  const server: Server = createServer((request, response) => {
    void drain(request).then(() => {
      const path = new URL(request.url ?? "/", "http://fake").pathname;
      const header = request.headers["x-api-key"];
      const key = Array.isArray(header) ? header[0] : header;
      requests.push({ method: request.method ?? "GET", path, apiKey: key });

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
        send(response, 200, {
          albums: { total: 0, count: 0, items: [], facets: [] },
          assets: { total: 0, count: 0, items: [], facets: [], nextPage: null },
        });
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
