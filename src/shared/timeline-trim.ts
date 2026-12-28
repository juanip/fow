import { TIMELINE_ARRAYS, TIMELINE_SEGMENTS } from "./android-timeline.ts";
import { JsonObjectSyntaxError, readJsonObject } from "./json-object-stream.ts";

/** What was trimmed isn't a `Timeline.json`: an Import of it would be refused as unrecognized. */
export class NotATimelineError extends Error {}

/** The days an Import is limited to, both included: local dates, as `YYYY-MM-DD`. */
interface DayRange {
  readonly from: string;
  readonly to: string;
}

const DAY_MS = 86_400_000;

/** How many bytes of the trimmed file are gathered before they are given. */
const PART_BYTES = 64 * 1_024;

/**
 * Trims a `Timeline.json` to what an Import limited to the range would read, to send less of it: a smaller, valid
 * `Timeline.json` whose Import with that range brings and counts the same as the whole file's. It reads the contents as
 * they arrive, never holding them whole, and gives the trimmed file in parts as it goes: it holds only the element
 * being read and the part being gathered, of about `PART_BYTES`: the parts it gave are the caller's to keep or let go.
 *
 * It keeps, of the arrays the Source Reader reads, byte for byte as the file writes them, each element whose moments
 * reach from a day before the range's first day to a day after its last, in UTC, which is wider than any time zone, so
 * that every Point recorded on the range's days is kept wherever it was; and each element with a time whose day, as
 * the file writes it, is one of the range's, whatever its offset, as an Invalid Entry is told to be within it. An
 * element's times are every string in it that reads as one, wherever in it, so one that lasts through the range is
 * kept though none of them falls within it.
 * Elements that aren't valid JSON, and everything else in the file, are left out: an Import with a range counts none
 * of them.
 *
 * Throws `NotATimelineError` if the contents aren't a `Timeline.json`, possibly after giving some parts.
 */
export async function* trimTimeline(contents: AsyncIterable<Uint8Array>, range: DayRange): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const near = nearRange(range);
  const output = new Output();
  /** Whether an array is open in the trimmed file, and whether it has any element yet. */
  let open: "none" | "empty" | "elements" = "none";
  let hasSegments = false;
  let properties = 0;
  output.write("{");
  try {
    for await (const event of readJsonObject(contents, TIMELINE_ARRAYS)) {
      if (event.kind === "property") {
        if (event.key === TIMELINE_SEGMENTS) hasSegments = event.isArray;
        if (open !== "none") output.write("]");
        open = "none";
        if (!event.isArray || !TIMELINE_ARRAYS.includes(event.key)) continue;
        output.write(`${properties > 0 ? "," : ""}${JSON.stringify(event.key)}:[`);
        properties += 1;
        open = "empty";
      } else if (event.kind === "element" && near(event.value)) {
        if (open === "elements") output.write(",");
        output.write(event.bytes);
        open = "elements";
      }
      yield* output.flushIfFull();
    }
  } catch (error) {
    if (!(error instanceof JsonObjectSyntaxError)) throw error;
    throw new NotATimelineError(`This is not a Timeline.json: ${error.message}`);
  }
  if (!hasSegments) throw new NotATimelineError("This is not a Timeline.json exported from Android: it has no semanticSegments");
  if (open !== "none") output.write("]");
  output.write("}");
  yield* output.flush();
}

/** Whether an element's times reach the range's days in some time zone, or are written on one of them. */
function nearRange(range: DayRange): (element: unknown) => boolean {
  const from = Date.parse(`${range.from}T00:00:00Z`);
  const to = Date.parse(`${range.to}T00:00:00Z`);
  // From a day before the first day to a day after the last: no time zone is a day or more away from UTC.
  const start = from - DAY_MS;
  const end = to + 2 * DAY_MS;
  return (element) => {
    let earliest = Infinity;
    let latest = -Infinity;
    for (const time of timesIn(element)) {
      const moment = Date.parse(time);
      if (Number.isNaN(moment)) continue;
      const day = /^\d{4}-\d{2}-\d{2}/.exec(time)?.[0];
      if (day !== undefined && day >= range.from && day <= range.to) return true;
      earliest = Math.min(earliest, moment);
      latest = Math.max(latest, moment);
    }
    return earliest < end && latest >= start;
  };
}

/** Every string a parsed JSON value holds, wherever in it: those that are times among them. */
function* timesIn(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const each of value) yield* timesIn(each);
  else if (typeof value === "object" && value !== null) for (const each of Object.values(value)) yield* timesIn(each);
}

/**
 * The trimmed file as it is written, given in parts of up to `PART_BYTES`, or of one element bigger than that. What is
 * written is copied once, into the part being gathered, so a part never holds on to the chunk of the contents an element
 * was read from.
 */
class Output {
  private part = new Uint8Array(PART_BYTES);
  private bytes = 0;
  private ready: Uint8Array<ArrayBuffer>[] = [];
  private readonly encoder = new TextEncoder();

  write(text: string | Uint8Array): void {
    const written = typeof text === "string" ? this.encoder.encode(text) : text;
    if (this.bytes + written.length > this.part.length) this.startPart(written.length);
    this.part.set(written, this.bytes);
    this.bytes += written.length;
  }

  /** What has been written since it was last given, in the parts filled. */
  *flushIfFull(): Generator<Uint8Array<ArrayBuffer>> {
    yield* this.ready;
    this.ready = [];
  }

  /** What has been written since it was last given. */
  *flush(): Generator<Uint8Array<ArrayBuffer>> {
    this.startPart(0);
    yield* this.flushIfFull();
  }

  /** Sets the part gathered so far ready to be given, and starts one with room for `room` bytes at least. */
  private startPart(room: number): void {
    if (this.bytes > 0) this.ready.push(this.part.subarray(0, this.bytes));
    this.part = new Uint8Array(Math.max(PART_BYTES, room));
    this.bytes = 0;
  }
}
