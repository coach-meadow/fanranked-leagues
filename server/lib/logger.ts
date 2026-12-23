/**
 * Structured server logging.
 *
 * pino, JSON lines to stdout in production (Railway keeps them searchable by
 * field), pretty-printed in development. Every line carries `service` and, when
 * available, `reqId` so a request can be traced through the log. Existing
 * `console.*` call sites (~3,400) keep working; migrate them to `logger`
 * opportunistically, do not mass-replace in one PR.
 *
 *   import { logger } from "../lib/logger";
 *   logger.info({ reqId, sourceId }, "scrape ok");
 *   logger.error({ err, reqId }, "scrape failed");   // `err` is serialized with stack
 */
import pino, { type Logger } from "pino";
import { env, isProduction } from "../config";

function build(): Logger {
  const level = env.LOG_LEVEL ?? "info";
  if (isProduction) {
    return pino({
      level,
      base: { service: "fanranked" },
      timestamp: pino.stdTimeFunctions.isoTime,
      // "level":"info" instead of pino's numeric 30: Railway's log viewer is
      // read by humans as often as by filters.
      formatters: { level: (label) => ({ level: label }) },
    });
  }
  // Under `node --test` (which sets NODE_TEST_CONTEXT in each test file's process): JSON on the main thread. The
  // pretty transport runs in a worker thread whose ref'd port can outlive the last test, so a loaded runner waited
  // on a finished file forever (server/mcp/mcp.test.ts, Oct 2026).
  if (process.env.NODE_TEST_CONTEXT) return pino({ level, base: undefined });
  // Dev: pretty transport if pino-pretty is installed (devDependency); fall
  // back to JSON so a missing devDep never breaks boot.
  try {
    return pino({
      level,
      base: undefined,
      transport: { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname" } },
    });
  } catch {
    return pino({ level, base: undefined });
  }
}

export const logger: Logger = build();

/** Child logger bound to a request id (or any other fixed fields). */
export function childLogger(bindings: Record<string, unknown>): Logger {
  return logger.child(bindings);
}

/**
 * Error sink hook point. Everything that used to be a bare console.error for an
 * unexpected failure funnels here: the global error handler, the client-errors
 * endpoint, unhandledRejection/uncaughtException. Today it logs;
 */
export function reportError(err: unknown, context: Record<string, unknown> = {}): void {
  logger.error({ err, ...context }, context.msg ? String(context.msg) : "unhandled error");
}
