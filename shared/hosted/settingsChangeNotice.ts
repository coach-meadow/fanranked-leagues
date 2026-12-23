/**
 * League Settings Changes. A sender (server/hosted/settingsChangeNotices.ts) waits until the league has
 * been quiet for SETTINGS_NOTICE_QUIET_MS after the last save, then sends every member but the people who saved one
 * email for the whole burst: each setting's first answer and its last, grouped by League Settings step, and nothing for
 * a setting that was changed and then changed back. This module is the rule and the words. Pure.
 */
import { settingsSheet, sheetChanges, type SheetChange } from "./settingsSheet";
import { SETTINGS_STEPS, settingsStepLabel, type SettingsStepKey } from "./settingsSteps";
import type { SettingsLeague } from "./settingsFields";
import { changeLine } from "./changeLine";
import { andList } from "../words";

/** The notice's outbox type: email and the inbox, never push (notifySender.ts EMAIL_ONLY_TYPES). */
export const SETTINGS_CHANGED = "settings_changed";

/** A burst ends once no save has come for this long; then its email goes. */
export const SETTINGS_NOTICE_QUIET_MS = 30 * 60_000;

/** One setting a save changed, as the League Sheet says it: `from` null when it is new, `to` null when it is gone. */
export type SettingsChange = SheetChange;

/** The league a save is read for: the catalog's league and its visibility. */
export interface SettingsChangeLeague extends Omit<SettingsLeague, "settings"> { visibility?: string | null }

/**
 * What a save changed, row by row, between the settings before and after it: the League Sheet's change list (the same
 * labels and answers the sheet's Changed view shows). A sheet that cannot be read gives [] so a save is never stopped.
 */
export function settingsSaveChanges(league: SettingsChangeLeague, before: unknown, after: unknown): SettingsChange[] {
  try {
    const at = (settings: unknown) => settingsSheet({ ...league, name: "", seasonYear: 0, settings: settings ?? {} });
    return sheetChanges(at(before), at(after));
  } catch {
    return [];
  }
}

export interface SettingsSave { id: string; actorUserId: string; atMs: number; changes: SettingsChange[] }

/** Saves with no more than the quiet window between one and the next. `key` is the last save's id: it never moves. */
export interface SettingsBurst { key: string; saves: SettingsSave[]; lastAtMs: number }

/** One league's saves, oldest first, cut into bursts wherever the gap is over `quietMs`. */
export function settingsBursts(saves: readonly SettingsSave[], quietMs = SETTINGS_NOTICE_QUIET_MS): SettingsBurst[] {
  const sorted = [...saves].sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
  const out: SettingsBurst[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.atMs - last.lastAtMs <= quietMs) { last.saves.push(s); last.lastAtMs = s.atMs; last.key = s.id; }
    else out.push({ key: s.id, saves: [s], lastAtMs: s.atMs });
  }
  return out;
}

/** Whether a burst is over: quiet for the whole window. */
export const burstSettled = (b: SettingsBurst, nowMs: number, quietMs = SETTINGS_NOTICE_QUIET_MS): boolean => nowMs - b.lastAtMs >= quietMs;

/**
 * What a burst changed in the end: each setting's answer before its first change and after its last, in the order the
 * steps show them. A setting that ends where it began (changed, then changed back) is left out.
 */
export function netSettingsChanges(saves: readonly SettingsSave[]): SettingsChange[] {
  const by = new Map<string, SettingsChange>();
  for (const s of [...saves].sort((a, b) => a.atMs - b.atMs)) for (const c of s.changes ?? []) {
    const id = `${c.step}.${c.key}`;
    const was = by.get(id);
    by.set(id, was ? { ...c, from: was.from } : { ...c });
  }
  const rank = (step: string) => { const i = SETTINGS_STEPS.indexOf(step as SettingsStepKey); return i < 0 ? SETTINGS_STEPS.length : i; };
  return pairedByLabel(Array.from(by.values())).filter((c) => c.from !== c.to).sort((a, b) => rank(a.step) - rank(b.step));
}

/**
 * Two settings can share a name on one step (a commissioner review's Review Window and a league vote's): when one goes
 * away and the other appears, a reader sees one setting that changed, so the pair reads as one line.
 */
function pairedByLabel(changes: SettingsChange[]): SettingsChange[] {
  const out = [...changes];
  for (const gone of changes.filter((c) => c.to == null && c.from != null)) {
    const added = out.find((c) => c !== gone && c.step === gone.step && c.label === gone.label && c.from == null && c.to != null);
    if (!added || !out.includes(gone)) continue;
    out.splice(out.indexOf(added), 1, { ...added, from: gone.from });
    out.splice(out.indexOf(gone), 1);
  }
  return out;
}

/** The email's groups: one per step, under the step's name, each change in the League Sheet's words. */
export interface SettingsChangeGroup { label: string; lines: string[] }
export function settingsChangeGroups(changes: readonly SettingsChange[], league?: { leagueType?: string | null; settings?: unknown } | null): SettingsChangeGroup[] {
  const out: SettingsChangeGroup[] = [];
  for (const c of changes) {
    const label = settingsStepLabel(c.step, league);
    const last = out[out.length - 1];
    if (last && last.label === label) last.lines.push(changeLine(c));
    else out.push({ label, lines: [changeLine(c)] });
  }
  return out;
}

/** The notice's payload as the sender writes it. */
export interface SettingsChangedPayload { leagueName?: unknown; byName?: unknown; count?: unknown; labels?: unknown; groups?: unknown }

/** The notice's words, for the email, the inbox and push. Plain text. */
export function settingsChangedCopy(p: SettingsChangedPayload): { subject: string; lead: string; title: string; body: string; groups: SettingsChangeGroup[] } {
  const league = typeof p.leagueName === "string" && p.leagueName ? p.leagueName : "your league";
  const who = typeof p.byName === "string" && p.byName ? p.byName : "The commissioner";
  const groups: SettingsChangeGroup[] = Array.isArray(p.groups)
    ? p.groups.filter((g: any) => g && typeof g.label === "string" && Array.isArray(g.lines)).map((g: any) => ({ label: g.label, lines: g.lines.map(String) }))
    : [];
  const n = Number(p.count) || groups.reduce((t, g) => t + g.lines.length, 0);
  const settings = `${n} ${n === 1 ? "setting" : "settings"}`;
  const labels: string[] = Array.isArray(p.labels) ? p.labels.map(String) : [];
  const named = labels.length > 3 ? `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more` : labels.length ? andList(labels) : settings;
  return {
    subject: `League settings changed: ${league}`,
    lead: `${who} changed ${settings} in ${league}. Here is what is different now.`,
    title: "League settings changed",
    body: `${who} changed ${named}.`,
    groups,
  };
}
