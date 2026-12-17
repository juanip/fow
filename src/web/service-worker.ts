// The service worker that makes Terra Cognita installable. It keeps only the app shell: the page and the files the
// build made for it. Every other request (the API, the base map's tiles) goes to the network untouched, never through
// its cache. Built as /sw.js, at the root, so that its scope is the whole app.

import { isAppShell } from "./app-shell.ts";

// The DOM library has no service worker types, and TypeScript can't have both: just what this worker uses.
interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

interface ServiceWorkerScope {
  readonly location: { readonly origin: string };
  addEventListener(type: "install" | "activate", listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEvent) => void): void;
  skipWaiting(): Promise<void>;
  readonly clients: { claim(): Promise<void> };
}

const worker = self as unknown as ServiceWorkerScope;

/** This build's app shell, written in by the build (see `appShell` in vite.config.ts). */
declare const __APP_SHELL__: { version: string; files: string[] };
const shell = __APP_SHELL__;

/** A cache per build: a new build fills a new one, and the old ones are dropped once it takes over. */
const CACHE = `terra-cognita-shell-${shell.version}`;

worker.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(["/", ...shell.files]);
      await worker.skipWaiting();
    })(),
  );
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const stale = (await caches.keys()).filter((name) => name !== CACHE);
      await Promise.all(stale.map((name) => caches.delete(name)));
      await worker.clients.claim();
    })(),
  );
});

worker.addEventListener("fetch", (event) => {
  if (!isAppShell(event.request, worker.location.origin)) return;
  event.respondWith(fromNetworkOrShell(event.request));
});

/** The network's answer while there is one, so a new build shows at once; the kept shell when there isn't. */
async function fromNetworkOrShell(request: Request): Promise<Response> {
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request.mode === "navigate" ? "/" : request);
    if (kept) return kept;
    throw error;
  }
}
