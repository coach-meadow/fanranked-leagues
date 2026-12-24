/**
 * The standings' Moves and Waiver / FAAB columns, read from
 * GET /api/hosted/leagues/:id/team-activity (server/hosted/teamActivity.ts).
 */
import { useQuery } from "@tanstack/react-query";
import { fmtMoney } from "./numbers";
import { bidLeftNote, waiverColumnLabel, type BidLimit } from "@shared/hosted/waivers";

interface TeamActivity {
  season: number;
  moves: Record<string, number>;
  /** `limit`: what a "faab" league's dollars are, FAAB or a contract league's cap room. */
  waiver: { kind: "priority" | "faab"; byTeam: Record<string, number>; limit?: BidLimit } | null;
}

export function useTeamActivity(leagueId: string) {
  const q = useQuery<TeamActivity>({ queryKey: [`/api/hosted/leagues/${leagueId}/team-activity`], staleTime: 60_000 });
  const a = q.data;
  const w = a?.waiver ?? null;
  return {
    ready: !!a,
    /** This season's moves for a team (0 when none). */
    moves: (fid: string) => a?.moves?.[fid] ?? 0,
    /** "FAAB" in a bidding league ("Cap Room" in a contract league), "Waiver" in a priority league, null when the league has no claim order. */
    waiverLabel: w ? waiverColumnLabel(w.kind, w.limit) : null,
    /** The column's number itself, for sorting. */
    waiverValue: (fid: string): number | null => w?.byTeam?.[fid] ?? null,
    waiverText: (fid: string) => {
      const v = w?.byTeam?.[fid];
      if (v == null) return "-";
      return w!.kind === "faab" ? fmtMoney(v) : String(v);
    },
    /** What each team has left to bid, in a bidding league; null anywhere else. */
    faabLeft: w?.kind === "faab" ? { byTeam: w.byTeam, limit: w.limit } : null,
    waiverNote: w ? (w.kind === "faab" ? bidLeftNote(w.limit) : "Waiver is the claim order a run uses now; 1 claims first.") : "",
  };
}
