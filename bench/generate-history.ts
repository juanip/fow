import { stdout } from "node:process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { syntheticTimeline } from "./synthetic-history.ts";

/**
 * Writes a large synthetic History, as an Android `Timeline.json`, to the standard output: for instance to import it
 * into an app that holds no real History. See docs/benchmark.md.
 */

const { values } = parseArgs({
  options: {
    years: { type: "string", default: "6" },
    seed: { type: "string", default: "1" },
    start: { type: "string", default: "2019-01-01" },
  },
});

await pipeline(
  Readable.from(
    syntheticTimeline({
      start: new Date(`${values.start}T00:00:00Z`),
      days: Math.round(Number(values.years) * 365),
      seed: Number(values.seed),
    }),
  ),
  stdout,
);
