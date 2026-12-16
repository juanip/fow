import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { Readable } from "node:stream";
import { recomputeOutdatedZones, updateZones } from "./exploration.ts";
import { queryFog, type Rectangle } from "./fog-query.ts";
import { addToHistory } from "./history.ts";
import { listImports, recordImport } from "./imports.ts";
import { migrate } from "./migrate.ts";
import { DEFAULT_SETTINGS, type Settings } from "./settings.ts";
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
  /** When absent, the initial values. */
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
  const settings = options.settings ?? DEFAULT_SETTINGS;
  // No JIT compiling: PostGIS functions declare costs so high that every query looks worth compiling, which takes
  // far longer than running it.
  const pool = new pg.Pool({ connectionString: options.databaseUrl, options: "-c jit=off" });
  await migrate(pool);
  await inTransaction(pool, (client) => recomputeOutdatedZones(client, settings));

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

  if (options.webRoot) {
    await app.register(fastifyStatic, { root: options.webRoot });
  }

  return app;
}
