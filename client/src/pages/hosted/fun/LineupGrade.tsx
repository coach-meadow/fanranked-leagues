/**
 * Lineup Grade: a team's seated lineup against the hindsight-best one
 * from the same daily pool. The League page's Lineup Grade card shows last week and the season with the week's
 * biggest miss; Lineup Grades lists every team. The server (optimalLineup.lineupGradeView) does every number; these
 * only draw them.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { isPitcherStat } from "@shared/hosted/scoringFormats";
import { LINEUP_GRADE_PENDING, LINEUP_GRADES_PENDING, lineupGradeColumns, lineupGradesNote, missCostText, noMissLine } from "@shared/hosted/lineupGrade";

import { ordinal, fmtStat, fmtPts } from "./AppShell";
import { catLabel, catDayLine, hitterLine, pitcherLine } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { fmtIsoWeekday } from "@shared/hosted/etTime";

const gradesKey = (leagueId: string, franchiseId: string | null) => `/api/hosted/leagues/${leagueId}/lineup-grades${franchiseId ? `?franchiseId=${franchiseId}` : ""}`;

/** The League page's read: a shown card asks for its team, so the card and the table share one read for the member's own team. */
export function useLineupGrades(leagueId: string, franchiseId: string | null) {
  return useQuery<any>({ queryKey: [gradesKey(leagueId, franchiseId)], staleTime: 5 * 60_000 });
}

const pct = (e: number | null | undefined) => (e == null ? "-" : `${Math.round(e)}%`);
/** The day strip's tint: the darker, the closer to the best lineup. */
const dayTint = (e: number | null) => (e == null ? "bg-muted" : e >= 97 ? "bg-primary" : e >= 90 ? "bg-primary/45" : e >= 80 ? "bg-amber-500/55" : "bg-destructive/25 ring-1 ring-inset ring-destructive");
/** A categories league reads the miss in its own categories (the server's `stats`); a points league reads the box line. */
const lineOf = (p: any, cats: string[] | null, sctx: any) => (p.stats && cats ? catDayLine({ played: true, pitcher: p.pitcher, box: p.line, stats: p.stats }, cats.filter((c) => isPitcherStat(c, sctx) === !!p.pitcher), fmtStat, sctx) : p.pitcher ? pitcherLine(p.line) : hitterLine(p.line));
const posOf = (p: any) => (p.positions?.length ? p.positions.join("/") : "");

/** The Lineup Grade card: last week's and the season's efficiency, the rank, the day strip and the biggest miss. */
export function LineupGradeCard({ leagueId, franchiseId, compact = false, head }: { leagueId: string; franchiseId: string; compact?: boolean; /** The phone Section head, drawn only when the card draws. */ head?: ReactNode }) {
  const { data } = useLineupGrades(leagueId, franchiseId);
  // The miss names a league's own category by its label (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const pad = compact ? "px-4" : "px-6";
  if (!data?.applies) return null;
  const row = (data.rows ?? []).find((r: any) => r.franchiseId === franchiseId);
  if (!row || row.efficiency == null) return <>{head}<div className={`border-b border-border ${pad} py-3 text-[12px] text-muted-foreground`}>{LINEUP_GRADE_PENDING}</div></>;
  const week = row.lastWeek;
  const miss = data.miss;
  const cost = missCostText(miss?.cost, (c) => catLabel(c, sctx));
  const teams = data.rows.length;
  const facts = (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <div className="font-display text-[34px] leading-none">{pct(week?.efficiency)}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">{week ? `Week ${week.week}, your lineup vs your best one` : "No finished week yet"}</div>
      </div>
      <div>
        <div className="font-display text-[34px] leading-none text-muted-foreground">{pct(row.efficiency)}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">Season · {ordinal(row.rank)} of {teams}</div>
      </div>
    </div>
  );
  const strip = week?.days?.length ? (
    <div className="mt-3 grid gap-1" style={{ gridTemplateColumns: `repeat(${week.days.length}, minmax(0, 1fr))` }}>
      {week.days.map((d: any) => (
        <div key={d.date} className="text-center" title={`${fmtIsoWeekday(d.date)}: ${pct(d.efficiency)}`}>
          <i className={`block h-2.5 rounded-sm ${dayTint(d.efficiency)}`} aria-hidden />
          <span className="text-[10px] text-muted-foreground">{fmtIsoWeekday(d.date)}</span>
        </div>
      ))}
    </div>
  ) : null;
  const missBlock = miss ? (
    <div className={compact ? "mt-3 border-t border-border pt-3" : ""}>
      <div className="text-[12px] font-bold">Week {week?.week} Biggest Miss</div>
      <MissRow p={miss.sat} tag={`Sat ${fmtIsoWeekday(miss.date)}`} />
      <MissRow p={miss.started} tag="Started" />
      {cost && <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground">{cost}</p>}
    </div>
  ) : week ? <p className={`${compact ? "mt-3 border-t border-border pt-3" : ""} text-[12px] text-muted-foreground`}>{noMissLine(week.week)}</p> : null;
  return (
    <>{head}
    <div className={`border-b border-border ${pad} py-3 text-[13px]`}>
      {compact ? (<>{facts}{strip}{missBlock}</>) : (
        <div className="grid grid-cols-2 gap-6"><div>{facts}{strip}</div>{missBlock}</div>
      )}
    </div>
    </>
  );
}

function MissRow({ p, tag }: { p: any; tag: string }) {
  const sctx = useLeagueScoring();
  const cats = p.stats ? Object.keys(p.stats) : null;
  return (
    <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
      <span className="font-semibold leading-tight [overflow-wrap:anywhere]">{p.name} <span className="text-[11px] font-normal text-muted-foreground">{posOf(p)}</span></span>
      <span className="text-[11px] text-muted-foreground">{tag}</span>
      <span className="col-span-2 text-[12px] tabular-nums text-muted-foreground">{lineOf(p, cats, sctx)}</span>
    </div>
  );
}

/** Lineup Grades: every team's season efficiency and what its bench cost, in grade order. */
export function LineupGradesTable({ leagueId, myFranchiseId, fname, compact = false, onTeam }: { leagueId: string; myFranchiseId: string | null; fname: (id: string) => string; compact?: boolean; onTeam?: (id: string) => void }) {
  const { data } = useLineupGrades(leagueId, myFranchiseId);
  const pad = compact ? "px-4" : "px-6";
  if (!data?.applies) return null;
  const rows = [...(data.rows ?? [])].sort((a: any, b: any) => a.rank - b.rank);
  if (!rows.some((r: any) => r.efficiency != null)) return <div className={`border-b border-border ${pad} py-3 text-[12px] text-muted-foreground`}>{LINEUP_GRADES_PENDING}</div>;
  const points = data.kind === "points";
  const columns = lineupGradeColumns(data.kind, !!data.costs);
  const costCol = columns.cost ? (compact ? columns.cost.short : columns.cost.label) : null;
  const flipCol = columns.flipped ? (compact ? columns.flipped.short : columns.flipped.label) : null;
  const cols = ["32px", "minmax(0,1fr)", compact ? "52px" : "90px", ...(costCol ? [compact ? "64px" : "190px"] : []), ...(flipCol ? [compact ? "56px" : "140px"] : [])].join(" ");
  return (
    <div>
      <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
        <span>#</span><span>Team</span><span className="text-right">Efficiency</span>{costCol && <span className="text-right">{costCol}</span>}{flipCol && <span className="text-right">{flipCol}</span>}
      </div>
      {rows.map((r: any, i: number) => (
        <div key={r.franchiseId} className={`grid items-center border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
          <span className="tabular-nums text-muted-foreground">{r.rank}</span>
          {onTeam ? (
            <button type="button" onClick={() => onTeam(r.franchiseId)} className={`min-w-0 text-left leading-tight [overflow-wrap:anywhere] hover:underline ${r.franchiseId === myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{fname(r.franchiseId)}</button>
          ) : <span className={`min-w-0 leading-tight [overflow-wrap:anywhere] ${r.franchiseId === myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{fname(r.franchiseId)}</span>}
          <span className="text-right tabular-nums font-bold">{pct(r.efficiency)}</span>
          {costCol && <span className="text-right tabular-nums">{points ? fmtPts(r.benchPoints ?? 0) : r.catsLost ?? "-"}</span>}
          {flipCol && <span className="text-right tabular-nums">{r.flipped ?? "-"}</span>}
        </div>
      ))}
      <p className={`${pad} py-2 text-[11px] leading-snug text-muted-foreground`}>
        {lineupGradesNote(data.kind, !!data.costs)}
      </p>
    </div>
  );
}
