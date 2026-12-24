/** Each team's season for the Members screen, from the reads the league page already holds. */
import { standingsStarted } from "@shared/hosted/standings";
import { fmtPts, fmtRecord } from "../AppShell";
import { ResultDots, weekResults } from "../CatBoxes";
import type { LeagueStandingsProps } from "../LeagueStandingsCard";
import type { MemberSeason } from "../MembersCard";
import type { useTeamActivity } from "../useTeamActivity";

export function memberSeason(d: LeagueStandingsProps["d"], ta: ReturnType<typeof useTeamActivity>, weekCount: number): MemberSeason {
  const h2h = d.standings?.kind === "h2h";
  const started = !h2h || standingsStarted(d.rows);
  const at = new Map<string, { row: any; place: number }>(d.rows.map((row: any, i: number) => [row.franchiseId, { row, place: i + 1 }]));
  return {
    order: d.rows.map((r: any) => r.franchiseId),
    place: (fid) => (started ? at.get(fid)?.place ?? null : null),
    recordLabel: h2h ? "Record" : "Points",
    record: (fid) => { const r = at.get(fid)?.row; return !r ? "-" : h2h ? fmtRecord(r) : fmtPts(Number(r.points ?? 0)); },
    last5: h2h ? (fid) => <ResultDots seq={weekResults(d.matchups, fid)} slots={Math.min(5, weekCount || 5)} size={9} /> : undefined,
    moves: ta.moves,
    waiver: ta.waiverLabel ? { label: ta.waiverLabel, text: ta.waiverText, value: ta.waiverValue } : null,
  };
}
