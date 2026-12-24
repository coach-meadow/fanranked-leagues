/**
 * This Week on the desktop Matchups tab: one matchup's head and categories, its box score, the
 * week's other matchups as the League tab's strips and the bracket beside them. A points league reads its two lineups
 * slot by slot with where the points came from and the week's scores in the side column.
 */
import { useState, type ReactNode } from "react";
import { scoringContext } from "@shared/hosted/scoringFormats";
import { dayCategoryRows, dayGamesLine } from "@shared/hosted/teamDayTotals";
import { finalStatusLabel, resultAdjustmentNote } from "@shared/hosted/commishOverrides";
import { matchupOrder, sideTotals, teamGamesFirst } from "@shared/hosted/matchupOrder";
import { NO_SCHEDULE_LINE, ONE_WIN_GAME_LEGEND, ONE_WIN_SCORE_LEGEND, rowsToDraw } from "@shared/hosted/seasonSchedule";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { OPTIMAL_NOTE } from "@shared/hosted/scoringExtras";
import { Avatar, FOCUS, Loading, etToday, fmtDay, fmtPts, fmtStat } from "../AppShell";
import { CommishNotes } from "../CommishDecisions";
import { Card, CardHead } from "../DesktopShell";
import { FrameBand, LeagueFrameProvider, Segmented } from "../leagueFrame";
import { bigScore } from "../leagueHooks";
import { MatchupRows, TrimmedNote, weekRows, weekStatus } from "../LeagueHome";
import { matchupCatRows, useMatchupRecap } from "../MatchupDetail";
import { DayPoints, DayWait, LineupRows, MedianCellText, TeamBox, dayCells, pointsSummary, useMatchupDay, weekCells, type SummaryRow } from "../PointsMatchup";
import { matchupRecapKey, useIntent } from "../prefetch";
import { catDayLine } from "../rosterRow";
import { MatchupExtras } from "../ScoringExtras";
import { teamInitials } from "../teamInitials";
import { LiveBadge } from "../useLiveScores";
import { BoxScore } from "./BoxScore";
import { CatLines } from "./CatLines";
import { MiniStepper, PageTabs, VsHead, WeekSteps, type MatchupsPage } from "./parts";

type Side = "a" | "b";

export function WeekView({ p, bracket }: { p: MatchupsPage; /** The playoff bracket, null where the league has none. */ bracket: ReactNode }) {
  const w = weekRows(p.d, p.week);
  const rows = w.rows.filter((m: any) => m.franchiseB);
  const mine = (m: any) => !!p.me && (m.franchiseA === p.me || m.franchiseB === p.me);
  const m = rows.find((x: any) => x.id === p.picked) ?? rows.find(mine) ?? rows[0];
  if (!m) return <Card><CardHead title={p.weekLabel(p.week)} right={<WeekSteps p={p} matchup={w.rows[0]} />} /><PageTabs p={p} /><div className="px-5 py-4 text-[13px] text-muted-foreground">{p.d.matchups.length ? "No matchups this week." : NO_SCHEDULE_LINE}</div></Card>;
  const rail = (node: ReactNode) => <LeagueFrameProvider value="open">{node}</LeagueFrameProvider>;
  if (p.points) return <PointsWeek p={p} m={m} week={w} bracket={bracket} rail={rail} />;
  const strips = <Strips p={p} week={w} picked={m.id} />;
  return (
    <>
      <CatsWeek p={p} m={m} week={w} />
      {bracket && !p.oneWin
        ? <div className="grid items-start gap-6" style={{ gridTemplateColumns: "minmax(0,1fr) 380px" }}><div className="min-w-0">{strips}</div><div className="min-w-0">{rail(bracket)}</div></div>
        : <>{strips}{bracket}</>}
    </>
  );
}

/** The matchup's recap (or its preview), the status under the score, and which side reads on the left. */
function useMatchup(p: MatchupsPage, m: any) {
  const q = useMatchupRecap(p.league.id, m);
  const d = q.data;
  const ready = !!d && (q.started || !!d.result);
  const result = ready ? d.result : null;
  const first: Side = matchupOrder({ ...m, result }, p.me).leftSide;
  const status = !d ? "" : q.done ? finalStatusLabel(result) : q.connected && q.started ? <LiveBadge /> : q.started ? "Live" : "Preview";
  return { q, d, ready, result, first, status, dim: q.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity" };
}

const other = (s: Side): Side => (s === "a" ? "b" : "a");

/** The Week | Day switch with the day's arrows. */
function DayControl({ day, dates = false }: { day: ReturnType<typeof useMatchupDay>; /** Week says its dates beside the switch. */ dates?: boolean }) {
  const c = day.control(undefined, dates);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-2.5">
      <Segmented label="Week or Day" items={[{ key: "week", label: "Week" }, { key: "day", label: "Day" }]} active={c.mode} onChange={c.setMode} />
      {c.mode === "day" ? <MiniStepper label={c.label} onPrev={c.onPrev} onNext={c.onNext} /> : <span className="text-[13px] font-semibold">{c.label}</span>}
    </div>
  );
}

function NotStarted({ q, d }: { q: ReturnType<typeof useMatchupRecap>; d: any }) {
  if (q.isError) return <div className="px-5 py-3 text-[13px] text-destructive">The matchup did not load.</div>;
  return q.isLoading || !d ? <Loading pad="px-5" /> : <div className="px-5 py-3 text-[13px] text-muted-foreground">{d.line ?? "Not started."}</div>;
}

function CatsWeek({ p, m, week }: { p: MatchupsPage; m: any; week: ReturnType<typeof weekRows> }) {
  const { q, d, ready, result, first, status, dim } = useMatchup(p, m);
  const day = useMatchupDay(p.league.id, m, first, false);
  const cats: string[] = p.cats.length ? p.cats : d?.cats ?? [];
  const sctx = scoringContext(d?.scoring ?? {});
  const boxed = ready && !!d.a?.box && !!d.b?.box;
  const names = { a: String(d?.a?.name ?? p.d.fname(m.franchiseA)), b: String(d?.b?.name ?? p.d.fname(m.franchiseB)) };
  const onDay = boxed && day.mode === "day";
  const dayOf = (s: Side) => (s === first ? day.dayA : day.dayB);
  const dayReady = !!day.dayA && !!day.dayB;
  const cells = (s: Side, pitcher: boolean) => { const t = dayOf(s); return dayCells(t, pitcher, (x) => catDayLine(x, (pitcher ? t?.pitCats : t?.hitCats) ?? [], fmtStat, sctx)); };
  return (
    <div className={dim} aria-busy={q.isPlaceholderData || undefined}>
      <Card>
        <CardHead title={p.weekLabel(p.week)} right={<WeekSteps p={p} matchup={m} />} info={p.oneWin ? <span>{opponentsPerPeriodOf(p.league.settings) > 1 ? ONE_WIN_GAME_LEGEND : ONE_WIN_SCORE_LEGEND}</span> : undefined} />
        <PageTabs p={p} />
        {p.periodLine(week.rows)}
        <VsHead p={p} m={m} result={result} status={status} />
        {!ready ? <NotStarted q={q} d={d} /> : (<>
          {boxed && <DayControl day={day} />}
          {onDay
            ? dayReady ? (<>
              <CatLines rows={dayCategoryRows(cats, dayOf("a")?.totals, dayOf("b")?.totals, sctx)} first={first} names={names} sctx={sctx} />
              <div className="grid items-center px-5 py-2 text-[13px] tabular-nums" style={{ gridTemplateColumns: "1fr auto 1fr" }}><span>{dayGamesLine(day.dayA?.totals?.games)}</span><span className="text-[12px] font-semibold text-muted-foreground">Games Today</span><span className="text-right">{dayGamesLine(day.dayB?.totals?.games)}</span></div>
            </>) : <DayWait failed={day.failed} />
            : (<>
              <CatLines rows={matchupCatRows(d)} first={first} names={names} sctx={sctx} />
              <MatchupExtras result={result} optimal={d.optimal} aName={names.a} bName={names.b} pad="px-5 pt-3" playoff={!!d.matchup?.playoffRound} />
            </>)}
        </>)}
      </Card>
      {boxed && (
        <Card>
          <CardHead title="Box Score" right={onDay && day.date ? <span className="text-[12px] text-muted-foreground">{fmtDay(day.date)}</span> : undefined} />
          {onDay ? (dayReady ? (<>
            <div className="grid grid-cols-2 border-b border-border px-5 py-2.5 text-[13px] font-semibold text-primary"><span>{names[first]}</span><span className="text-right">{names[other(first)]}</span></div>
            <FrameBand>Hitters</FrameBand><LineupRows first={cells(first, false)} second={cells(other(first), false)} day desk vals={false} />
            <FrameBand>Pitchers</FrameBand><LineupRows first={cells(first, true)} second={cells(other(first), true)} day desk vals={false} />
          </>) : <DayWait failed={day.failed} />) : <BoxScore key={m.id} d={d} first={first} cats={cats} sctx={sctx} ids={{ a: m.franchiseA, b: m.franchiseB }} flogo={p.d.flogo} />}
        </Card>
      )}
    </div>
  );
}

/** What the commissioner changed in a list's results. */
function Adjusted({ p, rows }: { p: MatchupsPage; rows: any[] }) {
  return <CommishNotes notes={rows.flatMap((m) => resultAdjustmentNote(m.result, p.d.fname(m.franchiseA), m.franchiseB ? p.d.fname(m.franchiseB) : null) ?? [])} />;
}

/** The week's matchups as the League tab draws them; a row opens its matchup above. */
function Strips({ p, week, picked }: { p: MatchupsPage; week: ReturnType<typeof weekRows>; picked: string }) {
  const draw = rowsToDraw(week.rows, p.me, opponentsPerPeriodOf(p.league.settings));
  return (
    <Card>
      <CardHead title={`${p.weekLabel(p.week)} Matchups`} info={<><span>The scores are categories won. Each box is a category, in the color of the team that won it.</span><span>Pick a matchup to open it above.</span></>} right={<span className="text-[12px] text-muted-foreground">{weekStatus(week)}</span>} />
      <TrimmedNote draw={draw} />
      <MatchupRows d={p.d} rows={teamGamesFirst(draw.rows, p.me)} leaderRows={draw.trimmed ? week.rows : undefined} myFranchiseId={p.me} picked={picked} onOpen={p.setPicked} categories={p.cats} pointsFormat={p.points} allFinal={week.allFinal} />
      <Adjusted p={p} rows={draw.rows} />
    </Card>
  );
}

function PointsWeek({ p, m, week, bracket, rail }: { p: MatchupsPage; m: any; week: ReturnType<typeof weekRows>; bracket: ReactNode; rail: (node: ReactNode) => ReactNode }) {
  const { q, d, ready, result, first, status, dim } = useMatchup(p, m);
  const day = useMatchupDay(p.league.id, m, first);
  const [box, setBox] = useState<{ id: string; side: Side } | null>(null);
  const second = other(first);
  const boxed = ready && !!d.a?.box && !!d.b?.box;
  const view = boxed && box?.id === m.id ? box!.side : null;
  const onDay = day.mode === "day";
  const cellsOf = (s: Side, pitcher: boolean) => (onDay ? dayCells(s === first ? day.dayA : day.dayB, pitcher) : weekCells(d[s], pitcher, true));
  const names = { a: String(d?.a?.name ?? ""), b: String(d?.b?.name ?? "") };
  return (
    <>
      <div className={`grid items-start gap-6 ${dim}`} style={{ gridTemplateColumns: "minmax(0,1fr) 360px" }} aria-busy={q.isPlaceholderData || undefined}>
        <div className="min-w-0">
          <Card>
            <CardHead title={p.weekLabel(p.week)} right={<WeekSteps p={p} matchup={m} />} />
            <PageTabs p={p} />
            {p.periodLine(week.rows)}
            <VsHead p={p} m={m} result={result} status={status} onSide={boxed ? (side) => setBox({ id: m.id, side }) : undefined}
              under={boxed && (onDay || !q.done) ? <DayPoints a={day.dayA?.totals?.starterPoints} b={day.dayB?.totals?.starterPoints} day={day.date} desk /> : undefined} />
            {!ready ? <NotStarted q={q} d={d} /> : !boxed ? null : view ? (<>
              <div className="flex items-center gap-3 border-b border-border px-5 py-2.5 text-[13px]">
                <button type="button" data-no-touch-target onClick={() => setBox(null)} className={`font-semibold text-primary ${FOCUS}`}>Back to Matchup</button>
                <span className="font-semibold">{names[view]} Box Score</span><span className="ml-auto text-[12px] text-muted-foreground">Sorted by points</span>
              </div>
              <TeamBox side={d[view]} desk />
            </>) : (<>
              <DayControl day={day} dates />
              {onDay && !(day.dayA && day.dayB) ? <DayWait failed={day.failed} /> : (<>
                <FrameBand>Hitters</FrameBand><LineupRows first={cellsOf(first, false)} second={cellsOf(second, false)} day={onDay} desk />
                <FrameBand>Pitchers</FrameBand><LineupRows first={cellsOf(first, true)} second={cellsOf(second, true)} day={onDay} desk />
              </>)}
            </>)}
            {result?.adjusted && <MatchupExtras result={{ adjusted: result.adjusted }} optimal={null} aName={names.a} bName={names.b} pad="px-5 pt-3" />}
          </Card>
        </div>
        <div className="min-w-0">
          {rail(<>
            {boxed && <PointsFrom summary={pointsSummary(d, first, day)} left={names[first]} right={names[second]} title={onDay && day.date ? `${fmtDay(day.date)} Points` : "Where the Points Came From"} />}
            <WeekScoresList p={p} week={week} picked={m.id} />
          </>)}
        </div>
      </div>
      {bracket}
    </>
  );
}

const amount = (n: number | null | undefined) => (n == null ? "-" : fmtPts(n));

/** Hitters, pitchers, the optimal lineup and the bench: a small table, or the same numbers as paired bars. */
function PointsFrom({ summary, left, right, title }: { summary: ReturnType<typeof pointsSummary>; left: string; right: string; title: string }) {
  const [view, setView] = useState<"table" | "bars">("table");
  const { rows, median } = summary;
  // Nobody leads in points left on the bench: more of them is not better.
  const lead = (r: SummaryRow) => (r.label === "Left on Bench" ? { a: false, b: false } : { a: Number(r.a ?? 0) > Number(r.b ?? 0), b: Number(r.b ?? 0) > Number(r.a ?? 0) });
  const most = Math.max(1, ...rows.flatMap((r) => [Number(r.a ?? 0), Number(r.b ?? 0)]));
  const grid = { gridTemplateColumns: "minmax(0,1fr) 116px minmax(0,1fr)" };
  const bar = (name: string, v: number | null | undefined, cls: string) => (
    <div className="grid items-center gap-2.5 py-0.5 text-[13px]" style={{ gridTemplateColumns: "104px minmax(0,1fr) 48px" }}>
      <span className="leading-tight [overflow-wrap:anywhere]">{name}</span>
      <span aria-hidden className="h-3 overflow-hidden rounded-[3px] bg-muted"><i className={`block h-full ${cls}`} style={{ width: `${(Math.max(0, Number(v ?? 0)) / most) * 100}%` }} /></span>
      <b className="text-right tabular-nums">{amount(v)}</b>
    </div>
  );
  return (
    <Card>
      <CardHead title={title} info={rows.some((r) => r.label === "Optimal") ? <span>{OPTIMAL_NOTE}</span> : undefined} />
      <div className="py-2.5"><Segmented label="How to Show It" items={[{ key: "table", label: "Table" }, { key: "bars", label: "Bars" }]} active={view} onChange={setView} /></div>
      {view === "table" ? (
        <div className="text-[13px] tabular-nums">
          <div className="grid items-end border-b border-border pb-1.5 text-[12px] font-semibold text-muted-foreground" style={grid}><span className="text-right leading-tight [overflow-wrap:anywhere]">{left}</span><span /><span className="leading-tight [overflow-wrap:anywhere]">{right}</span></div>
          {rows.map((r, i) => (
            <div key={r.label} className={`grid h-[38px] items-center border-b border-border/70 ${i % 2 ? "" : "bg-muted/40"}`} style={grid}>
              <span className={`text-right ${lead(r).a ? "font-bold text-secondary dark:text-foreground" : "text-muted-foreground"}`}>{amount(r.a)}</span>
              <span className="text-center">{r.label}</span>
              <span className={lead(r).b ? "font-bold text-primary" : "text-muted-foreground"}>{amount(r.b)}</span>
            </div>
          ))}
        </div>
      ) : <div className="grid gap-3">{rows.map((r) => <div key={r.label}><div className="pb-1 text-[12px] font-semibold text-muted-foreground">{r.label}</div>{bar(left, r.a, "bg-secondary dark:bg-foreground/70")}{bar(right, r.b, "bg-primary")}</div>)}</div>}
      {median && (
        <div className="grid items-center border-b border-border/70 py-2 text-[12px] tabular-nums" style={grid}>
          <span className="text-right"><MedianCellText cell={median.a} side="a" /></span><span className="text-center">vs Median <b>{fmtPts(median.value)}</b></span><span><MedianCellText cell={median.b} side="b" /></span>
        </div>
      )}
    </Card>
  );
}

/** The points week's scores in the side column: each matchup's winner over its loser. A pair opens that matchup. */
function WeekScoresList({ p, week, picked }: { p: MatchupsPage; week: ReturnType<typeof weekRows>; picked: string }) {
  const intent = useIntent();
  const draw = rowsToDraw(week.rows, p.me, opponentsPerPeriodOf(p.league.settings));
  return (
    <Card>
      <CardHead title={`${p.weekLabel(p.week)} Matchups`} right={<span className="text-[12px] text-muted-foreground">{weekStatus(week)}</span>} />
      <TrimmedNote draw={draw} />
      {teamGamesFirst(draw.rows, p.me).map((m: any) => {
        const o = matchupOrder(m, null);
        const t = sideTotals(m.result);
        const mine = !!p.me && (m.franchiseA === p.me || m.franchiseB === p.me);
        const line = (id: string, side: Side) => {
          const won = !!t && t[side] > t[other(side)];
          return (
            <span className="flex items-center gap-2.5 py-0.5">
              <Avatar text={teamInitials(p.d.fname(id))} src={p.d.flogo(id)} size={26} textSize={11} title={p.d.fname(id)} teamId={id} />
              <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{p.d.fname(id)}</span>
              <span className={`font-display text-[24px] leading-none tabular-nums ${won ? "text-primary" : "text-muted-foreground"}`}>{bigScore(m.result, side)}</span>
            </span>
          );
        };
        return (
          <button key={m.id} type="button" disabled={!m.franchiseB} aria-pressed={m.id === picked} onClick={() => p.setPicked(m.id)} {...(m.franchiseB ? intent(() => matchupRecapKey(p.league.id, m, etToday())) : {})}
            className={`block w-full border-b border-border/70 px-2 py-2 text-left ${FOCUS} ${mine ? "bg-primary/10" : "enabled:hover:bg-muted/50"} ${m.id === picked && !mine ? "ring-1 ring-inset ring-primary/40" : ""}`}>
            {line(o.left, o.leftSide)}
            {o.right ? line(o.right, o.rightSide) : <span className="text-[13px] text-muted-foreground">Bye</span>}
          </button>
        );
      })}
      <Adjusted p={p} rows={draw.rows} />
    </Card>
  );
}
