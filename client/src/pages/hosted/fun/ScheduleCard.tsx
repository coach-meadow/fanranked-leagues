/**
 * The hosted League tab's Schedule: one week at a time, a line a matchup with a team
 * and its picture at each end and the score between, opening on the week being played, or the last one once the season is
 * over. Playoff rounds are pages too. The card carries the arrows in its head; the Standings card's Schedule view draws
 * the same week under a stepper of its own. A row opens its matchup and a team's name its team.
 */
import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { playoffRoundLabel } from "@shared/hosted/bracket";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { NO_SCHEDULE_LINE, rowsToDraw, scheduleScoreLegend, trimmedWeekLine } from "@shared/hosted/seasonSchedule";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { FOCUS, etToday, fmtCatScore } from "./AppShell";
import { CardHead } from "./DesktopShell";
import { MY_ROW, useFramePad, useFrameRowPad } from "./leagueFrame";
import { bigScore } from "./leagueHooks";
import { withLive } from "./liveMatchup";
import { currentWeekOf } from "./teamFirst";
import { RowBand, TeamTag } from "./teamRows";

type D = { matchups: any[]; live?: any; fname: (id: string) => string; flogo?: (id: string) => string | null | undefined; ctx?: { settings?: any } };
interface ScheduleProps { d: D; myFranchiseId: string | null; onTeam?: (id: string) => void; onOpen?: (id: string, week: number) => void }

/** The week on show, its rows with live scores laid over them, and the steps to its neighbors (null at either end). */
function useWeekPages(d: D) {
  const [picked, setPicked] = useState<number | null>(null);
  const weeks = Array.from(new Set(d.matchups.map((m: any) => Number(m.week)))).sort((a, b) => a - b);
  if (weeks.length === 0) return null;
  const today = etToday();
  const at = Math.max(0, weeks.indexOf(picked ?? Number(currentWeekOf(d.matchups, today))));
  const rows = d.matchups.filter((m: any) => Number(m.week) === weeks[at]).map((m: any) => withLive(d.live, m));
  const first = rows[0];
  const step = (to: number | undefined) => (to == null ? null : () => setPicked(to));
  return {
    week: weeks[at], rows, label: first.playoffRound ? playoffRoundLabel(first.playoffRound) : `Week ${weeks[at]}`,
    dates: `${fmtIsoMonthDay(first.startsOn)} to ${fmtIsoMonthDay(first.endsOn)}`,
    state: rows.every((m: any) => m.status === "final") ? "Final" : rows.some((m: any) => m.live) || String(first.startsOn).slice(0, 10) <= today ? "Live" : "Upcoming",
    prev: step(weeks[at - 1]), next: step(weeks[at + 1]),
  };
}
type Pages = NonNullable<ReturnType<typeof useWeekPages>>;

function Pager({ p }: { p: Pages }) {
  const arrow = (label: string, go: (() => void) | null, icon: ReactNode) => <button type="button" data-no-touch-target aria-label={label} disabled={!go} onClick={() => go?.()} className={`flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-foreground disabled:opacity-40 ${FOCUS}`}>{icon}</button>;
  return (
    <span className="flex items-center gap-2.5 text-[13px]">
      {arrow("Previous Week", p.prev, <ChevronLeft className="h-4 w-4" />)}
      <b aria-live="polite" className="min-w-[56px] whitespace-nowrap text-center font-semibold">{p.label}</b>
      {arrow("Next Week", p.next, <ChevronRight className="h-4 w-4" />)}
    </span>
  );
}

/** A week's score from the left team's side: "9-7-2", the ties left off when there are none, or "142.5 - 118.0". */
const lineScore = (r: any) => (r.kind === "h2h_points" ? `${bigScore(r, "a")} - ${bigScore(r, "b")}` : fmtCatScore(r, "a").replace(/-0$/, ""));

function WeekRows({ d, p, myFranchiseId, onTeam, onOpen }: ScheduleProps & { p: Pages }) {
  const pad = useFrameRowPad();
  const draw = rowsToDraw(p.rows, myFranchiseId, opponentsPerPeriodOf(d.ctx?.settings));
  const line = trimmedWeekLine(draw);
  const team = (id: string | null, right = false) => (id
    ? <TeamTag id={id} name={d.fname(id)} size={26} logoOf={(x) => d.flogo?.(x) ?? null} onTeam={onTeam} className={`relative z-[1] ${right ? "flex-row-reverse justify-self-end !text-right" : "justify-self-start"}`} />
    : <span className={`text-muted-foreground ${right ? "text-right" : ""}`}>Bye</span>);
  return (
    <>
      <RowBand right={<span className={p.state === "Live" ? "text-primary" : "text-secondary dark:text-foreground"}>{p.state}</span>}>{p.dates}</RowBand>
      {line && <div className={`${pad} border-b border-border/70 py-1.5 text-[12px] text-muted-foreground`}>{line}</div>}
      {draw.rows.map((m: any) => {
        const mine = !!myFranchiseId && (m.franchiseA === myFranchiseId || m.franchiseB === myFranchiseId);
        const opens = !!onOpen && !!m.franchiseB;
        const score = m.franchiseB ? (m.result ? <span className="font-display text-[22px] font-normal leading-none tabular-nums text-secondary dark:text-foreground">{lineScore(m.result)}</span> : <span className="font-normal text-muted-foreground">vs</span>) : null;
        return (
          <div key={m.id} className={`relative grid grid-cols-[minmax(0,1fr)_minmax(74px,auto)_minmax(0,1fr)] items-center gap-2.5 border-b border-border/70 py-[11px] text-[13px] last:border-b-0 ${pad} ${mine ? MY_ROW : ""} ${opens ? "hover:bg-muted/60" : ""}`}>
            {team(m.franchiseA)}
            {/* The score is the row's button, its target stretched over the row; a team's name sits above it. */}
            {opens ? <button type="button" data-no-touch-target aria-label={`Open ${d.fname(m.franchiseA)} vs ${d.fname(m.franchiseB)}`} onClick={() => onOpen!(m.id, p.week)} className={`text-center after:absolute after:inset-0 after:content-[''] ${FOCUS}`}>{score}</button> : <span className="text-center">{score}</span>}
            {team(m.franchiseB, true)}
          </div>
        );
      })}
    </>
  );
}

export function ScheduleCard(props: ScheduleProps) {
  const p = useWeekPages(props.d);
  const pad = useFramePad();
  return (
    <>
      <CardHead title="Schedule" info={p ? <span>{scheduleScoreLegend(props.d.ctx?.settings)}</span> : undefined} right={p ? <Pager p={p} /> : undefined} />
      {p ? <WeekRows {...props} p={p} /> : <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{NO_SCHEDULE_LINE}</div>}
    </>
  );
}

/** The same week with the stepper in the body, for a card whose head is taken. */
export function WeekPages(props: ScheduleProps) {
  const p = useWeekPages(props.d);
  const pad = useFramePad();
  return p ? <><div className={`flex justify-end border-b border-border/70 py-2 ${pad}`}><Pager p={p} /></div><WeekRows {...props} p={p} /></> : null;
}
