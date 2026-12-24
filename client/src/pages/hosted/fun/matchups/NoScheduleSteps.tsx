/**
 * The desktop Matchups tab with no schedule: what stands between the league and its
 * first matchup, a line a step with its status and date, and the commissioner's Build Schedule. The phone keeps the
 * shorter card (OffseasonState.tsx); both read shared/hosted/offseasonScreens.ts.
 */
import type { ReactNode } from "react";
import { keyDateUses } from "@shared/hosted/leagueType";
import { matchupsShowLine, noScheduleCard, scheduleSteps, type ScheduleStep } from "@shared/hosted/offseasonScreens";
import { etToday } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";

const TONE: Record<ScheduleStep["tone"], string> = { done: "text-primary", open: "", missing: "text-destructive" };

export function NoScheduleSteps({ meta, build }: { meta: any; build: ReactNode }) {
  const league = meta.league;
  const facts = { league, uses: keyDateUses(league), drafts: meta.drafts ?? [], teams: meta.franchises ?? [], today: etToday(), offseason: league?.seasonMode?.mode === "offseason", hasTeam: !!meta.myFranchiseId, canBuild: !!meta.isCommissioner };
  const card = noScheduleCard(facts);
  const th = "border-y border-border bg-muted/60 py-2 text-left text-[12px] font-semibold text-muted-foreground";
  return (
    <div data-testid="no-schedule-card"><Card>
      <CardHead title="Matchups" right={card.tag ? <span className="text-[12px] text-muted-foreground">{card.tag}</span> : undefined} />
      <div className="px-5 pb-3.5 pt-4"><div className="font-display text-[22px] leading-none text-secondary dark:text-foreground">{card.title}</div><p className="mt-2 text-[13px] text-muted-foreground">{matchupsShowLine(facts)}</p></div>
      <table className="w-full border-collapse text-[13px]">
        <thead><tr><th scope="col" className={`${th} pl-5`}>Step</th><th scope="col" className={th}>Status</th><th scope="col" className={th}>Detail</th><th scope="col" className={`${th} pr-5 text-right`}>Date</th></tr></thead>
        <tbody>
          {scheduleSteps(facts).map((s, i) => (
            <tr key={s.key} className={`border-b border-border/70 ${i % 2 ? "bg-card" : ""}`}>
              <th scope="row" className="py-2.5 pl-5 pr-3 text-left font-bold">{s.label}</th>
              <td className={`whitespace-nowrap pr-3 font-semibold ${TONE[s.tone]}`}>{s.status}</td>
              <td className="pr-3">{s.detail}</td>
              <td className="whitespace-nowrap pr-5 text-right tabular-nums">{s.date ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {card.commissioner && <div className="flex flex-wrap items-center gap-3 px-5 py-3 text-[13px] text-muted-foreground" data-testid="no-schedule-commissioner"><b className="text-foreground">Commissioner</b><span>The schedule has not been built.</span>{build}</div>}
    </Card></div>
  );
}
