import type { ErrorRequestHandler, RequestHandler } from "express";
import { reportError } from "../lib/logger";
import { AppError } from "./asyncRoute";

/**
 * Wire shape of every error response the server emits from the global handler
 * and the /api 404. `error` is the canonical field (the in-handler convention,
 * `res.status(n).json({ error })`, is used ~800x across the routers); `message`
 * mirrors it so anything still reading the old `{ message }` body keeps working.
 * `code` and `details` come from AppError (see asyncRoute.ts) and are omitted
 * when there is nothing to say. `requestId` matches the X-Request-Id header.
 */
export interface ErrorBody {
  error: string;
  message: string;
  code?: string;
  details?: unknown;
  requestId: string;
}

const GENERIC_5XX = "Internal server error";

function requestIdOf(req: { id?: string }): string {
  return req.id ?? "-";
}

/**
 * Global Express error handler. Registered LAST in server/index.ts so it covers
 * the API routers, the SSR/crawler handlers, and the static/Vite fallbacks;
 * Express 5 forwards rejected promises from async handlers here automatically.
 *
 * Message policy: `err.expose` decides whether `err.message` is safe to send.
 * AppError sets it (true for 4xx, false for 5xx); http-errors / body-parser
 * errors set it too. Anything without the flag exposes only when the status is
 * < 500. Non-exposed errors get a generic message on the wire and keep the real
 * message + stack in the server log under the request id.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  const e = (err ?? {}) as {
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    stack?: unknown;
    expose?: unknown;
  };
  const rawStatus = Number(e.status ?? e.statusCode);
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const reqId = requestIdOf(req);
  const isAppError = err instanceof AppError;
  const expose = typeof e.expose === "boolean" ? e.expose : status < 500;
  const realMessage = typeof e.message === "string" && e.message.length > 0 ? e.message : null;
  const message = expose && realMessage ? realMessage : status >= 500 ? GENERIC_5XX : "Request failed";

  // Structured error log so a single request id connects: request log line,
  // error log line, and the X-Request-Id the user can copy from the browser
  // network tab or the error response body. Full message + stack stay here
  // even when the wire message is generic.
  reportError(err, {
    msg: "request error",
    reqId,
    method: req.method,
    path: req.path,
    status,
    code: isAppError ? err.code : undefined,
    message: realMessage ?? String(err),
  });

  if (res.headersSent) {
    return next(err);
  }

  const body: ErrorBody = { error: message, message, requestId: reqId };
  if (isAppError) {
    body.code = err.code;
    if (expose && err.details !== undefined) body.details = err.details;
  } else if (status >= 500) {
    body.code = "INTERNAL";
  }

  return res.status(status).json(body);
};

/**
 * JSON 404 for unmatched /api/* paths. Mounted after every API router and
 * before the static/Vite catch-all so an unknown API path no longer falls
 * through to the SPA's index.html with a 200.
 */
export const apiNotFound: RequestHandler = (req, res) => {
  const body: ErrorBody = {
    error: "Not found",
    message: "Not found",
    code: "NOT_FOUND",
    requestId: requestIdOf(req),
  };
  res.status(404).set("Cache-Control", "no-store").json(body);
};
