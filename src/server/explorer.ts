import type pg from "pg";

/** The longest Explorer's Name the app keeps: it must fit on a Skin's ribbon beside the Current Position. */
export const MAX_EXPLORER_NAME_LENGTH = 40;

/** Who the explorer is, as the API tells it. */
export interface Explorer {
  /** The Explorer's Name: empty while they have given none. It is not a Setting, and nothing derives from it. */
  name: string;
}

/** What the API takes about the explorer, as JSON Schema: their name, as text. */
export const explorerSchema = {
  type: "object",
  required: ["name"],
  properties: { name: { type: "string" } },
} as const;

/** The name as kept: without the spaces around it. Null if it is longer, so kept, than a ribbon holds. */
export function keptName(name: string): string | null {
  const kept = name.trim();
  return kept.length <= MAX_EXPLORER_NAME_LENGTH ? kept : null;
}

/** What the explorer told about themselves, as stored: an empty name while none was ever given. */
export async function readExplorer(client: pg.ClientBase | pg.Pool): Promise<Explorer> {
  const { rows } = await client.query<Explorer>("SELECT name FROM explorer");
  return { name: rows[0]?.name ?? "" };
}

/** Keeps the Explorer's Name, as `keptName` gives it, in place of any given before. */
export async function storeExplorer(client: pg.ClientBase | pg.Pool, { name }: Explorer): Promise<void> {
  await client.query(
    `INSERT INTO explorer (name) VALUES ($1) ON CONFLICT (only_row) DO UPDATE SET name = EXCLUDED.name`,
    [name],
  );
}
