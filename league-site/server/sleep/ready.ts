/**
 * Holds writes while the site catches up, so a claim or a pick made in the first seconds after waking lands after
 * everything that was due before it. Reads are answered at once.
 */
import type { RequestHandler } from "express";

/** A host's proxy gives up on a request long before a long catch-up ends, so the wait has an end of its own. */
const WAIT_MS = 25_000;
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function holdWrites(ready: Promise<unknown>, waitMs = WAIT_MS): RequestHandler {
  let open = false;
  const opened = ready.then(() => { open = true; }, () => { open = true; });
  return async (req, res, next) => {
    if (open || !WRITES.has(req.method)) return next();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([opened, new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs); })]);
    clearTimeout(timer);
    if (open) return next();
    res.set("Retry-After", "15").status(503).json({ error: "The league is catching up after a rest. Try again in a moment." });
  };
}
