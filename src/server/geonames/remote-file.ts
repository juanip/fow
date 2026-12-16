import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { addAbortSignal, Readable } from "node:stream";
import { fileURLToPath } from "node:url";

/**
 * A file read in parts, wherever it is: on this machine (a `file:` URL) or on a web server that serves byte ranges (an
 * `http:` or `https:` URL). Only the parts asked for are read.
 */
export interface RemoteFile {
  readonly size: number;
  /** The bytes from `start` up to `end` (not included). */
  read(start: number, end: number): Promise<Buffer>;
  /** The bytes from `start` up to `end` (not included), as they arrive. */
  stream(start: number, end: number): Readable;
}

/** Opens the file at `url`; reading it stops when `signal` aborts. */
export async function openRemoteFile(url: URL, signal: AbortSignal): Promise<RemoteFile> {
  if (url.protocol === "file:") return openLocalFile(fileURLToPath(url), signal);
  if (url.protocol === "http:" || url.protocol === "https:") return openWebFile(url, signal);
  throw new Error(`Can't read files from ${url.protocol} URLs`);
}

async function openLocalFile(path: string, signal: AbortSignal): Promise<RemoteFile> {
  const { size } = await stat(path);
  return {
    size,
    async read(start, end) {
      signal.throwIfAborted();
      const handle = await open(path);
      try {
        const buffer = Buffer.alloc(end - start);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
        return buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
    stream(start, end) {
      return addAbortSignal(signal, createReadStream(path, { start, end: end - 1 }));
    },
  };
}

async function openWebFile(url: URL, signal: AbortSignal): Promise<RemoteFile> {
  const head = await fetch(url, { method: "HEAD", signal });
  if (!head.ok) throw new Error(`${url.href} answered ${String(head.status)}`);
  const size = Number(head.headers.get("content-length"));
  if (!Number.isSafeInteger(size)) throw new Error(`${url.href} doesn't tell its size`);

  const fetchRange = async (start: number, end: number) => {
    const response = await fetch(url, { headers: { range: `bytes=${String(start)}-${String(end - 1)}` }, signal });
    if (response.status !== 206 || !response.body) {
      throw new Error(`${url.href} answered ${String(response.status)} to a range of bytes`);
    }
    return response.body;
  };

  return {
    size,
    async read(start, end) {
      return Buffer.from(await new Response(await fetchRange(start, end)).arrayBuffer());
    },
    stream(start, end) {
      // The request starts once the stream is read.
      return Readable.from(
        (async function* () {
          const body = await fetchRange(start, end);
          for await (const chunk of body) yield chunk;
        })(),
        { objectMode: false },
      );
    },
  };
}
