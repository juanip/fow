import type pg from "pg";

/**
 * Whether a Source's Points form Legs (continuous) or only clear their Sight Radius (sporadic). The phone Timeline
 * always is continuous.
 */
export type SourceKind = "continuous" | "sporadic";

/** Where a set of Points comes from, as the History knows it. */
export interface Source {
  /** How the app knows the Source: for a Source of the file Connector, the name of its kind of file. */
  name: string;
  kind: SourceKind;
}

/** Every Source, in the order they became known. */
export async function listSources(client: pg.ClientBase | pg.Pool): Promise<Source[]> {
  const { rows } = await client.query<Source>("SELECT name, kind FROM source ORDER BY id");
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
       INSERT INTO source (name, kind) VALUES ($1, 'continuous')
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
