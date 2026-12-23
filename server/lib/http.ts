/**
 * The one way server code makes an outbound HTTP request.
 *
 * Why: the whole site (web, API, schedulers, scrapers) runs in one Node
 * process, and Node's global fetch has no total deadline by default (its
 * socket timeouts are 300 s). One stalled provider used to pin sockets, memory
 * and a job slot for five minutes per call. Every call now gets a deadline.
 *
 * Deliberately boring: no retries, no logging, no body parsing. The return
 * value is the normal Response, so callers keep their own status checks,
 * parsing and retry logic unchanged. ESLint (no-restricted-globals in
 * eslint.config.js) makes a bare global `fetch` an error everywhere in
 * server/ except this file, tests and server/scripts.
 */

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

export type FetchWithTimeoutInit = RequestInit & {
  /** Total deadline for the request (headers AND body), in ms. Default 15 s. */
  timeoutMs?: number;
};

/**
 * `fetch` with a deadline. The timeout signal is combined with any
 * caller-supplied `init.signal` (either one aborting aborts the request).
 * On timeout the promise rejects with a DOMException named "TimeoutError",
 * exactly what `AbortSignal.timeout` produces, so existing catch blocks that
 * treat any thrown error as a failed call keep working.
 *
 * The deadline also covers reading the body (`res.json()`/`res.text()`), so
 * size `timeoutMs` for the whole download on big payloads.
 */
export function fetchWithTimeout(input: string | URL | Request, init: FetchWithTimeoutInit = {}): Promise<Response> {
  const { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, ...rest } = init;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = rest.signal ? AbortSignal.any([rest.signal, deadline]) : deadline;
  return fetch(input, { ...rest, signal });
}
