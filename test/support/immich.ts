import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import type { ImportRange } from "../../src/server/imports.ts";
import type { SourceKind } from "../../src/server/sources.ts";
import type { ImportReport } from "./api.ts";
import { startFakeImmich, syntheticAsset, type AssetSpec, type FakeAsset, type FakeImmich } from "./fake-immich.ts";
import { metersAway, spot } from "./spot.ts";

/** A link as the API reports it. */
export interface LinkReport {
  id: number;
  connector: string;
  alias: string;
  address: string;
  kind: string;
}

/** Links the fake Immich, as "Home photos" and a Sporadic Source unless told otherwise. */
export async function linkImmich(
  app: App,
  immich: FakeImmich,
  values: { alias?: string; kind?: SourceKind } = {},
): Promise<LinkReport> {
  const response = await app.inject({
    method: "POST",
    url: "/api/links",
    payload: {
      connector: "immich",
      alias: "Home photos",
      address: immich.address,
      apiKey: immich.apiKey,
      kind: "sporadic",
      ...values,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<LinkReport>();
}

/** How an Import from a link went, as its answer told it line by line. */
export interface LinkImportOutcome {
  /** How many assets it had read, each time it told. */
  read: number[];
  imported?: ImportReport;
  failure?: unknown;
}

/** Imports from a link, completely or within an Import Range, reading its answer to the end. */
export async function importFromLink(app: App, id: number, range?: ImportRange): Promise<LinkImportOutcome> {
  const response = await app.inject({
    method: "POST",
    url: `/api/links/${String(id)}/imports`,
    query: range ? { ...range } : {},
  });
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toContain("application/x-ndjson");
  const lines = response.body
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { read?: number; imported?: ImportReport; failure?: unknown });
  const outcome: LinkImportOutcome = { read: [] };
  for (const line of lines) {
    if (line.read !== undefined) outcome.read.push(line.read);
    if (line.imported !== undefined) outcome.imported = line.imported;
    if (line.failure !== undefined) outcome.failure = line.failure;
  }
  return outcome;
}

/** A synthetic photo this many meters north and east of the spot, taken at `takenAt`. */
export function photoAt(
  northMeters: number,
  eastMeters: number,
  takenAt = spot.time,
  more: Omit<AssetSpec, "lat" | "lon" | "takenAt"> = {},
): FakeAsset {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  return syntheticAsset({ lat, lon, takenAt, ...more });
}

let linksMade = 0;

/**
 * Imports these assets completely, through a new link (a Sporadic Source unless told otherwise) to a fake Immich of
 * their own, and gives the link and the Import.
 */
export async function importAssetsThroughLink(
  app: App,
  assets: FakeAsset[],
  kind: SourceKind = "sporadic",
): Promise<{ link: LinkReport; imported: ImportReport }> {
  const immich = await startFakeImmich();
  try {
    immich.assets = assets;
    linksMade += 1;
    const link = await linkImmich(app, immich, { alias: `Photos ${String(linksMade)}`, kind });
    const { imported, failure } = await importFromLink(app, link.id);
    expect(failure).toBeUndefined();
    if (!imported) throw new Error("The Import told nothing");
    return { link, imported };
  } finally {
    await immich.close();
  }
}

/**
 * Imports these assets completely, through a new link (a Sporadic Source unless told otherwise) to a fake Immich of
 * their own, and gives the Import.
 */
export async function importAssets(
  app: App,
  assets: FakeAsset[],
  kind: SourceKind = "sporadic",
): Promise<ImportReport> {
  return (await importAssetsThroughLink(app, assets, kind)).imported;
}

/** Changes a link's kind, leaving the rest of it as it is, and gives the link as the API answers it. */
export async function changeKind(app: App, link: LinkReport, kind: SourceKind): Promise<LinkReport> {
  const response = await app.inject({
    method: "PUT",
    url: `/api/links/${String(link.id)}`,
    payload: { alias: link.alias, address: link.address, kind },
  });
  expect(response.statusCode).toBe(200);
  return response.json<LinkReport>();
}
