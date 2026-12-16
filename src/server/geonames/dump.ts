import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { openRemoteFile } from "./remote-file.ts";
import { zipEntry } from "./zip-entry.ts";

/** The languages whose names are kept. */
export const NAME_LANGUAGES = ["es", "en"] as const;
export type NameLanguage = (typeof NAME_LANGUAGES)[number];

/** A populated place, as GeoNames' `cities500` gives it, with its names in the languages kept. */
export interface GeoNamesPlace {
  id: number;
  /** GeoNames' own name for it, usually in the local language. */
  name: string;
  lat: number;
  lon: number;
  featureCode: string;
  population: number;
  /** Its IANA time zone, or null if GeoNames gives none. */
  timeZone: string | null;
  /** Its name in each language kept, where it has one. */
  names: Partial<Record<NameLanguage, string>>;
}

/**
 * The places of GeoNames' dump at `base` (a URL ending in `/`, such as https://download.geonames.org/export/dump/):
 * those of `cities500.zip`, named from `alternateNamesV2.zip`. The alternate names are streamed and filtered: only
 * the names of these places in the languages kept are held, never the whole file. `keep` picks the places wanted.
 */
export async function readGeoNames(
  base: URL,
  keep: (place: GeoNamesPlace) => boolean,
  signal: AbortSignal,
): Promise<GeoNamesPlace[]> {
  const places = new Map<number, GeoNamesPlace>();
  for await (const line of zippedLines(new URL("cities500.zip", base), "cities500.txt", signal)) {
    const place = parsePlace(line);
    if (place && keep(place)) places.set(place.id, place);
  }

  const ranks = new Map<GeoNamesPlace, Partial<Record<NameLanguage, number>>>();
  for await (const line of zippedLines(new URL("alternateNamesV2.zip", base), "alternateNamesV2.txt", signal)) {
    const name = parseName(line);
    if (!name) continue;
    const place = places.get(name.placeId);
    if (!place) continue;
    const placeRanks = ranks.get(place) ?? {};
    // The first name of the best rank: a preferred name over a short one, and either over any other.
    if ((placeRanks[name.language] ?? -1) < name.rank) {
      placeRanks[name.language] = name.rank;
      place.names[name.language] = name.name;
      ranks.set(place, placeRanks);
    }
  }
  return [...places.values()];
}

/** How many lines are read between checks of whether the reading was called off. */
const LINES_BETWEEN_CHECKS = 10_000;

/** The lines of the text file `name` zipped in the file at `url`, read as they are inflated. */
async function* zippedLines(url: URL, name: string, signal: AbortSignal): AsyncGenerator<string> {
  const file = await openRemoteFile(url, signal);
  const contents: Readable = await zipEntry(file, name);
  const lines = createInterface({ input: contents, crlfDelay: Infinity });
  try {
    let read = 0;
    for await (const line of lines) {
      if (++read % LINES_BETWEEN_CHECKS === 0) signal.throwIfAborted();
      if (line !== "") yield line;
    }
    signal.throwIfAborted();
  } finally {
    lines.close();
    contents.destroy();
  }
}

/** A row of `cities500.txt`; null for one that isn't a place with an id, a name and a position. */
function parsePlace(line: string): GeoNamesPlace | null {
  const fields = line.split("\t");
  const id = Number(fields[0]);
  const name = fields[1]?.trim();
  const lat = Number(fields[4]);
  const lon = Number(fields[5]);
  if (!Number.isInteger(id) || !name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const population = Number(fields[14]);
  return {
    id,
    name,
    lat,
    lon,
    featureCode: fields[7] ?? "",
    population: Number.isFinite(population) ? population : 0,
    timeZone: fields[17]?.trim() || null,
    names: {},
  };
}

interface AlternateName {
  placeId: number;
  language: NameLanguage;
  name: string;
  /** How well it names the place: 2 for a preferred name, 1 for a short one, 0 for another. */
  rank: number;
}

/**
 * A row of `alternateNamesV2.txt`, if it is a current, everyday name in a language kept: null for one in another
 * language (most of them, so they are told apart before the rest of the row is split), colloquial, historic or no
 * longer used.
 */
function parseName(line: string): AlternateName | null {
  const firstTab = line.indexOf("\t");
  const secondTab = line.indexOf("\t", firstTab + 1);
  const thirdTab = line.indexOf("\t", secondTab + 1);
  if (thirdTab < 0) return null;
  const language = line.slice(secondTab + 1, thirdTab);
  if (!(NAME_LANGUAGES as readonly string[]).includes(language)) return null;

  const [, placeId, , name, preferred, short, colloquial, historic, , to] = line.split("\t");
  if (colloquial === "1" || historic === "1" || to?.trim() || !name?.trim()) return null;
  return {
    placeId: Number(placeId),
    language: language as NameLanguage,
    name: name.trim(),
    rank: preferred === "1" ? 2 : short === "1" ? 1 : 0,
  };
}
