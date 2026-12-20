import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { MAX_EXPLORER_NAME_LENGTH } from "../src/server/explorer.ts";
import { importTimeline, zonesAt } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway, spot } from "./support/spot.ts";
import { timelineJson } from "./support/timeline-builder.ts";

let databaseUrl: string;
let app: App;

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl });
});

afterEach(async () => {
  await app.close();
});

async function getName(): Promise<string> {
  const response = await app.inject({ method: "GET", url: "/api/explorer" });
  expect(response.statusCode).toBe(200);
  return response.json<{ name: string }>().name;
}

function putExplorer(payload: unknown) {
  return app.inject({ method: "PUT", url: "/api/explorer", payload: payload as Record<string, unknown> });
}

describe("the Explorer's Name", () => {
  it("is empty by default", async () => {
    expect(await getName()).toBe("");
  });

  it("is stored as it is given, and given back", async () => {
    const response = await putExplorer({ name: "Ana de Alvear" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ name: "Ana de Alvear" });
    expect(await getName()).toBe("Ana de Alvear");
  });

  it("can be emptied again", async () => {
    await putExplorer({ name: "Ana" });

    await putExplorer({ name: "" });

    expect(await getName()).toBe("");
  });

  it("is kept when the app starts again", async () => {
    await putExplorer({ name: "Ana" });

    await app.close();
    app = await buildApp({ databaseUrl });

    expect(await getName()).toBe("Ana");
  });

  it("loses the spaces around it, so that only spaces make it empty", async () => {
    await putExplorer({ name: "  Ana  " });
    expect(await getName()).toBe("Ana");

    const longest = "A".repeat(MAX_EXPLORER_NAME_LENGTH);
    expect((await putExplorer({ name: ` ${longest} ` })).statusCode).toBe(200);
    expect(await getName()).toBe(longest);

    await putExplorer({ name: "   " });
    expect(await getName()).toBe("");
  });

  it.each([
    ["a missing name", {}],
    ["a name that is not text", { name: { first: "Ana" } }],
    ["a name too long for a ribbon", { name: "A".repeat(MAX_EXPLORER_NAME_LENGTH + 1) }],
  ])("rejects %s, and keeps the name as it was", async (_case, payload) => {
    await putExplorer({ name: "Ana" });

    const response = await putExplorer(payload);

    expect(response.statusCode).toBe(400);
    expect(await getName()).toBe("Ana");
  });

  it("is not a Setting: it is not among them, and changing it changes no zone", async () => {
    await importTimeline(app, timelineJson([spot]));
    const before = await Promise.all([zonesAt(app, ...metersAway(0, 50)), zonesAt(app, ...metersAway(0, 150))]);
    const settings = (await app.inject({ method: "GET", url: "/api/settings" })).json<Record<string, unknown>>();

    await putExplorer({ name: "Ana" });

    expect(await Promise.all([zonesAt(app, ...metersAway(0, 50)), zonesAt(app, ...metersAway(0, 150))])).toEqual(before);
    expect(before).toEqual([["explored"], []]);
    expect((await app.inject({ method: "GET", url: "/api/settings" })).json()).toEqual(settings);
    expect(settings).not.toHaveProperty("name");
  });
});
