import { describe, expect, test } from "vitest";
import { ImportFailed, readLinkImport } from "../src/web/import-action.ts";
import { textsFor } from "../src/web/i18n/texts.ts";
import type { Import, ImportFailure } from "../src/web/imports.ts";

const spanish = textsFor("es", {});
const english = textsFor("en", {});

const imported: Import = {
  id: 3,
  source: "Home photos",
  connector: "immich",
  importedAt: "2026-03-05T14:30:00Z",
  read: 2,
  new: 2,
  duplicates: 0,
  imprecise: 0,
  invalid: 0,
};

/** An answer of the server arriving in these chunks. */
function answer(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function failureOf(promise: Promise<unknown>): Promise<ImportFailure> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof ImportFailed)) throw new Error(`Expected an ImportFailed, got ${String(error)}`);
  return error.failure;
}

describe("reading an Import from a link", () => {
  test("tells how many assets have been read as it goes, then gives the Import", async () => {
    const read: number[] = [];

    const result = await readLinkImport(
      // Lines may arrive cut anywhere.
      answer('{"read":1000}\n{"re', 'ad":1500}\n', `${JSON.stringify({ imported })}\n`),
      (assets) => read.push(assets),
    );

    expect(read).toEqual([1000, 1500]);
    expect(result).toEqual(imported);
  });

  test("fails as the server tells", async () => {
    const failure = { reason: "immich", immich: { outcome: "rejected" } };

    expect(await failureOf(readLinkImport(answer(`${JSON.stringify({ failure })}\n`), () => {}))).toEqual(failure);
  });

  test("fails as cut short when the answer ends without telling how the Import went", async () => {
    expect(await failureOf(readLinkImport(answer('{"read":1000}\n'), () => {}))).toEqual({ reason: "unreachable" });
  });
});

describe("the texts of an Import from a link", () => {
  test("name the link's alias in the list of Imports", () => {
    expect(spanish.importDetails(imported)).toBe("Home photos · 2 puntos nuevos");
    expect(english.importDetails(imported)).toBe("Home photos · 2 new points");
  });

  test("never take an alias for one of the file Connector's Sources", () => {
    expect(english.importDetails({ ...imported, source: "android-timeline" })).toBe("android-timeline · 2 new points");
  });

  test("tell how many assets have been read", () => {
    expect(spanish.importReadingLibrary(15_000)).toBe("Leyendo la biblioteca… 15.000 fotos y videos leídos");
    expect(english.importReadingLibrary(1)).toBe("Reading the library… 1 photo or video read");
  });

  test("tell every way Immich can fail apart, in each language", () => {
    const failures: ImportFailure[] = [
      { reason: "unreachable" },
      { reason: "failed", status: 500 },
      { reason: "immich", immich: { outcome: "unreachable" } },
      { reason: "immich", immich: { outcome: "rejected" } },
      { reason: "immich", immich: { outcome: "forbidden" } },
      { reason: "immich", immich: { outcome: "failed", status: 502 } },
    ];
    for (const texts of [spanish, english]) {
      expect(new Set(failures.map((failure) => texts.importFailure(failure))).size).toBe(failures.length);
    }
    expect(english.importFailure({ reason: "immich", immich: { outcome: "rejected" } })).toBe("Immich rejected the key.");
  });
});
