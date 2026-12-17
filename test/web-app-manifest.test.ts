import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { cartographer } from "../src/web/skins/cartographer.ts";

/** What Vite copies, as it is, to the root of the built app. */
const publicDir = new URL("../src/web/public/", import.meta.url);
const page = readFileSync(new URL("../src/web/index.html", import.meta.url), "utf8");

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
}

const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", publicDir), "utf8")) as Manifest;

/** The width and height a PNG file says it has, from its header. */
function pngSize(path: URL): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const iconsFor = (purpose: string) =>
  manifest.icons.filter((icon) => (icon.purpose ?? "any").split(" ").includes(purpose));

describe("the web app manifest", () => {
  test("names the app Terra Cognita", () => {
    expect(manifest.name).toBe("Terra Cognita");
    expect(manifest.short_name).toBe("Terra Cognita");
  });

  test("opens the map full screen, without the browser around it", () => {
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
  });

  test("is in the parchment of the Cartographer Skin", () => {
    expect(manifest.theme_color).toBe(cartographer.themeColor);
    expect(manifest.background_color).toBe(cartographer.interface["--map-background"]);
  });

  test("has PNG icons of the sizes an installed app needs, for any shape and maskable", () => {
    for (const purpose of ["any", "maskable"]) {
      const sizes = iconsFor(purpose)
        .filter((icon) => icon.type === "image/png")
        .map((icon) => icon.sizes);
      expect(sizes, purpose).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    }
  });

  test("points to icons that are there, of the size it says", () => {
    for (const icon of manifest.icons) {
      const path = new URL(icon.src.replace(/^\//, ""), publicDir);
      expect(existsSync(path), icon.src).toBe(true);
      if (icon.type === "image/png") {
        const [width, height] = icon.sizes.split("x").map(Number);
        expect(pngSize(path), icon.src).toEqual({ width, height });
      }
    }
  });

  test("is linked from the page", () => {
    expect(page).toMatch(/<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
  });
});
