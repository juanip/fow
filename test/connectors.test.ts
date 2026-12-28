import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { startFakeImmich, unreachableAddress, type FakeImmich } from "./support/fake-immich.ts";
import { freshDatabase } from "./support/fresh-database.ts";

let databaseUrl: string;
let app: App;
let immich: FakeImmich;

const SUGGESTED_ADDRESS = "http://host.docker.internal:2283";

beforeEach(async () => {
  databaseUrl = await freshDatabase();
  app = await buildApp({ databaseUrl, immichAddress: SUGGESTED_ADDRESS });
  immich = await startFakeImmich();
});

afterEach(async () => {
  await app.close();
  await immich.close();
});

interface LinkReport {
  id: number;
  connector: string;
  alias: string;
  address: string;
  kind: string;
}

interface ConnectorsReport {
  file: { sources: { name: string; kind: string; lastPointDay: string | null }[] };
  live: { on: boolean; points: number; lastPointAt: string | null };
  immich: { suggestedAddress: string };
  links: LinkReport[];
}

async function connectors(): Promise<ConnectorsReport> {
  const response = await app.inject({ method: "GET", url: "/api/connectors" });
  expect(response.statusCode).toBe(200);
  return response.json<ConnectorsReport>();
}

function link(values: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/links", payload: { connector: "immich", ...values } });
}

async function linked(values: Record<string, unknown> = {}): Promise<LinkReport> {
  const response = await link({
    alias: "Home photos",
    address: immich.address,
    apiKey: immich.apiKey,
    kind: "sporadic",
    ...values,
  });
  expect(response.statusCode).toBe(201);
  return response.json<LinkReport>();
}

function edit(id: number, values: Record<string, unknown>) {
  return app.inject({ method: "PUT", url: `/api/links/${String(id)}`, payload: values });
}

function unlink(id: number) {
  return app.inject({ method: "DELETE", url: `/api/links/${String(id)}` });
}

async function testConnection(values: Record<string, unknown>): Promise<unknown> {
  const response = await app.inject({
    method: "POST",
    url: "/api/links/test",
    payload: { connector: "immich", ...values },
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe("the Connectors", () => {
  it("list the Timeline file Connector, with its continuous Source, Live Exploration, on, and no links at first", async () => {
    expect(await connectors()).toEqual({
      file: { sources: [{ name: "android-timeline", kind: "continuous", lastPointDay: null }] },
      live: { on: true, points: 0, lastPointAt: null },
      immich: { suggestedAddress: SUGGESTED_ADDRESS },
      links: [],
    });
  });

  it("list every Immich link by its alias and kind, never its key", async () => {
    const home = await linked({ alias: "Home photos", kind: "sporadic" });
    const camera = await linked({ alias: "Dashcam", kind: "continuous" });

    const { links, file } = await connectors();

    expect(links).toEqual([
      { id: home.id, connector: "immich", alias: "Home photos", address: immich.address, kind: "sporadic" },
      { id: camera.id, connector: "immich", alias: "Dashcam", address: immich.address, kind: "continuous" },
    ]);
    expect(JSON.stringify(links)).not.toContain(immich.apiKey);
    expect(file.sources).toEqual([{ name: "android-timeline", kind: "continuous", lastPointDay: null }]);
  });

  it("offer no way to unlink the Timeline file Connector", async () => {
    const response = await app.inject({ method: "DELETE", url: "/api/links/android-timeline" });

    expect(response.statusCode).toBe(400);
    expect((await connectors()).file.sources).toHaveLength(1);
  });
});

describe("linking Immich", () => {
  it("saves the alias, address and kind, and answers without the key", async () => {
    const response = await link({ alias: "Home photos", address: immich.address, apiKey: immich.apiKey, kind: "sporadic" });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      id: expect.any(Number) as number,
      connector: "immich",
      alias: "Home photos",
      address: immich.address,
      kind: "sporadic",
    });
    expect(response.body).not.toContain(immich.apiKey);
  });

  it("keeps the links when the app starts again", async () => {
    const home = await linked();

    await app.close();
    app = await buildApp({ databaseUrl, immichAddress: SUGGESTED_ADDRESS });

    expect((await connectors()).links).toEqual([home]);
  });

  it("refuses an alias another link has, whatever its case", async () => {
    await linked({ alias: "Home photos" });

    const response = await link({ alias: "home PHOTOS", address: immich.address, apiKey: "other", kind: "continuous" });

    expect(response.statusCode).toBe(409);
    expect((await connectors()).links).toHaveLength(1);
  });

  it("links the same service twice, to different servers, with different kinds", async () => {
    const other = await startFakeImmich("another-synthetic-key");
    try {
      await linked({ alias: "Home photos", kind: "sporadic" });
      await linked({ alias: "Office photos", address: other.address, apiKey: other.apiKey, kind: "continuous" });

      expect((await connectors()).links).toMatchObject([
        { alias: "Home photos", address: immich.address, kind: "sporadic" },
        { alias: "Office photos", address: other.address, kind: "continuous" },
      ]);
    } finally {
      await other.close();
    }
  });

  it.each([
    ["an empty alias", { alias: "  " }],
    ["no alias", { alias: undefined }],
    ["an address that isn't a web address", { address: "immich.local" }],
    ["an address of another scheme", { address: "ftp://192.0.2.1" }],
    ["an empty key", { apiKey: "" }],
    ["an unknown kind", { kind: "frequent" }],
    ["an unknown connector", { connector: "home-assistant" }],
  ])("refuses %s", async (_case, values) => {
    const response = await link({
      alias: "Home photos",
      address: immich.address,
      apiKey: immich.apiKey,
      kind: "sporadic",
      ...values,
    });

    expect(response.statusCode).toBe(400);
    expect((await connectors()).links).toEqual([]);
  });

  it("trims the alias and the address", async () => {
    const home = await linked({ alias: "  Home photos ", address: ` ${immich.address}/ ` });

    expect(home).toMatchObject({ alias: "Home photos", address: immich.address });
  });

  it("makes no request to Immich", async () => {
    await linked();

    expect(immich.requests).toEqual([]);
  });
});

describe("testing a connection", () => {
  it("tells a reachable server that accepts the key and lets it read assets", async () => {
    expect(await testConnection({ address: immich.address, apiKey: immich.apiKey })).toEqual({ outcome: "authorized" });
  });

  it("tells a server that can't be reached", async () => {
    expect(await testConnection({ address: await unreachableAddress(), apiKey: immich.apiKey })).toEqual({
      outcome: "unreachable",
    });
  });

  it("tells a server that answers, but isn't Immich, as unreachable", async () => {
    const notImmich = `${immich.address}/somewhere-else`;

    expect(await testConnection({ address: notImmich, apiKey: immich.apiKey })).toEqual({ outcome: "unreachable" });
  });

  it("tells a rejected key", async () => {
    expect(await testConnection({ address: immich.address, apiKey: "not-the-key" })).toEqual({ outcome: "rejected" });
  });

  it("tells a key without permission to read assets", async () => {
    immich.mode = "forbidding";

    expect(await testConnection({ address: immich.address, apiKey: immich.apiKey })).toEqual({ outcome: "forbidden" });
  });

  it("makes only read-only requests, and saves nothing", async () => {
    await testConnection({ address: immich.address, apiKey: immich.apiKey });

    expect(immich.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /api/server/ping",
      "POST /api/search/metadata",
    ]);
    expect(immich.requests.at(-1)?.apiKey).toBe(immich.apiKey);
    expect((await connectors()).links).toEqual([]);
  });

  it("uses a saved link's key when it is given none", async () => {
    const home = await linked();

    expect(await testConnection({ id: home.id, address: immich.address })).toEqual({ outcome: "authorized" });
    expect(immich.requests.at(-1)?.apiKey).toBe(immich.apiKey);
  });

  it("refuses to test with no key and no link to take it from", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/links/test",
      payload: { connector: "immich", address: immich.address },
    });

    expect(response.statusCode).toBe(400);
  });
});

describe("editing a link", () => {
  it("changes its alias and address, keeping its key when given none", async () => {
    const other = await startFakeImmich(immich.apiKey);
    try {
      const home = await linked({ alias: "Home photos" });

      const response = await edit(home.id, { alias: "Family photos", address: other.address });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ...home, alias: "Family photos", address: other.address });
      expect((await connectors()).links).toEqual([{ ...home, alias: "Family photos", address: other.address }]);
      expect(await testConnection({ id: home.id, address: other.address })).toEqual({ outcome: "authorized" });
    } finally {
      await other.close();
    }
  });

  it("replaces its key", async () => {
    const home = await linked({ apiKey: "an-old-key" });

    await edit(home.id, { alias: home.alias, address: home.address, apiKey: immich.apiKey });

    expect(await testConnection({ id: home.id, address: home.address })).toEqual({ outcome: "authorized" });
  });

  it("changes its kind", async () => {
    const home = await linked({ kind: "sporadic" });

    const response = await edit(home.id, { alias: home.alias, address: home.address, kind: "continuous" });

    expect(response.json()).toEqual({ ...home, kind: "continuous" });
    expect((await connectors()).links).toEqual([{ ...home, kind: "continuous" }]);
  });

  it("keeps its kind when given none", async () => {
    const home = await linked({ kind: "sporadic" });

    await edit(home.id, { alias: "Family photos", address: home.address });

    expect((await connectors()).links).toMatchObject([{ alias: "Family photos", kind: "sporadic" }]);
  });

  it("refuses an unknown kind", async () => {
    const home = await linked({ kind: "sporadic" });

    const response = await edit(home.id, { alias: home.alias, address: home.address, kind: "frequent" });

    expect(response.statusCode).toBe(400);
    expect((await connectors()).links).toMatchObject([{ kind: "sporadic" }]);
  });

  it("refuses an alias another link has", async () => {
    await linked({ alias: "Home photos" });
    const office = await linked({ alias: "Office photos" });

    const response = await edit(office.id, { alias: "Home Photos", address: office.address });

    expect(response.statusCode).toBe(409);
    expect((await connectors()).links.map((each) => each.alias)).toEqual(["Home photos", "Office photos"]);
  });

  it("lets a link keep its own alias in another case", async () => {
    const home = await linked({ alias: "Home photos" });

    const response = await edit(home.id, { alias: "HOME PHOTOS", address: home.address });

    expect(response.statusCode).toBe(200);
  });

  it("answers 404 for a link that doesn't exist, or was unlinked", async () => {
    const home = await linked();
    await unlink(home.id);

    expect((await edit(home.id, { alias: "Again", address: home.address })).statusCode).toBe(404);
    expect((await edit(home.id + 100, { alias: "Again", address: home.address })).statusCode).toBe(404);
  });
});

describe("unlinking", () => {
  it("removes the link from the Connectors", async () => {
    const home = await linked({ alias: "Home photos" });
    const office = await linked({ alias: "Office photos" });

    const response = await unlink(home.id);

    expect(response.statusCode).toBe(204);
    expect((await connectors()).links).toEqual([office]);
  });

  it("keeps its alias taken, so that its Imports stay told apart", async () => {
    const home = await linked({ alias: "Home photos" });
    await unlink(home.id);

    const response = await link({ alias: "Home photos", address: immich.address, apiKey: immich.apiKey, kind: "sporadic" });

    expect(response.statusCode).toBe(409);
    expect((await connectors()).links).toEqual([]);
  });

  it("answers 404 for a link that doesn't exist, or was already unlinked", async () => {
    const home = await linked();
    await unlink(home.id);

    expect((await unlink(home.id)).statusCode).toBe(404);
    expect((await unlink(home.id + 100)).statusCode).toBe(404);
  });

  it("can no longer test its connection with its key", async () => {
    const home = await linked();
    await unlink(home.id);

    const response = await app.inject({
      method: "POST",
      url: "/api/links/test",
      payload: { connector: "immich", id: home.id, address: home.address },
    });

    expect(response.statusCode).toBe(404);
  });
});
