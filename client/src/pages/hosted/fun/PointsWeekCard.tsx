/**
 * This Week on My Team's rail in a points league: the team in view's matchup first,
 * then the rest of the week, one line each with the two scores meeting in the middle and the leader's in green. A line
 * opens its matchup. Read from the matchups and scoreboard reads the page already holds.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { isTeamGame, sideTotals, teamGamesFirst } from "@shared/hosted/matchupOrder";
import { FOCUS, fmtPts } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { MatchupSheet } from "./lazyParts";
import { withLive } from "./liveMatchup";

type Row = { id: string; week: number; franchiseA: string; franchiseB: string | null; status: string; live?: boolean; result?: any };

export function PointsWeekCard({ leagueId, franchiseId, matchup, fname, children }: { leagueId: string; franchiseId: string; matchup: { id: string; week: number }; fname: (id: string) => string; /** Under the rows (the games each side has left). */ children?: ReactNode }) {
  const list = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/matchups`] });
  // The page polls the scoreboard while the season runs; this reads what it holds.
  const live = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/scoreboard`], enabled: false });
  const [open, setOpen] = useState<Row | null>(null);
  const rows = teamGamesFirst(((list.data?.matchups ?? []) as Row[]).filter((m) => m.week === matchup.week).map((m): Row => withLive(live.data, m)), franchiseId);
  const own = rows.find((m) => m.id === matchup.id);
  if (!own) return null;
  const state = own.status === "final" ? "Final" : own.live ? "Live" : "Preview";
  return (
    <Card>
      <CardHead title="This Week" right={<>
        <span className={`text-[12px] ${state === "Live" ? "font-semibold text-primary" : "text-muted-foreground"}`}>Week {matchup.week}, {state}</span>
        {own.franchiseB && <button type="button" onClick={() => setOpen(own)} className={`inline-flex items-center text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>Matchup<ChevronRight className="h-3.5 w-3.5" aria-hidden /></button>}
      </>} />
      {rows.map((m) => {
        // The team in view reads on the left of its own game; the others keep the schedule's sides.
        const mine = isTeamGame(m, franchiseId), flip = m.franchiseB === franchiseId;
        const l = flip ? franchiseId : m.franchiseA, r = flip ? m.franchiseA : m.franchiseB;
        const t = sideTotals(m.result);
        const pts = t && (flip ? [t.b, t.a] : [t.a, t.b]);
        const score = (i: 0 | 1) => <span className={`font-semibold tabular-nums ${i === 0 ? "text-right" : ""} ${pts && pts[i] > pts[1 - i] ? "text-primary" : ""}`}>{pts ? fmtPts(pts[i]) : "-"}</span>;
        const cls = `grid w-full items-center gap-2 border-b border-border/70 py-[9px] text-left text-[13px] leading-snug last:border-b-0 ${mine ? "bg-primary/10 px-2" : ""}`;
        const cells = <>
          <span className={`min-w-0 font-semibold [overflow-wrap:anywhere] ${l === franchiseId ? "" : "text-primary"}`}>{fname(l)}</span>
          {r ? <>{score(0)}{score(1)}<span className="min-w-0 text-right font-semibold text-primary [overflow-wrap:anywhere]">{fname(r)}</span></> : <span className="col-span-3 text-right text-muted-foreground">Bye</span>}
        </>;
        const style = { gridTemplateColumns: "minmax(0,1fr) 44px 44px minmax(0,1fr)" };
        return r
          ? <button key={m.id} type="button" onClick={() => setOpen(m)} aria-label={`Open ${fname(l)} against ${fname(r)}`} className={`${cls} hover:bg-muted/60 ${FOCUS}`} style={style}>{cells}</button>
          : <div key={m.id} className={cls} style={style}>{cells}</div>;
      })}
      {children}
      {open && <MatchupSheet leagueId={leagueId} matchup={open} onClose={() => setOpen(null)} viewerId={franchiseId} />}
    </Card>
  );
}
