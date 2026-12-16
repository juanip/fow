import { describe, expect, test } from "vitest";
import { historyIsEmpty, type Import } from "../src/web/imports.ts";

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
