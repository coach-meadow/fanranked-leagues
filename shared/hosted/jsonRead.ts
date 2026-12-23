/**
 * Typed reads of untyped JSON. hosted_leagues.settings is jsonb with no schema, so a rule module takes it as `unknown`
 * and reads the fields it needs through these, which behave exactly as the untyped expressions they replace.
 */

/** `v?.[a]?.[b]...`: the value at `path`, or undefined once a step is null or undefined. Never throws on a missing step. */
export function fieldAt(v: unknown, ...path: string[]): unknown {
  let x = v;
  for (const key of path) {
    if (x == null) return undefined;
    x = (x as Record<string, unknown>)[key];
  }
  return x;
}

/**
 * A JSON object: not null, not a primitive and not a list. A Date, a Map or a class instance passes too, as each of
 * the private copies this replaced let it (jsonb never holds one).
 */
export const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

/** `v ?? {}` typed for an object spread: `{ ...spreadOf(v) }` copies what `{ ...(v ?? {}) }` copies. */
export function spreadOf(v: unknown): Record<string, unknown> {
  return (v ?? {}) as Record<string, unknown>;
}

/** A real number: not missing, not text, not NaN or an infinity. */
export const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A number or numeric text as a number; null for a missing or empty value and for text that is not a number. */
export const numOrNull = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
