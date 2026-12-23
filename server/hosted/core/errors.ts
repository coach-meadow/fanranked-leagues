/**
 * The error hosted-league code throws for a refused action: a machine-readable code plus the
 * message shown to the member. A leaf module: it imports nothing from server/hosted, so any
 * module can depend on it without joining an import cycle.
 */
export class DraftEngineError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** The refusal a hosted-league module throws: `throw err("not_found", "league not found")`. */
export const err = (code: string, message: string) => new DraftEngineError(code, message);

/** What a caught value says: an Error's message, else the value itself, as a log line prints it. */
export const messageOf = (e: unknown): unknown => (e as { message?: unknown } | null | undefined)?.message ?? e;
