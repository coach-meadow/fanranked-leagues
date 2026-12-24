/**
 * The phone League tab's This Week: the viewer's matchup with a big score, a box for
 * each category in the color of the team that leads it, and the way to the recap and to every matchup. A league that plays
 * several opponents a week lists each one. The colors are explained behind the "i".
 */
import type { ReactNode } from "react";
import { matchupOrder, sideTotals, categoryTies } from "@shared/hosted/matchupOrder";
import { drawsCategoryLines } from "@shared/hosted/matchupPayload";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { finalStatusLabel } from "@shared/hosted/commishOverrides";
import { fmtPts, LoadError, SmallButton, etToday } from "../AppShell";
import { CatChips } from "../CatBoxes";
import { Card, CardHead } from "../DesktopShell";
import { KeyMark } from "../leagueFrame";
import { withLive } from "../liveMatchup";
import { MatchupHead } from "../MatchupHead";
import { matchupRecapKey, useIntent } from "../prefetch";
import { MatchupCardsSkeleton } from "../Skeletons";
import { LiveBadge } from "../useLiveScores";

export function PhoneThisWeek({ d, week, label, categories, recLine, onOpen, onAll, summary }: {
  /** useDynasty's read. */ d: any;
  week: number;
  /** "Week 14" or "Playoff Round 2". */ label: string;
  categories: string[];
  /** "239-127-30 · 1st" for a team. */ recLine: (fid: string) => string | null;
  onOpen: (m: any) => void;
  onAll: () => void;
  /** The week's record against several opponents, for a league that plays them. */ summary?: (rows: any[]) => ReactNode;
}) {
  const intent = useIntent();
  const myId: string = d.ctx.myFranchiseId;
  const rows: any[] = d.matchups.filter((m: any) => m.week === week && (m.franchiseA === myId || m.franchiseB === myId)).map((m: any) => withLive(d.live, m));
  const catLeague = categories.length > 0 && d.ctx.settings?.scoring?.format !== "h2h_points";
  const card = (body: ReactNode) => (
    <Card>
      <CardHead title="This Week" right={<span className="text-[12px] text-muted-foreground">{label}</span>}
        info={catLeague ? <><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-secondary">You Lead the Category</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-primary">Your Opponent Leads</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] border border-border bg-muted">Tied</KeyMark></> : undefined} />
      {body}
    </Card>
  );
  if (d.matchupsQ.isLoading) return card(<MatchupCardsSkeleton pad="px-0" count={1} chips={catLeague} />);
  if (d.matchupsQ.error) return card(<LoadError pad="px-0" error={d.matchupsQ.error} retry={() => d.matchupsQ.refetch()} />);
  if (!rows.length) return null;
  const drawsLines = (r: any) => drawsCategoryLines(r, opponentsPerPeriodOf(d.ctx.settings));
  const all = <SmallButton variant="outline" className="h-10 flex-1 text-[13px]" onClick={onAll}>All Matchups</SmallButton>;
  return card(<>
    {summary?.(rows)}
    {rows.map((m, i) => {
      const { flip, left, right, leftSide, rightSide } = matchupOrder(m, myId);
      const r = m.result;
      const tot = sideTotals(r);
      const score = (side: "a" | "b") => (r && r.kind !== "bye" && tot?.[side] != null ? (r.kind === "h2h_points" ? fmtPts(tot[side]) : String(tot[side])) : "");
      const team = (id: string) => ({ id, name: d.fname(id), line: recLine(id), logo: d.flogo(id) });
      const recap = m.status === "final" ? "Recap" : m.live ? "Full Matchup" : "Preview";
      return (
        <div key={m.id} className={`flex flex-col gap-3 py-3.5 ${i > 0 ? "border-t border-border" : ""}`} data-testid="phone-this-week">
          <MatchupHead left={team(left)} right={right ? team(right) : null} leftScore={score(leftSide)} rightScore={score(rightSide)} ties={categoryTies(r)}
            status={m.status === "final" ? finalStatusLabel(r) : m.live ? "Live" : r ? "In progress" : "Preview"} live={m.live && d.liveConnected ? <LiveBadge /> : undefined} />
          {right && catLeague && drawsLines(r) && <CatChips result={r} categories={categories} flip={flip} />}
          <div className="flex gap-2.5">
            {right && <span className="flex flex-1" {...intent(() => matchupRecapKey(d.ctx.leagueId, m, etToday()))}><SmallButton variant="outline" className="h-10 flex-1 text-[13px]" onClick={() => onOpen(m)}>{recap}</SmallButton></span>}
            {i === rows.length - 1 && all}
          </div>
        </div>
      );
    })}
  </>);
}
