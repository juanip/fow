import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { Readable } from "node:stream";
import { lockExploration, recomputeOutdatedZones, updateZones } from "./exploration.ts";
import { queryFog, type Rectangle } from "./fog-query.ts";
import { openGazetteer, type GazetteerStatus } from "./gazetteer.ts";
import { NAME_LANGUAGES, type NameLanguage } from "./geonames/dump.ts";
import { addToHistory, historyIsEmpty } from "./history.ts";
import { listImports, recordImport } from "./imports.ts";
import { readJournal, recomputeJournal, recomputeOutdatedJournal } from "./journal.ts";
import { knownPlacesIn } from "./known-places.ts";
import { migrate } from "./migrate.ts";
import {
  DEFAULT_SETTINGS,
  pickSettings,
  settingsSchema,
  storedSettings,
  storeSettings,
  type Settings,
} from "./settings.ts";
import { androidTimeline } from "./sources/android-timeline.ts";
import { type SourceReader, UnrecognizedFormatError } from "./sources/source-reader.ts";
import { inTransaction } from "./transaction.ts";

const sourceReaders = new Map<string, SourceReader>([androidTimeline].map((reader) => [reader.source, reader]));

const importSchema = {
  querystring: {
    type: "object",
    required: ["source"],
    properties: {
      source: { type: "string", enum: [...sourceReaders.keys()] },
    },
  },
};

export type App = FastifyInstance;

export interface AppOptions {
  databaseUrl: string;
  /** The Settings used while the user has chosen none (the environment's); when absent, the initial values. */
  settings?: Settings;
  /**
   * Where the Gazetteer is loaded from: a URL, ending in `/`, of a directory with GeoNames' `cities500.zip` and
   * `alternateNamesV2.zip` (https://download.geonames.org/export/dump/ in production). When absent, it is never loaded.
   */
  geoNames?: URL;
  /** Directory with the built frontend; when absent, only the API is served. */
  webRoot?: string;
  logger?: boolean;
}

const rectangleProperties = {
  west: { type: "number", minimum: -180, maximum: 180 },
  south: { type: "number", minimum: -90, maximum: 90 },
  east: { type: "number", minimum: -180, maximum: 180 },
  north: { type: "number", minimum: -90, maximum: 90 },
} as const;

const fogQuerySchema = {
  querystring: {
    type: "object",
    required: ["west", "south", "east", "north", "zoom"],
    properties: { ...rectangleProperties, zoom: { type: "number", minimum: 0, maximum: 24 } },
  },
} as const;

type FogQueryString = Rectangle & { zoom: number };

/** The language places are named in. */
const languageProperty = { type: "string", enum: [...NAME_LANGUAGES] } as const;

const knownPlacesSchema = {
  querystring: {
    type: "object",
    required: [...fogQuerySchema.querystring.required, "lang"],
    properties: { ...fogQuerySchema.querystring.properties, lang: languageProperty },
  },
} as const;

type KnownPlacesQueryString = FogQueryString & { lang: NameLanguage };

const journalSchema = {
  querystring: {
    type: "object",
    required: ["lang"],
    properties: { lang: languageProperty },
  },
} as const;

const placesSchema = {
  querystring: { type: "object", required: ["west", "south", "east", "north"], properties: rectangleProperties },
} as const;

/** The most places listed at once. */
const MAX_PLACES_LISTED = 1_000;

/** Rectangles crossing the antimeridian are not supported: the client splits or clamps them. */
const isRectangle = (rectangle: Rectangle) => rectangle.west < rectangle.east && rectangle.south < rectangle.north;
const NOT_A_RECTANGLE = { error: "The rectangle needs west < east and south < north" };

/** The Gazetteer's status as the API reports it. */
const gazetteerReport = (status: GazetteerStatus) => ({ ...status, loadedAt: status.loadedAt?.toISOString() ?? null });

/** The fow HTTP API, connected to its database with migrations applied. */
export async function buildApp(options: AppOptions): Promise<App> {
  const initialSettings = options.settings ?? DEFAULT_SETTINGS;
  // No JIT compiling: PostGIS functions declare costs so high that every query looks worth compiling, which takes
  // far longer than running it.
  const pool = new pg.Pool({ connectionString: options.databaseUrl, options: "-c jit=off" });
  await migrate(pool);

  /**
   * Takes the exploration lock for the rest of the transaction, and reads the Settings in force: as stored, or the
   * initial ones while the user has chosen none. With the lock held, a change of Settings is either over or yet to start.
   */
  const lockAndReadSettings = async (client: pg.ClientBase): Promise<Settings> => {
    await lockExploration(client);
    return (await storedSettings(client)) ?? initialSettings;
  };

  /** Recomputes the zones and the Journal, if other Settings, or older code, derived them. */
  const recomputeOutdatedZonesAndJournal = async (client: pg.ClientBase, current: Settings) => {
    if (await recomputeOutdatedZones(client, current)) await recomputeJournal(client, current);
    else await recomputeOutdatedJournal(client, current);
  };

  /** The Settings in force, as of the last start or change of Settings: what the Fog Query works with. */
  let settings = await inTransaction(pool, async (client) => {
    const current = await lockAndReadSettings(client);
    await recomputeOutdatedZonesAndJournal(client, current);
    return current;
  });

  const app = Fastify({ logger: options.logger ?? false });
  const gazetteer = openGazetteer(pool, options.geoNames, {
    // The Journal follows the Gazetteer's places, though not their names.
    onLoaded: async (client) => {
      await recomputeJournal(client, await lockAndReadSettings(client));
    },
    onFailure: (error) => {
      app.log.error(error, "Loading the Gazetteer failed");
    },
  });
  app.addHook("onClose", async () => {
    await gazetteer.close();
    await pool.end();
  });

  app.get<{ Querystring: FogQueryString }>("/api/fog", { schema: fogQuerySchema }, async (request, reply) => {
    const { zoom, ...rectangle } = request.query;
    if (!isRectangle(rectangle)) {
      return reply.code(400).send(NOT_A_RECTANGLE);
    }
    const fog = await queryFog(pool, settings, rectangle, zoom);
    return reply.type("application/geo+json").send(fog);
  });

  app.get<{ Querystring: KnownPlacesQueryString }>(
    "/api/known-places",
    { schema: knownPlacesSchema },
    async (request, reply) => {
      const { zoom, lang, ...rectangle } = request.query;
      if (!isRectangle(rectangle)) {
        return reply.code(400).send(NOT_A_RECTANGLE);
      }
      const places = await knownPlacesIn(pool, settings, rectangle, zoom, lang, MAX_PLACES_LISTED);
      return reply.type("application/geo+json").send(places);
    },
  );

  // Handed to the Source Reader as a stream: the uploaded file is never written anywhere.
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) => {
    done(null, payload);
  });

  app.post<{ Querystring: { source: string } }>("/api/imports", { schema: importSchema }, async (request, reply) => {
    const reader = sourceReaders.get(request.query.source);
    if (!reader) throw new Error(`No Source Reader for ${request.query.source}`); // The schema rules this out.
    if (!(request.body instanceof Readable)) {
      return reply.code(415).send({ error: "Send the file as application/octet-stream" });
    }
    const contents = request.body as AsyncIterable<Uint8Array>;
    try {
      const recorded = await inTransaction(pool, async (client) => {
        const settings = await lockAndReadSettings(client);
        const summary = await addToHistory(client, settings, reader.source, reader.read(contents));
        await updateZones(client, settings);
        await recomputeJournal(client, settings);
        return recordImport(client, reader.source, summary);
      });
      return await reply.code(201).send(recorded);
    } catch (error) {
      if (!(error instanceof UnrecognizedFormatError)) throw error;
      return reply.code(400).send({ error: error.message });
    }
  });

  app.get("/api/imports", async () => listImports(pool));

  app.get("/api/history", async () => ({ empty: await historyIsEmpty(pool) }));

  app.get<{ Querystring: { lang: NameLanguage } }>("/api/journal", { schema: journalSchema }, async (request) =>
    readJournal(pool, request.query.lang),
  );

  app.get("/api/settings", (_request, reply) => reply.send(settings));

  // Answers once what derives from the Settings has been recomputed, which may take minutes with a large History.
  app.put<{ Body: Settings }>("/api/settings", { schema: { body: settingsSchema } }, async (request) => {
    const chosen = pickSettings(request.body);
    settings = await inTransaction(pool, async (client) => {
      await lockExploration(client);
      await storeSettings(client, chosen);
      await recomputeOutdatedZonesAndJournal(client, chosen);
      return chosen;
    });
    return settings;
  });

  app.get("/api/gazetteer", async () => gazetteerReport(await gazetteer.status()));

  // Answers at once: the client asks again until the refresh is over.
  app.post("/api/gazetteer/refresh", async (_request, reply) => {
    if (!gazetteer.refresh()) {
      return reply.code(409).send({ error: "The app has nowhere to load the Gazetteer from" });
    }
    return reply.code(202).send(gazetteerReport(await gazetteer.status()));
  });

  app.get<{ Querystring: Rectangle }>("/api/gazetteer/places", { schema: placesSchema }, async (request, reply) => {
    if (!isRectangle(request.query)) {
      return reply.code(400).send(NOT_A_RECTANGLE);
    }
    const places = await gazetteer.placesIn(request.query, MAX_PLACES_LISTED);
    return reply.type("application/geo+json").send(places);
  });

  if (options.webRoot) {
    await app.register(fastifyStatic, { root: options.webRoot });
  }

  // The first start loads the Gazetteer by itself, in the background: the map doesn't wait for it.
  if ((await gazetteer.status()).loadedAt === null) gazetteer.refresh();

  return app;
}
