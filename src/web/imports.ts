/** An Import as the API reports it. */
export interface Import {
  id: number;
  source: string;
  importedAt: string;
  read: number;
  new: number;
  duplicates: number;
  /** Imprecise Points among the Points read; null for the Imports done before they were counted. */
  imprecise: number | null;
  /** Invalid Entries skipped; null for the Imports done before they were counted. */
  invalid: number | null;
}

const SOURCE_NAMES: Record<string, string> = { "android-timeline": "Android Timeline" };

const countIn = (locale: string) => (value: number, one: string, many: string) =>
  `${value.toLocaleString(locale)} ${value === 1 ? one : many}`;

/** The summary of an Import just done: the Points read, which were new, and the Imprecise Points and Invalid Entries. */
export function importSummary(imported: Import, locale: string): string {
  const count = countIn(locale);
  return [
    `${count(imported.read, "punto leído", "puntos leídos")}: ${count(imported.new, "nuevo", "nuevos")} y ${imported.duplicates.toLocaleString(locale)} que ya estaban en el historial.`,
    imported.imprecise ? `${count(imported.imprecise, "punto impreciso", "puntos imprecisos")}.` : [],
    imported.invalid ? `${count(imported.invalid, "entrada inválida omitida", "entradas inválidas omitidas")}.` : [],
  ]
    .flat()
    .join(" ");
}

/** How the list of Imports describes one: its Source and how many new Points, Imprecise Points and Invalid Entries. */
export function importDetails(imported: Import, locale: string): string {
  const count = countIn(locale);
  return [
    SOURCE_NAMES[imported.source] ?? imported.source,
    count(imported.new, "punto nuevo", "puntos nuevos"),
    imported.imprecise ? count(imported.imprecise, "punto impreciso", "puntos imprecisos") : [],
    imported.invalid ? count(imported.invalid, "entrada inválida", "entradas inválidas") : [],
  ]
    .flat()
    .join(" · ");
}

/** Whether the History has no Points: every Point in it was new to some Import. */
export function historyIsEmpty(imports: readonly Import[]): boolean {
  return imports.every((imported) => imported.new === 0);
}
