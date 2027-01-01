import { describe, expect, test } from "vitest";
import { apiRequest, apiStream, failureOf, RequestFailed, type RequestFailure } from "../src/web/api-request.ts";
import { cutShort, hanging, json, serving } from "./support/fake-fetch.ts";

/** The failure a request rejected with, which must be a RequestFailed. */
async function failureFrom(request: Promise<unknown>): Promise<RequestFailure> {
  const error: unknown = await request.then(
    () => {
      throw new Error("The request didn't fail");
    },
    (reason: unknown) => reason,
  );
  if (!(error instanceof RequestFailed)) throw new Error(`Expected a RequestFailed, got ${String(error)}`);
  return error.failure;
}

describe("A request to the API", () => {
  test("gives its answer, read as JSON, asking with the method, the path and the body given", async () => {
    const seen = serving(() => json({ ignored: 3 }));

    const answer = await apiRequest<{ ignored: number }>("POST", "/api/ignored-points?lang=es", { body: { days: ["2024-05-02"] } });

    expect(answer).toEqual({ ignored: 3 });
    expect(seen).toEqual([
      { method: "POST", path: "/api/ignored-points?lang=es", contentType: "application/json", body: { days: ["2024-05-02"] } },
    ]);
  });

  test("sends no body when given none", async () => {
    const seen = serving(() => json({ days: [] }));

    await apiRequest("GET", "/api/period-days");

    expect(seen).toEqual([{ method: "GET", path: "/api/period-days", contentType: null, body: undefined }]);
  });

  test("gives nothing for an answer without content", async () => {
    serving(() => new Response(null, { status: 204 }));

    await expect(apiRequest("DELETE", "/api/links/7")).resolves.toBeUndefined();
  });

  test("takes an empty answer that should have content as a garbled one, not as one without content", async () => {
    serving(() => new Response("", { status: 200 }));

    await expect(apiRequest("GET", "/api/points-around")).rejects.toThrow(SyntaxError);
  });

  test("fails with the status of an answer that isn't a success", async () => {
    serving(() => json({ error: "Synthetic failure" }, 500));

    expect(await failureFrom(apiRequest("GET", "/api/period-days"))).toEqual({ reason: "failed", status: 500 });
  });

  test("tells a status the request gives a meaning to, like any other", async () => {
    serving(() => json({ error: "Taken" }, 409));

    expect(await failureFrom(apiRequest("POST", "/api/links", { body: {} }))).toEqual({ reason: "failed", status: 409 });
  });

  test("fails as the server not being reached when there is no connection", async () => {
    serving(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(await failureFrom(apiRequest("GET", "/api/period-days"))).toEqual({ reason: "unreachable" });
  });

  test("fails as the server not being reached when its answer is cut short", async () => {
    serving(() => cutShort());

    expect(await failureFrom(apiRequest("GET", "/api/period-days"))).toEqual({ reason: "unreachable" });
  });

  test("cancelled before it is sent, rejects with the cancellation itself", async () => {
    serving(() => json({ days: [] }));
    const controller = new AbortController();
    const cancellation = new DOMException("Not wanted any more", "AbortError");
    controller.abort(cancellation);

    await expect(apiRequest("GET", "/api/period-days", { signal: controller.signal })).rejects.toBe(cancellation);
  });

  test("cancelled before its answer starts, rejects with the cancellation itself", async () => {
    hanging();
    const controller = new AbortController();
    const asking = apiRequest("GET", "/api/period-days", { signal: controller.signal });
    const cancellation = new DOMException("Not wanted any more", "AbortError");

    controller.abort(cancellation);

    await expect(asking).rejects.toBe(cancellation);
  });

  test("cancelled after its answer starts, rejects with the cancellation itself", async () => {
    let started!: () => void;
    const answerStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    serving((_seen, signal) => {
      started();
      return cutShort(signal);
    });
    const controller = new AbortController();
    const asking = apiRequest("GET", "/api/period-days", { signal: controller.signal });
    await answerStarted;
    const cancellation = new DOMException("Not wanted any more", "AbortError");

    controller.abort(cancellation);

    await expect(asking).rejects.toBe(cancellation);
  });

  test("fails as the server not being reached when it runs out of time on its own", async () => {
    hanging();

    expect(await failureFrom(apiRequest("POST", "/api/live-exploration/points", { body: {}, signal: AbortSignal.timeout(5) }))).toEqual({
      reason: "unreachable",
    });
  });

  test("fails as the server not being reached when its answer runs out of time midway", async () => {
    serving((_seen, signal) => cutShort(signal));

    expect(await failureFrom(apiRequest("GET", "/api/period-days", { signal: AbortSignal.timeout(5) }))).toEqual({
      reason: "unreachable",
    });
  });
});

describe("A request to the API whose answer is read as it comes", () => {
  test("gives the answer's body, asking with the method and the path given", async () => {
    const seen = serving(() => new Response('{"read": 4}\n'));

    const body = await apiStream("POST", "/api/links/7/import");

    expect(await new Response(body).text()).toBe('{"read": 4}\n');
    expect(seen).toEqual([{ method: "POST", path: "/api/links/7/import", contentType: null, body: undefined }]);
  });

  test("fails with the status of an answer that isn't a success", async () => {
    serving(() => json({ error: "Synthetic failure" }, 502));

    expect(await failureFrom(apiStream("POST", "/api/links/7/import"))).toEqual({ reason: "failed", status: 502 });
  });

  test("fails as the server not being reached when there is no connection", async () => {
    serving(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(await failureFrom(apiStream("POST", "/api/links/7/import"))).toEqual({ reason: "unreachable" });
  });
});

describe("The failure of a request", () => {
  test("is the one it tells, or the server not being reached for anything else that went wrong", () => {
    expect(failureOf(new RequestFailed({ reason: "failed", status: 500 }))).toEqual({ reason: "failed", status: 500 });
    expect(failureOf(new RequestFailed({ reason: "unreachable" }))).toEqual({ reason: "unreachable" });
    expect(failureOf(new SyntaxError("Unexpected end of JSON input"))).toEqual({ reason: "unreachable" });
  });
});
