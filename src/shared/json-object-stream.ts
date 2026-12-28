import { concatenate } from "./bytes.ts";

/** What reading a JSON object finds as it goes. */
export type JsonObjectEvent =
  /** The value of one of the object's properties begins. */
  | { kind: "property"; key: string; isArray: boolean }
  /** An element of one of the arrays asked for, parsed, with its bytes as the contents hold them. */
  | { kind: "element"; key: string; value: unknown; bytes: Uint8Array }
  /** An element of one of the arrays asked for that isn't valid JSON on its own. */
  | { kind: "malformed-element"; key: string };

/** The contents aren't a JSON object. */
export class JsonObjectSyntaxError extends Error {}

/**
 * Reads a JSON object from a stream of bytes, parsing the elements of the arrays held by the given properties one at
 * a time, so that a file of hundreds of MB is never in memory whole: only the element being read. The values of
 * other properties are scanned past, not parsed nor validated. An element that isn't valid JSON is reported and
 * skipped; anything else that isn't JSON throws `JsonObjectSyntaxError`, possibly after reporting some elements.
 * It runs wherever the platform's standard APIs do: on the server, and in the browser.
 */
export async function* readJsonObject(
  contents: AsyncIterable<Uint8Array>,
  arrays: readonly string[],
): AsyncGenerator<JsonObjectEvent> {
  const scanner = new Scanner(new Set(arrays));
  for await (const chunk of contents) yield* scanner.feed(chunk);
  scanner.end();
}

const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;
const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];

function isWhitespace(byte: number): boolean {
  return byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;
}

/** Where the scanner stands in the object. */
type Place =
  | "before-object"
  | "before-key" // After `{` or `,`.
  | "before-colon"
  | "before-value"
  | "after-value" // Expecting `,` or `}`.
  | "before-element" // After `[` or `,`.
  | "after-element" // Expecting `,` or `]`.
  | "after-object"
  | "in-value"; // Inside a key, a property's value or an element: see `reading`.

/** What the value being scanned is. Keys and elements are kept to be parsed; skipped values are not. */
type Reading = "key" | "skipped" | "element";

/**
 * Splits the object into its keys, values and elements by scanning its bytes. Every byte that structures JSON is
 * ASCII, and no byte of a multi-byte UTF-8 character is, so bytes are scanned as they come, whatever the encoding.
 */
class Scanner {
  private place: Place = "before-object";
  private reading: Reading = "skipped";
  private afterComma = false;
  private bytesSeen = 0;
  // Inside the value being scanned.
  private depth = 0;
  private inString = false;
  private escaped = false;
  /** The parts of the key or element being kept that came in earlier chunks. */
  private kept: Uint8Array[] = [];
  private key = "";
  private readonly decoder = new TextDecoder();

  private readonly arrays: Set<string>;

  constructor(arrays: Set<string>) {
    this.arrays = arrays;
  }

  *feed(chunk: Uint8Array): Generator<JsonObjectEvent> {
    let start = 0; // Where the value being kept starts in this chunk.
    for (let i = 0; i < chunk.length; i++) {
      const byte = chunk[i] as number;
      if (this.place === "in-value") {
        const end = this.scanValue(byte);
        if (end === "continue") continue;
        // "before" ends the value just before this byte, which belongs to what follows it.
        const last = end === "at" ? i + 1 : i;
        const event = this.finishValue(chunk.subarray(start, last));
        if (event) yield event;
        if (end === "before") i--;
        continue;
      }
      if (isWhitespace(byte)) continue;
      const event = this.structure(byte, this.bytesSeen + i);
      if (event) yield event;
      start = i;
    }
    this.bytesSeen += chunk.length;
    if (this.place === "in-value" && this.reading !== "skipped") this.kept.push(chunk.slice(start));
  }

  end(): void {
    if (this.place === "after-object") return;
    throw new JsonObjectSyntaxError(this.bytesSeen === 0 ? "the file is empty" : "the file ends before its JSON does");
  }

  /** Takes a byte outside any value, `offset` bytes into the contents: punctuation, or the first byte of a value. */
  private structure(byte: number, offset: number): JsonObjectEvent | null {
    switch (this.place) {
      case "before-object":
        if (offset < BYTE_ORDER_MARK.length && byte === BYTE_ORDER_MARK[offset]) return null;
        if (byte !== OPEN_BRACE) throw new JsonObjectSyntaxError("the file is not a JSON object");
        this.place = "before-key";
        this.afterComma = false;
        return null;
      case "before-key":
        if (byte === CLOSE_BRACE && !this.afterComma) {
          this.place = "after-object";
          return null;
        }
        if (byte !== QUOTE) throw new JsonObjectSyntaxError("the file is not valid JSON");
        this.startValue(byte, "key");
        return null;
      case "before-colon":
        if (byte !== COLON) throw new JsonObjectSyntaxError("the file is not valid JSON");
        this.place = "before-value";
        return null;
      case "before-value": {
        const isArray = byte === OPEN_BRACKET && this.arrays.has(this.key);
        if (isArray) {
          this.place = "before-element";
          this.afterComma = false;
        } else {
          this.startValue(byte, "skipped");
        }
        return { kind: "property", key: this.key, isArray: byte === OPEN_BRACKET };
      }
      case "after-value":
        return this.afterItem(byte, CLOSE_BRACE, "before-key", "after-object");
      case "before-element":
        if (byte === CLOSE_BRACKET && !this.afterComma) {
          this.place = "after-value";
          return null;
        }
        this.startValue(byte, "element");
        return null;
      case "after-element":
        return this.afterItem(byte, CLOSE_BRACKET, "before-element", "after-value");
      case "after-object":
        throw new JsonObjectSyntaxError("the file has more after its JSON");
      case "in-value":
        throw new Error("Scanning a value outside a value");
    }
  }

  private afterItem(byte: number, close: number, next: Place, closed: Place): null {
    if (byte === COMMA) {
      this.place = next;
      this.afterComma = true;
    } else if (byte === close) {
      this.place = closed;
    } else {
      throw new JsonObjectSyntaxError("the file is not valid JSON");
    }
    return null;
  }

  private startValue(byte: number, reading: Reading): void {
    if (byte === COMMA || byte === COLON || byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
      throw new JsonObjectSyntaxError("the file is not valid JSON");
    }
    this.place = "in-value";
    this.reading = reading;
    this.kept = [];
    this.depth = byte === OPEN_BRACE || byte === OPEN_BRACKET ? 1 : 0;
    this.inString = byte === QUOTE;
    this.escaped = false;
  }

  /** Takes the next byte of the value: whether the value ends at it, just before it, or goes on. */
  private scanValue(byte: number): "at" | "before" | "continue" {
    if (this.inString) {
      if (this.escaped) this.escaped = false;
      else if (byte === BACKSLASH) this.escaped = true;
      else if (byte === QUOTE) {
        this.inString = false;
        if (this.depth === 0) return "at";
      }
      return "continue";
    }
    if (byte === QUOTE) {
      this.inString = true;
    } else if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
      this.depth += 1;
    } else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
      if (this.depth === 0) return "before"; // Closes what holds a number, `true`, `false` or `null`.
      this.depth -= 1;
      if (this.depth === 0) return "at";
    } else if (this.depth === 0 && (byte === COMMA || isWhitespace(byte))) {
      return "before";
    }
    return "continue";
  }

  /** Ends the value being scanned, whose last bytes in this chunk are `tail`. */
  private finishValue(tail: Uint8Array): JsonObjectEvent | null {
    const reading = this.reading;
    if (reading === "skipped") {
      this.place = "after-value";
      return null;
    }
    const bytes = this.kept.length === 0 ? tail : concatenate([...this.kept, tail]);
    this.kept = [];
    const text = this.decoder.decode(bytes);
    if (reading === "key") {
      this.key = parseKey(text);
      this.place = "before-colon";
      return null;
    }
    this.place = "after-element";
    try {
      return { kind: "element", key: this.key, value: JSON.parse(text), bytes };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return { kind: "malformed-element", key: this.key };
    }
  }
}

function parseKey(text: string): string {
  try {
    return JSON.parse(text) as string;
  } catch {
    throw new JsonObjectSyntaxError("the file is not valid JSON");
  }
}
