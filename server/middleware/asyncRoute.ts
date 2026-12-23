import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { ParamsFlatDictionary } from "express-serve-static-core";
import type { ParsedQs } from "qs";
import { ZodError, type ZodSchema } from "zod";

/**
 * Typed application error. Throw this from any handler/service to produce a
 * deterministic JSON response with the right status. `code` is a machine-
 * readable identifier the client can branch on without parsing the message.
 *
 *   throw new AppError(404, "Manual source not found", "SOURCE_NOT_FOUND");
 *
 * The global error handler (server/middleware/errorHandler.ts) renders it as
 * `{ error, message, code, details?, requestId }`; `details` is sent only when
 * `expose` is true. Any other thrown value (plain Error, unknown thrown object)
 * becomes a 500 with code INTERNAL and a generic message.
 */
export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;
  expose: boolean;

  constructor(status: number, message: string, code = "ERROR", details?: unknown) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
    // 4xx errors expose their message to the client; 5xx swallow it so we
    // never leak stack traces or internal sentinels by accident.
    this.expose = status >= 400 && status < 500;
  }
}

/** Shortcut: 404 with a stable code. */
export const notFound = (msg: string, code = "NOT_FOUND") => new AppError(404, msg, code);
/** Shortcut: 400 with a stable code. */
export const badRequest = (msg: string, code = "BAD_REQUEST", details?: unknown) =>
  new AppError(400, msg, code, details);
/** Shortcut: 401. */
export const unauthorized = (msg = "Authentication required", code = "UNAUTHORIZED") =>
  new AppError(401, msg, code);
/** Shortcut: 403. */
export const forbidden = (msg = "Forbidden", code = "FORBIDDEN") =>
  new AppError(403, msg, code);
/** Shortcut: 409. */
export const conflict = (msg: string, code = "CONFLICT", details?: unknown) =>
  new AppError(409, msg, code, details);

/**
 * Wrap an async route handler so any thrown error (sync or async) is forwarded
 * to Express's error middleware via next(err). Without this, an unhandled
 * rejection inside a handler hangs the request and bypasses the global error
 * logger — the connection sits open until the client times out and the
 * request id never makes it into the error log line.
 *
 * Usage:
 *   router.get("/foo", asyncRoute(async (req, res) => {
 *     const x = await doThing();
 *     if (!x) throw notFound("foo missing");
 *     res.json(x);
 *   }));
 */
/**
 * Default params type for handlers. Express 5's ParamsDictionary types every
 * value as `string | string[]`, which doesn't match runtime — route params are
 * always plain strings, arrays only show up in query strings. Using
 * ParamsFlatDictionary keeps `req.params.foo` typed as `string` so handlers
 * don't need to narrow on every access.
 */
type DefaultParams = ParamsFlatDictionary;

export function asyncRoute<
  P = DefaultParams,
  ResBody = unknown,
  ReqBody = unknown,
  ReqQuery = ParsedQs,
  Locals extends Record<string, unknown> = Record<string, unknown>,
>(
  handler: (
    req: Request<P, ResBody, ReqBody, ReqQuery, Locals>,
    res: Response<ResBody, Locals>,
    next: NextFunction,
  ) => Promise<unknown> | unknown,
): RequestHandler<P, ResBody, ReqBody, ReqQuery, Locals> {
  return (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result && typeof (result as Promise<unknown>).then === "function") {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Validate req.body against a Zod schema and return the parsed value, or throw
 * a 400 AppError carrying the formatted issues. Lets handlers stay flat:
 *
 *   const body = parseBody(req, mySchema);
 *
 * instead of the 3-line `safeParse` + `if (!parsed.success)` dance repeated
 * across hundreds of handlers.
 */
export function parseBody<T>(req: Request, schema: ZodSchema<T>): T {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    throw badRequest("Invalid request body", "VALIDATION_ERROR", formatZod(result.error));
  }
  return result.data;
}

/** Same as parseBody, for query string. */
export function parseQuery<T>(req: Request, schema: ZodSchema<T>): T {
  const result = schema.safeParse(req.query);
  if (!result.success) {
    throw badRequest("Invalid query parameters", "VALIDATION_ERROR", formatZod(result.error));
  }
  return result.data;
}

function formatZod(err: ZodError): Array<{ path: string; message: string }> {
  return err.issues.map((i) => ({
    path: i.path.join("."),
    message: i.message,
  }));
}
