/**
 * Lineup Grade: a team's seated lineup against the hindsight-best one
 * from the same daily pool. The League page's Lineup Grade card shows last week and the season with the week's
 * biggest miss; Lineup Grades lists every team. The server (optimalLineup.lineupGradeView) does every number; these
 * only draw them.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { isPitcherStat } from "@shared/hosted/scoringFormats";
import { LINEUP_GRADE_HOW, LINEUP_GRADE_PENDING, LINEUP_GRADE_READS, LINEUP_GRADES_PENDING, lineupGradeColumns, lineupGradesNote, missCostText, noMissLine } from "@shared/hosted/lineupGrade";

import { Avatar, ordinal, fmtStat, fmtPts } from "./AppShell";
import { Card, CardHead, DeskTable, type DeskSort } from "./DesktopShell";
import { MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { CardRowsSkeleton } from "./Skeletons";
import { teamInitials } from "./teamInitials";
import { TeamBadge } from "@/components/ui/team-badge";
import { catLabel, catDayLine, hitterLine, pitcherLine } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { fmtIsoMonthDay, fmtIsoWeekday } from "@shared/hosted/etTime";

const gradesKey = (leagueId: string, franchiseId: string | null) => `/api/hosted/leagues/${leagueId}/lineup-grades${franchiseId ? `?franchiseId=${franchiseId}` : ""}`;

/** The League page's read: a shown card asks for its team, so the card and the table share one read for the member's own team. */
export function useLineupGrades(leagueId: string, franchiseId: string | null, enabled = true) {
  return useQuery<any>({ queryKey: [gradesKey(leagueId, franchiseId)], staleTime: 5 * 60_000, enabled });
}

export const pct = (e: number | null | undefined) => (e == null ? "-" : `${Math.round(e)}%`);
/** The day strip's tint: the darker, the closer to the best lineup. */
const dayTint = (e: number | null) => (e == null ? "bg-muted" : e >= 97 ? "bg-primary" : e >= 90 ? "bg-primary/45" : e >= 80 ? "bg-amber-500/55" : "bg-destructive/25 ring-1 ring-inset ring-destructive");
/** A categories league reads the miss in its own categories (the server's `stats`); a points league reads the box line. */
const lineOf = (p: any, cats: string[] | null, sctx: any) => (p.stats && cats ? catDayLine({ played: true, pitcher: p.pitcher, box: p.line, stats: p.stats }, cats.filter((c) => isPitcherStat(c, sctx) === !!p.pitcher), fmtStat, sctx) : p.pitcher ? pitcherLine(p.line) : hitterLine(p.line));
const posOf = (p: any) => (p.positions?.length ? p.positions.join("/") : "");

/** The Lineup Grade card: last week's and the season's efficiency, the rank, the days and the biggest miss. The desktop
 *  League tab draws its own card; `compact` is the phone's section with its day strip.
 */
export function LineupGradeCard({ compact = false, head, onAll, ...team }: { leagueId: string; franchiseId: string; compact?: boolean; /** The phone Section head, drawn only when the card draws. */ head?: ReactNode; /** Desktop: opens every team's grades. */ onAll?: () => void }) {
  return compact ? <PhoneGrade {...team} head={head} /> : <GradeBars {...team} onAll={onAll} />;
}

function PhoneGrade({ leagueId, franchiseId, head }: { leagueId: string; franchiseId: string; head?: ReactNode }) {
  const { data } = useLineupGrades(leagueId, franchiseId);
  // The miss names a league's own category by its label (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const pad = "px-4";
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
    <div className="mt-3 border-t border-border pt-3">
      <div className="text-[12px] font-bold">Week {week?.week} Biggest Miss</div>
      <MissRow p={miss.sat} tag={`Sat ${fmtIsoWeekday(miss.date)}`} />
      <MissRow p={miss.started} tag="Started" />
      {cost && <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground">{cost}</p>}
    </div>
  ) : week ? <p className="mt-3 border-t border-border pt-3 text-[12px] text-muted-foreground">{noMissLine(week.week)}</p> : null;
  return (
    <>{head}
    <div className={`border-b border-border ${pad} py-3 text-[13px]`}>
      {facts}{strip}{missBlock}
    </div>
    </>
  );
}

/** A share of a hundred as a bar; an empty track when there is nothing to grade. */
function Share({ e, mine = false, className = "" }: { e: number | null | undefined; mine?: boolean; className?: string }) {
  return <span aria-hidden className={`block h-2 overflow-hidden rounded bg-border ${className}`}>{e != null && e > 0 && <i className={`block h-full rounded ${mine ? "bg-primary" : "bg-secondary dark:bg-[#7F97BF]"}`} style={{ width: `${Math.min(100, e)}%` }} />}</span>;
}

function GradeBars({ leagueId, franchiseId, onAll }: { leagueId: string; franchiseId: string; onAll?: () => void }) {
  const { data, isLoading } = useLineupGrades(leagueId, franchiseId);
  const sctx = useLeagueScoring();
  const pad = useFramePad();
  // One column in the side rail; the grade beside the miss where the card is wide.
  const rail = useLeagueFrame() === "open";
  const card = (body: ReactNode) => (
    <Card>
      <CardHead title="Lineup Grade" info={<><span>{LINEUP_GRADE_HOW}</span><span>{LINEUP_GRADE_READS}</span></>}
        right={onAll && data?.applies ? <button type="button" onClick={onAll} className="text-[12px] font-semibold text-primary hover:underline">All Teams <span aria-hidden>›</span></button> : undefined} />
      {body}
    </Card>
  );
  if (isLoading) return card(<CardRowsSkeleton pad={pad} rows={7} rowH={36} label="Loading the lineup grade." />);
  if (!data?.applies) return null;
  const row = (data.rows ?? []).find((r: any) => r.franchiseId === franchiseId);
  if (!row || row.efficiency == null) return card(<p className={`${pad} py-3 text-[13px] text-muted-foreground`}>{LINEUP_GRADE_PENDING}</p>);
  const week = row.lastWeek;
  const days: { date: string; efficiency: number | null }[] = week?.days ?? [];
  // A week longer than seven days (the All-Star break) says its dates: two Mondays would read alike.
  const dayName = days.length > 7 ? fmtIsoMonthDay : fmtIsoWeekday;
  const miss = data.miss;
  const cost = missCostText(miss?.cost, (c) => catLabel(c, sctx));
  return card(
    <div className={rail ? "" : "grid grid-cols-2"}>
      <div className={`${pad} py-3.5`}>
        <div className="flex gap-7">
          <div>
            <div className="font-display text-[34px] leading-none text-secondary dark:text-foreground">{pct(week?.efficiency)}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">{week ? `Week ${week.week}` : "No finished week yet"}</div>
          </div>
          <div>
            <div className="font-display text-[34px] leading-none text-muted-foreground">{pct(row.efficiency)}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">Season, {ordinal(row.rank)} of {data.rows.length}</div>
          </div>
        </div>
        {days.length > 0 && (
          <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-[5px] text-[12px] leading-[18px]" data-testid="grade-days">
            {days.map((d) => (
              <div key={d.date} className="contents" data-testid="grade-day">
                <span className="text-muted-foreground">{dayName(d.date)}</span>
                <Share e={d.efficiency} />
                <span className={`text-right tabular-nums ${d.efficiency == null ? "text-muted-foreground" : ""}`}>{pct(d.efficiency)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {week && (
        <div className={`${pad} py-3.5 text-[13px] ${rail ? "border-t border-border" : "border-l border-border"}`}>
          {miss ? (
            <>
              <div className="text-[12px] font-semibold text-muted-foreground">Week {week.week} Biggest Miss, {fmtIsoWeekday(miss.date)} {fmtIsoMonthDay(miss.date)}</div>
              <MissLine p={miss.sat} tag="On the Bench" />
              <MissLine p={miss.started} tag="Started" />
              {cost && <p className="mt-2.5 leading-snug">{cost}</p>}
            </>
          ) : <p className="text-muted-foreground">{noMissLine(week.week)}</p>}
        </div>
      )}
    </div>,
  );
}

export function MissLine({ p, tag }: { p: any; tag: string }) {
  const sctx = useLeagueScoring();
  return (
    <div className="mt-2">
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <PlayerName id={p.id} name={p.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary hover:underline" />
          <span className="text-[11.5px] text-muted-foreground">{posOf(p)}</span>
          {p.team && <TeamBadge team={p.team} />}
        </span>
        <span className="shrink-0 text-[12px] leading-[19px] text-muted-foreground">{tag}</span>
      </div>
      <div className="mt-0.5 text-[12px] leading-snug tabular-nums text-muted-foreground">{lineOf(p, p.stats ? Object.keys(p.stats) : null, sctx)}</div>
    </div>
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

/** Lineup Grades: every team's season efficiency and what its bench cost, in grade order. The desktop card is a table
 *  that sorts on its figures; `compact` is the phone's list.
 */
export function LineupGradesTable({ compact = false, flogo, ...p }: { leagueId: string; myFranchiseId: string | null; fname: (id: string) => string; flogo?: (id: string) => string | null; compact?: boolean; onTeam?: (id: string) => void }) {
  return compact ? <PhoneGrades {...p} /> : <GradesCard {...p} flogo={flogo} />;
}

type GradeSort = "efficiency" | "cost" | "flipped";

function GradesCard({ leagueId, myFranchiseId, fname, flogo, onTeam }: { leagueId: string; myFranchiseId: string | null; fname: (id: string) => string; flogo?: (id: string) => string | null; onTeam?: (id: string) => void }) {
  const { data, isLoading } = useLineupGrades(leagueId, myFranchiseId);
  const pad = useFramePad();
  const rail = useLeagueFrame() === "open";
  const [sort, setSort] = useState<DeskSort>({ key: "efficiency", dir: "desc" });
  if (!isLoading && !data?.applies) return null;
  const rows: any[] = data?.rows ?? [];
  const graded = rows.some((r) => r.efficiency != null);
  const points = data?.kind === "points";
  const columns = lineupGradeColumns(data?.kind ?? "categories", !!data?.costs);
  const figure = (r: any, key: string): number | null => (key === "cost" ? (points ? r.benchPoints : r.catsLost) : key === "flipped" ? r.flipped : r.efficiency) ?? null;
  // Teams with no figure stay last either way; a tie keeps the grade order.
  const sorted = [...rows].sort((a, b) => {
    const x = figure(a, sort.key), y = figure(b, sort.key);
    if (x == null || y == null) return x === y ? a.rank - b.rank : x == null ? 1 : -1;
    return (sort.dir === "asc" ? x - y : y - x) || a.rank - b.rank;
  });
  const onSort = (key: string) => setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key: key as GradeSort, dir: "desc" }));
  return (
    <Card>
      <CardHead title="Lineup Grades" info={graded ? lineupGradesNote(data.kind, !!data.costs) : undefined} right={<span className="text-[12px] text-muted-foreground">Season to Date</span>} />
      {isLoading ? <CardRowsSkeleton pad={pad} rows={10} rowH={46} label="Loading the lineup grades." />
        : !graded ? <p className={`${pad} py-3 text-[13px] text-muted-foreground`}>{LINEUP_GRADES_PENDING}</p>
        : (
          // The arrow marks the sorted column; its tint is left off so the bars and the member's own row read clean.
          <div className="[&_td]:!bg-transparent"><DeskTable titleCaseHeads sort={sort} onSort={onSort}
            cols={[{ key: "n", label: "#", width: "44px", noSort: true }, { key: "team", label: "Team", noSort: true }, { key: "efficiency", label: "Efficiency", align: "r" },
              ...(columns.cost ? [{ key: "cost", label: columns.cost.short, align: "r" as const }] : []), ...(columns.flipped ? [{ key: "flipped", label: rail ? columns.flipped.short : columns.flipped.label, align: "r" as const }] : [])]}
            rows={sorted.map((r) => {
              const mine = r.franchiseId === myFranchiseId, name = fname(r.franchiseId);
              const label = <><Avatar text={teamInitials(name)} src={flogo?.(r.franchiseId)} size={28} title={name} teamId={r.franchiseId} /><span className="whitespace-normal font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{name}</span></>;
              return {
                key: r.franchiseId, className: mine ? MY_ROW : "",
                cells: {
                  n: <span className="font-display text-[20px] leading-none text-primary">{r.efficiency == null ? "-" : r.rank}</span>,
                  team: onTeam ? <button type="button" onClick={() => onTeam(r.franchiseId)} className="flex items-center gap-2.5 text-left hover:underline">{label}</button> : <span className="flex items-center gap-2.5">{label}</span>,
                  efficiency: <span className="inline-flex items-center gap-2.5">{!rail && <Share e={r.efficiency} mine={mine} className="w-[110px]" />}<b className="min-w-[36px]">{pct(r.efficiency)}</b></span>,
                  cost: points ? fmtPts(r.benchPoints ?? 0) : r.catsLost ?? "-",
                  flipped: r.flipped ?? "-",
                },
              };
            })} /></div>
        )}
    </Card>
  );
}

function PhoneGrades({ leagueId, myFranchiseId, fname, onTeam }: { leagueId: string; myFranchiseId: string | null; fname: (id: string) => string; onTeam?: (id: string) => void }) {
  const { data } = useLineupGrades(leagueId, myFranchiseId);
  const pad = "px-4";
  if (!data?.applies) return null;
  const rows = [...(data.rows ?? [])].sort((a: any, b: any) => a.rank - b.rank);
  if (!rows.some((r: any) => r.efficiency != null)) return <div className={`border-b border-border ${pad} py-3 text-[12px] text-muted-foreground`}>{LINEUP_GRADES_PENDING}</div>;
  const points = data.kind === "points";
  const columns = lineupGradeColumns(data.kind, !!data.costs);
  const costCol = columns.cost ? columns.cost.short : null;
  const flipCol = columns.flipped ? columns.flipped.short : null;
  const cols = ["32px", "minmax(0,1fr)", "52px", ...(costCol ? ["64px"] : []), ...(flipCol ? ["56px"] : [])].join(" ");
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
