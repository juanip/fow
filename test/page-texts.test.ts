import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { textsFor } from "../src/web/i18n/texts.ts";
import { cartographer } from "../src/web/skins/cartographer.ts";

const page = readFileSync(new URL("../src/web/index.html", import.meta.url), "utf8");

/** What the page shows before its texts are written in: the text between its tags, and its readable attributes. */
const writtenIn = () => {
  const body = page.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, "");
  const texts = [...body.matchAll(/>([^<]+)</g)].map((match) => match[1]?.trim()).filter(Boolean);
  const attributes = [...body.matchAll(/\s(aria-label|title|alt|placeholder)="([^"]*)"/g)].map((match) => match[2]);
  return [...texts, ...attributes];
};

describe("the page", () => {
  test("has no interface text of its own beyond the app's name and symbols", () => {
    expect(new Set(writtenIn())).toEqual(new Set(["Terra Cognita", "×", "−", "+"]));
  });

  test("asks only for texts that every language has", () => {
    const keys = [...page.matchAll(/data-(text|label|title|rich-list)="([^"]+)"/g)].map((match) => match[2] ?? "");
    expect(keys.length).toBeGreaterThan(10);
    for (const locale of ["es", "en"] as const) {
      const texts: Record<string, unknown> = { ...textsFor(locale, cartographer.thematicNames) };
      for (const key of keys) expect(texts[key], `${key} in ${locale}`).toBeDefined();
    }
  });
});
