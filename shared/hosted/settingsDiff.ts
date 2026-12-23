/**
 * League settings page: the form fills once from the league it
 * loaded. When another panel saves the same section while the page is open,
 * writing the whole form back would put the stale values over that change.
 * Save sends only the keys the commissioner changed since the form loaded (or
 * since its last save); the server merges a section key by key, so every key
 * left out keeps what the league holds now.
 */

/** Order-independent JSON, so {a,b} and {b,a} compare equal. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

export const sameValue = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/**
 * The part of `next` that differs from `base`, section by section and key by
 * key. A changed key goes whole (a list or map inside a section replaces the
 * saved one). A section not in `base` goes whole; a section with no changed
 * key is left out. Keys only in `base` are left out too: the form never clears
 * a key by dropping it.
 *
 * `stored` is the league's settings as loaded. A key the league has never
 * stored goes out even unchanged, so the form's defaults are still written on
 * the first save as they were before.
 */
/**
 * Sections where dropping a key means "clear it". The League Calendar editor deletes a date the commissioner
 * blanks, and Reset to Defaults empties it; without this the server's key-by-key merge kept every old date.
 * A cleared key goes out as null and the server removes it (leagueSettings.ts).
 */
const CLEAR_ON_DROP = new Set(["calendar"]);

export function diffSettingsPatch(base: Record<string, any>, next: Record<string, any>, stored: Record<string, any> = base): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [section, value] of Object.entries(next)) {
    const before = base[section];
    const kept = stored?.[section];
    if (before === undefined || kept == null || !value || typeof value !== "object" || Array.isArray(value) || !before || typeof before !== "object" || Array.isArray(before)) {
      if (kept == null || !sameValue(before, value)) out[section] = value;
      continue;
    }
    const changed: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) if (!sameValue(before[k], v) || (v !== undefined && (typeof kept !== "object" || kept[k] === undefined))) changed[k] = v;
    if (CLEAR_ON_DROP.has(section)) for (const k of Object.keys(before)) if (before[k] != null && (value as any)[k] === undefined) changed[k] = null;
    if (Object.keys(changed).length) out[section] = changed;
  }
  return out;
}
