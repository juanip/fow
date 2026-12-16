import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

/** An invented place, as a row of GeoNames' `cities500.txt` gives it. */
export interface SyntheticPlace {
  id: number;
  name: string;
  lat: number;
  lon: number;
  /** A populated place by default: `PPL`. */
  featureCode?: string;
  population?: number;
  timeZone?: string;
}

/** An invented name for a place, as a row of GeoNames' `alternateNamesV2.txt` gives it. */
export interface SyntheticName {
  placeId: number;
  /** An ISO 639 code, or one of GeoNames' pseudo-languages (`link`, `post`, `abbr`…). */
  language: string;
  name: string;
  preferred?: boolean;
  short?: boolean;
  colloquial?: boolean;
  historic?: boolean;
  /** Until when the name was used, if it no longer is. */
  to?: string;
}

export interface SyntheticGeoNames {
  places: SyntheticPlace[];
  names?: SyntheticName[];
}

/** A new, empty directory to serve GeoNames files from, as the URL the app is given. */
export async function geoNamesDirectory(): Promise<URL> {
  const directory = await mkdtemp(join(tmpdir(), "fow-geonames-"));
  return pathToFileURL(`${directory}/`);
}

/**
 * Writes `cities500.zip` and `alternateNamesV2.zip` into the directory, in the format download.geonames.org serves
 * them: tab-separated text, zipped as GeoNames zips them, with the alternate names after another file.
 */
export async function writeGeoNames(directory: URL, geoNames: SyntheticGeoNames): Promise<void> {
  const cities = geoNames.places.map((place) =>
    [
      place.id,
      place.name,
      place.name,
      "",
      place.lat,
      place.lon,
      "P",
      place.featureCode ?? "PPL",
      "XX",
      "",
      "01",
      "",
      "",
      "",
      place.population ?? 0,
      "",
      "12",
      place.timeZone ?? "Etc/UTC",
      "2024-01-01",
    ].join("\t"),
  );
  const names = (geoNames.names ?? []).map((name, index) =>
    [
      9_000_000 + index,
      name.placeId,
      name.language,
      name.name,
      flag(name.preferred),
      flag(name.short),
      flag(name.colloquial),
      flag(name.historic),
      "",
      name.to ?? "",
    ].join("\t"),
  );
  await writeFile(new URL("cities500.zip", directory), zip({ "cities500.txt": lines(cities) }));
  await writeFile(
    new URL("alternateNamesV2.zip", directory),
    zip({
      "iso-languagecodes.txt": lines(["ISO 639-3\tISO 639-2\tISO 639-1\tLanguage Name", "spa\tspa\tes\tSpanish"]),
      "alternateNamesV2.txt": lines(names),
    }),
  );
}

const flag = (value: boolean | undefined) => (value ? "1" : "");

const lines = (rows: string[]) => rows.map((row) => `${row}\n`).join("");

/**
 * A zip of the files, deflated as GeoNames' zips are: each entry's sizes and checksum come after its data (in a data
 * descriptor), and the central directory at the end has them all.
 */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const fileName = Buffer.from(name, "utf8");
    const data = Buffer.from(text, "utf8");
    const compressed = deflateRawSync(data);
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // Version needed to extract.
    local.writeUInt16LE(0x0808, 6); // Sizes in a data descriptor; UTF-8 names.
    local.writeUInt16LE(8, 8); // Deflated.
    local.writeUInt16LE(fileName.length, 26);

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(checksum, 4);
    descriptor.writeUInt32LE(compressed.length, 8);
    descriptor.writeUInt32LE(data.length, 12);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0808, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(fileName.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, fileName);

    parts.push(local, fileName, compressed, descriptor);
    offset += local.length + fileName.length + compressed.length + descriptor.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
