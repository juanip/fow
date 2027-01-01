import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import pg from "pg";
import { PassThrough, Readable } from "node:stream";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { lockExploration, recomputeOutdatedZones, updateZones } from "./exploration.ts";
import { queryFog, type Rectangle } from "./fog-query.ts";
import { openGazetteer, type GazetteerStatus } from "./gazetteer.ts";
import { NAME_LANGUAGES, type NameLanguage } from "./geonames/dump.ts";
import { addToHistory, followSourceKinds, historyIsEmpty, lastPoint } from "./history.ts";
import {
  ChoiceChangedError,
  daysAround,
  ignoreChosenPoints,
  legsThrough,
  MAX_CHOSEN_DAYS,
  MAX_CIRCLE_RADIUS_METERS,
  type Circle,
  type PointChoice,
  type PointsAround,
} from "./ignored-points.ts";
import { previewIgnoring } from "./ignoring-preview.ts";
import { withinImportRange } from "./import-range.ts";
import { listImports, recordImport, type ImportRange } from "./imports.ts";
import { ImmichError, readImmichLibrary, testImmichConnection } from "./connectors/immich.ts";
import {
  journalIsOutdated,
  markJournalOutdated,
  readJournal,
  recomputeJournal,
  recomputeOutdatedJournal,
} from "./journal.ts";
import { knownPlacesIn } from "./known-places.ts";
import {
  addLivePoints,
  liveExplorationTurnSchema,
  livePointBatchSchema,
  readLiveExploration,
  turnLiveExploration,
  type LiveExplorationTurn,
  type LivePointBatch,
} from "./live-exploration.ts";
import { explorerSchema, keptName, MAX_EXPLORER_NAME_LENGTH, readExplorer, storeExplorer, type Explorer } from "./explorer.ts";
import { migrate } from "./migrate.ts";
import { MAX_PLACES_LISTED } from "../shared/place-kinds.ts";
import { daysWithPoints, periodOf } from "./period.ts";
import {
  DEFAULT_SETTINGS,
  pickSettings,
  settingsSchema,
  storedSettings,
  storeSettings,
  type Settings,
} from "./settings.ts";
import {
  AliasTakenError,
  editLink,
  fileSourceId,
  link,
  linkedSource,
  LINKABLE_CONNECTORS,
  linkApiKey,
  listLinks,
  listSources,
  SOURCE_KINDS,
  unlink,
  type LinkableConnector,
  type LinkChanges,
  type LinkValues,
} from "./sources.ts";
import { androidTimeline } from "./sources/android-timeline.ts";
import {
  type InvalidEntry,
  type SourcePoint,
  type SourceReader,
  UnrecognizedFormatError,
} from "./sources/source-reader.ts";
import { inRolledBackTransaction, inTransaction } from "./transaction.ts";

const sourceReaders = new Map<string, SourceReader>([androidTimeline].map((reader) => [reader.source, reader]));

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
  /**
   * The address suggested when linking Immich: where the host's services are reached from the app's container. When
   * absent, Immich's own port on Docker's name for the host.
   */
  immichAddress?: string;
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

/** Rectangles crossing the antimeridian are not supported: the client splits or clamps them. */
const isRectangle = (rectangle: Rectangle) => rectangle.west < rectangle.east && rectangle.south < rectangle.north;
const NOT_A_RECTANGLE = { error: "The rectangle needs west < east and south < north" };

/** The Gazetteer's status as the API reports it. */
const gazetteerReport = (status: GazetteerStatus) => ({ ...status, loadedAt: status.loadedAt?.toISOString() ?? null });

/** Docker's name for the host, as seen from a container, and the port Immich listens on unless told otherwise. */
export const DEFAULT_IMMICH_ADDRESS = "http://host.docker.internal:2283";

const linkIdSchema = {
  params: { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } },
} as const;

/** A day, as an Import Range gives it. */
const dayProperty = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" } as const;

const importSchema = {
  querystring: {
    type: "object",
    required: ["source"],
    properties: {
      source: { type: "string", enum: [...sourceReaders.keys()] },
      from: dayProperty,
      to: dayProperty,
    },
  },
} as const;

const linkImportSchema = {
  ...linkIdSchema,
  querystring: { type: "object", properties: { from: dayProperty, to: dayProperty } },
} as const;

/** Whether a day written `YYYY-MM-DD` is one the calendar has: Date would take 2024-02-30 for March 1st. */
function isDay(day: string): boolean {
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day);
}

/**
 * The Import Range of an Import, from a file or from a link, as its query gives it: none for a complete Import, or two days, the first
 * not after the last. Or why it can't be: an error to answer with 400.
 */
function importRangeOf({ from, to }: { from?: string; to?: string }): ImportRange | null | { error: string } {
  if (from === undefined && to === undefined) return null;
  if (from === undefined || to === undefined) return { error: "An Import Range needs both its days, or neither" };
  if (!isDay(from) || !isDay(to)) {
    return { error: "An Import Range's days must be days of the calendar" };
  }
  if (from > to) return { error: "An Import Range can't end before it starts" };
  return { from, to };
}

const periodSchema = {
  querystring: {
    type: "object",
    required: ["from", "to", "lang"],
    properties: { from: dayProperty, to: dayProperty, lang: languageProperty },
  },
} as const;

const gzipped = promisify(gzip);

/** Whether a request takes its answer compressed with gzip, as its `accept-encoding` header tells. */
function takesGzip(acceptEncoding: string | string[] | undefined): boolean {
  const accepted = [acceptEncoding ?? []].flat().join(",");
  return accepted.split(",").some((coding) => {
    const [name = "", ...parameters] = coding.split(";").map((part) => part.trim().toLowerCase());
    return name === "gzip" && !parameters.some((parameter) => /^q=0(\.0*)?$/.test(parameter));
  });
}

/** A circle around a spot, measured on the globe. */
const circleProperties = {
  lat: { type: "number", minimum: -90, maximum: 90 },
  lon: { type: "number", minimum: -180, maximum: 180 },
  radiusMeters: { type: "number", exclusiveMinimum: 0, maximum: MAX_CIRCLE_RADIUS_METERS },
} as const;

const pointsAroundSchema = {
  querystring: { type: "object", required: ["lat", "lon", "radiusMeters"], properties: circleProperties },
} as const;

/** A choice of Points: those within a circle, on some days. */
const pointChoiceSchema = {
  required: ["lat", "lon", "radiusMeters", "days"],
  properties: {
    ...circleProperties,
    days: { type: "array", minItems: 1, maxItems: MAX_CHOSEN_DAYS, items: dayProperty },
  },
} as const;

/** A choice of Points as kept, with each day once, or why it can't be: an error to answer with 400. */
function cleanChoice({ lat, lon, radiusMeters, days }: PointChoice): PointChoice | { error: string } {
  if (!days.every(isDay)) return { error: "The days must be days of the calendar" };
  return { lat, lon, radiusMeters, days: [...new Set(days)] };
}

const ignorePointsSchema = {
  body: {
    type: "object",
    required: [...pointChoiceSchema.required, "expectedPoints"],
    properties: {
      ...pointChoiceSchema.properties,
      // A choice without Points has nothing to ignore.
      expectedPoints: { type: "integer", minimum: 1 },
    },
  },
} as const;

type IgnorePointsBody = PointChoice & { expectedPoints: number };

const previewIgnoringSchema = {
  body: {
    type: "object",
    required: [...pointChoiceSchema.required, "lang"],
    properties: { ...pointChoiceSchema.properties, lang: languageProperty },
  },
} as const;

type PreviewIgnoringBody = PointChoice & { lang: NameLanguage };

const linkFields = {
  connector: { type: "string", enum: [...LINKABLE_CONNECTORS] },
  alias: { type: "string", maxLength: 100 },
  address: { type: "string", maxLength: 2_000 },
  apiKey: { type: "string", minLength: 1, maxLength: 1_000 },
  kind: { type: "string", enum: [...SOURCE_KINDS] },
} as const;

const linkSchema = {
  body: {
    type: "object",
    required: ["connector", "alias", "address", "apiKey", "kind"],
    properties: linkFields,
  },
} as const;

const editLinkSchema = {
  ...linkIdSchema,
  body: {
    type: "object",
    required: ["alias", "address"],
    properties: { alias: linkFields.alias, address: linkFields.address, apiKey: linkFields.apiKey, kind: linkFields.kind },
  },
} as const;

const testConnectionSchema = {
  body: {
    type: "object",
    required: ["connector", "address"],
    properties: {
      connector: linkFields.connector,
      address: linkFields.address,
      apiKey: linkFields.apiKey,
      id: linkIdSchema.params.properties.id,
    },
  },
} as const;

interface TestConnectionBody {
  connector: LinkableConnector;
  address: string;
  apiKey?: string;
  /** The link whose saved key is tested, when the body has none. */
  id?: number;
}

/** An alias as kept: without the spaces around it. Null if nothing is left. */
function cleanAlias(alias: string): string | null {
  return alias.trim() || null;
}

/** A service's address as kept: an http or https URL, without spaces or trailing slashes. Null if it isn't one. */
function cleanAddress(address: string): string | null {
  const trimmed = address.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

const NOT_AN_ADDRESS = { error: "The address must be an http or https URL" };
const NO_SUCH_LINK = { error: "There is no such link" };

/**
 * A link's values as kept, with the alias and address cleaned, or why they can't be: an error to answer with 400.
 */
function cleanLinkValues<T extends { alias: string; address: string }>(values: T): T | { error: string } {
  const alias = cleanAlias(values.alias);
  const address = cleanAddress(values.address);
  if (alias === null) return { error: "The alias can't be empty" };
  if (address === null) return NOT_AN_ADDRESS;
  return { ...values, alias, address };
}

/**
 * How an Import from a link failed, as its answer tells it: Immich couldn't be read, or the server failed otherwise
 * (with the HTTP status it would have answered with).
 */
type LinkImportFailure =
  | { reason: "immich"; immich: ImmichError["failure"] }
  | { reason: "failed"; status: number };

/** Answers a refusal to share an alias with 409; rethrows anything else. */
function aliasTakenReply(reply: FastifyReply, error: unknown): FastifyReply {
  if (!(error instanceof AliasTakenError)) throw error;
  return reply.code(409).send({ error: error.message });
}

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

  /**
   * Brings a Source's Points into the History, brings the zones and the Journal up to date, and records the Import.
   * Run it in the Import's transaction, with the Settings `lockAndReadSettings` gave.
   */
  const importPoints = async (
    client: pg.ClientBase,
    settings: Settings,
    sourceId: number,
    entries: AsyncIterable<SourcePoint | InvalidEntry>,
    { range = null, signal }: { range?: ImportRange | null; signal?: AbortSignal } = {},
  ) => {
    const summary = await addToHistory(client, settings, sourceId, entries);
    signal?.throwIfAborted();
    await followHistory(client, settings);
    const recorded = await recordImport(client, sourceId, summary, range);
    signal?.throwIfAborted();
    return recorded;
  };

  /** Brings the zones and the Journal up to date with the History, as `lockAndReadSettings` gave the Settings. */
  const followHistory = async (client: pg.ClientBase, current: Settings) => {
    await updateZones(client, current);
    await recomputeJournal(client, current);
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

  // Complete, or limited to the Import Range the query gives (`&from=YYYY-MM-DD&to=YYYY-MM-DD`): then only the Points
  // recorded on its days are brought and counted, each day in the local time of where its Point was recorded.
  app.post<{ Querystring: { source: string; from?: string; to?: string } }>(
    "/api/imports",
    { schema: importSchema },
    async (request, reply) => {
      const reader = sourceReaders.get(request.query.source);
      if (!reader) throw new Error(`No Source Reader for ${request.query.source}`); // The schema rules this out.
      const range = importRangeOf(request.query);
      if (range !== null && "error" in range) return reply.code(400).send(range);
      if (!(request.body instanceof Readable)) {
        return reply.code(415).send({ error: "Send the file as application/octet-stream" });
      }
      const contents = request.body as AsyncIterable<Uint8Array>;
      try {
        const recorded = await inTransaction(pool, async (client) => {
          const settings = await lockAndReadSettings(client);
          const entries = reader.read(contents);
          return importPoints(
            client,
            settings,
            await fileSourceId(client, reader.source),
            range ? withinImportRange(client, entries, range) : entries,
            { range },
          );
        });
        return await reply.code(201).send(recorded);
      } catch (error) {
        if (!(error instanceof UnrecognizedFormatError)) throw error;
        return reply.code(400).send({ error: error.message });
      }
    },
  );

  app.get("/api/imports", async () => listImports(pool));

  // Complete, or limited to the Import Range the query gives (`?from=YYYY-MM-DD&to=YYYY-MM-DD`). Answers at once, and
  // tells as it goes, a line of JSON at a time: how many assets it has read (`{"read": n}`), then the Import recorded
  // (`{"imported": …}`) or why it failed (`{"failure": …}`). A client that goes away before the end leaves nothing, as a
  // failure does.
  app.post<{ Params: { id: number }; Querystring: { from?: string; to?: string } }>(
    "/api/links/:id/imports",
    { schema: linkImportSchema },
    async (request, reply) => {
      const { id } = request.params;
      const range = importRangeOf(request.query);
      if (range !== null && "error" in range) return reply.code(400).send(range);
      if ((await linkedSource(pool, id)) === null) return reply.code(404).send(NO_SUCH_LINK);

      const abandoned = new AbortController();
      reply.raw.on("close", () => {
        if (!reply.raw.writableFinished) abandoned.abort(new Error("The client went away"));
      });
      const { signal } = abandoned;
      const lines = new PassThrough();
      const tell = (line: { read: number } | { imported: unknown } | { failure: LinkImportFailure }) => {
        lines.write(`${JSON.stringify(line)}\n`);
      };

      void inTransaction(pool, async (client) => {
        const settings = await lockAndReadSettings(client);
        // Unlinked while waiting for another Import, perhaps.
        const linked = await linkedSource(client, id);
        if (linked === null) return null;
        const points = readImmichLibrary(linked.address, linked.apiKey, {
          range,
          signal,
          onRead: (read) => {
            tell({ read });
          },
        });
        return importPoints(client, settings, linked.id, points, { range, signal });
      })
        .then((imported) => {
          tell(imported ? { imported } : { failure: { reason: "failed", status: 404 } });
        })
        .catch((error: unknown) => {
          if (signal.aborted) return;
          if (error instanceof ImmichError) {
            tell({ failure: { reason: "immich", immich: error.failure } });
            return;
          }
          request.log.error(error, "An Import from a link failed");
          tell({ failure: { reason: "failed", status: 500 } });
        })
        .finally(() => {
          lines.end();
        });

      return reply.type("application/x-ndjson").send(lines);
    },
  );

  // Answers once the zones follow the Points, so that the device can redraw the map at once. The Journal, derived
  // again from the whole History, would take too long after every batch: it follows when it is next read.
  app.post<{ Body: LivePointBatch }>(
    "/api/live-exploration/points",
    { schema: { body: livePointBatchSchema } },
    async (request) =>
      inTransaction(pool, async (client) => {
        const current = await lockAndReadSettings(client);
        const summary = await addLivePoints(client, current, request.body.points);
        await updateZones(client, current);
        await markJournalOutdated(client);
        return summary;
      }),
  );

  // Off for every device at once: they stop recording. The Points already recorded stay.
  app.put<{ Body: LiveExplorationTurn }>(
    "/api/live-exploration",
    { schema: { body: liveExplorationTurnSchema } },
    async (request) => {
      await turnLiveExploration(pool, request.body);
      return readLiveExploration(pool);
    },
  );

  app.get("/api/connectors", async () => ({
    file: { sources: await listSources(pool) },
    live: await readLiveExploration(pool),
    immich: { suggestedAddress: options.immichAddress ?? DEFAULT_IMMICH_ADDRESS },
    links: await listLinks(pool),
  }));

  app.post<{ Body: LinkValues }>("/api/links", { schema: linkSchema }, async (request, reply) => {
    const values = cleanLinkValues(request.body);
    if ("error" in values) return reply.code(400).send(values);
    try {
      return await reply.code(201).send(await link(pool, values));
    } catch (error) {
      return aliasTakenReply(reply, error);
    }
  });

  app.put<{ Params: { id: number }; Body: LinkChanges }>(
    "/api/links/:id",
    { schema: editLinkSchema },
    async (request, reply) => {
      const changes = cleanLinkValues(request.body);
      if ("error" in changes) return reply.code(400).send(changes);
      try {
        const link = await inTransaction(pool, async (client) => {
          // A change of kind redraws the map and the Journal, like a change of Settings: no Import may add Points
          // meanwhile. Editing the rest doesn't wait for one to end.
          const current = changes.kind === undefined ? undefined : await lockAndReadSettings(client);
          const edited = await editLink(client, request.params.id, changes);
          if (current && edited?.kindChanged) {
            await followSourceKinds(client, request.params.id);
            await followHistory(client, current);
          }
          return edited?.link;
        });
        return await (link ? reply.send(link) : reply.code(404).send(NO_SUCH_LINK));
      } catch (error) {
        return aliasTakenReply(reply, error);
      }
    },
  );

  app.delete<{ Params: { id: number } }>("/api/links/:id", { schema: linkIdSchema }, async (request, reply) =>
    (await unlink(pool, request.params.id)) ? reply.code(204).send() : reply.code(404).send(NO_SUCH_LINK),
  );

  // Tests the values as given, saved or not; only the key may be taken from a saved link.
  app.post<{ Body: TestConnectionBody }>(
    "/api/links/test",
    { schema: testConnectionSchema },
    async (request, reply) => {
      const address = cleanAddress(request.body.address);
      if (address === null) return reply.code(400).send(NOT_AN_ADDRESS);
      const { apiKey, id } = request.body;
      if (apiKey !== undefined) return testImmichConnection(address, apiKey);
      if (id === undefined) return reply.code(400).send({ error: "Give a key, or the link whose key to test" });
      const savedKey = await linkApiKey(pool, id);
      if (savedKey === null) return reply.code(404).send(NO_SUCH_LINK);
      return testImmichConnection(address, savedKey);
    },
  );

  // Whether the History is empty, and where its latest Point lies.
  app.get("/api/history", async () => {
    const [empty, latest] = await Promise.all([historyIsEmpty(pool), lastPoint(pool)]);
    return { empty, lastPoint: latest };
  });

  // The days with Points around a spot, newest first, with how many each has there and its fastest jump: what the user
  // chooses Points by.
  // Without Points, it tells how many Legs pass through the circle: what cleared it, if anything did.
  app.get<{ Querystring: Circle }>(
    "/api/points-around",
    { schema: pointsAroundSchema },
    async (request): Promise<PointsAround> => {
      const days = await daysAround(pool, request.query, settings.accuracyThresholdMeters);
      return days.length > 0 ? { days } : { days, legs: await legsThrough(pool, request.query) };
    },
  );

  // The local days that have Points that count, oldest first, with how many each has: what the choice of a Period starts
  // from.
  app.get("/api/period-days", async () => ({ days: await daysWithPoints(pool, settings) }));

  // The Period of the days given, both included: its Points and what joins them, as if they were the only ones of the
  // History, and the Known Places they make, named in the language asked for, written compactly, with the Settings it
  // was worked out with, for the page to draw its Fog with the same. Those are the Settings in force as it is asked:
  // while a change of them is being applied, those before. It may be the whole History: compressed, if the client takes it so.
  app.get<{ Querystring: { from: string; to: string; lang: NameLanguage } }>("/api/period", { schema: periodSchema }, async (request, reply) => {
    const { from, to, lang } = request.query;
    if (!isDay(from) || !isDay(to)) return reply.code(400).send({ error: "A Period's days must be days of the calendar" });
    if (from > to) return reply.code(400).send({ error: "A Period can't end before it starts" });
    const workedOutWith = settings;
    const body = JSON.stringify({ ...(await periodOf(pool, workedOutWith, { from, to }, lang)), settings: workedOutWith });
    reply.type("application/json").header("vary", "accept-encoding");
    if (!takesGzip(request.headers["accept-encoding"])) return reply.send(body);
    return reply.header("content-encoding", "gzip").send(await gzipped(body));
  });

  // Ignores the Points the choice holds, if they are as many as expected (as many as it was shown to hold), and answers
  // once the zones and the Journal are up to date without them. Otherwise it changes nothing, and answers with how many
  // it holds now.
  app.post<{ Body: IgnorePointsBody }>(
    "/api/ignored-points",
    { schema: ignorePointsSchema },
    async (request, reply) => {
      const { expectedPoints } = request.body;
      const choice = cleanChoice(request.body);
      if ("error" in choice) return reply.code(400).send(choice);
      try {
        const ignored = await inTransaction(pool, async (client) => {
          const current = await lockAndReadSettings(client);
          const count = await ignoreChosenPoints(client, current, choice, { expectedPoints });
          await recomputeJournal(client, current);
          return count;
        });
        return await reply.send({ ignored });
      } catch (error) {
        if (!(error instanceof ChoiceChangedError)) throw error;
        return reply.code(409).send({ error: error.message, points: error.points });
      }
    },
  );

  // Tells what ignoring the Points the choice holds would do, by ignoring them in a transaction rolled back afterwards.
  // It holds the exploration lock meanwhile, so a client that goes away cancels it: the next preview, or an Import,
  // doesn't wait for it.
  app.post<{ Body: PreviewIgnoringBody }>(
    "/api/ignored-points/preview",
    { schema: previewIgnoringSchema },
    async (request, reply) => {
      const choice = cleanChoice(request.body);
      if ("error" in choice) return reply.code(400).send(choice);
      const abandoned = new AbortController();
      reply.raw.on("close", () => {
        if (!reply.raw.writableFinished) abandoned.abort(new Error("The client went away"));
      });
      try {
        const preview = await inRolledBackTransaction(pool, abandoned.signal, async (client) =>
          previewIgnoring(client, await lockAndReadSettings(client), choice, request.body.lang),
        );
        return await reply.send(preview);
      } catch (error) {
        if (!abandoned.signal.aborted) throw error;
        // Nobody is left to read it.
        return reply.code(499).send();
      }
    },
  );

  // Live Exploration leaves the Journal outdated, to be derived again when it is next read. Checked first without the
  // exploration lock, so that reading an up-to-date Journal never waits for an Import; checked again under it.
  app.get<{ Querystring: { lang: NameLanguage } }>("/api/journal", { schema: journalSchema }, async (request) => {
    if (await journalIsOutdated(pool, settings)) {
      await inTransaction(pool, async (client) => {
        await recomputeOutdatedJournal(client, await lockAndReadSettings(client));
      });
    }
    return readJournal(pool, request.query.lang);
  });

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

  // The Explorer's Name is no Setting: changing it recomputes nothing.
  app.get("/api/explorer", async () => readExplorer(pool));

  app.put<{ Body: Explorer }>("/api/explorer", { schema: { body: explorerSchema } }, async (request, reply) => {
    const name = keptName(request.body.name);
    if (name === null) {
      return reply.code(400).send({ error: `The Explorer's Name holds at most ${String(MAX_EXPLORER_NAME_LENGTH)} characters` });
    }
    await storeExplorer(pool, { name });
    return { name };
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
