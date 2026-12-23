/**
 * The League Sheet for a league that exists: League Settings draws in the setup wizard's frame, and
 * the sheet on its right lists the league's settings step by step, each a name and the league's answer in words. The
 * answers are not worked out here: every single-value setting comes from the settings catalog the phone app reads
 * (settingsFields.ts), and the few settings a commissioner edits as a list or a table (categories, roster spots, the
 * playoff bracket, keepers) come from the Rules tab's lines (rulesSummary.ts). This module only files them by step
 * (settingsSteps.ts) and says which ones changed between two readings of the league (the form as saved, the form as
 * edited). Pure.
 */
import type { SettingsHelpKey } from "./settingsHelp";
import { SETTINGS_HELP } from "./settingsHelp";
import { PATH_HELP } from "./assistantApply";
import { settingFieldSpec, settingsCatalog, settingsFacts, type SettingsLeague } from "./settingsFields";
import { rulesSummary, type RuleLine } from "./rulesSummary";
import { leagueTypeLabelOf } from "./leagueType";
import { VISIBILITY_OPTIONS } from "./visibility";
import { resolveRules } from "./rules";
import { pointValuesBySide } from "./categoryOrder";
import { isPointsFormat, scoringContext } from "./scoringFormats";
import { isObj } from "./jsonRead";
import { SETTINGS_STEPS, STEP_SECTIONS, settingsStepLabel, stepOfSection, type SettingsPageSection, type SettingsStepKey } from "./settingsSteps";

/** The league a sheet is read for: the catalog's league, with what the sheet's header says. */
export interface SheetLeague extends SettingsLeague { name: string; seasonYear: number; visibility?: string | null }

export interface SettingsSheetRow {
  /** The setting's dotted path, or `sum.<name>` for a line from the Rules tab. Unique on its step. */
  key: string;
  label: string;
  value: string;
  /** Shown on the sheet's Key view. */
  keyRow: boolean;
  /** Reads differently from the saved league (markSheetChanges). */
  changed: boolean;
  /** Where the page finds the setting: its help entry when it has one, and the section that holds it. */
  help: SettingsHelpKey | null;
  section: SettingsPageSection;
}
export interface SettingsSheetSection { step: SettingsStepKey; label: string; rows: SettingsSheetRow[]; changed: number }

/**
 * The settings the Key view shows, by help entry: the ones the setup wizard's own sheet marks as key rows
 * (setup/setupRows.ts `keyRow`), so the two sheets open on the same short list.
 */
const KEY_HELP: ReadonlySet<SettingsHelpKey> = new Set<SettingsHelpKey>([
  "scoringFormat", "guillotineIpPerWeek", "lineupCadence", "dailyLineupChanges", "lineupLock", "waiverMode", "playersNotOnWaivers", "freeAgentSystem", "openPickups",
  "runTime", "faabBudget", "tradeReview", "vetoesToKill", "duesPerTeam",
]);

/** The Rules tab's lines the sheet borrows for settings edited as a list or a table: the line's name, the row's, and where it lives. */
const SUMMARY_ROWS: readonly { line: string; key: string; label: string; section: SettingsPageSection; help: SettingsHelpKey | null; text: (l: RuleLine) => string }[] = [
  { line: "Scoring", key: "sum.scoring", label: "Categories or Points", section: "format", help: "categories", text: (l) => l.detail },
  { line: "Roster", key: "sum.roster", label: SETTINGS_HELP.rosterSlots.label, section: "slots", help: "rosterSlots", text: (l) => l.detail || l.value },
  { line: "Player Pool", key: "sum.pool", label: SETTINGS_HELP.playerPool.label, section: "pool", help: "playerPool", text: (l) => l.value },
  { line: "Season Calendar", key: "sum.season", label: SETTINGS_HELP.seasonCalendar.label, section: "seasonCalendar", help: "seasonCalendar", text: (l) => l.value },
  { line: "Playoffs", key: "sum.playoffs", label: "Playoffs", section: "playoffs", help: "playoffTeams", text: (l) => l.value },
  { line: "Divisions", key: "sum.divisions", label: "Divisions", section: "divisions", help: "divisionNames", text: (l) => (l.detail ? `${l.value}: ${l.detail}` : l.value) },
  { line: "Keepers per Team", key: "sum.keepers", label: SETTINGS_HELP.keepersPerTeam.label, section: "keepers", help: "keepersPerTeam", text: (l) => l.value },
  { line: "Keepers", key: "sum.keepers", label: "Keepers", section: "keepers", help: null, text: (l) => l.value },
  { line: "Team Salary Cap", key: "sum.cap", label: SETTINGS_HELP.capTotal.label, section: "keepers", help: "capTotal", text: (l) => l.value },
];

/** The sheet's header line: "Dynasty · 12 Teams · 2027 Season", as the wizard's sheet says it. */
export const settingsSheetHeadLine = (league: SheetLeague): string => `${leagueTypeLabelOf(league)} · ${league.teamCount} Teams · ${league.seasonYear} Season`;

/**
 * The sheet: one section per step this league shows, in page order, each row a setting and the league's answer. A
 * step with nothing to list (the commissioner's tool pages) has no section. `steps` is the steps the page shows.
 */
export function settingsSheet(league: SheetLeague, steps: readonly SettingsStepKey[] = SETTINGS_STEPS): SettingsSheetSection[] {
  const s = league.settings ?? {};
  const bySection = new Map<SettingsPageSection, SettingsSheetRow[]>();
  const add = (row: SettingsSheetRow) => bySection.set(row.section, [...(bySection.get(row.section) ?? []), row]);

  const visibility = visibilityWords(league.visibility);
  if (visibility) add({ key: "visibility", label: SETTINGS_HELP.leagueVisibility.label, value: visibility, keyRow: true, changed: false, help: "leagueVisibility", section: "visibility" });
  add({ key: "membership.openJoin", label: "Open Join", value: s.membership?.openJoin !== false ? "On" : "Off", keyRow: false, changed: false, help: null, section: "openJoin" });

  const lines = rulesSummary(s, { leagueType: league.leagueType, teamCount: league.teamCount });
  for (const spec of SUMMARY_ROWS) {
    const line = lines.find((l) => l.label === spec.line);
    const value = line ? spec.text(line) : "";
    if (value) add({ key: spec.key, label: spec.label, value, keyRow: true, changed: false, help: spec.help, section: spec.section });
  }
  for (const group of settingsCatalog(settingsFacts(league))) for (const sec of group.sections) for (const f of sec.fields) {
    const help = settingFieldSpec(f.key)?.help ?? PATH_HELP[f.key] ?? null;
    add({ key: f.key, label: f.label, value: f.valueText, keyRow: help != null && KEY_HELP.has(help), changed: false, help, section: sec.key });
  }
  // Minimum Starters per Spot is edited as a grid (Rosters > Rookies and Starters), so no field lists it: the sheet names each spot's minimum beside the rest of that section.
  const minimums = Object.entries(resolveRules(s.rules).roster.minActive).filter(([, n]) => Number(n) > 0);
  if (minimums.length) add({ key: "rules.roster.minActive", label: SETTINGS_HELP.minStarters.label, value: minimums.map(([spot, n]) => `${spot} ${n}`).join(", "), keyRow: false, changed: false, help: "minStarters", section: "rookies" });
  // A points league's values the same way (SA7): the sheet said only "25 scored stats".
  const points = isPointsFormat(s.scoring?.format) ? pointValuesBySide(s.scoring?.weights, scoringContext(s)) : null;
  if (points && (points.hitting || points.pitching)) add({ key: "scoring.weights", label: SETTINGS_HELP.pointsPerStat.label, value: [points.hitting && `Hitting: ${points.hitting}`, points.pitching && `Pitching: ${points.pitching}`].filter(Boolean).join(". "), keyRow: true, changed: false, help: "pointsPerStat", section: "format" });

  const out: SettingsSheetSection[] = [];
  for (const step of steps) {
    const rows = STEP_SECTIONS[step].flatMap((key) => bySection.get(key) ?? []);
    if (rows.length) out.push({ step, label: settingsStepLabel(step, league), rows, changed: 0 });
  }
  return out;
}

/** A row that reads differently between two sheets: `from` null when it is new, `to` null when it is gone. */
export interface SheetChange { step: SettingsStepKey; key: string; label: string; from: string | null; to: string | null }

/** League Visibility's answer as the sheet says it ("Private"), or null for a value no commissioner sets (a sample). */
function visibilityWords(v: string | null | undefined): string | null {
  return VISIBILITY_OPTIONS.find((o) => o.value === v)?.label ?? null;
}

/**
 * A visibility change as the sheet's change list says it, or null when it reads the same. Visibility is a column of
 * the league, not a settings section, so its own write (leagueVisibility.ts) reads its row here for League Settings
 * Changes (settingsChangeNotice.ts).
 */
export function visibilitySheetChange(from: string | null | undefined, to: string | null | undefined): SheetChange | null {
  const a = visibilityWords(from), b = visibilityWords(to);
  const step = stepOfSection("visibility");
  if (a === b || !step) return null;
  return { step, key: "visibility", label: SETTINGS_HELP.leagueVisibility.label, from: a, to: b };
}

const flat = (sheet: readonly SettingsSheetSection[]) => {
  const m = new Map<string, SettingsSheetRow & { step: SettingsStepKey }>();
  for (const g of sheet) for (const r of g.rows) m.set(`${g.step}.${r.key}`, { ...r, step: g.step });
  return m;
};

/** What reads differently on `now` from `saved`, in the sheet's order; rows that left the sheet come last. */
export function sheetChanges(saved: readonly SettingsSheetSection[], now: readonly SettingsSheetSection[]): SheetChange[] {
  const a = flat(saved), b = flat(now);
  const out: SheetChange[] = [];
  for (const [id, y] of b) {
    const x = a.get(id);
    if (!x) out.push({ step: y.step, key: y.key, label: y.label, from: null, to: y.value });
    else if (x.value !== y.value) out.push({ step: y.step, key: y.key, label: y.label, from: x.value, to: y.value });
  }
  for (const [id, x] of a) if (!b.has(id)) out.push({ step: x.step, key: x.key, label: x.label, from: x.value, to: null });
  return out;
}

/** `now` with every row that differs from `saved` marked, and each section's count of them. */
export function markSheetChanges(saved: readonly SettingsSheetSection[], now: readonly SettingsSheetSection[]): SettingsSheetSection[] {
  const a = flat(saved);
  return now.map((g) => {
    const rows = g.rows.map((r) => { const x = a.get(`${g.step}.${r.key}`); return { ...r, changed: !x || x.value !== r.value }; });
    return { ...g, rows, changed: rows.filter((r) => r.changed).length };
  });
}

/**
 * The league's settings as a form would save them: the stored settings with the form's patch laid over them, one level
 * deep (the page's patch carries each top-level block whole or in part, and a block's own keys replace the stored
 * ones). The sheet reads this, so it moves with every edit before Save.
 */
export function settingsWithEdits(stored: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const base = isObj(stored) ? stored : {};
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = isObj(v) && isObj(base[k]) ? { ...(base[k] as Record<string, unknown>), ...v } : v;
  return out;
}

