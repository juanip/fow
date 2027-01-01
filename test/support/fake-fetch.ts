import { onTestFinished } from "vitest";

/** What the server would see of a request: its method, its address, the type of its body and its body, read as JSON. */
export interface Seen {
  method: string;
  path: string;
  contentType: string | null;
  body: unknown;
}

/**
 * The browser's `fetch`, replaced by one that answers as `respond` says, once the request is seen. Like the browser's, it
 * rejects with the signal's reason when the request is cancelled before its answer starts. Unlike the browser's, the
 * body of an answer given is not broken off by a cancellation, unless the answer itself does so, as `cutShort` does.
 * The browser's is back once the test ends. What was asked is given, in order.
 */
export function serving(respond: (seen: Seen, signal: AbortSignal | undefined) => Response | Promise<Response>): Seen[] {
  const seen: Seen[] = [];
  const browsers = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = browsers;
  });
  globalThis.fetch = (async (path: string, init: RequestInit = {}) => {
    const { signal } = init;
    if (signal?.aborted) throw signal.reason;
    const headers = new Headers(init.headers);
    const request: Seen = {
      method: init.method ?? "GET",
      path,
      contentType: headers.get("content-type"),
      body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
    };
    seen.push(request);
    const answer = Promise.resolve(respond(request, signal ?? undefined));
    if (!signal) return answer;
    return Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
      }),
    ]);
  }) as typeof fetch;
  return seen;
}

/** A `fetch` that never answers, unless cancelled. */
export const hanging = () => serving(() => new Promise<never>(() => undefined));

/** An answer whose body starts, then breaks off: with the signal's reason once cancelled, or as a dropped connection. */
export function cutShort(signal?: AbortSignal): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"days": ['));
      if (signal) {
        signal.addEventListener("abort", () => {
          controller.error(signal.reason);
        });
      } else {
        controller.error(new TypeError("terminated"));
      }
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
}

/** An answer of `body` as JSON, with `status`. */
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * The browser's `AbortSignal.timeout`, replaced by one whose signals run out of time only when the test says: calling
 * what it gives aborts each signal given so far, as the browser's does once its time is up. The browser's is back once
 * the test ends.
 */
export function timingOut(): () => void {
  const clocks: AbortController[] = [];
  const browsers = AbortSignal.timeout.bind(AbortSignal);
  onTestFinished(() => {
    AbortSignal.timeout = browsers;
  });
  AbortSignal.timeout = () => {
    const clock = new AbortController();
    clocks.push(clock);
    return clock.signal;
  };
  return () => {
    for (const clock of clocks.splice(0)) clock.abort(new DOMException("The operation timed out.", "TimeoutError"));
  };
}
