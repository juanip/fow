import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { queryFog, type Rectangle } from "./fog-query.ts";
import { migrate } from "./migrate.ts";

export type App = FastifyInstance;

export interface AppOptions {
  databaseUrl: string;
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
  const pool = new pg.Pool({ connectionString: options.databaseUrl });
  await migrate(pool);

  const app = Fastify({ logger: options.logger ?? false });
  app.addHook("onClose", async () => {
    await pool.end();
  });

  app.get<{ Querystring: FogQueryString }>("/api/fog", { schema: fogQuerySchema }, async (request, reply) => {
    // The zoom is part of the contract but unused until the Minimum Visible Size and simplification arrive.
    const { zoom, ...rectangle } = request.query;
    // Rectangles crossing the antimeridian are not supported: the client splits or clamps them.
    if (rectangle.west >= rectangle.east || rectangle.south >= rectangle.north) {
      return reply.code(400).send({ error: "The rectangle needs west < east and south < north" });
    }
    const fog = await queryFog(pool, rectangle);
    return reply.type("application/geo+json").send(fog);
  });

  if (options.webRoot) {
    await app.register(fastifyStatic, { root: options.webRoot });
  }

  return app;
}
