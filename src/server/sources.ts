import type pg from "pg";
import { withLocalDays } from "./local-day.ts";

/**
 * Whether a Source's Points form Legs (continuous) or only clear their Sight Radius (sporadic). The phone Timeline
 * always is continuous.
 */
export type SourceKind = "continuous" | "sporadic";

export const SOURCE_KINDS = ["continuous", "sporadic"] as const satisfies readonly SourceKind[];

/** A Source of the file Connector: a kind of file, as the History knows it. */
export interface Source {
  /** The name of its kind of file. */
  name: string;
  kind: SourceKind;
  /**
   * The local day (`YYYY-MM-DD`) of the latest Point it brought into the History, by the rule an Import Range's days
   * follow, whichever other Sources repeat that Point, Ignored and Imprecise Points included; null while it has brought
   * none. An incremental Import starts there.
   */
  lastPointDay: string | null;
}

/** The services the user can link, each a Connector of its own. */
export type LinkableConnector = "immich";

export const LINKABLE_CONNECTORS = ["immich"] as const satisfies readonly LinkableConnector[];

/** A link to a service: a Source of its own, known by its alias. What reaching it takes is never told back. */
export interface Link {
  id: number;
  connector: LinkableConnector;
  alias: string;
  /** Where the service is reached. */
  address: string;
  kind: SourceKind;
}

/** What linking a service takes. */
export interface LinkValues {
  connector: LinkableConnector;
  alias: string;
  address: string;
  apiKey: string;
  kind: SourceKind;
}

/** What editing a link may change: its alias and address, its key unless it is kept, and its kind. */
export interface LinkChanges {
  alias: string;
  address: string;
  /** Absent to keep the key as it is. */
  apiKey?: string;
  /** Absent to keep the kind as it is. */
  kind?: SourceKind;
}

/** A link as editing left it, and whether its kind changed: whether its Points take part in Legs may have too. */
export interface EditedLink {
  link: Link;
  kindChanged: boolean;
}

/** Another link, perhaps an unlinked one, already has the alias. */
export class AliasTakenError extends Error {
  constructor(alias: string) {
    super(`Another link is already called ${JSON.stringify(alias)}`);
  }
}

/** The Sources of the file Connector, in the order they became known, each with the day of its latest Point. */
export async function listSources(client: pg.ClientBase | pg.Pool): Promise<Source[]> {
  const { rows } = await client.query<Source>(
    `WITH latest_point AS MATERIALIZED (
       SELECT source.id AS source_id, latest.geom, latest.recorded_at
         FROM source
        CROSS JOIN LATERAL (SELECT point.geom, point.recorded_at
                              FROM point
                              JOIN point_source ON point_source.point_id = point.id
                             WHERE point_source.source_id = source.id
                             ORDER BY point.recorded_at DESC
                             LIMIT 1) AS latest
        WHERE source.connector = 'file'
     )
     SELECT source.name, source.kind, to_char(dated.day, 'YYYY-MM-DD') AS "lastPointDay"
       FROM source
       LEFT JOIN (${withLocalDays("latest_point")}) AS dated ON dated.source_id = source.id
      WHERE source.connector = 'file'
      ORDER BY source.id`,
  );
  return rows;
}

/**
 * The id of a Source of the file Connector, known by the name of its kind of file. Such Sources are fixed and always
 * continuous: one that isn't recorded yet is, the first time it is used. Call it within an Import, whose lock keeps two
 * transactions from recording the same Source at once.
 */
export async function fileSourceId(client: pg.ClientBase, name: string): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    `WITH recorded AS (
       INSERT INTO source (connector, name, kind) VALUES ('file', $1, 'continuous')
       ON CONFLICT (name) DO NOTHING
       RETURNING id
     )
     SELECT id::int AS id FROM recorded
     UNION ALL
     SELECT id::int FROM source WHERE name = $1`,
    [name],
  );
  const [found] = rows;
  if (!found) throw new Error(`No Source named ${name}`);
  return found.id;
}

const LINK_COLUMNS = "id::int AS id, connector, alias, address, kind";

/**
 * How the History and the Imports name a Source (an SQL expression on the `source` table): a Source of the file
 * Connector by the name of its kind of file, a link by its alias.
 */
export const SOURCE_NAME = "coalesce(source.name, source.alias)";

/** The Sources that are links the user can choose from: of a service the user links, and not unlinked. */
const IS_LINKED = `connector IN (${LINKABLE_CONNECTORS.map((connector) => `'${connector}'`).join(", ")})
                   AND unlinked_at IS NULL`;

/** The links the user can choose from (not unlinked), in the order they were linked. */
export async function listLinks(client: pg.ClientBase | pg.Pool): Promise<Link[]> {
  const { rows } = await client.query<Link>(
    `SELECT ${LINK_COLUMNS} FROM source WHERE ${IS_LINKED} ORDER BY id`,
  );
  return rows;
}

/** Turns the database refusing a second link with the same alias into an AliasTakenError. */
async function aliasMustBeFree<T>(alias: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const constraint = (error as { code?: string; constraint?: string } | null) ?? {};
    if (constraint.code === "23505" && constraint.constraint === "source_link_alias") throw new AliasTakenError(alias);
    throw error;
  }
}

/** Links a service, as a Source of its own. Throws AliasTakenError if another link, even unlinked, has its alias. */
export async function link(client: pg.ClientBase | pg.Pool, values: LinkValues): Promise<Link> {
  return aliasMustBeFree(values.alias, async () => {
    const { rows } = await client.query<Link>(
      `INSERT INTO source (connector, alias, address, api_key, kind) VALUES ($1, $2, $3, $4, $5)
       RETURNING ${LINK_COLUMNS}`,
      [values.connector, values.alias, values.address, values.apiKey, values.kind],
    );
    const [linked] = rows;
    if (!linked) throw new Error("Linking returned nothing");
    return linked;
  });
}

/**
 * Changes a link's alias and address, its key when given one, and its kind when given one. Returns the link as it is
 * now, or null if there is no such link to choose from. Throws AliasTakenError if another link, even unlinked, has the
 * alias. After a change of kind, its Points must follow it (see `followSourceKinds`).
 */
export async function editLink(client: pg.ClientBase, id: number, changes: LinkChanges): Promise<EditedLink | null> {
  return aliasMustBeFree(changes.alias, async () => {
    const { rows } = await client.query<Link & { kindChanged: boolean }>(
      `UPDATE source SET alias = $2, address = $3, api_key = coalesce($4, api_key), kind = coalesce($5, kind)
         FROM (SELECT kind AS kind_before FROM source WHERE id = $1) AS before
        WHERE id = $1 AND ${IS_LINKED}
       RETURNING ${LINK_COLUMNS}, kind <> kind_before AS "kindChanged"`,
      [id, changes.alias, changes.address, changes.apiKey ?? null, changes.kind ?? null],
    );
    const [edited] = rows;
    if (!edited) return null;
    const { kindChanged, ...link } = edited;
    return { link, kindChanged };
  });
}

/**
 * Unlinks a link: it is no longer among the choices, but stays, with its Points and Imports. Returns whether there was
 * such a link to choose from.
 */
export async function unlink(client: pg.ClientBase | pg.Pool, id: number): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE source SET unlinked_at = now() WHERE id = $1 AND ${IS_LINKED}`,
    [id],
  );
  return rowCount === 1;
}

/** A link the user can choose from, with what reaching its service takes. */
export interface LinkedSource extends Link {
  apiKey: string;
}

/** A link the user can choose from, with its key, or null if there is no such link. */
export async function linkedSource(client: pg.ClientBase | pg.Pool, id: number): Promise<LinkedSource | null> {
  const { rows } = await client.query<LinkedSource>(
    `SELECT ${LINK_COLUMNS}, api_key AS "apiKey" FROM source WHERE id = $1 AND ${IS_LINKED}`,
    [id],
  );
  return rows[0] ?? null;
}

/** The key of a link the user can choose from, or null if there is no such link. */
export async function linkApiKey(client: pg.ClientBase | pg.Pool, id: number): Promise<string | null> {
  return (await linkedSource(client, id))?.apiKey ?? null;
}
