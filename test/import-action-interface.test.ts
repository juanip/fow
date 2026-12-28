import { describe, expect, test } from "vitest";
import type { FileSource, Link } from "../src/web/connectors.ts";
import {
  fileImportUrl,
  ImportFailed,
  importOutcome,
  linkImportUrl,
  prefilledFileRange,
  prefilledRange,
  readLinkImport,
  uploadOf,
} from "../src/web/import-action.ts";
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
  range: null,
};

const home: Link = { id: 3, connector: "immich", alias: "Home photos", address: "http://192.0.2.10:2283", kind: "sporadic" };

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
    expect(spanish.importDetails(imported)).toBe("Home photos · completa · 2 puntos nuevos");
    expect(english.importDetails(imported)).toBe("Home photos · complete · 2 new points");
  });

  test("never take an alias for one of the file Connector's Sources", () => {
    expect(english.importDetails({ ...imported, source: "android-timeline" })).toBe(
      "android-timeline · complete · 2 new points",
    );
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

describe("the Import Range the Import action offers for a link", () => {
  const today = "2026-12-18";

  test("has no first day, and ends today, when the link was never imported from", () => {
    expect(prefilledRange(home, [], today)).toEqual({ from: null, to: today });
  });

  test("starts where the link's last Import ended", () => {
    const imports: Import[] = [
      { ...imported, id: 5, range: { from: "2026-06-01", to: "2026-09-30" } },
      { ...imported, id: 4, range: { from: "2026-01-01", to: "2026-05-31" } },
    ];

    expect(prefilledRange(home, imports, today)).toEqual({ from: "2026-09-30", to: today });
  });

  test("starts on the day of the link's last Import, when it was complete", () => {
    const imports: Import[] = [{ ...imported, importedAt: "2026-03-05T12:00:00Z", range: null }];

    expect(prefilledRange(home, imports, today)).toEqual({ from: "2026-03-05", to: today });
  });

  test("leaves out the Imports of other Sources", () => {
    const imports: Import[] = [
      { ...imported, id: 9, source: "Family album", range: { from: "2026-11-01", to: "2026-11-30" } },
      { ...imported, id: 8, source: "android-timeline", connector: "file", importedAt: "2026-12-01T12:00:00Z" },
      { ...imported, id: 7, range: { from: "2025-01-01", to: "2025-12-31" } },
    ];

    expect(prefilledRange(home, imports, today)).toEqual({ from: "2025-12-31", to: today });
  });

  test("never starts after today", () => {
    const imports: Import[] = [{ ...imported, range: { from: "2026-12-01", to: "2027-01-31" } }];

    expect(prefilledRange(home, imports, today)).toEqual({ from: today, to: today });
  });
});

describe("starting an Import from a link", () => {
  test("asks for a complete Import without a range", () => {
    expect(linkImportUrl(3, null)).toBe("/api/links/3/imports");
  });

  test("asks for an Import limited to a range with its two days", () => {
    expect(linkImportUrl(3, { from: "2025-01-01", to: "2026-12-18" })).toBe(
      "/api/links/3/imports?from=2025-01-01&to=2026-12-18",
    );
  });
});

describe("the texts of an Import Range", () => {
  test("tell the range of an Import from a link in the list of Imports", () => {
    const ranged = { ...imported, range: { from: "2024-05-01", to: "2024-05-03" } };

    expect(spanish.importDetails(ranged)).toBe("Home photos · 1–3 may 2024 · 2 puntos nuevos");
    expect(english.importDetails(ranged)).toBe("Home photos · May 1\u2009–\u20093, 2024 · 2 new points");
  });

  test("tell a range of a single day as that day", () => {
    const ranged = { ...imported, range: { from: "2024-05-02", to: "2024-05-02" } };

    expect(english.importDetails(ranged)).toBe("Home photos · May 2, 2024 · 2 new points");
  });

  test("tell that an Import from a link was complete", () => {
    expect(spanish.importDetails(imported)).toBe("Home photos · completa · 2 puntos nuevos");
    expect(english.importDetails(imported)).toBe("Home photos · complete · 2 new points");
  });
});

describe("an Import of the file limited to an Import Range", () => {
  const fromFile: Import = { ...imported, source: "android-timeline", connector: "file" };
  const ranged: Import = { ...fromFile, range: { from: "2024-05-01", to: "2024-05-03" } };

  test("is started complete without a range, and with its two days with one", () => {
    expect(fileImportUrl(null)).toBe("/api/imports?source=android-timeline");
    expect(fileImportUrl({ from: "2025-01-01", to: "2026-12-18" })).toBe(
      "/api/imports?source=android-timeline&from=2025-01-01&to=2026-12-18",
    );
  });

  test("is listed with its range, or as complete", () => {
    expect(spanish.importDetails(ranged)).toBe("Cronología de Android · 1–3 may 2024 · 2 puntos nuevos");
    expect(english.importDetails(fromFile)).toBe("Android Timeline · complete · 2 new points");
  });

  test("offers its choice in words of its own, in every language, leaving a link's as they were", () => {
    for (const texts of [spanish, english]) {
      expect(texts.importFileComplete).not.toBe(texts.importComplete);
      expect(texts.importFileRange).not.toBe(texts.importRange);
    }
    expect(english.importFileComplete).toBe("The whole file");
    expect(english.importComplete).toBe("All its photos and videos");
    expect(spanish.importFileRange).toBe("Solo los puntos registrados en estos días");
    expect(spanish.importRange).toBe("Solo las tomadas en estos días");
  });

  test("says so when it read no Points on its days, instead of a summary of zeros", () => {
    const empty: Import = { ...ranged, read: 0, new: 0, invalid: 0 };

    expect(importOutcome(empty)(spanish)).toBe("El archivo no tiene puntos del 1–3 may 2024.");
    expect(importOutcome(empty)(english)).toBe(
      "The file has no points from May 1\u2009–\u20093, 2024.",
    );
  });

  test("tells its summary as any Import does when it read Points", () => {
    expect(importOutcome(ranged)(english)).toBe(english.importSummary(ranged));
  });

  test("leaves a complete Import that read no Points to its summary", () => {
    const empty: Import = { ...fromFile, read: 0, new: 0 };

    expect(importOutcome(empty)(english)).toBe(english.importSummary(empty));
  });
});

describe("the Import Range the Import action offers for the file", () => {
  const today = "2026-12-18";
  const timelineSource = (lastPointDay: string | null): FileSource => ({
    name: "android-timeline",
    kind: "continuous",
    lastPointDay,
  });

  test("has no first day, and ends today, while the Timeline has brought no Points", () => {
    expect(prefilledFileRange([timelineSource(null)], today)).toEqual({ from: null, to: today });
    expect(prefilledFileRange([], today)).toEqual({ from: null, to: today });
  });

  test("starts on the day of the last Point the Timeline brought, that day included, and ends today", () => {
    expect(prefilledFileRange([timelineSource("2026-11-30")], today)).toEqual({ from: "2026-11-30", to: today });
  });

  test("never starts after today", () => {
    expect(prefilledFileRange([timelineSource("2026-12-19")], today)).toEqual({ from: today, to: today });
  });

  test("leaves out the file Connector's other Sources", () => {
    const other: FileSource = { name: "another-file", kind: "continuous", lastPointDay: "2026-12-01" };

    expect(prefilledFileRange([other, timelineSource("2026-10-01")], today)).toEqual({ from: "2026-10-01", to: today });
    expect(prefilledFileRange([other], today)).toEqual({ from: null, to: today });
  });
});

describe("what is sent of the file", () => {
  const segment = (day: string) => ({
    startTime: `${day}T10:00:00.000Z`,
    endTime: `${day}T10:00:00.000Z`,
    timelinePath: [{ point: "1.5°, 2.5°", time: `${day}T10:00:00.000Z` }],
  });
  const file = new Blob([JSON.stringify({ semanticSegments: ["2020-01-01", "2026-12-10"].map(segment) }, null, 1)]);

  test("is the file untouched for a complete Import, without reading it first", async () => {
    const read: number[] = [];

    expect(await uploadOf(file, null, (part) => read.push(part))).toBe(file);
    expect(read).toEqual([]);
  });

  test("is only the part around its days for an Import limited to a range, telling how much has been read", async () => {
    const read: number[] = [];

    const sent = await uploadOf(file, { from: "2026-12-10", to: "2026-12-18" }, (part) => read.push(part));

    expect(JSON.parse(await sent.text())).toEqual({ semanticSegments: [segment("2026-12-10")] });
    expect(read.at(-1)).toBe(1);
    expect(read).toEqual([...read].sort((a, b) => a - b));
  });

  test("keeps every element byte for byte, in order, when the part around its days is many megabytes", async () => {
    const days = Array.from({ length: 40_000 }, (_, i) => new Date(Date.UTC(2026, 0, 1) + (i % 300) * 86_400_000));
    const kept = JSON.stringify({ semanticSegments: days.map((day) => segment(day.toISOString().slice(0, 10))) });
    expect(kept.length).toBeGreaterThan(5 * 1_024 * 1_024);

    const sent = await uploadOf(new Blob([kept]), { from: "2026-01-01", to: "2026-12-31" }, () => undefined);

    expect(await sent.text()).toBe(kept);
  });

  test("fails as unrecognized when the file isn't a Timeline.json", async () => {
    const failure = uploadOf(new Blob(["{\"locations\": []}"]), { from: "2026-12-10", to: "2026-12-18" }, () => undefined);

    await expect(failure).rejects.toThrow(ImportFailed);
    await expect(failure).rejects.toMatchObject({ failure: { reason: "unrecognized" } });
  });
});
