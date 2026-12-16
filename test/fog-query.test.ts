import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { freshDatabase } from "./support/fresh-database.ts";

let databaseUrl: string;
let app: App;

beforeAll(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterAll(async () => {
  await app.close();
});

function fogQuery(query: string) {
  return app.inject({ method: "GET", url: `/api/fog?${query}` });
}

describe("Fog Query", () => {
  it("returns no cleared zones when the History is empty", async () => {
    const response = await fogQuery("west=-58.6&south=-34.8&east=-58.3&north=-34.5&zoom=12");

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/geo\+json/);
    expect(response.json()).toEqual({ type: "FeatureCollection", features: [] });
  });

  it.each([
    ["along an edge", "west=11&south=10&east=12&north=11"],
    ["at a corner", "west=11&south=11&east=12&north=12"],
  ])("returns nothing for a rectangle that touches a zone only %s", async (_case, rectangle) => {
    // Stored directly: no Import produces a zone with edges at exactly known coordinates.
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query(
        "INSERT INTO zone VALUES ('explored', ST_Multi(ST_MakeEnvelope(10, 10, 11, 11, 4326)))",
      );
      expect((await fogQuery(`${rectangle}&zoom=12`)).json()).toEqual({ type: "FeatureCollection", features: [] });
    } finally {
      await client.query("DELETE FROM zone");
      await client.end();
    }
  });

  it.each([
    ["a missing zoom", "west=-58.6&south=-34.8&east=-58.3&north=-34.5"],
    ["a non-numeric coordinate", "west=abc&south=-34.8&east=-58.3&north=-34.5&zoom=12"],
    ["a latitude off the globe", "west=-58.6&south=-95&east=-58.3&north=-34.5&zoom=12"],
    ["west past east", "west=-58.3&south=-34.8&east=-58.6&north=-34.5&zoom=12"],
    ["south past north", "west=-58.6&south=-34.5&east=-58.3&north=-34.8&zoom=12"],
  ])("rejects a rectangle with %s", async (_case, query) => {
    const response = await fogQuery(query);

    expect(response.statusCode).toBe(400);
  });
});
