import type pg from "pg";

/** The longest Explorer's Name the app keeps: it must fit on a Skin's ribbon beside the Current Position. */
export const MAX_EXPLORER_NAME_LENGTH = 40;

/** Who the explorer is, as the API tells it. */
export interface Explorer {
  /** The Explorer's Name: empty while they have given none. It is not a Setting, and nothing derives from it. */
  name: string;
}

/** The Explorer as JSON Schema: a name, as text no longer than a ribbon holds. */
export const explorerSchema = {
  type: "object",
  required: ["name"],
  properties: { name: { type: "string", maxLength: MAX_EXPLORER_NAME_LENGTH } },
} as const;

/** The Explorer as stored: an empty name while none was ever given. */
export async function readExplorer(client: pg.ClientBase | pg.Pool): Promise<Explorer> {
  const { rows } = await client.query<Explorer>("SELECT name FROM explorer");
  return { name: rows[0]?.name ?? "" };
}

/** Keeps the Explorer's Name, without the spaces around it, in place of any given before; and gives the Explorer kept. */
export async function storeExplorer(client: pg.ClientBase | pg.Pool, explorer: Explorer): Promise<Explorer> {
  const name = explorer.name.trim();
  await client.query(
    `INSERT INTO explorer (name) VALUES ($1) ON CONFLICT (only_row) DO UPDATE SET name = EXCLUDED.name`,
    [name],
  );
  return { name };
}
