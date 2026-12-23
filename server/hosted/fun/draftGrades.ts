/**
 * Rookie draft value and grades (hardening plan 5.3): what the pick on the clock is worth in the league's
 * own pick pricing, and, once picks are in, how each team did against the staff dynasty board.
 */
import { asc, eq } from "drizzle-orm";
import { hostedDraftSelections, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { franchiseForDraftPick, totalPicks } from "../../../shared/hosted/draftMath";
import type { HostedDb } from "../core/db";
import { leaguePickValues, defaultRanks, type RankLookup } from "../tradeValues";
import { playerNamesFor } from "../transactions";
import { poolBoardOf, type PoolBoard } from "../pool";

/** Overall pick number to its dollar value, for drafts that spend the league's pick assets. */
export async function pickValuesFor(db: HostedDb, league: any, draft: any): Promise<Record<number, number>> {
  const out: Record<number, number> = {};
  const order: string[] = draft?.draftOrder ?? [];
  if (!order.length || draft.type === "startup") return out;
  const { picks } = await leaguePickValues(db, league);
  const season = Number(league.seasonYear);
  const byKey = new Map<string, number>(picks.map((p: any) => [`${p.season}-${p.round}-${p.originalFranchiseId}`, Number(p.value ?? 0)]));
  const total = totalPicks(draft.rounds, order.length);
  for (let pn = 1; pn <= total; pn++) {
    const original = franchiseForDraftPick(pn, draft);
    const v = byKey.get(`${season}-${Math.ceil(pn / order.length)}-${original}`);
    if (v != null && v > 0) out[pn] = Math.round(v * 10) / 10;
  }
  return out;
}

export interface PickGrade { pickNo: number; round: number; franchiseId: string; playerId: string; name: string; rank: number | null; expected: number; surplus: number; grade: string }
export interface TeamGrade { franchiseId: string; name: string; grade: string; score: number; picks: number; best: PickGrade | null }
export interface DraftGrades { complete: boolean; basis: string; picks: PickGrade[]; teams: TeamGrade[] }

/** Letter from a surplus measured in picks per pick made, scaled by the draft's size. */
export function letterFor(surplusPct: number): string {
  if (surplusPct >= 15) return "A";
  if (surplusPct >= 5) return "B";
  if (surplusPct > -5) return "C";
  if (surplusPct > -15) return "D";
  return "F";
}

/** The board each draft grades against, as the grades sheet names it: the board its pool is ordered by. */
const BASIS: Record<PoolBoard, string> = { dynasty: "staff dynasty board", season_long: "season-long consensus board" };

/** A keeper seated in a draft slot, or a slot a keeper cost spent with nobody in it (madeBy "keeper", a "forfeit:" id). */
export const isKeeperSlot = (s: { madeBy?: string | null; playerId: string }) => s.madeBy === "keeper" || String(s.playerId).startsWith("forfeit:");

/**
 * Every pick against the board: a player taken later than the board would take him is a steal. Keepers and forfeited
 * slots are not picks: they stay out of the graded picks, each team's grade, Best Value and the
 * field every pick is measured against, and each pick's place skips the keeper slots before it. A draft with no
 * keepers grades exactly as before.
 */
export async function draftGrades(db: HostedDb, league: any, draft: any, opts: { ranks?: RankLookup } = {}): Promise<DraftGrades> {
  const ranks = opts.ranks ?? (await defaultRanks());
  const board = poolBoardOf(draft.poolFilter);
  const basis = BASIS[board];
  const rows: any[] = await (db as any).select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
  const complete = draft.status === "complete";
  // Each real pick's place among the picks: its pick number less the keeper slots before it.
  const place = new Map<number, number>();
  let skipped = 0;
  const sel = rows.filter((s) => {
    if (isKeeperSlot(s)) { skipped++; return false; }
    place.set(Number(s.pickNo), Number(s.pickNo) - skipped);
    return true;
  });
  if (!sel.length) return { complete, basis, picks: [], teams: [] };
  const names = await playerNamesFor(db, sel.map((s) => s.playerId));
  const franchises: any[] = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const fname = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
  const rankOf = board === "season_long" ? (id: string) => ranks.seasonLong?.get(id) ?? null : (id: string) => ranks.staff.get(id) ?? ranks.dynasty.get(id) ?? null;
  const n = sel.length;
  // Where the board would have taken each drafted player, among the players actually drafted.
  const ordered = sel.map((s) => ({ id: s.playerId, rank: rankOf(s.playerId), pickNo: s.pickNo })).sort((a, b) => (a.rank ?? 9e9) - (b.rank ?? 9e9) || a.pickNo - b.pickNo);
  const expected = new Map<string, number>(ordered.map((x, i) => [x.id, i + 1]));
  const picks: PickGrade[] = sel.map((s) => {
    const rank = rankOf(s.playerId);
    const exp = expected.get(s.playerId) ?? n;
    const surplus = rank == null ? 0 : (place.get(Number(s.pickNo)) ?? Number(s.pickNo)) - exp;
    return { pickNo: s.pickNo, round: s.round, franchiseId: s.franchiseId, playerId: s.playerId, name: names[s.playerId] ?? s.playerId, rank, expected: exp, surplus, grade: rank == null ? "C" : letterFor((surplus / n) * 100) };
  });
  const teams: TeamGrade[] = franchises.map((f) => {
    const mine = picks.filter((p) => p.franchiseId === f.id);
    const graded = mine.filter((p) => p.rank != null);
    const score = graded.length ? (graded.reduce((s, p) => s + p.surplus, 0) / graded.length / n) * 100 : 0;
    const best = mine.length ? mine.reduce((m, p) => (p.surplus > m.surplus ? p : m)) : null;
    return { franchiseId: f.id, name: f.name, grade: mine.length ? letterFor(score) : "", score: Math.round(score * 10) / 10, picks: mine.length, best };
  }).filter((t) => t.picks > 0).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { complete, basis, picks, teams };
}
