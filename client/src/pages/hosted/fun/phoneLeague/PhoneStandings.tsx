/**
 * The phone League tab's Standings: each team's picture, its record under its name, and
 * Pct, GB and Last 5 in columns of one width, with a green rule under the last playoff spot. What the marks mean is behind
 * the "i". The Standings screen keeps the longer rows, with Moves and FAAB (StandingsRows).
 */
import type { ReactNode } from "react";
import { standingsStarted } from "@shared/hosted/standings";
import { fmtPts, fmtRecord, EmptyState, LoadError } from "../AppShell";
import { ResultDots, weekResults } from "../CatBoxes";
import { Card, CardHead } from "../DesktopShell";
import { gbText, usePlayoffOdds } from "../leagueHooks";
import { StandingsInfo, type LeagueStandingsProps } from "../LeagueStandingsCard";
import { pctText } from "../rosterRow";
import { StandingsSkeleton } from "../Skeletons";
import { useTeamActivity } from "../useTeamActivity";
import { PhoneTeamTable, type PhoneTeamRow } from "./PhoneTeamTable";

export function PhoneStandings({ d, divs, myFranchiseId, onTeam, right }: Pick<LeagueStandingsProps, "d" | "divs" | "myFranchiseId" | "onTeam"> & { /** The head's link to the Standings screen. */ right: ReactNode }) {
  const odds = usePlayoffOdds(d.ctx.leagueId);
  const ta = useTeamActivity(d.ctx.leagueId);
  const h2h = d.standings?.kind === "h2h";
  const started = standingsStarted(d.rows);
  const cut = !divs && h2h && odds.ready ? odds.spots : 0;
  const slots = Math.min(5, new Set(d.matchups.map((m: any) => m.week)).size || 5);
  const muted = (v: ReactNode) => <span className="font-normal text-muted-foreground">{v}</span>;
  const row = (r: any, i: number): PhoneTeamRow => {
    const fid = r.franchiseId;
    const star = r.adjusted ? "*" : "";
    return {
      id: fid, name: d.fname(fid), logo: d.flogo(fid), mine: fid === myFranchiseId, cut: cut > 0 && i === cut - 1,
      place: started ? divs?.place.get(fid) ?? i + 1 : "-", lit: started && (!divs || divs.inField.has(fid)),
      sub: h2h ? <span className="whitespace-nowrap">{fmtRecord(r)}{star}</span> : null,
      cells: h2h
        ? [pctText(r.pct), muted(gbText(divs?.leader.get(fid) ?? d.rows[0], r)), d.matchupsQ.isLoading ? null : <ResultDots seq={weekResults(d.matchups, fid)} slots={slots} size={7} />]
        : [<b className="font-semibold">{fmtPts(Number(r.points ?? 0))}{star}</b>, ta.moves(fid)],
    };
  };
  const cols = h2h ? ["Pct", "GB", "Last 5"] : ["Points", "Moves"];
  return (
    <Card>
      <CardHead title="Standings" info={<StandingsInfo s={d.standings} cutSpots={cut} divs={divs} bench={false} ta={ta} />} right={right} />
      {d.standingsQ.isLoading ? <StandingsSkeleton pad="px-0" rows={d.ctx.franchises.length || 10} rowH={51} headH={34} />
        : d.standingsQ.error ? <LoadError pad="px-0" error={d.standingsQ.error} retry={() => d.standingsQ.refetch()} />
        : !d.rows.length ? <EmptyState title="Nothing Scored Yet" line="Standings fill in as weeks finalize." />
        : <PhoneTeamTable width={h2h ? 56 : 72} size={32} cols={cols} onTeam={onTeam} groups={divs ? divs.groups.map((g) => ({ label: g.label, rows: g.rows.map(row) })) : [{ label: null, rows: d.rows.map(row) }]} />}
    </Card>
  );
}
