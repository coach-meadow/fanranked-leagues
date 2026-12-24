/**
 * A season's draft picks laid out as a board: the slot order (set slot numbers,
 * else the reverse of the standings, else the league's draft positions) and one
 * cell per pick, round by round. Pure; the Dynasty tab and the League tab's
 * Draft Picks card both draw from it (moved out of server/hosted/dynastyBoard.ts
 * on Sep 23 2026 so the picks endpoint can serve it too).
 */
import { BRACKETS_PROJECTED_NOTE } from "./draftOrderBasis";

export interface PickCell { round: number; slot: number; label: string; ownerId: string; originalId: string; traded: boolean; used: boolean }
/** Where the ranking behind a projected order came from: this season's standings, last season's final standings, or the league's draft positions. */
export type RankSource = "standings" | "last_season" | "draft_position";
export interface SeasonBoard { season: number; rounds: number; order: string[]; orderSource: "set" | RankSource; cells: PickCell[]; counts: Record<string, number[]>; /** The host a set order came over from (hostOrderOf), "Fantrax"; absent or null for every other order. */ orderFrom?: string | null }

/**
 * The host a season's set draft order came over from, or null (PH7, DR10, DS13, Dec 4 2026). An import that brings its
 * host's coming draft writes that order on the season's picks (settings.fantraxOpenDraft names the season; Fantrax is
 * the one host that sends it) and seats its teams in the same order (fantraxFullImport orderedTeams, each team's draft
 * position). So the order is still the host's while it equals the teams by draft position; a shuffle, a lottery, a
 * hand-set order or a random draw since then moves it and the answer is null. `order`: the season's set round 1 order,
 * or a draft's own order. Pure.
 */
export function hostOrderOf(settings: unknown, season: number | null | undefined, order: readonly string[] | null | undefined, teams: readonly { id: string; draftPosition?: number | null }[]): string | null {
  const s = (settings ?? {}) as { importedFrom?: unknown; fantraxOpenDraft?: { season?: unknown } | null };
  if (!s.importedFrom || s.fantraxOpenDraft?.season == null || season == null || Number(s.fantraxOpenDraft.season) !== Number(season)) return null;
  if (!order?.length || order.length !== teams.length || teams.some((t) => t.draftPosition == null)) return null;
  const seats = [...teams].sort((a, b) => Number(a.draftPosition) - Number(b.draftPosition)).map((t) => t.id);
  return seats.every((id, i) => id === order[i]) ? "Fantrax" : null;
}

/** A season's board with the host its set order came over from (hostOrderOf); every other board as it is. */
export function withOrderFrom(board: SeasonBoard, settings: unknown, teams: readonly { id: string; draftPosition?: number | null }[]): SeasonBoard {
  const from = board.orderSource === "set" ? hostOrderOf(settings, board.season, board.order, teams) : null;
  return from ? { ...board, orderFrom: from } : board;
}

/**"it should default to worst team gets first pick", with a commissioner setting to flip it.
 *  "brackets": the league orders its draft from the brackets (draftOrderBasis.ts) and they have finished,
 *  so the ranking handed in is that order turned over (draftOrder.ts projectedDraftRanking) and reads like worst first.
 */
export type OrderBasis = "worst_first" | "best_first" | "brackets";
export function orderBasis(settings: any): OrderBasis { return settings?.draft?.projectedOrder === "best_first" ? "best_first" : "worst_first"; }

/** The teams in the order they pick, from a best-first ranking and the basis; draft positions are not a ranking and stay as they are. */
export function projectedOrder(ranked: string[], source: RankSource, basis: OrderBasis = "worst_first"): string[] {
  if (source === "draft_position" || basis === "best_first") return [...ranked];
  return [...ranked].reverse();
}

/** The slot order of a season's draft: set slot numbers win; otherwise the ranking turned by the basis (worst first unless the commissioner flipped it), else the league's draft positions. */
export function seasonOrder(picks: any[], season: number, projected: { ranked: string[]; source: RankSource }, franchiseIds: string[], basis: OrderBasis = "worst_first"): { order: string[]; source: SeasonBoard["orderSource"] } {
  const r1 = picks.filter((p) => p.season === season && p.round === 1 && p.slotNo != null).sort((a, b) => a.slotNo - b.slotNo);
  if (r1.length && r1.length === new Set(r1.map((p) => p.originalFranchiseId)).size) return { order: r1.map((p) => p.originalFranchiseId), source: "set" };
  const base = projectedOrder(projected.ranked, projected.source, basis);
  const order = base.filter((id) => franchiseIds.includes(id));
  for (const id of franchiseIds) if (!order.includes(id)) order.push(id);
  return { order, source: projected.source };
}

/** Lay one season's picks out round by round in slot order. */
export function buildSeasonBoard(picks: any[], season: number, order: string[], source: SeasonBoard["orderSource"]): SeasonBoard {
  const mine = picks.filter((p) => p.season === season);
  const rounds = mine.reduce((m, p) => Math.max(m, Number(p.round)), 0);
  const cells: PickCell[] = [];
  const counts: Record<string, number[]> = {};
  for (const id of order) counts[id] = Array.from({ length: rounds }, () => 0);
  for (let round = 1; round <= rounds; round++) {
    order.forEach((originalId, i) => {
      const p = mine.find((x) => x.round === round && x.originalFranchiseId === originalId);
      if (!p) return;
      const slot = p.slotNo ?? i + 1;
      cells.push({ round, slot, label: `${round}.${String(slot).padStart(2, "0")}`, ownerId: p.currentFranchiseId, originalId, traded: p.currentFranchiseId !== originalId, used: !!p.usedByDraftId });
      if (counts[p.currentFranchiseId]) counts[p.currentFranchiseId][round - 1]++;
      else counts[p.currentFranchiseId] = Object.assign(Array.from({ length: rounds }, () => 0), { [round - 1]: 1 });
    });
  }
  cells.sort((a, b) => a.round - b.round || a.slot - b.slot);
  return { season, rounds, order, orderSource: source, cells, counts };
}

/**
 * The seasons that have picks on the board. A league's tradeable seasons are listed before
 * their picks exist (an imported keeper league holds only its coming draft's), and a season with none drew as a column
 * of empty boxes, as if every team had traded its picks away.
 */
export const boardsWithPicks = <T extends { cells: readonly unknown[] }>(boards: readonly T[]): T[] => boards.filter((b) => b.cells.length > 0);

/** The last round anything has moved in; the rounds after it are "every team holds its own" and collapse to a line. */
export function lastTradedRound(board: SeasonBoard): number {
  return board.cells.reduce((m, c) => (c.traded ? Math.max(m, c.round) : m), 0);
}

/** The rounds a board shows in full: round 1, every round up to the last traded one, and every round a keeper will use
 *  (`keeperRounds`), so a keeper's pick is never folded away. The rounds after it are "every team holds its own". */
export function shownRounds(board: SeasonBoard, keeperRounds: readonly number[] = []): number {
  return Math.max(1, lastTradedRound(board), ...keeperRounds);
}

/** The fewest rounds the desktop Board's chip grid draws. */
export const BOARD_MIN_ROUNDS = 8;

/** Rounds the desktop Board draws: every round a trade or a keeper reaches, and at least BOARD_MIN_ROUNDS, never past the draft. */
export function boardRounds(board: SeasonBoard, keeperRounds: readonly number[] = []): number {
  return Math.min(board.rounds, Math.max(BOARD_MIN_ROUNDS, shownRounds(board, keeperRounds)));
}

/** The line under a season's board: who the order comes from (the Draft Picks card's words, moved here Nov 8 2026 so the
 *  iPhone app prints the same). `basis` is the league's projected order (orderBasis); unset reads as worst first.
 *  `from`: the host a set order came over from (the board's orderFrom), which nobody set here (PH7). */
export function orderNote(source: SeasonBoard["orderSource"], basis: OrderBasis | null | undefined, from?: string | null): string {
  const bestFirst = basis === "best_first";
  return source === "set" ? (from ? `Draft order brought over from ${from}.` : "Draft order set by the commissioner.")
    : basis === "brackets" && source !== "draft_position" ? BRACKETS_PROJECTED_NOTE
    : source === "standings" ? `Order not set yet: ${bestFirst ? "best" : "worst"} record picks first.`
    : source === "last_season" ? `Order not set yet: ${bestFirst ? "last season's champion" : "last season's last-place team"} picks first.`
    : "Order not set yet: shown in the league's draft positions.";
}

/** The Draft Picks card's line for a league with no picks to show. `futurePicks` false: the league trades only its
 *  coming draft's picks. */
export function noPicksNote(futurePicks: boolean | null | undefined): string {
  return futurePicks === false
    ? "No picks to trade yet. This league trades only its coming draft's picks, which appear when a snake draft is scheduled or the league rolls over."
    : "No future picks yet. The commissioner generates them under Settings.";
}

/** Each team's projected pick value for one season, added up to the tenth: the Draft Picks card's "· 41.3 value" (moved
 *  from client PicksBoard.tsx, Nov 14 2026). Used picks are the caller's to leave out. */
export function pickValueTotals(picks: readonly { season: number; currentFranchiseId: string; value?: number | null }[], season: number): Map<string, number> {
  const totals = new Map<string, number>();
  for (const p of picks) if (p.season === season) totals.set(p.currentFranchiseId, Math.round(((totals.get(p.currentFranchiseId) ?? 0) + Number(p.value ?? 0)) * 10) / 10);
  return totals;
}

/** A team's pick value total as the card prints it: "41.3 value". */
export const pickValueTotalLabel = (total: number): string => `${total} value`;

/** The By Team order: the viewer's team first, then draft position, then name (the order the board colors follow). */
export function pickCardOrder<T extends { id: string; name: string; draftPosition?: number | null }>(frs: readonly T[], myFranchiseId: string | null): T[] {
  return [...frs].sort((a, b) => (a.id === myFranchiseId ? -1 : b.id === myFranchiseId ? 1 : 0) || (a.draftPosition ?? 1e9) - (b.draftPosition ?? 1e9) || a.name.localeCompare(b.name));
}

/** One board cell's pick value from the picks read: the pick of that season and round first owned by that team. */
export function pickValueOf(picks: readonly { season: number; round: number; originalFranchiseId: string; value?: number | null }[], season: number, round: number, originalId: string): number | null {
  const p = picks.find((x) => x.season === season && x.round === round && x.originalFranchiseId === originalId);
  return p && p.value != null && Number.isFinite(Number(p.value)) ? Number(p.value) : null;
}

/** A pick's overall number in its draft: round by round, `teams` picks a round. */
export const pickNumber = (c: { round: number; slot: number }, teams: number): number => (c.round - 1) * teams + c.slot;

/** Whether a team's keepers will use this pick: a keeper mark on the same round and original team. */
export const pickIsKept = (marks: readonly { round: number; originalId: string }[], c: { round: number; originalId: string }): boolean =>
  marks.some((m) => m.round === c.round && m.originalId === c.originalId);

/** A pick value as the grid prints it, one decimal so a column lines up: "22.0". */
export const pickValueText = (value: number): string => value.toFixed(1);

/** One pick in a team's row of the League tab's Draft Picks grid: whose pick it was first, and its trade value. */
export interface PickGridCell { round: number; slot: number; originalId: string; traded: boolean; used: boolean; value: number | null }
/** One team's row: the picks it holds by round, how many are unused, and what those add up to. */
export interface PickGridRow { franchiseId: string; rounds: PickGridCell[][]; count: number; total: number }

/**
 * The League tab's Draft Picks grid: a row per team, a column per round,
 * each pick with its value. A round's picks run richest first; teams run by total value, richest first, then in the order
 * they pick. The total counts every unused pick of the season, the rounds past `rounds` too.
 */
export function pickGrid(board: SeasonBoard, picks: readonly { season: number; round: number; originalFranchiseId: string; value?: number | null }[], teamIds: readonly string[], rounds: number): PickGridRow[] {
  const cells = board.cells.map((c) => ({ ownerId: c.ownerId, cell: { round: c.round, slot: c.slot, originalId: c.originalId, traded: c.traded, used: c.used, value: pickValueOf(picks, board.season, c.round, c.originalId) } }));
  const seat = new Map(board.order.map((id, i) => [id, i]));
  return teamIds.map((franchiseId) => {
    const held = cells.filter((c) => c.ownerId === franchiseId).map((c) => c.cell);
    const unused = held.filter((c) => !c.used);
    return {
      franchiseId,
      rounds: Array.from({ length: rounds }, (_, i) => held.filter((c) => c.round === i + 1).sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.slot - b.slot)),
      count: unused.length,
      total: Math.round(unused.reduce((n, c) => n + (c.value ?? 0), 0) * 10) / 10,
    };
  }).sort((a, b) => b.total - a.total || (seat.get(a.franchiseId) ?? 1e9) - (seat.get(b.franchiseId) ?? 1e9));
}

/** One team's picks by round, each with its number in the draft: what a pick grid with no values draws. */
export interface PicksHeldRow { franchiseId: string; rounds: PickCell[][] }

/**
 * The phone's Draft Picks grid: a row per team in the order they
 * pick, then any team the order leaves out, a column per round, each round's picks earliest first.
 */
export function picksHeld(board: SeasonBoard, teamIds: readonly string[], rounds: number): PicksHeldRow[] {
  const seat = new Map(board.order.map((id, i) => [id, i]));
  return [...teamIds].sort((a, b) => (seat.get(a) ?? 1e9) - (seat.get(b) ?? 1e9)).map((franchiseId) => ({
    franchiseId,
    rounds: Array.from({ length: rounds }, (_, i) => board.cells.filter((c) => c.ownerId === franchiseId && c.round === i + 1).sort((a, b) => a.slot - b.slot)),
  }));
}
