/**
 * A past season's closing rosters side by side: the teams a group at
 * a time, the viewer's first, and every player under the position he is listed at first. Pure: the shapes come from
 * historyShapes.ts, and the page draws what this returns.
 */
import type { HistoryRosterPlayer, HistoryRosters } from "./historyShapes";

type Team = HistoryRosters["teams"][number];

/** The rows, in order. Minors holds a team's minor-league slots whatever the player's position. */
const ROWS = ["C", "1B", "2B", "3B", "SS", "OF", "DH", "SP", "RP", "Other", "Minors"] as const;
export type ClosingRosterRow = (typeof ROWS)[number];

const ROW_OF: Record<string, ClosingRosterRow> = {
  C: "C", "1B": "1B", "2B": "2B", "3B": "3B", SS: "SS", OF: "OF", LF: "OF", CF: "OF", RF: "OF", DH: "DH", UT: "DH", UTIL: "DH", SP: "SP", P: "SP", RP: "RP",
};
const MINORS_SLOT = /^(na|taxi|milb|minors?)$/i;

/** The row a player sits in: his slot when it is a minor-league one, else the first position he is listed at. */
export function closingRosterRow(p: Pick<HistoryRosterPlayer, "position" | "slot">): ClosingRosterRow {
  if (MINORS_SLOT.test(String(p.slot ?? "").trim())) return "Minors";
  for (const pos of String(p.position ?? "").split(/[,/]/)) {
    const row = ROW_OF[pos.trim().toUpperCase()];
    if (row) return row;
  }
  return "Other";
}

/** The most teams that sit side by side. */
const ACROSS = 6;
const COUNT = ["", "One", "Two", "Three", "Four", "Five", "Six"];

export interface ClosingRosterGroup { key: string; label: string; teams: Team[] }

/** The teams in even groups of at most six, the viewer's team leading the first: "First Five", "Last Five". `order` is
 *  the season's table (team keys, best first); a team it does not name keeps its place after the ones it does. */
export function closingRosterGroups(teams: readonly Team[], myFranchiseId: string | null, order: readonly string[] = []): ClosingRosterGroup[] {
  if (!teams.length) return [];
  const at = (t: Team) => (myFranchiseId && t.franchiseId === myFranchiseId ? -1 : order.includes(t.teamKey) ? order.indexOf(t.teamKey) : order.length);
  const sorted = [...teams].sort((a, b) => at(a) - at(b));
  const groups = Math.ceil(sorted.length / ACROSS);
  const size = Math.ceil(sorted.length / groups);
  return Array.from({ length: groups }, (_, i) => {
    const part = sorted.slice(i * size, (i + 1) * size);
    const word = i === 0 ? "First" : i === groups - 1 ? "Last" : groups === 3 ? "Next" : `${i * size + 1} to`;
    return { key: String(i), label: word.endsWith("to") ? `${word} ${i * size + part.length}` : `${word} ${COUNT[part.length]}`, teams: part };
  });
}

/** The rows a group of teams needs, each with every team's players in it, in roster order. A row nobody fills is left out. */
export function closingRosterRows(teams: readonly Team[]): { row: ClosingRosterRow; players: HistoryRosterPlayer[][] }[] {
  return ROWS.map((row) => ({ row, players: teams.map((t) => t.players.filter((p) => closingRosterRow(p) === row)) })).filter((r) => r.players.some((l) => l.length > 0));
}
