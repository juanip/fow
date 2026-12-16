import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";

let app: App;

beforeAll(async () => {
  app = await buildApp({ databaseUrl: inject("databaseUrl") });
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
