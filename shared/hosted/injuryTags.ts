/**
 * Custom injury types and tags (Fantrax parity, Sep 26 2026). IL status comes from the MLB feed;
 * a commissioner can also mark a player with a league-defined status (Suspended, Paternity, Opt-Out)
 * and an optional end date. A type with ilEligible lets the player sit in an IR / IL spot whatever
 * the league's IL qualifying rule says. Stored in settings (no migration):
 *   settings.injuryTypes = [{ key, label, abbr?, ilEligible }]
 *   settings.injuryTags  = { [playerId]: { key, until?, note?, at?, by? } }
 * A tag past its until date reads as gone (read-time check); writes prune expired tags.
 */
import { fieldAt, spreadOf } from "./jsonRead";

export interface InjuryType { key: string; label: string; /** Badge text, up to 4 characters. */ abbr?: string; ilEligible: boolean }
export interface InjuryTag { key: string; until?: string | null; note?: string | null; at?: string; by?: string }
export interface ActiveInjuryTag { key: string; label: string; abbr: string; ilEligible: boolean; until: string | null; note: string | null }

/**
 * The MLB feed lists a healthy player's status as "Active": that is health, not an injury. True for no status as well.
 */
export function healthyMlbStatus(status: string | null | undefined): boolean {
  return !status || /^active$/i.test(String(status));
}

export const MAX_INJURY_TYPES = 12;
export const INJURY_LABEL_MAX = 24;
export const INJURY_NOTE_MAX = 140;

export const DEFAULT_INJURY_TYPES: InjuryType[] = [
  { key: "suspended", label: "Suspended", abbr: "SUSP", ilEligible: false },
  { key: "paternity", label: "Paternity", abbr: "PAT", ilEligible: true },
  { key: "bereavement", label: "Bereavement", abbr: "BRV", ilEligible: true },
  { key: "opt_out", label: "Opt-Out", abbr: "OPT", ilEligible: false },
];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[a-z0-9_]{1,24}$/;

/** A key from a label: "Opt-Out" -> "opt_out". */
export function injuryKeyFor(label: string): string {
  return String(label ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "custom";
}

/** Badge text: the type's own abbreviation, else the label's first four letters. */
export function injuryAbbr(t: { label: string; abbr?: string }): string {
  const a = String(t.abbr ?? "").trim().toUpperCase().slice(0, 4);
  return a || String(t.label ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 4) || "INJ";
}

/** Why an injuryTypes payload is wrong, or null. */
export function validateInjuryTypes(v: unknown): string | null {
  if (!Array.isArray(v)) return "Injury types must be a list";
  if (v.length > MAX_INJURY_TYPES) return `A league can define up to ${MAX_INJURY_TYPES} injury types`;
  const seen = new Set<string>();
  for (const item of v as unknown[]) {
    if (!item || typeof item !== "object") return "Each injury type must be an object";
    const t = item as Record<string, unknown>;
    const label = String(t.label ?? "").trim();
    if (!label) return "Each injury type needs a label";
    if (label.length > INJURY_LABEL_MAX) return `Injury type labels run up to ${INJURY_LABEL_MAX} characters`;
    const key = t.key != null && String(t.key).trim() ? String(t.key).trim() : injuryKeyFor(label);
    if (!KEY.test(key)) return `Injury type key ${key} must be lowercase letters, digits or underscores`;
    if (seen.has(key)) return `Injury type ${label} is listed twice`;
    seen.add(key);
    if (t.abbr != null && String(t.abbr).trim().length > 4) return "Badge text runs up to 4 characters";
    if (t.ilEligible != null && typeof t.ilEligible !== "boolean") return "ilEligible must be true or false";
  }
  return null;
}

/** Clean injury types; bad entries are dropped. */
export function normalizeInjuryTypes(v: unknown): InjuryType[] {
  if (!Array.isArray(v)) return [];
  const out: InjuryType[] = [];
  const seen = new Set<string>();
  for (const item of v as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const label = String(t.label ?? "").trim().slice(0, INJURY_LABEL_MAX);
    if (!label) continue;
    const key = t.key != null && KEY.test(String(t.key).trim()) ? String(t.key).trim() : injuryKeyFor(label);
    if (seen.has(key)) continue;
    seen.add(key);
    const abbr = String(t.abbr ?? "").trim().toUpperCase().slice(0, 4);
    out.push({ key, label, ...(abbr ? { abbr } : {}), ilEligible: t.ilEligible === true });
    if (out.length >= MAX_INJURY_TYPES) break;
  }
  return out;
}

/** The league's injury types: its own list once saved (an empty list means none), else the defaults. */
export function injuryTypesOf(settings: unknown): InjuryType[] {
  const types = fieldAt(settings, "injuryTypes");
  return Array.isArray(types) ? normalizeInjuryTypes(types) : DEFAULT_INJURY_TYPES;
}

/** A tag still in force on `today`: its type still exists and its until date (inclusive) has not passed. */
export function isTagLive(tag: InjuryTag | null | undefined, today: string): boolean {
  if (!tag || !tag.key) return false;
  return !(tag.until && ISO.test(String(tag.until)) && String(tag.until) < today);
}

/** The player's custom injury status today, or null. */
export function activeInjuryTag(settings: unknown, playerId: string, today: string, types: InjuryType[] = injuryTypesOf(settings)): ActiveInjuryTag | null {
  const tag = fieldAt(settings, "injuryTags", playerId) as InjuryTag | undefined;
  if (!isTagLive(tag, today)) return null;
  const type = types.find((t) => t.key === tag!.key);
  if (!type) return null;
  return { key: type.key, label: type.label, abbr: injuryAbbr(type), ilEligible: type.ilEligible, until: tag!.until ?? null, note: tag!.note ?? null };
}

/** Every live tag in the league, keyed by player. */
export function activeInjuryTags(settings: unknown, today: string): Map<string, ActiveInjuryTag> {
  const out = new Map<string, ActiveInjuryTag>();
  const types = injuryTypesOf(settings);
  for (const pid of Object.keys(spreadOf(fieldAt(settings, "injuryTags")))) {
    const t = activeInjuryTag(settings, pid, today, types);
    if (t) out.set(pid, t);
  }
  return out;
}

/** Tags with the expired ones and the ones whose type is gone removed. */
export function pruneInjuryTags(tags: Record<string, InjuryTag> | null | undefined, types: InjuryType[], today: string): Record<string, InjuryTag> {
  const keys = new Set(types.map((t) => t.key));
  const out: Record<string, InjuryTag> = {};
  for (const [pid, tag] of Object.entries(tags ?? {})) if (isTagLive(tag, today) && keys.has(tag.key)) out[pid] = tag;
  return out;
}

/** Why a tag request is wrong, or null. `key` null clears the tag. */
export function validateInjuryTag(body: { key?: unknown; until?: unknown; note?: unknown }, types: InjuryType[], today: string): string | null {
  if (body.key == null || body.key === "") return null;
  if (!types.some((t) => t.key === String(body.key))) return "That injury type is not one of the league's";
  if (body.until != null && body.until !== "") {
    if (!ISO.test(String(body.until))) return "The end date must be a date (YYYY-MM-DD)";
    if (String(body.until) < today) return "The end date is already past";
  }
  if (body.note != null && String(body.note).length > INJURY_NOTE_MAX) return `The note runs up to ${INJURY_NOTE_MAX} characters`;
  return null;
}
