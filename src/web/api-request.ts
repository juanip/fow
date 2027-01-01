/** Why a request to the API failed: the server couldn't be reached, or it failed with an HTTP status. */
export type RequestFailure = { reason: "unreachable" } | { reason: "failed"; status: number };

/** A request to the API failed, as `failure` tells. */
export class RequestFailed extends Error {
  readonly failure: RequestFailure;
  /** `request` names it, for the developer. */
  constructor(failure: RequestFailure, request = "A request to the API") {
    super(failure.reason === "failed" ? `${request} failed: ${String(failure.status)}` : `${request}: the server can't be reached`);
    this.failure = failure;
  }
}

/** How a request to the API failed: as its RequestFailed tells, or, for anything else that went wrong, as the server not being reached. */
export function failureOf(error: unknown): RequestFailure {
  return error instanceof RequestFailed ? error.failure : { reason: "unreachable" };
}

/** An HTTP method the API answers to. */
export type Method = "GET" | "POST" | "PUT" | "DELETE";

/** What a request sends besides its method and path: a body, sent as JSON, and a signal to cancel it. */
export interface RequestOptions {
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * Asks the API with `method` at `path` (its query included): its answer read as JSON, or nothing for an answer without
 * content (a 204 or a 205). Fails with a RequestFailed: as the server not being reached if there is no connection, the
 * answer is cut short, or `signal` runs out of time; with the status of an answer that isn't a success. Cancelled by
 * `signal`, it rejects with the cancellation itself. A garbled answer rejects with the SyntaxError of reading it.
 */
export async function apiRequest<T>(method: Method, path: string, options: RequestOptions = {}): Promise<T> {
  const response = await answerTo(method, path, options);
  if (response.status === 204 || response.status === 205) return undefined as T;
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw stopped(method, path, options.signal);
  }
  return JSON.parse(text) as T;
}

/**
 * Asks the API as `apiRequest` does, giving the answer's body as it comes. Reading it is the caller's, and so is what a
 * body cut short means.
 */
export async function apiStream(method: Method, path: string, options: RequestOptions = {}): Promise<ReadableStream<Uint8Array>> {
  const response = await answerTo(method, path, options);
  if (!response.body) throw new RequestFailed({ reason: "failed", status: response.status }, `${method} ${path}`);
  return response.body;
}

/** The answer of the API to a request, once it starts, if it is a success. */
async function answerTo(method: Method, path: string, { body, signal }: RequestOptions): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      ...(signal && { signal }),
    });
  } catch {
    throw stopped(method, path, signal);
  }
  if (!response.ok) {
    // What the server said is for the developer; the answer is let go, so that its connection is too.
    void response.body?.cancel().catch(() => undefined);
    throw new RequestFailed({ reason: "failed", status: response.status }, `${method} ${path}`);
  }
  return response;
}

/**
 * Why a request stopped before its answer was read to its end: the cancellation itself if its caller cancelled it;
 * otherwise, having run out of time included, the server not being reached.
 */
function stopped(method: Method, path: string, signal: AbortSignal | undefined): unknown {
  if (signal?.aborted && !ranOutOfTime(signal.reason)) return signal.reason;
  return new RequestFailed({ reason: "unreachable" }, `${method} ${path}`);
}

/** Whether a signal's reason is its time running out, as `AbortSignal.timeout` tells it. */
const ranOutOfTime = (reason: unknown) => reason instanceof DOMException && reason.name === "TimeoutError";
