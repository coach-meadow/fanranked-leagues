/**
 * Offline draft entry (dynasty build plan 4.3). The commissioner pastes the
 * results of a draft held elsewhere, one pick per line in draft order:
 *
 *   Player Name
 *   Player Name, Team Name
 *   Player Name, Team Name, 23          (auction: the winning bid)
 *   Player Name, Team Name, 23, 3       (auction: bid and contract years)
 *
 * Commas or tabs separate the fields. A team is optional for snake drafts
 * (the order decides) and required for auctions.
 *
 * The app sends the same results as a list of picks instead (offlineRowsFromPicks): player and team by id, and in a
 * snake draft the round and pick each one lands in, which the engine checks against the board before it writes.
 */
import { DRAFT_ROUNDS_MAX, TEAM_COUNT_MAX } from "./draftMath";

/** The most lines a paste is read for: the picks of the largest draft a league can hold (64 teams, 40 rounds). */
export const OFFLINE_LINES_MAX = TEAM_COUNT_MAX * DRAFT_ROUNDS_MAX;
export const OFFLINE_TOO_MANY_LINES = `A draft has at most ${OFFLINE_LINES_MAX} picks; paste one line per pick`;

export interface OfflineRow {
  line: number; player: string; team: string | null; bid: number | null; years: number | null;
  /** The overall pick the line names (the app's round and pick); the engine checks it is the next open pick. Absent for pasted lines. */
  pickNo?: number | null;
}

/** One pick as the app sends it: ids, not names. `round` and `pick` (in the round) place a snake pick; an auction line has a team and a price. */
export interface OfflinePick { round?: number | null; pick?: number | null; franchiseId?: string | null; playerId: string; price?: number | null; years?: number | null }

/**
 * The app's list of picks as the rows a pasted list parses into, line numbers counting from 1. In a snake draft every
 * pick names its round and pick or none does (then they follow the draft order from the next open pick, as a pasted
 * list does); an auction's lots have no slot, so round and pick are ignored there.
 */
export function offlineRowsFromPicks(picks: readonly OfflinePick[], x: { teams: number; auction: boolean }): { rows: OfflineRow[]; problems: string[] } {
  const problems: string[] = [];
  const placed = (p: OfflinePick) => p.round != null || p.pick != null;
  const anyPlaced = !x.auction && picks.some(placed);
  if (anyPlaced && !picks.every((p) => p.round != null && p.pick != null)) problems.push("Send the round and pick on every pick, or on none.");
  const rows = picks.map((p, i): OfflineRow => {
    const line = i + 1;
    let pickNo: number | null = null;
    if (anyPlaced && p.round != null && p.pick != null) {
      if (p.pick > x.teams) problems.push(`line ${line}: round ${p.round} has ${x.teams} picks, not ${p.pick}`);
      else pickNo = (p.round - 1) * x.teams + p.pick;
    }
    return { line, player: p.playerId, team: p.franchiseId ?? null, bid: p.price ?? null, years: p.years ?? null, ...(anyPlaced ? { pickNo } : {}) };
  });
  return { rows, problems };
}

/** The line under a check or an entry: "12 picks ready." or "12 picks entered." */
export function offlineCheckLine(x: { dryRun: boolean; rows: number; applied: number }): string {
  return x.dryRun ? `${x.rows} picks ready.` : `${x.applied} picks entered.`;
}

const isNum = (s: string) => /^\$?\s*\d+(\.\d+)?$/.test(s.trim());
const num = (s: string) => Number(s.replace(/[$\s]/g, ""));

export function parseOfflineRows(text: string): { rows: OfflineRow[]; problems: string[] } {
  const rows: OfflineRow[] = [];
  const problems: string[] = [];
  const lines = String(text ?? "").split(/\r?\n/);
  let over = false;
  lines.forEach((raw, i) => {
    if (over) return;
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    // Every line is matched against the players table, so a paste past any draft's picks is read no further.
    if (rows.length >= OFFLINE_LINES_MAX) { over = true; problems.push(OFFLINE_TOO_MANY_LINES); return; }
    if (/^[,\t]/.test(line)) { problems.push(`line ${i + 1}: no player`); return; }
    const parts = line.split(/\t|,/).map((p) => p.trim()).filter((p) => p !== "");
    // A leading pick number ("12.", "12)", "12 -") is dropped.
    if (parts.length && /^\d+\s*[.)-]?$/.test(parts[0]) && parts.length > 1) parts.shift();
    const player = parts.shift()?.replace(/^\d+\s*[.)-]\s*/, "") ?? "";
    if (!player) { problems.push(`line ${i + 1}: no player`); return; }
    let team: string | null = null;
    const nums: number[] = [];
    for (const p of parts) {
      if (isNum(p)) nums.push(num(p));
      else if (team == null) team = p;
      else problems.push(`line ${i + 1}: cannot read "${p}"`);
    }
    if (nums.length > 2) problems.push(`line ${i + 1}: too many numbers`);
    rows.push({ line: i + 1, player, team, bid: nums[0] ?? null, years: nums[1] != null ? Math.trunc(nums[1]) : null });
  });
  return { rows, problems };
}

/** Loose name key: lower case, no accents or punctuation, "jr"/"sr" dropped. */
export function nameKey(s: string): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/\s+/g, " ").trim();
}
