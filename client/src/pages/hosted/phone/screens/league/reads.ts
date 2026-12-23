/**
 * Slice H3: the league reads the League, Standings and Matchups screens share, through today's query keys
 * (useDynasty in fun/DynastyLeague.tsx reads the same three, so the cache answers once for both). Names, records and
 * places are read here the way today's page words them (DynastyLeague recordLineOf, useDynasty fname).
 */
import { useQuery } from "@tanstack/react-query";
import { fmtRecord, fmtPts, ordinal } from "../../../fun/numbers";
import type { HostedScreenCtx } from "../../types";
import { managerWord } from "./format";

/** A matchup with its week's live tally laid over it, until it is final: today's one rule (fun/liveMatchup.ts). */
export { withLive } from "../../../fun/liveMatchup";

export function useLeagueData(ctx: HostedScreenCtx) {
  const id = ctx.leagueId;
  const league = ctx.league ?? {};
  const standingsQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${id}/standings`] });
  const matchupsQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${id}/matchups`] });
  const scoreboardQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${id}/scoreboard`], enabled: league.state === "in_season" });
  const franchises: any[] = ctx.franchises ?? [];
  const s = standingsQ.data;
  const rows: any[] = s?.kind === "roto" ? s.standings?.totals ?? [] : s?.standings ?? [];
  const matchups: any[] = matchupsQ.data?.matchups ?? [];
  const live = scoreboardQ.data ?? null;
  const fname = (fid: string) => { const i = franchises.findIndex((f) => f.id === fid); const n = String(franchises[i]?.name ?? "").trim(); return n || (i >= 0 ? `Team ${i + 1}` : "A team"); };
  const rankOf = new Map<string, number>(rows.map((r, i) => [r.franchiseId, i + 1]));
  const recOf = new Map<string, any>(rows.map((r) => [r.franchiseId, r]));
  const h2hStand = s?.kind === "h2h";
  /** "239-127-30" (or "812.5 pts"). */
  const recordOf = (fid: string): string | null => { const r = recOf.get(fid); return r ? (h2hStand ? fmtRecord(r) : `${fmtPts(Number(r.points ?? 0))} pts`) : null; };
  /** "1st" */
  const placeOf = (fid: string): string | null => (rankOf.has(fid) ? ordinal(rankOf.get(fid)!) : null);
  const manager = (fid: string) => managerWord(franchises.find((f) => f.id === fid), ctx.myFranchiseId);
  return { standings: s, rows, matchups, live, standingsQ, matchupsQ, fname, recordOf, placeOf, rankOf, manager, h2hStand };
}
export type LeagueData = ReturnType<typeof useLeagueData>;
