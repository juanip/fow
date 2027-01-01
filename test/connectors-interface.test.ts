import { afterEach, describe, expect, test, vi } from "vitest";
import {
  linkFailureFor,
  linkFailureOf,
  sendConnectorRequest,
  saveLinkRequest,
  turnLiveExplorationRequest,
  testConnectionRequest,
  unlinkRequest,
  type ConnectionOutcome,
  type Link,
  type LinkFailure,
} from "../src/web/connectors.ts";
import { textsFor } from "../src/web/i18n/texts.ts";
import { cartographer } from "../src/web/skins/cartographer.ts";
import { json, serving } from "./support/fake-fetch.ts";

const spanish = textsFor("es", {});
const english = textsFor("en", {});

const home: Link = { id: 7, connector: "immich", alias: "Home photos", address: "http://192.0.2.10:2283", kind: "sporadic" };

const typed = { alias: "Family photos", address: "http://192.0.2.20:2283", apiKey: "", kind: "continuous" as const };

describe("saving the link form", () => {
  test("links Immich anew with every value typed", () => {
    expect(saveLinkRequest({ ...typed, apiKey: "synthetic-key" }, null)).toEqual({
      method: "POST",
      url: "/api/links",
      body: { connector: "immich", ...typed, apiKey: "synthetic-key" },
    });
  });

  test("edits a link's alias, address and kind, keeping its key when none is typed", () => {
    expect(saveLinkRequest(typed, home)).toEqual({
      method: "PUT",
      url: "/api/links/7",
      body: { alias: "Family photos", address: "http://192.0.2.20:2283", kind: "continuous" },
    });
  });

  test("leaves a link's kind out when it is the one it has, so that saving doesn't wait to redraw the map", () => {
    expect(saveLinkRequest({ ...typed, kind: "sporadic" }, home).body).toEqual({
      alias: "Family photos",
      address: "http://192.0.2.20:2283",
    });
  });

  test("replaces a link's key when one is typed", () => {
    expect(saveLinkRequest({ ...typed, apiKey: "new-key", kind: "sporadic" }, home).body).toEqual({
      alias: "Family photos",
      address: "http://192.0.2.20:2283",
      apiKey: "new-key",
    });
  });
});

describe("testing the link form's connection", () => {
  test("tests the values typed, saved or not", () => {
    expect(testConnectionRequest({ ...typed, apiKey: "synthetic-key" }, null)).toEqual({
      method: "POST",
      url: "/api/links/test",
      body: { connector: "immich", address: "http://192.0.2.20:2283", apiKey: "synthetic-key" },
    });
  });

  test("tests a typed key over the saved one", () => {
    expect(testConnectionRequest({ ...typed, apiKey: "new-key" }, home).body).toEqual({
      connector: "immich",
      address: "http://192.0.2.20:2283",
      apiKey: "new-key",
    });
  });

  test("tests the saved key, at the address typed, when editing with none typed", () => {
    expect(testConnectionRequest(typed, home).body).toEqual({
      connector: "immich",
      address: "http://192.0.2.20:2283",
      id: 7,
    });
  });
});

test("unlinking asks the server to unlink that link", () => {
  expect(unlinkRequest(home)).toEqual({ method: "DELETE", url: "/api/links/7" });
});

test("turning Live Exploration off or on asks the server to, for every device", () => {
  expect(turnLiveExplorationRequest(false)).toEqual({ method: "PUT", url: "/api/live-exploration", body: { on: false } });
  expect(turnLiveExplorationRequest(true).body).toEqual({ on: true });
});

test("a refused request tells a taken alias and refused values apart from other failures", () => {
  expect(linkFailureFor(409)).toEqual({ reason: "aliasTaken" });
  expect(linkFailureFor(400)).toEqual({ reason: "invalid" });
  expect(linkFailureFor(500)).toEqual({ reason: "failed", status: 500 });
});

describe("a request about the Connectors, as the server answers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Why saving the form as a new link failed, with the server answering `status`, or with no connection. */
  async function failureAnswered(status: number | null) {
    serving(() => (status === null ? Promise.reject(new TypeError("Failed to fetch")) : json({ error: "Synthetic" }, status)));
    return linkFailureOf(await sendConnectorRequest(saveLinkRequest(typed, null)).catch((error: unknown) => error));
  }

  test("sends the request's method, address and body, and gives its answer", async () => {
    const seen = serving(() => json(home, 201));

    expect(await sendConnectorRequest(saveLinkRequest(typed, null))).toEqual(home);
    expect(seen.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      { method: "POST", path: "/api/links", body: { connector: "immich", ...typed } },
    ]);
  });

  test("gives nothing once a link is unlinked", async () => {
    const seen = serving(() => new Response(null, { status: 204 }));

    await expect(sendConnectorRequest(unlinkRequest(home))).resolves.toBeUndefined();
    expect(seen.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      { method: "DELETE", path: "/api/links/7", body: undefined },
    ]);
  });

  test("tells a 409 as another link having the alias, and a 400 as the values refused", async () => {
    expect(await failureAnswered(409)).toEqual({ reason: "aliasTaken" });
    expect(await failureAnswered(400)).toEqual({ reason: "invalid" });
  });

  test("tells any other status as the server failing with it, and no connection as the server not being reached", async () => {
    expect(await failureAnswered(502)).toEqual({ reason: "failed", status: 502 });
    expect(await failureAnswered(null)).toEqual({ reason: "unreachable" });
  });
});

describe("the Connectors section's texts", () => {
  test("describe a link by its service and kind", () => {
    expect(spanish.linkDetails(home)).toBe("Immich · esporádica");
    expect(english.linkDetails({ ...home, kind: "continuous" })).toBe("Immich · continuous");
  });

  test("tell every outcome of a connection test apart, in each language", () => {
    const outcomes: ConnectionOutcome[] = [
      { outcome: "authorized" },
      { outcome: "unreachable" },
      { outcome: "rejected" },
      { outcome: "forbidden" },
      { outcome: "failed", status: 502 },
    ];
    for (const texts of [spanish, english]) {
      const told = outcomes.map((outcome) => texts.connectionOutcome(outcome));
      expect(new Set(told).size).toBe(outcomes.length);
    }
    expect(spanish.connectionOutcome({ outcome: "failed", status: 502 })).toContain("502");
    expect(english.connectionOutcome({ outcome: "rejected" })).toBe("Immich rejected the key.");
  });

  test("tell every failure apart, in each language", () => {
    const failures: LinkFailure[] = [
      { reason: "unreachable" },
      { reason: "aliasTaken" },
      { reason: "invalid" },
      { reason: "failed", status: 500 },
    ];
    for (const texts of [spanish, english]) {
      expect(new Set(failures.map((failure) => texts.linkFailure(failure))).size).toBe(failures.length);
    }
  });

  test("name every field and kind in each language", () => {
    for (const texts of [spanish, english]) {
      for (const name of [...Object.values(texts.linkFields), ...Object.values(texts.sourceKinds)]) {
        expect(name).not.toBe("");
      }
    }
    expect(Object.keys(spanish.linkFields)).toEqual(Object.keys(english.linkFields));
    expect(spanish.sourceKinds).toEqual({ continuous: "Continua", sporadic: "Esporádica" });
    expect(english.sourceKinds).toEqual({ continuous: "Continuous", sporadic: "Sporadic" });
  });
});

describe("Live Exploration's row", () => {
  const now = new Date("2026-03-05T14:30:00Z");
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  test("is called by its domain term in each language, unless the Skin gives it a Thematic Name", () => {
    expect(spanish.liveExploration).toBe("Exploración en vivo");
    expect(english.liveExploration).toBe("Live exploration");
    expect(textsFor("es-AR", { es: { liveExploration: "Relevamiento" } }).liveExploration).toBe("Relevamiento");
    expect(textsFor("es-AR", cartographer.thematicNames).liveExploration).toBe("Exploración en vivo");
  });

  test("tells how many Points it recorded, and when the last one was", () => {
    expect(spanish.liveExplorationRecorded({ points: 12_345, lastPointAt: minutesAgo(5) }, now)).toBe(
      "12.345 puntos · el último, hace 5 minutos",
    );
    expect(english.liveExplorationRecorded({ points: 12_345, lastPointAt: minutesAgo(5) }, now)).toBe(
      "12,345 points · the last, 5 minutes ago",
    );
  });

  test("tells a single Point in the singular", () => {
    expect(spanish.liveExplorationRecorded({ points: 1, lastPointAt: minutesAgo(3 * 24 * 60) }, now)).toBe(
      "1 punto, hace 3 días",
    );
    expect(english.liveExplorationRecorded({ points: 1, lastPointAt: minutesAgo(3 * 24 * 60) }, now)).toBe(
      "1 point, 3 days ago",
    );
  });

  test("tells when it has recorded nothing yet", () => {
    expect(spanish.liveExplorationRecorded({ points: 0, lastPointAt: null }, now)).toBe("Ningún punto todavía");
    expect(english.liveExplorationRecorded({ points: 0, lastPointAt: null }, now)).toBe("No points yet");
  });

  test("tells, in each language, that it is always there, that turning it failed, and why a device can't record", () => {
    for (const texts of [spanish, english]) {
      const told = [
        texts.liveExplorationHint,
        texts.liveExplorationFailure(null),
        texts.liveExplorationFailure(500),
        texts.liveExplorationUnavailable,
      ];
      expect(new Set(told).size).toBe(told.length);
      expect(told).not.toContain("");
    }
    expect(english.liveExplorationUnavailable).toContain("HTTPS");
    expect(spanish.liveExplorationUnavailable).toContain("HTTPS");
  });
});
