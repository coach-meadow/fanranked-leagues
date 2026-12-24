/** The whole season on one screen (hardening plan 4.4): every week for every team, byes, playoff rounds, final scores. */
import { Section, fmtDay } from "./AppShell";
import { useFramePad, useLeagueFrame } from "./leagueFrame";
import { WeekPages } from "./ScheduleCard";
import { playoffRoundLabel } from "./numbers";
import { scoreText } from "@shared/hosted/bracket";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { NO_SCHEDULE_LINE, rowsToDraw, scheduleScoreLegend, trimmedWeekLine } from "@shared/hosted/seasonSchedule";

type D = { matchups: any[]; live?: any; fname: (id: string) => string; flogo?: (id: string) => string | null | undefined; ctx?: { settings?: any } };

export function SeasonSchedule({ d, myFranchiseId, compact = false, onTeam, onOpen }: { d: D; myFranchiseId: string | null; compact?: boolean; onTeam?: (id: string) => void; /** The League tab: opens a matchup. */ onOpen?: (id: string, week: number) => void }) {
  const tab = useLeagueFrame() != null;
  const pad = useFramePad(compact ? "px-4" : "px-6");
  const weeks = Array.from(new Set(d.matchups.map((m: any) => Number(m.week)))).sort((a, b) => a - b);
  if (weeks.length === 0) return <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{NO_SCHEDULE_LINE}</div>;
  if (tab) return <WeekPages d={d} myFranchiseId={myFranchiseId} onTeam={onTeam} onOpen={onOpen} />;
  const perPeriod = opponentsPerPeriodOf(d.ctx?.settings);
  const name = (id: string | null) => {
    if (!id) return <span className="text-muted-foreground">Bye</span>;
    const mine = id === myFranchiseId;
    const cls = `min-w-0 leading-tight [overflow-wrap:anywhere] ${mine ? "font-bold text-primary" : "font-semibold"}`;
    return onTeam ? <button type="button" className={`${cls} text-left`} onClick={() => onTeam(id)}>{d.fname(id)}</button> : <span className={cls}>{d.fname(id)}</span>;
  };
  return (
    <div>
      {weeks.map((w) => {
        const rows = d.matchups.filter((m: any) => Number(m.week) === w);
        const first = rows[0];
        const label = first?.playoffRound ? playoffRoundLabel(first.playoffRound) : `Week ${w}`;
        const draw = rowsToDraw(rows, myFranchiseId, perPeriod);
        const final = rows.every((m: any) => m.status === "final");
        return (
          <div key={w}>
            <Section label={label} right={<span className="text-[11px] font-normal text-muted-foreground">{first ? `${fmtDay(first.startsOn)} to ${fmtDay(first.endsOn)}` : ""}{final ? " · final" : ""}</span>} />
            {trimmedWeekLine(draw) && <div className={`${pad} border-b border-border/60 py-1.5 text-[12px] text-muted-foreground`}>{trimmedWeekLine(draw)}</div>}
            {draw.rows.map((m: any) => (
              <div key={m.id} className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-border/60 ${pad} py-1.5 text-[13px]`}>
                <div className="flex min-w-0 items-center gap-2">{name(m.franchiseA)}{m.result && <span className="shrink-0 tabular-nums text-muted-foreground">{scoreText(m.result, "a")}</span>}</div>
                <span className="text-[11px] text-muted-foreground">{m.franchiseB ? "vs" : ""}</span>
                <div className="flex min-w-0 items-center justify-end gap-2 text-right">{m.result && m.franchiseB && <span className="shrink-0 tabular-nums text-muted-foreground">{scoreText(m.result, "b")}</span>}{name(m.franchiseB)}</div>
              </div>
            ))}
          </div>
        );
      })}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{scheduleScoreLegend(d.ctx?.settings)} Tap a team for its page.</div>
    </div>
  );
}
