import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { geoNamesDirectory, writeGeoNames, type SyntheticPlace } from "./support/geonames.ts";

let databaseUrl: string;
let geoNames: URL;
let app: App | undefined;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  geoNames = await geoNamesDirectory();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(geoNames, { recursive: true, force: true });
});

/** Starts the app over the test's database, reading GeoNames files from the test's directory. */
async function start(): Promise<App> {
  await app?.close();
  app = await buildApp({ databaseUrl, geoNames });
  return app;
}

/** Starts the app, and waits for it to load the Gazetteer on its first start. */
async function startLoaded(): Promise<App> {
  const started = await start();
  await settled(started);
  return started;
}

interface GazetteerReport {
  loadedAt: string | null;
  places: number;
  refreshing: boolean;
  failed: boolean;
}

interface PlaceReport {
  id: number;
  kind: string;
  names: { es: string; en: string };
  timeZone: string | null;
  coordinates: number[];
}

async function gazetteer(on: App): Promise<GazetteerReport> {
  const response = await on.inject({ method: "GET", url: "/api/gazetteer" });
  expect(response.statusCode).toBe(200);
  return response.json<GazetteerReport>();
}

/** The Gazetteer once it is no longer being loaded. */
async function settled(on: App): Promise<GazetteerReport> {
  return vi.waitFor(
    async () => {
      const report = await gazetteer(on);
      if (report.refreshing) throw new Error("Still loading");
      return report;
    },
    { timeout: 4_000, interval: 20 },
  );
}

async function refresh(on: App): Promise<GazetteerReport> {
  const response = await on.inject({ method: "POST", url: "/api/gazetteer/refresh" });
  expect(response.statusCode).toBe(202);
  return settled(on);
}

/** The Gazetteer's places in the whole world, by id. */
async function places(on: App): Promise<Map<number, PlaceReport>> {
  const response = await on.inject({
    method: "GET",
    url: "/api/gazetteer/places",
    query: { west: "-180", south: "-90", east: "180", north: "90" },
  });
  expect(response.statusCode).toBe(200);
  const collection = response.json<{
    features: { geometry: { coordinates: number[] }; properties: Omit<PlaceReport, "coordinates"> }[];
  }>();
  return new Map(
    collection.features.map((feature) => [
      feature.properties.id,
      { ...feature.properties, coordinates: feature.geometry.coordinates },
    ]),
  );
}

// Invented places at invented positions (ADR 0003).
const velmora: SyntheticPlace = { id: 1001, name: "Velmora", lat: 12.5, lon: -31.25, population: 2_400, timeZone: "Atlantic/Cape_Verde" };
const ostrakand: SyntheticPlace = { id: 1002, name: "Ostrakand", lat: -40.75, lon: 151.5, population: 48_000 };
const quillmarsh: SyntheticPlace = { id: 1003, name: "Quillmarsh", lat: 61, lon: 3.5, population: 350_000 };

describe("the Gazetteer", () => {
  it("is empty, and isn't loaded, when the app has nowhere to read GeoNames from", async () => {
    app = await buildApp({ databaseUrl });

    expect(await gazetteer(app)).toEqual({ loadedAt: null, places: 0, refreshing: false, failed: false });
    const response = await app.inject({ method: "POST", url: "/api/gazetteer/refresh" });
    expect(response.statusCode).toBe(409);
  });

  it("loads by itself on the first start, and tells when and how many places", async () => {
    await writeGeoNames(geoNames, { places: [velmora, ostrakand, quillmarsh] });
    const before = Date.now();

    const report = await settled(await start());

    expect(report).toMatchObject({ places: 3, refreshing: false, failed: false });
    expect(Date.parse(report.loadedAt ?? "")).toBeGreaterThanOrEqual(before - 1_000);
    expect(Date.parse(report.loadedAt ?? "")).toBeLessThanOrEqual(Date.now() + 1_000);
  });

  it("keeps each place's position and time zone", async () => {
    await writeGeoNames(geoNames, { places: [velmora] });

    const loaded = await places(await startLoaded());

    expect(loaded.get(velmora.id)).toMatchObject({ coordinates: [-31.25, 12.5], timeZone: "Atlantic/Cape_Verde" });
  });

  it("doesn't load again when the app starts again, only on request", async () => {
    await writeGeoNames(geoNames, { places: [velmora, ostrakand] });
    const first = await settled(await start());

    await writeGeoNames(geoNames, { places: [{ ...velmora, name: "Velmora Nova" }, ostrakand, quillmarsh] });
    const restarted = await start();
    expect(await settled(restarted)).toEqual(first);
    expect((await places(restarted)).get(velmora.id)?.names.es).toBe("Velmora");

    const refreshed = await refresh(restarted);

    expect(refreshed.places).toBe(3);
    expect(Date.parse(refreshed.loadedAt ?? "")).toBeGreaterThan(Date.parse(first.loadedAt ?? ""));
    const loaded = await places(restarted);
    expect(loaded.get(velmora.id)?.names).toEqual({ es: "Velmora Nova", en: "Velmora Nova" });
    expect(loaded.get(quillmarsh.id)?.names.es).toBe("Quillmarsh");
  });

  it("drops on a refresh the places GeoNames no longer has", async () => {
    await writeGeoNames(geoNames, { places: [velmora, ostrakand] });
    const on = await startLoaded();

    await writeGeoNames(geoNames, { places: [ostrakand] });
    await refresh(on);

    expect([...(await places(on)).keys()]).toEqual([ostrakand.id]);
  });

  it("loads from a web server, as from download.geonames.org", async () => {
    await writeGeoNames(geoNames, {
      places: [velmora, ostrakand],
      names: [{ placeId: velmora.id, language: "en", name: "Velmora Bay" }],
    });
    const server = Fastify();
    await server.register(fastifyStatic, { root: fileURLToPath(geoNames) });
    const address = await server.listen({ host: "127.0.0.1", port: 0 });
    try {
      app = await buildApp({ databaseUrl, geoNames: new URL(`${address}/`) });

      expect(await settled(app)).toMatchObject({ places: 2, failed: false });
      expect((await places(app)).get(velmora.id)?.names.en).toBe("Velmora Bay");
    } finally {
      await app?.close();
      app = undefined;
      await server.close();
    }
  });

  it("keeps the Gazetteer it had when a refresh fails, and tells it failed", async () => {
    await writeGeoNames(geoNames, { places: [velmora, ostrakand] });
    const on = await start();
    const loaded = await settled(on);

    await rm(new URL("alternateNamesV2.zip", geoNames));
    const failed = await refresh(on);

    expect(failed).toEqual({ ...loaded, failed: true });
    expect([...(await places(on)).keys()].sort()).toEqual([velmora.id, ostrakand.id]);

    await writeGeoNames(geoNames, { places: [velmora] });
    expect(await refresh(on)).toMatchObject({ places: 1, failed: false });
  });
});

describe("a place's names", () => {
  it("are its Spanish and English names, or its GeoNames name for a language it has none in", async () => {
    await writeGeoNames(geoNames, {
      places: [velmora, ostrakand, quillmarsh],
      names: [
        { placeId: velmora.id, language: "es", name: "Velmora del Mar" },
        { placeId: velmora.id, language: "en", name: "Velmora Bay" },
        { placeId: velmora.id, language: "fr", name: "Velmore" },
        { placeId: ostrakand.id, language: "es", name: "Ostracanda" },
        { placeId: quillmarsh.id, language: "link", name: "https://example.org/Quillmarsh" },
      ],
    });

    const loaded = await places(await startLoaded());

    expect(loaded.get(velmora.id)?.names).toEqual({ es: "Velmora del Mar", en: "Velmora Bay" });
    expect(loaded.get(ostrakand.id)?.names).toEqual({ es: "Ostracanda", en: "Ostrakand" });
    expect(loaded.get(quillmarsh.id)?.names).toEqual({ es: "Quillmarsh", en: "Quillmarsh" });
  });

  it("prefer the preferred name, then a short one, and never a colloquial or historic one", async () => {
    await writeGeoNames(geoNames, {
      places: [velmora, ostrakand, quillmarsh],
      names: [
        { placeId: velmora.id, language: "es", name: "Ciudad de Velmora" },
        { placeId: velmora.id, language: "es", name: "Velmorita", colloquial: true },
        { placeId: velmora.id, language: "es", name: "Velmora", preferred: true },
        { placeId: velmora.id, language: "es", name: "Vel", short: true },
        { placeId: ostrakand.id, language: "en", name: "City of Ostrakand" },
        { placeId: ostrakand.id, language: "en", name: "Ostra", short: true },
        { placeId: quillmarsh.id, language: "en", name: "Old Quillmarsh", historic: true, preferred: true },
        { placeId: quillmarsh.id, language: "en", name: "Quillmarsh Fen", to: "1920" },
      ],
    });

    const loaded = await places(await startLoaded());

    expect(loaded.get(velmora.id)?.names.es).toBe("Velmora");
    expect(loaded.get(ostrakand.id)?.names.en).toBe("Ostra");
    expect(loaded.get(quillmarsh.id)?.names.en).toBe("Quillmarsh");
  });

  it("are picked up again by a refresh after a rename", async () => {
    await writeGeoNames(geoNames, {
      places: [velmora],
      names: [{ placeId: velmora.id, language: "es", name: "Velmora del Mar" }],
    });
    const on = await startLoaded();

    await writeGeoNames(geoNames, {
      places: [velmora],
      names: [{ placeId: velmora.id, language: "es", name: "Puerto Velmora" }],
    });
    await refresh(on);

    expect((await places(on)).get(velmora.id)?.names).toEqual({ es: "Puerto Velmora", en: "Velmora" });
  });
});

describe("a place's kind", () => {
  it.each([
    ["a section of a populated place is a neighbourhood", { featureCode: "PPLX", population: 250_000 }, "neighbourhood"],
    ["a country's capital is a city", { featureCode: "PPLC", population: 3_000 }, "city"],
    ["a seat of government is a city", { featureCode: "PPLG", population: 3_000 }, "city"],
    ["a first-order seat is a city", { featureCode: "PPLA", population: 3_000 }, "city"],
    ["a place of 100,000 is a city", { featureCode: "PPL", population: 100_000 }, "city"],
    ["a lesser seat of 100,000 is a city", { featureCode: "PPLA3", population: 100_000 }, "city"],
    ["a place of 99,999 is a town", { featureCode: "PPL", population: 99_999 }, "town"],
    ["a place of 10,000 is a town", { featureCode: "PPL", population: 10_000 }, "town"],
    ["a lesser seat of 10,000 is a town", { featureCode: "PPLA2", population: 10_000 }, "town"],
    ["a place of 9,999 is a village", { featureCode: "PPL", population: 9_999 }, "village"],
    ["a lesser seat of 600 is a village", { featureCode: "PPLA4", population: 600 }, "village"],
    ["a place with no population is a village", { featureCode: "PPLL", population: 0 }, "village"],
  ])("%s", async (_case, code, kind) => {
    await writeGeoNames(geoNames, { places: [{ ...velmora, ...code }] });

    const loaded = await places(await startLoaded());

    expect(loaded.get(velmora.id)?.kind).toBe(kind);
  });

  it("a former capital is a place like any other", async () => {
    await writeGeoNames(geoNames, { places: [{ ...velmora, featureCode: "PPLCH", population: 12_000 }] });

    const loaded = await places(await startLoaded());

    expect(loaded.get(velmora.id)?.kind).toBe("town");
  });

  it.each([["PPLH"], ["PPLQ"], ["PPLW"]])(
    "leaves out a place GeoNames codes %s, which isn't one today",
    async (featureCode) => {
      await writeGeoNames(geoNames, { places: [velmora, { ...ostrakand, featureCode }] });

      const report = await settled(await start());

      expect(report.places).toBe(1);
    },
  );
});
