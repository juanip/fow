import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { Readable } from "node:stream";
import { lockExploration, recomputeOutdatedZones, updateZones } from "./exploration.ts";
import { queryFog, type Rectangle } from "./fog-query.ts";
import { addToHistory } from "./history.ts";
import { listImports, recordImport } from "./imports.ts";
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
  /** Directory with the built frontend; when absent, only the API is served. */
  webRoot?: string;
  logger?: boolean;
}

const fogQuerySchema = {
  querystring: {
    type: "object",
    required: ["west", "south", "east", "north", "zoom"],
    properties: {
      west: { type: "number", minimum: -180, maximum: 180 },
      south: { type: "number", minimum: -90, maximum: 90 },
      east: { type: "number", minimum: -180, maximum: 180 },
      north: { type: "number", minimum: -90, maximum: 90 },
      zoom: { type: "number", minimum: 0, maximum: 24 },
    },
  },
} as const;

type FogQueryString = Rectangle & { zoom: number };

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

  /** The Settings in force, as of the last start or change of Settings: what the Fog Query works with. */
  let settings = await inTransaction(pool, async (client) => {
    const current = await lockAndReadSettings(client);
    await recomputeOutdatedZones(client, current);
    return current;
  });

  const app = Fastify({ logger: options.logger ?? false });
  app.addHook("onClose", async () => {
    await pool.end();
  });

  app.get<{ Querystring: FogQueryString }>("/api/fog", { schema: fogQuerySchema }, async (request, reply) => {
    const { zoom, ...rectangle } = request.query;
    // Rectangles crossing the antimeridian are not supported: the client splits or clamps them.
    if (rectangle.west >= rectangle.east || rectangle.south >= rectangle.north) {
      return reply.code(400).send({ error: "The rectangle needs west < east and south < north" });
    }
    const fog = await queryFog(pool, settings, rectangle, zoom);
    return reply.type("application/geo+json").send(fog);
  });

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
        return recordImport(client, reader.source, summary);
      });
      return await reply.code(201).send(recorded);
    } catch (error) {
      if (!(error instanceof UnrecognizedFormatError)) throw error;
      return reply.code(400).send({ error: error.message });
    }
  });

  app.get("/api/imports", async () => listImports(pool));

  app.get("/api/settings", (_request, reply) => reply.send(settings));

  // Answers once what derives from the Settings has been recomputed, which may take minutes with a large History.
  app.put<{ Body: Settings }>("/api/settings", { schema: { body: settingsSchema } }, async (request) => {
    const chosen = pickSettings(request.body);
    settings = await inTransaction(pool, async (client) => {
      await lockExploration(client);
      await storeSettings(client, chosen);
      await recomputeOutdatedZones(client, chosen);
      return chosen;
    });
    return settings;
  });

  if (options.webRoot) {
    await app.register(fastifyStatic, { root: options.webRoot });
  }

  return app;
}
