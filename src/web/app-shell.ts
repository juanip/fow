/**
 * Whether a request is for the app shell: a read of the app's own page and files, which the service worker may answer
 * from what it keeps when the network fails. API responses (always the History as it is now) and the base map's tiles,
 * glyphs and styles (from another origin) never are, so the service worker never serves them from its cache.
 */
export function isAppShell(request: Pick<Request, "method" | "url">, origin: string): boolean {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.origin !== origin) return false;
  return url.pathname !== "/api" && !url.pathname.startsWith("/api/");
}
