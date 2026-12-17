import { describe, expect, test } from "vitest";
import { isAppShell } from "../src/web/app-shell.ts";

const origin = "https://terra.example.ts.net";
const get = (url: string) => new Request(new URL(url, origin));

describe("the app shell the service worker keeps", () => {
  test("is the app's own page and files", () => {
    const paths = ["/", "/index.html", "/assets/index-B3x9.js", "/assets/index-C1a2.css", "/icons/icon-192.png"];
    for (const path of paths) {
      expect(isAppShell(get(path), origin), path).toBe(true);
    }
  });

  test("never holds an API response", () => {
    for (const path of ["/api/fog?west=-1&south=-1&east=1&north=1&zoom=3", "/api/settings", "/api/journal", "/api"]) {
      expect(isAppShell(get(path), origin), path).toBe(false);
    }
  });

  test("never holds a map tile, glyph or style from the base map's server", () => {
    for (const url of [
      "https://tiles.openfreemap.org/planet/20251217_001001_pt/3/4/2.pbf",
      "https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf",
      "https://tiles.openfreemap.org/planet",
    ]) {
      expect(isAppShell(get(url), origin), url).toBe(false);
    }
  });

  test("holds nothing but reads", () => {
    expect(isAppShell(new Request(new URL("/", origin), { method: "POST" }), origin)).toBe(false);
  });
});
