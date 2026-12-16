import { describe, expect, test } from "vitest";
import { chosenLanguage, localeFor } from "../src/web/i18n/locale.ts";

describe("the language chosen on a device", () => {
  test("is Spanish when none was chosen", () => {
    expect(chosenLanguage(null)).toBe("es");
  });

  test("is the one kept in browser storage", () => {
    expect(chosenLanguage("en")).toBe("en");
    expect(chosenLanguage("es")).toBe("es");
  });

  test("is Spanish when what is kept isn't a language the interface speaks", () => {
    expect(chosenLanguage("fr")).toBe("es");
    expect(chosenLanguage("")).toBe("es");
  });
});

describe("the locale the interface asks for", () => {
  test("is the browser's first regional variant of the chosen language", () => {
    expect(localeFor("es", ["en-US", "es-AR", "es-ES"])).toBe("es-AR");
    expect(localeFor("en", ["es-AR", "en-gb"])).toBe("en-GB");
  });

  test("takes the region, not the script, of a variant that names both", () => {
    expect(localeFor("en", ["en-Latn-US"])).toBe("en-US");
    expect(localeFor("es", ["es-Latn"])).toBe("es");
  });

  test("skips what the browser offers that isn't a locale", () => {
    expect(localeFor("es", ["not a locale", "es-MX"])).toBe("es-MX");
  });

  test("is the language itself when the browser prefers it without a region", () => {
    expect(localeFor("es", ["es", "es-AR"])).toBe("es");
  });

  test("is the language itself when the browser prefers none of its variants", () => {
    expect(localeFor("en", ["es-AR", "fr"])).toBe("en");
    expect(localeFor("es", [])).toBe("es");
  });
});
