import { pipeline, type Readable } from "node:stream";
import { createInflateRaw } from "node:zlib";
import type { RemoteFile } from "./remote-file.ts";

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
/** The end of central directory record, without its comment, which may take up to 65,535 bytes more. */
const END_RECORD_LENGTH = 22;
const MAX_COMMENT_LENGTH = 0xffff;
/** In a size or an offset, it means that the real value is in a Zip64 record. */
const ZIP64_MARKER = 0xffffffff;

const STORED = 0;
const DEFLATED = 8;

/**
 * The contents of the entry `name` in the zip `file`, as they are inflated. Only the end of the zip, where its
 * central directory says where each entry lies, and that entry are read: the other entries are skipped, and the
 * entry itself is never held whole.
 */
export async function zipEntry(file: RemoteFile, name: string): Promise<Readable> {
  const directory = await centralDirectory(file);
  const entry = findEntry(directory, name);
  if (!entry) throw new Error(`The zip has no ${name}`);

  const local = await file.read(entry.localHeaderOffset, entry.localHeaderOffset + 30);
  if (local.length < 30 || local.readUInt32LE(0) !== LOCAL_FILE_HEADER) throw new Error(`${name} has no local header`);
  const dataStart = entry.localHeaderOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const compressed = file.stream(dataStart, dataStart + entry.compressedSize);

  if (entry.method === STORED) return compressed;
  if (entry.method !== DEFLATED) throw new Error(`${name} is compressed in an unknown way (${String(entry.method)})`);
  const inflated = createInflateRaw();
  // A failure anywhere destroys every stream with it, so whoever reads the inflated contents sees it.
  return pipeline(compressed, inflated, () => undefined);
}

interface Entry {
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

async function centralDirectory(file: RemoteFile): Promise<Buffer> {
  const tailStart = Math.max(0, file.size - END_RECORD_LENGTH - MAX_COMMENT_LENGTH);
  const tail = await file.read(tailStart, file.size);
  let end = tail.length - END_RECORD_LENGTH;
  while (end >= 0 && tail.readUInt32LE(end) !== END_OF_CENTRAL_DIRECTORY) end--;
  if (end < 0) throw new Error("Not a zip: it has no end of central directory");

  const size = tail.readUInt32LE(end + 12);
  const offset = tail.readUInt32LE(end + 16);
  if (size === ZIP64_MARKER || offset === ZIP64_MARKER) throw new Error("Zip64 zips aren't supported");
  return offset >= tailStart ? tail.subarray(offset - tailStart, offset - tailStart + size) : file.read(offset, offset + size);
}

function findEntry(directory: Buffer, name: string): Entry | undefined {
  let at = 0;
  while (at + 46 <= directory.length && directory.readUInt32LE(at) === CENTRAL_DIRECTORY_HEADER) {
    const nameLength = directory.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
    if (directory.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const compressedSize = directory.readUInt32LE(at + 20);
      const localHeaderOffset = directory.readUInt32LE(at + 42);
      if (compressedSize === ZIP64_MARKER || localHeaderOffset === ZIP64_MARKER) {
        throw new Error(`${name} is too large: Zip64 entries aren't supported`);
      }
      return { method: directory.readUInt16LE(at + 10), compressedSize, localHeaderOffset };
    }
    at = next;
  }
  return undefined;
}
