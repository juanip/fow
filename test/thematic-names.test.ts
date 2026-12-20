import { describe, expect, test } from "vitest";
import { thematicName, type DomainNames, type ThematicNames } from "../src/web/i18n/thematic-names.ts";

/** The domain's terms: the base languages, and a regional variant of one of them. */
const domain: DomainNames = {
  es: { journal: "Diario", settings: "Ajustes", import: "Importar", liveExploration: "Exploración en vivo" },
  en: { journal: "Journal", settings: "Settings", import: "Import", liveExploration: "Live exploration" },
  "es-AR": { journal: "Diario de viaje" },
};

describe("a Thematic Name", () => {
  test("is the Skin's name for the requested regional variant", () => {
    const skin: ThematicNames = { "es-AR": { journal: "Cuaderno" }, es: { journal: "Bitácora" }, default: { journal: "Log" } };
    expect(thematicName("journal", "es-AR", skin, domain)).toBe("Cuaderno");
  });

  test("is the Skin's name for the language when it has none for the regional variant", () => {
    const skin: ThematicNames = { es: { journal: "Bitácora" }, default: { journal: "Log" } };
    expect(thematicName("journal", "es-AR", skin, domain)).toBe("Bitácora");
  });

  test("is the Skin's default when it has none for the language", () => {
    const skin: ThematicNames = { en: { journal: "Logbook" }, default: { journal: "Log" } };
    expect(thematicName("journal", "es-AR", skin, domain)).toBe("Log");
  });

  test("is the domain's term for the regional variant when the Skin has no name for the concept", () => {
    const skin: ThematicNames = { es: { settings: "Instrumentos" }, default: { import: "Asentar" } };
    expect(thematicName("journal", "es-AR", skin, domain)).toBe("Diario de viaje");
  });

  test("is the domain's term for the language when neither has the regional variant", () => {
    expect(thematicName("settings", "es-AR", {}, domain)).toBe("Ajustes");
  });

  test("is the domain's term for the language for a regional variant missing from both catalogues", () => {
    const skin: ThematicNames = { es: { journal: "Bitácora" } };
    expect(thematicName("journal", "en-NZ", skin, domain)).toBe("Journal");
  });

  test("is the Skin's name for the language for a regional variant missing from both catalogues", () => {
    const skin: ThematicNames = { en: { journal: "Logbook" } };
    expect(thematicName("journal", "en-NZ", skin, domain)).toBe("Logbook");
  });

  test("is the Skin's name for the language when only the language is requested", () => {
    const skin: ThematicNames = { "es-AR": { journal: "Cuaderno" }, es: { journal: "Bitácora" } };
    expect(thematicName("journal", "es", skin, domain)).toBe("Bitácora");
  });

  test("ignores the domain's regional variant when only the language is requested", () => {
    expect(thematicName("journal", "es", {}, domain)).toBe("Diario");
  });

  describe("with a Skin that has only a default", () => {
    const skin: ThematicNames = { default: { journal: "Log" } };

    test("is that default in every language", () => {
      expect(thematicName("journal", "es", skin, domain)).toBe("Log");
      expect(thematicName("journal", "es-AR", skin, domain)).toBe("Log");
      expect(thematicName("journal", "en", skin, domain)).toBe("Log");
    });

    test("is the domain's term for a concept the default doesn't name", () => {
      expect(thematicName("import", "en", skin, domain)).toBe("Import");
      expect(thematicName("journal", "es-AR", { default: {} }, domain)).toBe("Diario de viaje");
    });
  });
});
