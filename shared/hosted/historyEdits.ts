/**
 * What a commissioner corrects in League History: which franchise an old team or manager is, who ran a team in a season,
 * and the seasons that do not count. Kept in the league's settings and read on every history build. Pure.
 */
import { SEASON_MIN } from "./pastStandings";

/** Commissioner aliases for rows the pull could not link: "m:<manager nickname>" or, when the
 *  season carries no manager names, "t:<team name>", lower-cased, to a franchise id. Saved on
 *  the league (settings.historyAliases) so the next pull applies them too. */
export type HistoryAliases = Record<string, string>;
export const aliasKey = (r: { manager?: string | null; name: string }): string => r.manager ? `m:${r.manager.trim().toLowerCase()}` : `t:${r.name.trim().toLowerCase()}`;
export function cleanAliases(v: any): HistoryAliases {
  const out: HistoryAliases = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, id] of Object.entries(v)) { const kk = String(k).trim().toLowerCase(); if (/^[mt]:.+/.test(kk) && typeof id === "string" && id) out[kk.slice(0, 120)] = id; }
  return out;
}

/**
 * Commissioner corrections to League History.
 * - Managers (settings.historyManagers): one team in one season, keyed `managerEditKey(season, franchise key)`, to the
 *   manager who really ran it: a manager's key from the Teams view (franchiseHistory managerGroups), or "name:<Name>"
 *   for someone the import never named.
 * - Left-out seasons (settings.historySkipSeasons): seasons no League History view counts or lists.
 * Saved on the league beside the aliases, read on every history build, never written into the archive.
 */
export type ManagerEdits = Record<string, string>;
export const managerEditKey = (season: number, key: string): string => `${season}|${key}`;
/** A typed manager name as an edit's value. */
export const NAMED_MANAGER = "name:";

export function cleanManagerEdits(v: unknown): ManagerEdits {
  const out: ManagerEdits = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{4}\|.{1,120}$/.test(k) || typeof raw !== "string") continue;
    const val = raw.startsWith(NAMED_MANAGER) ? `${NAMED_MANAGER}${raw.slice(NAMED_MANAGER.length).trim().slice(0, 60)}` : raw.trim().slice(0, 120);
    if (val && val !== NAMED_MANAGER) out[k] = val;
  }
  return out;
}

export function cleanSkipSeasons(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return Array.from(new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= SEASON_MIN && n <= 2200))).sort((a, b) => a - b);
}

/** Every commissioner correction a history build reads, cleaned: the aliases, the manager edits and the left-out
 *  seasons. */
export function historyEdits(settings: unknown): { aliases: HistoryAliases; managers: ManagerEdits; skip: number[] } {
  const s = (settings ?? {}) as { historyAliases?: unknown; historyManagers?: unknown; historySkipSeasons?: unknown };
  return { aliases: cleanAliases(s.historyAliases), managers: cleanManagerEdits(s.historyManagers), skip: cleanSkipSeasons(s.historySkipSeasons) };
}

/** The corrections as one stable string, for the versions of every cached history read that counts past teams. */
export function historyEditsKey(settings: unknown): string {
  const e = historyEdits(settings);
  const pairs = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k}=${v}`).sort().join(",");
  return [pairs(e.aliases), pairs(e.managers), e.skip.join(",")].join(";");
}
