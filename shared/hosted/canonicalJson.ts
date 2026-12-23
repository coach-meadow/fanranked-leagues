/**
 * JSON with every object's keys sorted, so two values compare equal whatever order their keys were written in. The
 * setup wizard's Standard checks and the Grand Prize's Standard check compare settings with it. Pure leaf module.
 */
export const canonicalJson = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
