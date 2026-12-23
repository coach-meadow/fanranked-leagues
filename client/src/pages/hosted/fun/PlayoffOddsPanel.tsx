/**
 * Playoff Odds (Customize Your League Page, Oct 5 2026): every team's chance to make the playoffs, best first, as
 * the server's simulation reports it (server/hosted/playoffOdds.ts). Display only.
 */
import { usePlayoffOdds } from "./leagueHooks";
import { StandingsGrid, standCell, standName } from "./StandingsGrid";
import { fmtRecord } from "./AppShell";
import { PlayoffLine } from "./CatBoxes";

export function PlayoffOddsPanel({ leagueId, rows, fname, myFranchiseId, onTeam, compact = false }: {
  leagueId: string; rows: any[]; fname: (id: string) => string; myFranchiseId: string | null; onTeam: (id: string) => void; compact?: boolean;
}) {
  const odds = usePlayoffOdds(leagueId);
  const pad = compact ? "px-4" : "px-6";
  if (!odds.ready) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Odds fill in once the schedule and a week of results are in.</div>;
  const rec = new Map<string, any>(rows.map((r) => [r.franchiseId, r]));
  const list = Array.from(odds.map.entries()).sort((a, b) => b[1] - a[1]);
  const top = list[0]?.[1] ?? 0;
  return (
    <StandingsGrid cols={compact ? "20px minmax(0,1fr) 86px 50px" : "28px minmax(0,1fr) 110px 72px"} pad={pad}
      head={[{ label: "#" }, { label: "Team" }, { label: "Record", align: "right" }, { label: "Odds", align: "right" }]}
      rows={list.map(([fid, o], i) => ({
        key: fid, me: fid === myFranchiseId, onClick: () => onTeam(fid),
        after: i + 1 === odds.spots ? <PlayoffLine spots={odds.spots} pad={pad} /> : undefined,
        cells: [...standName(i + 1, fname(fid), fid === myFranchiseId), standCell(rec.get(fid) ? fmtRecord(rec.get(fid)) : "-", false, "whitespace-nowrap text-[12.5px]"), standCell(`${o}%`, o === top, "text-[13px] font-bold")],
      }))}
      note={`${odds.spots} teams make the playoffs. Odds come from simulating the rest of the season on ${odds.basis}.`} />
  );
}
