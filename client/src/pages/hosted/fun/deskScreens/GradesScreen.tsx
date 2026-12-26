/**
 * Lineup Grades, the full screen on a computer: every team's points started and left on the bench as
 * one bar, beside the viewer's own last week by day with every other team marked on each day's bar. Every figure is the
 * Lineup Grade read's own (shared/hosted/lineupGrade.ts).
 */
import { useState, type ReactNode } from "react";
import { fmtIsoMonthDay, fmtIsoWeekday } from "@shared/hosted/etTime";
import { efficiencyRanks, gradeBarNote, leftOnBench, LINEUP_GRADE_HOW, LINEUP_GRADE_PENDING, LINEUP_GRADE_READS, LINEUP_GRADES_PENDING, lineupGradeColumns, lineupGradesNote, missCostText, noMissLine } from "@shared/hosted/lineupGrade";
import { fmtInt, LoadError, ordinal } from "../AppShell";
import { Card, CardHead, DeskTable, type DeskSort } from "../DesktopShell";
import { FrameBand, KeyMark, LeagueFrameProvider, MY_ROW } from "../leagueFrame";
import { useLeagueScoring } from "../leagueScoring";
import { TeamMark } from "../leagueTeamParts";
import { MissLine, pct, useLineupGrades } from "../LineupGrade";
import { catLabel } from "../rosterRow";
import { CardRowsSkeleton } from "../Skeletons";
import { RankNum } from "../teamRows";
import { Big } from "./parts";

const TRACK = "#E7EBF1", BENCH = "#C3CBD6";
interface Props { leagueId: string; myFranchiseId: string | null; fname: (id: string) => string; flogo: (id: string) => string | null | undefined; onTeam: (id: string) => void; back: ReactNode }

export function GradesScreen(p: Props) {
  const { data, isLoading, error, refetch } = useLineupGrades(p.leagueId, p.myFranchiseId);
  const rows: any[] = data?.rows ?? [];
  const mine = rows.find((r) => r.franchiseId === p.myFranchiseId);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
      <div className="min-w-0">
        {data?.applies && rows.some((r) => r.efficiency != null) ? <AllTeams {...p} data={data} rows={rows} /> : (
          <Card>
            <CardHead title="Lineup Grades" right={p.back} />
            {isLoading ? <CardRowsSkeleton pad="px-5" rows={10} rowH={49} label="Loading the lineup grades." /> : error ? <LoadError pad="px-5" error={error} retry={() => refetch()} />
              : <p className="px-5 py-3.5 text-[13px] text-muted-foreground">{data?.applies ? LINEUP_GRADES_PENDING : "This league has no lineup grades."}</p>}
          </Card>
        )}
      </div>
      {data?.applies && mine && <LeagueFrameProvider value="open"><div className="min-w-0"><MyGrade data={data} rows={rows} row={mine} fname={p.fname} /></div></LeagueFrameProvider>}
    </div>
  );
}

function AllTeams({ myFranchiseId, fname, flogo, onTeam, back, data, rows }: Props & { data: any; rows: any[] }) {
  const [sort, setSort] = useState<DeskSort>({ key: "efficiency", dir: "desc" });
  const columns = lineupGradeColumns(data.kind ?? "categories", !!data.costs);
  // A points league's bench points are the bar's own gray end.
  const cost = data.kind === "points" ? null : columns.cost;
  const top = Math.max(1, ...rows.map((r) => r.optimal ?? 0));
  const figure = (r: any): number | null => (sort.key === "cost" ? r.catsLost : sort.key === "flipped" ? r.flipped : sort.key === "bar" ? r.actual : r.efficiency) ?? null;
  // A team with no figure stays last either way; a tie keeps the grade order.
  const sorted = [...rows].sort((a, b) => {
    const x = figure(a), y = figure(b);
    if (x == null || y == null) return x === y ? a.rank - b.rank : x == null ? 1 : -1;
    return (sort.dir === "asc" ? x - y : y - x) || a.rank - b.rank;
  });
  const onSort = (key: string) => setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" }));
  const seg = (n: number, background: string, color: string) => <i className="flex h-full items-center justify-center overflow-hidden not-italic text-[12px] font-semibold tabular-nums" style={{ width: `${(100 * n) / top}%`, background, color }}>{n / top > 0.09 ? fmtInt(n) : ""}</i>;
  return (
    <Card>
      <CardHead title="Lineup Grades" info={<><KeyMark style={{ background: "#1C3155" }}>Points started (yours in green)</KeyMark><KeyMark style={{ background: BENCH }}>Points left on the bench</KeyMark><span>{gradeBarNote(data.kind)}</span><span>{lineupGradesNote(data.kind, !!data.costs)}</span></>}
        right={<><span className="text-[12px] text-muted-foreground">Season to Date</span>{back}</>} />
      <div className="[&_td]:!bg-transparent [&_td]:!py-[9px] [&_td_button]:!whitespace-nowrap"><DeskTable sort={sort} onSort={onSort}
        cols={[{ key: "n", label: "#", width: "46px", noSort: true }, { key: "team", label: "Team", noSort: true }, { key: "bar", label: "Points Started and Left on the Bench", width: "240px" }, { key: "efficiency", label: "Efficiency", align: "r" },
          ...(cost ? [{ key: "cost", label: cost.short, align: "r" as const }] : []), ...(columns.flipped ? [{ key: "flipped", label: columns.flipped.label, align: "r" as const }] : [])]}
        rows={sorted.map((r) => {
          const me = r.franchiseId === myFranchiseId, bench = leftOnBench(r);
          return { key: r.franchiseId, className: me ? MY_ROW : "", cells: {
            n: <RankNum n={r.efficiency == null ? "-" : r.rank} />,
            team: <TeamMark id={r.franchiseId} name={fname(r.franchiseId)} logo={flogo(r.franchiseId)} size={30} onTeam={onTeam} />,
            bar: <span role="img" aria-label={`${fmtInt(r.actual)} points started, ${fmtInt(bench)} left on the bench`} className="flex h-[22px] w-[220px] overflow-hidden rounded" style={{ background: TRACK }}>{seg(r.actual, me ? "var(--brand-ink)" : "#1C3155", "#fff")}{seg(bench, BENCH, "#1A2233")}</span>,
            efficiency: <b>{pct(r.efficiency)}</b>, cost: r.catsLost ?? "-", flipped: r.flipped ?? "-",
          } };
        })} /></div>
    </Card>
  );
}

const DAY_GRID = "34px minmax(0,1fr) 40px 36px";

function MyGrade({ data, rows, row, fname }: { data: any; rows: any[]; row: any; fname: (id: string) => string }) {
  const sctx = useLeagueScoring();
  const week = row.lastWeek, miss = data.miss;
  const days: { date: string; efficiency: number | null }[] = week?.days ?? [];
  // A week longer than seven days (the All-Star break) says its dates: two Mondays would read alike.
  const long = days.length > 7;
  const grid = { gridTemplateColumns: long ? DAY_GRID.replace("34px", "44px") : DAY_GRID };
  const cost = missCostText(miss?.cost, (c) => catLabel(c, sctx));
  const head = <CardHead title="My Lineup Grade" info={<><KeyMark className="h-2.5 w-4 rounded-[2px]" style={{ background: "#1C3155" }}>You</KeyMark><KeyMark className="h-[9px] w-[9px] rounded-full" style={{ background: "#9AA7BA" }}>Every other team. Hover a dot for its name.</KeyMark><span>{LINEUP_GRADE_HOW}</span><span>{LINEUP_GRADE_READS}</span></>} />;
  if (row.efficiency == null) return <Card>{head}<p className="py-3 text-[13px] text-muted-foreground">{LINEUP_GRADE_PENDING}</p></Card>;
  return (
    <Card>
      {head}
      <div className="flex border-b border-border"><Big n={pct(week?.efficiency)} label={week ? `Week ${week.week}` : "No Finished Week Yet"} /><Big n={pct(row.efficiency)} label={`Season, ${ordinal(row.rank)} of ${rows.length}`} /></div>
      {days.length > 0 && (
        <div className="py-3 text-[12px]" data-testid="grade-days">
          <div className="mb-1 grid items-center gap-2 font-semibold text-muted-foreground" style={grid}><span /><span /><span className="text-right">You</span><span className="text-right">Rank</span></div>
          {days.map((d) => {
            const all = rows.map((r) => ({ franchiseId: r.franchiseId as string, efficiency: (r.lastWeek?.days ?? []).find((x: any) => x.date === d.date)?.efficiency ?? null }));
            return (
              <div key={d.date} className="grid items-center gap-2 py-1.5" style={grid} data-testid="grade-day">
                <span className="text-muted-foreground">{long ? fmtIsoMonthDay(d.date) : fmtIsoWeekday(d.date)}</span>
                <span className="relative block h-4 rounded" style={{ background: TRACK }}>
                  {d.efficiency != null && <i className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.min(100, d.efficiency)}%`, background: "#1C3155" }} />}
                  {all.filter((o) => o.franchiseId !== row.franchiseId && o.efficiency != null).map((o) => { const words = `${fname(o.franchiseId)} ${pct(o.efficiency)}`; return <i key={o.franchiseId} role="img" aria-label={words} title={words} className="absolute top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white" style={{ left: `${Math.min(100, o.efficiency!)}%`, background: "#9AA7BA" }} />; })}
                </span>
                <b className="text-right text-[13px] tabular-nums">{pct(d.efficiency)}</b>
                <span className="text-right tabular-nums text-muted-foreground">{d.efficiency == null ? "-" : ordinal(efficiencyRanks(all).get(row.franchiseId)!)}</span>
              </div>
            );
          })}
        </div>
      )}
      {week && (miss ? (
        <>
          <FrameBand className="justify-between border-t"><span>Week {week.week} Biggest Miss</span><span className="font-normal">{fmtIsoWeekday(miss.date)}, {fmtIsoMonthDay(miss.date)}</span></FrameBand>
          <div className="border-b border-border/70 pb-2.5 text-[13px]"><MissLine p={miss.sat} tag="On the Bench" /></div>
          <div className="border-b border-border/70 pb-2.5 text-[13px]"><MissLine p={miss.started} tag="Started" /></div>
          {cost && <p className="py-2.5 text-[13px] leading-snug">{cost}</p>}
        </>
      ) : <p className="border-t border-border py-2.5 text-[13px] text-muted-foreground">{noMissLine(week.week)}</p>)}
    </Card>
  );
}
