import { siteName, onNameChange } from "../../league-site/identity";
/**
 * The Ask box's current values and drafted changes. Pure.
 *
 * League Settings sends the values its page shows (the form as last saved, with the defaults filled in), so an answer
 * can quote the league's own number and the answer card can show it ("Your League: 14").
 *
 * When a commissioner asks for a change ("make the bench 6"), a second call turns the request into setting paths and
 * new values. The answer's schema holds it to DRAFT_PATHS, and the server runs the result through the Commissioner
 * Assistant's preview (assistant.ts previewAssistantSettings: the before and after, validated). Nothing is written
 * until the commissioner presses Confirm, which sends the same draft to the assistant's apply route.
 */
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";
import { ASSISTANT_SECTIONS, ELIGIBILITY_FIELDS, LIST_OPTION_LABELS, OPTION_LABELS, PATH_HELP, PATH_LABELS, settingLabel, settingValue, type SettingChange } from "./assistantApply";
import { pointValuesBySide } from "./categoryOrder";
import { scoringContext } from "./scoringFormats";
import { allSettingsEntries } from "./settingsCatalog";
import { rankSettings } from "./settingsSearch";
import { SLOT_KEYS } from "./rosterSlots";
import { fieldAt, isObj } from "./jsonRead";

export type Flat = ReadonlyMap<string, unknown>;

/** The page's values, checked: a plain object of a sane size, or null (the server then reads what the league stores). */
export const VALUES_MAX_CHARS = 120_000;
export function checkedValues(v: unknown): Record<string, unknown> | null {
  if (!isObj(v)) return null;
  try { return JSON.stringify(v).length <= VALUES_MAX_CHARS ? v : null; } catch { return null; }
}

/** Leaf values by dotted path. Lists are leaves. */
export function flattenValues(v: unknown, prefix = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (isObj(v)) { for (const [k, x] of Object.entries(v)) flattenValues(x, prefix ? `${prefix}.${k}` : k, out); return out; }
  if (prefix) out.set(prefix, v);
  return out;
}

// ── Which stored paths a setting writes ─────────────────────────────────────

/** The roster spot each spot setting counts. The injured spots are stored as IR or IL (IR60 or IL60). */
const SLOT_HELP: Partial<Record<SettingsHelpKey, readonly string[]>> = {
  slotBench: ["BN"], slotIl: ["IR", "IL"], slotIl60: ["IR60", "IL60"], slotNa: ["NA"], slotTaxi: ["TAXI"], slotMinors: ["MiLB"],
};
const slotPath = (k: string) => `roster.slots.${k}`;
const ALL_SLOT_PATHS = [...SLOT_KEYS, "IL", "IL60"].map(slotPath);
/** Every roster spot path, with the injured spots under the key this league uses. */
function slotPaths(flat: Flat): string[] {
  const usesIl = flat.has(slotPath("IL")) || flat.has(slotPath("IL60"));
  return SLOT_KEYS.map((k) => (usesIl && k === "IR" ? "IL" : usesIl && k === "IR60" ? "IL60" : k)).map(slotPath);
}
/** Position eligibility's six numbers (PositionEligibilityEditor), last season and this season. */
const ELIGIBILITY_HELP: Partial<Record<SettingsHelpKey, readonly string[]>> = {
  eligHitterGames: ["rules.eligibility.hitterPrior", "rules.eligibility.hitterCurrent"],
  eligSpStarts: ["rules.eligibility.spPrior", "rules.eligibility.spCurrent"],
  eligRpAppearances: ["rules.eligibility.rpPrior", "rules.eligibility.rpCurrent"],
};
const HELP_PATHS = new Map<SettingsHelpKey, string[]>();
for (const [p, h] of Object.entries(PATH_HELP)) HELP_PATHS.set(h, [...(HELP_PATHS.get(h) ?? []), p]);
for (const [h, ps] of Object.entries(ELIGIBILITY_HELP) as [SettingsHelpKey, readonly string[]][]) HELP_PATHS.set(h, [...(HELP_PATHS.get(h) ?? []), ...ps]);

/** The paths a setting writes; where it has more than one, the ones this league holds (all of them when it holds none). */
export function pathsForHelp(help: SettingsHelpKey, flat: Flat): string[] {
  if (help === "rosterSlots") return slotPaths(flat);
  const slots = SLOT_HELP[help];
  const all = slots ? slots.map(slotPath) : HELP_PATHS.get(help) ?? [];
  const held = all.filter((p) => flat.has(p));
  return held.length ? held : slots ? [all[0]] : all;
}

// ── Current values for an answer ────────────────────────────────────────────

/**
 * The settings a question is most likely about, before the model answers: the setting each of the best local search
 * matches found, then the rest of the best match's section.
 */
export function likelyHelps(question: string, limit = 12): SettingsHelpKey[] {
  const entries = allSettingsEntries();
  const hits = rankSettings(entries, question, 6);
  const out = hits.flatMap((hit) => (hit.help ? [hit.help] : []));
  if (hits[0]) out.push(...(entries[hits[0].index].help ?? []));
  return [...new Set(out)].slice(0, limit);
}

const shown = (v: unknown) => v !== undefined && v !== null && v !== "";

/** The settings stored as a map, one key per stat or spot: where each map lives and where the page edits it. */
const MAP_SETTINGS: readonly { prefix: string; help: SettingsHelpKey; where: string }[] = [
  { prefix: "scoring.weights.", help: "pointsPerStat", where: "Settings > Scoring > Points per Stat" },
  { prefix: "rules.roster.minActive.", help: "minStarters", where: "Settings > Rosters > Rookies and Starters" },
  { prefix: "rules.gamesCapBySlot.", help: "gamesCapBySlot", where: "Settings > Scoring" },
];
/** A map setting's entries the league holds, by key, in stored order. */
function mapEntries(flat: Flat, prefix: string): [string, number][] {
  const out: [string, number][] = [];
  for (const [p, v] of flat) if (p.startsWith(prefix) && typeof v === "number" && v !== 0) out.push([p.slice(prefix.length), v]);
  return out;
}
/** A map setting's value in words: the point values by side, or each spot with its number. Null when the league holds none. */
function mapValue(flat: Flat, help: SettingsHelpKey): string | null | undefined {
  const map = MAP_SETTINGS.find((m) => m.help === help);
  if (!map) return undefined;
  const entries = mapEntries(flat, map.prefix);
  if (!entries.length) return null;
  if (help !== "pointsPerStat") return entries.map(([k, n]) => `${k} ${n}`).join(", ");
  const customCats = flat.get("scoring.customCats");
  const { hitting, pitching } = pointValuesBySide(Object.fromEntries(entries), scoringContext({ weights: Object.fromEntries(entries), ...(Array.isArray(customCats) ? { customCats } : {}) }));
  return [hitting && `Hitting: ${hitting}`, pitching && `Pitching: ${pitching}`].filter(Boolean).join(". ");
}

/**
 * Why the assistant's apply refuses changes it may not write: a value inside a map setting names the page
 * that edits it; anything else is a key no settings field writes. It said "No league setting by that name is read" of a
 * league's own point values.
 */
export function unwritableReason(changes: readonly Pick<SettingChange, "path" | "label">[]): string {
  const labels = changes.map((c) => c.label).join(", ");
  const wheres = [...new Set(changes.map((c) => MAP_SETTINGS.find((m) => c.path.startsWith(m.prefix))?.where ?? null))];
  if (wheres.length === 1 && wheres[0]) return `The assistant cannot change ${labels} yet. Change ${changes.length === 1 ? "it" : "them"} under ${wheres[0]}.`;
  if (wheres.every((w) => w)) return `The assistant cannot change ${labels} yet. Change them on the League Settings page.`;
  return `The assistant cannot change ${labels}. No league setting by that name is read. Change it on the League Settings page.`;
}

/** One setting's value as League Settings shows it, or null when the league holds none (or it is more than one value). */
export function helpValue(flat: Flat, help: SettingsHelpKey): string | null {
  if (help === "rosterSlots") {
    const parts = slotPaths(flat).filter((p) => typeof flat.get(p) === "number" && (flat.get(p) as number) > 0).map((p) => `${p.slice("roster.slots.".length)} ${flat.get(p)}`);
    return parts.length ? parts.join(", ") : null;
  }
  // Points per Stat and Minimum Starters are maps: every value the league holds, in words.
  const mapped = mapValue(flat, help);
  if (mapped !== undefined) return mapped;
  const held = pathsForHelp(help, flat).filter((p) => shown(flat.get(p)));
  // Position eligibility has a number for each season: "20 last season, 10 this season".
  if (held.length > 1 && held.every((p) => ELIGIBILITY_FIELDS[p.split(".").pop() ?? ""])) return held.map((p) => `${settingValue(p, flat.get(p))} ${ELIGIBILITY_FIELDS[p.split(".").pop()!][1].toLowerCase()}`).join(", ");
  if (held.length !== 1) return null;
  const v = settingValue(held[0], flat.get(held[0]));
  return v.length > 140 ? null : v;
}

/** "Reversal Window (Days) = 14" for each of the settings the league holds a value for. */
export function valueLines(flat: Flat, helps: readonly SettingsHelpKey[]): string[] {
  const out: string[] = [];
  for (const h of new Set(helps)) {
    const v = helpValue(flat, h);
    if (v != null) out.push(`${SETTINGS_HELP[h].label} = ${v}`);
  }
  return out;
}

/** The values the answer card shows, by setting. */
export function answerValues(flat: Flat, helps: readonly SettingsHelpKey[]): Partial<Record<SettingsHelpKey, string>> {
  const out: Partial<Record<SettingsHelpKey, string>> = {};
  for (const h of helps) { const v = helpValue(flat, h); if (v != null) out[h] = v; }
  return out;
}

// ── Drafting a change ───────────────────────────────────────────────────────

/** Settings whose value is a table or a map: changed on the page, never drafted. */
const NOT_DRAFTED = new Set([
  "dues.payouts", "dues.perTeam", "divisions.assignments", "keepers.escalator.tiers", "keepers.salarySource.roundTable",
  "cap.cutPenaltyTiers", "playoffs.roundWeeks", "rules.gamesCapBySlot", "rules.lineups.lockByDay",
  // A map of spots: drafted as one value it read as "not set" and a change removed every minimum.
  "rules.roster.minActive",
]);
const SECTIONS = new Set<string>(ASSISTANT_SECTIONS);

/** Every path a draft may write: the paths League Settings' fields write, in the sections the assistant's apply takes. */
export const DRAFT_PATHS: readonly string[] = [...new Set([
  ...Object.keys(PATH_HELP), ...Object.keys(PATH_LABELS), ...ALL_SLOT_PATHS, ...Object.values(ELIGIBILITY_HELP).flat() as string[],
])].filter((p) => SECTIONS.has(p.split(".")[0]) && !NOT_DRAFTED.has(p)).sort();
const DRAFT_SET = new Set(DRAFT_PATHS);

/**
 * Whether an assistant save may write this settings path: a path League Settings' fields write.
 * A key no field writes is one no engine reads, so the save refuses it rather than storing a setting that does nothing.
 */
export const assistantMayWrite = (path: string): boolean => DRAFT_SET.has(path) || NOT_DRAFTED.has(path);

export const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["changes", "cannot"],
  properties: {
    changes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "value"],
        properties: {
          path: { type: "string", enum: DRAFT_PATHS },
          value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "array", items: { type: "string" } }] },
        },
      },
    },
    cannot: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
};

let DRAFT_RULES = `You turn a fantasy baseball commissioner's request into setting changes for their league on ${siteName()}. You get the league's settings the request may touch, one per line as: path | label | current value as JSON | choices. Then the request.

Rules:
- Change only what the request asks for. Give each change as a path from the list and its new value.
- Keep the current value's type: a number stays a number, on or off is true or false, a list is a list.
- For a setting with choices, the value is one of the choice keys (the part before =), never the label.
- A list setting takes its whole new list: to add or remove one item, give the current list with that one change.
- Roster spots are counts of players: "add a bench spot" is the current count plus one, and 0 removes the spot.
- A relative change ("one more", "double it", "cut it in half") starts from the current value.
- If the listed settings cannot do what was asked, or the request is not a change, leave "changes" empty and put one short plain sentence in "cannot" saying what ${siteName()} cannot change this way. Do not suggest other settings. Otherwise "cannot" is null.
- Never name a page or tell the person where to go. No em dashes.`; onNameChange(() => { DRAFT_RULES = `You turn a fantasy baseball commissioner's request into setting changes for their league on ${siteName()}. You get the league's settings the request may touch, one per line as: path | label | current value as JSON | choices. Then the request.

Rules:
- Change only what the request asks for. Give each change as a path from the list and its new value.
- Keep the current value's type: a number stays a number, on or off is true or false, a list is a list.
- For a setting with choices, the value is one of the choice keys (the part before =), never the label.
- A list setting takes its whole new list: to add or remove one item, give the current list with that one change.
- Roster spots are counts of players: "add a bench spot" is the current count plus one, and 0 removes the spot.
- A relative change ("one more", "double it", "cut it in half") starts from the current value.
- If the listed settings cannot do what was asked, or the request is not a change, leave "changes" empty and put one short plain sentence in "cannot" saying what ${siteName()} cannot change this way. Do not suggest other settings. Otherwise "cannot" is null.
- Never name a page or tell the person where to go. No em dashes.`; });

export function draftSystem(): string {
  return DRAFT_RULES;
}

/** Words that ask about the per-game points floor (Minimum Fantasy Points per Game). */
const FLOOR_WORDS = /\b(minimum|floor|lowest|per game|a game)\b/i;

/** The paths a change request may touch: the settings the answer named, then the best search matches. */
export function draftCandidatePaths(flat: Flat, named: readonly SettingsHelpKey[], question: string, limit = 60): string[] {
  const out: string[] = [];
  for (const h of new Set([...named, ...likelyHelps(question, 12)])) {
    // Any spot setting brings every spot, so "swap a bench spot for a DH" can move both.
    if (h === "rosterSlots" || SLOT_HELP[h]) out.push(...slotPaths(flat));
    // The per-game floor only for a request about a floor: "make a save worth 5 points" found
    // it by its words, and a draft on it would set a 5 point floor on every player's game.
    else if (h === "minGamePoints" && !named.includes(h) && !FLOOR_WORDS.test(question)) continue;
    else out.push(...pathsForHelp(h, flat));
  }
  return [...new Set(out)].filter((p) => DRAFT_SET.has(p)).slice(0, limit);
}

/** The lines the draft call reads: path | label | current value | choices. */
export function draftContextLines(flat: Flat, paths: readonly string[]): string[] {
  return paths.map((p) => {
    const v = flat.get(p);
    const current = v === undefined ? "not set" : JSON.stringify(v).slice(0, 300);
    const options = OPTION_LABELS[p] ?? LIST_OPTION_LABELS[p];
    return `${p} | ${settingLabel(p)} | ${current}${options ? ` | ${Object.entries(options).map(([k, l]) => `${k}=${l}`).join(", ")}` : ""}`;
  });
}

export type DraftValue = string | number | boolean | string[] | number[];
export interface DraftChange { path: string; value: DraftValue }
export interface ParsedDraft { changes: DraftChange[]; cannot: string | null }

/** A drafted value in the current value's type (a count stays a number, run days stay numbers); undefined when it cannot be. */
export function coerceDraftValue(v: unknown, current: unknown): DraftValue | undefined {
  if (typeof current === "number") {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    return Number.isFinite(n) ? n : undefined;
  }
  if (typeof current === "boolean") {
    if (typeof v === "boolean") return v;
    if (v === "true" || v === "on") return true;
    if (v === "false" || v === "off") return false;
    return undefined;
  }
  if (Array.isArray(current)) {
    if (!Array.isArray(v) || current.some((x) => x !== null && typeof x === "object")) return undefined;
    const items = v.slice(0, 40);
    if (current.length > 0 && current.every((x) => typeof x === "number")) {
      const nums = items.map(Number);
      return nums.every(Number.isFinite) ? nums : undefined;
    }
    return items.map((x) => String(x).trim().slice(0, 60)).filter(Boolean);
  }
  if (typeof current === "string") return typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, 200) : undefined;
  // Not stored yet: take what came, within bounds.
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v.trim().slice(0, 200);
  if (Array.isArray(v)) return v.slice(0, 40).map((x) => String(x).trim().slice(0, 60)).filter(Boolean);
  return undefined;
}

/** The draft call's JSON, checked: known paths only, each value in its current type, the last change to a path wins. */
export function parseDraft(text: string, flat: Flat): ParsedDraft | null {
  let j: unknown;
  try { j = JSON.parse(String(text ?? "").trim()); } catch { return null; }
  const given: unknown = fieldAt(j, "changes");
  if (!j || !Array.isArray(given)) return null;
  const byPath = new Map<string, DraftValue>();
  for (const c of given.slice(0, 16) as unknown[]) {
    const path = fieldAt(c, "path");
    if (!c || typeof path !== "string" || !DRAFT_SET.has(path)) continue;
    const v = coerceDraftValue(fieldAt(c, "value"), flat.get(path));
    if (v !== undefined) byPath.set(path, v);
  }
  const said = fieldAt(j, "cannot");
  const cannot = typeof said === "string" && said.trim() ? said.trim().replace(/\s*—\s*/g, ", ").slice(0, 300) : null;
  return { changes: [...byPath].map(([path, value]) => ({ path, value })), cannot };
}

/** The draft as the assistant's preview and apply take it: {roster: {slots: {BN: 6}}}. */
export function draftObject(changes: readonly DraftChange[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { path, value } of changes) {
    const parts = path.split(".");
    let o = out;
    for (const k of parts.slice(0, -1)) {
      let inner = o[k];
      if (!isObj(inner)) { inner = {}; o[k] = inner; }
      o = inner as Record<string, unknown>;
    }
    o[parts[parts.length - 1]] = value;
  }
  return out;
}

/** The setting to outline after the change lands: the first change's own field, else the setting the answer named. */
export function draftFocus(changes: readonly DraftChange[], named: readonly SettingsHelpKey[]): SettingsHelpKey | null {
  for (const c of changes) {
    if (PATH_HELP[c.path]) return PATH_HELP[c.path];
    if (c.path.startsWith("roster.slots.")) {
      const key = c.path.slice("roster.slots.".length);
      const spot = (Object.entries(SLOT_HELP) as [SettingsHelpKey, readonly string[]][]).find(([, keys]) => keys.includes(key));
      return spot ? spot[0] : "rosterSlots";
    }
    const elig = (Object.entries(ELIGIBILITY_HELP) as [SettingsHelpKey, readonly string[]][]).find(([, ps]) => ps.includes(c.path));
    if (elig) return elig[0];
  }
  return named[0] ?? null;
}
