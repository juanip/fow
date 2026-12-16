import { describe, expect, test } from "vitest";
import { historyIsEmpty, importDetails, importSummary, type Import } from "../src/web/imports.ts";

const anImport = (overrides: Partial<Import> = {}): Import => ({
  id: 1,
  source: "android-timeline",
  importedAt: "2026-03-05T14:30:00Z",
  read: 0,
  new: 0,
  duplicates: 0,
  imprecise: 0,
  invalid: 0,
  ...overrides,
});

describe("an empty History", () => {
  test("is one with no Imports", () => {
    expect(historyIsEmpty([])).toBe(true);
  });

  test("is one whose Imports brought no new Points", () => {
    expect(historyIsEmpty([anImport({ read: 0 }), anImport({ id: 2, read: 3, invalid: 3 })])).toBe(true);
  });

  test("is not one where an Import brought a new Point", () => {
    expect(historyIsEmpty([anImport({ read: 5, duplicates: 5 }), anImport({ id: 2, read: 1, new: 1 })])).toBe(false);
  });
});

describe("an Import in the list of Imports", () => {
  test("tells its Source, new Points, Imprecise Points and Invalid Entries", () => {
    const imported = anImport({ read: 60_000, new: 48_020, duplicates: 11_980, imprecise: 12_345, invalid: 10_001 });
    expect(importDetails(imported, "es")).toBe(
      "Android Timeline · 48.020 puntos nuevos · 12.345 puntos imprecisos · 10.001 entradas inválidas",
    );
  });

  test("leaves out the Imprecise Points and Invalid Entries it had none of, or didn't count", () => {
    expect(importDetails(anImport({ read: 1, new: 1, imprecise: 0, invalid: null }), "es")).toBe(
      "Android Timeline · 1 punto nuevo",
    );
  });

  test("counts one of each in the singular", () => {
    expect(importDetails(anImport({ read: 1, imprecise: 1, invalid: 1, duplicates: 1 }), "es")).toBe(
      "Android Timeline · 0 puntos nuevos · 1 punto impreciso · 1 entrada inválida",
    );
  });
});

describe("the summary of an Import just done", () => {
  test("tells the Points read, new and already in the History, and the Imprecise Points and Invalid Entries", () => {
    const imported = anImport({ read: 60_000, new: 48_020, duplicates: 11_980, imprecise: 12_345, invalid: 10_001 });
    expect(importSummary(imported, "es")).toBe(
      "60.000 puntos leídos: 48.020 nuevos y 11.980 que ya estaban en el historial. 12.345 puntos imprecisos. 10.001 entradas inválidas omitidas.",
    );
  });

  test("leaves out the Imprecise Points and Invalid Entries it had none of, and counts one in the singular", () => {
    expect(importSummary(anImport({ read: 1, new: 1 }), "es")).toBe(
      "1 punto leído: 1 nuevo y 0 que ya estaban en el historial.",
    );
  });
});
