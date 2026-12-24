/**
 * My Team's Category Targets: a line per category with a dot for every team from last to
 * first, the team in view in the color of its call, and its rank. Pick a category and its call reads under the lines.
 * Calls, gaps and places are the targets read's (shared/hosted/categoryTargets). Until the category standings answer,
 * the table (TargetsPanel) draws.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TARGET_CALL_LABELS, targetChart, type CategoryTarget, type TargetLabel } from "@shared/hosted/categoryTargets";
import { isLowerBetter, type RotoCategoryLine } from "@shared/hosted/scoringFormats";
import { FOCUS, ordinal } from "./AppShell";
import { splitCats } from "./CatBoxes";
import { seasonStat, useCategoryStandings } from "./CategoryStandings";
import { Card, CardHead } from "./DesktopShell";
import { KeyMark } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { catLabel } from "./rosterRow";
import { TargetsPanel } from "./TargetsPanel";

/** A call's color: its dot, and its word under the lines. */
const DOT: Record<TargetLabel, string> = {
  push: "bg-primary", hold: "bg-[#B42318] dark:bg-[#F0776C]", even: "bg-[#5C6B85] dark:bg-[#9AA7BA]",
  safe: "bg-[#1C3155] dark:bg-[#A9BEE2]", punt: "bg-[#B7791F] dark:bg-[#E0A84A]",
};
const WORD: Record<TargetLabel, string> = {
  push: "text-primary", hold: "text-[#B42318] dark:text-[#F0776C]", even: "text-[#5C6B85] dark:text-[#9AA7BA]",
  safe: "text-[#1C3155] dark:text-[#A9BEE2]", punt: "text-[#8A5A12] dark:text-[#E0A84A]",
};
const MEANS: Record<TargetLabel, string> = {
  push: "a point is within reach", hold: "another team is close behind", even: "no point is close either way",
  safe: "a wide lead over the next team", punt: "the next point is out of reach",
};
const CALLS: TargetLabel[] = ["push", "hold", "even", "safe", "punt"];

function Line({ target, rows, me, fname, on, onPick }: { target: CategoryTarget; rows: RotoCategoryLine[]; me: string; fname: (id: string) => string; on: boolean; onPick: () => void }) {
  const sctx = useLeagueScoring();
  const { bars } = targetChart(target, rows, me, isLowerBetter(target.cat, sctx));
  const name = catLabel(target.cat, sctx);
  const says = bars.map((b) => `${fname(b.franchiseId)} ${seasonStat(target.cat, b.value)}`).join(", ");
  // The team in view goes on last, over the dots it sits among.
  const dots = [...bars.filter((b) => b.franchiseId !== me), ...bars.filter((b) => b.franchiseId === me)];
  return (
    <button type="button" onClick={onPick} aria-pressed={on} title={says} className={`grid h-[25px] w-full items-center px-1 text-left text-[12px] ${on ? "bg-[#EEF5EA] dark:bg-primary/15" : "hover:bg-muted/50"} ${FOCUS}`} style={{ gridTemplateColumns: "46px minmax(0,1fr) 40px" }}>
      <span className={on ? "font-semibold" : "text-muted-foreground"}>{name}</span>
      <span role="img" aria-label={`${name}, best to worst: ${says}`} className="relative mx-1.5 h-full before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-border before:content-['']">
        {dots.map((b) => {
          const mine = b.franchiseId === me;
          return <i key={b.franchiseId} aria-hidden className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${mine ? `h-3 w-3 ring-[1.5px] ring-card ${DOT[target.label]}` : "h-[7px] w-[7px] bg-[#B4BECB] dark:bg-[#5B6A80]"}`} style={{ left: `${b.share * 100}%` }} />;
        })}
      </span>
      <span className="text-right font-semibold tabular-nums">{ordinal(target.rank)}</span>
    </button>
  );
}

export function TeamTargetsCard({ leagueId, franchiseId, fname }: { leagueId: string; franchiseId: string; fname: (id: string) => string }) {
  const sctx = useLeagueScoring();
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/targets?franchiseId=${franchiseId}`], staleTime: 5 * 60_000 });
  const board = useCategoryStandings(leagueId);
  const [picked, setPicked] = useState<string | null>(null);
  if (data?.kind !== "roto") return null;
  const lines = board.data?.standings?.categories as Record<string, RotoCategoryLine[]> | undefined;
  const all: CategoryTarget[] = data.targets ?? [];
  const left = <span className="text-[12px] text-muted-foreground">{Math.round(data.remaining * 100)}% of season left</span>;
  if (!all.length) return <Card><CardHead title="Category Targets" right={left} /><div className="py-3 text-[13px] text-muted-foreground">{data.line}</div></Card>;
  if (!lines) return board.isLoading ? null : <Card><CardHead title="Category Targets" /><TargetsPanel leagueId={leagueId} franchiseId={franchiseId} compact lead={false} /></Card>;
  const byCat = new Map(all.map((t) => [t.cat, t]));
  const { hit, pit } = splitCats(all.map((t) => t.cat), sctx);
  const rows = [...hit, ...pit].map((c) => byCat.get(c)!).filter((t) => t && lines[t.cat]);
  // The read lists the most useful call first, so its first is the one open.
  const at = (picked && byCat.get(picked)) || all.find((t) => lines[t.cat]);
  const odds: { franchiseId: string; name: string; odds: number }[] = (data.odds ?? []).slice(0, 4);
  return (
    <Card>
      <CardHead title="Category Targets" right={left} info={<>
        <span>Each dot is a team, last place on the left and first on the right. The large dot is {fname(franchiseId)}, in the color of its call.</span>
        {CALLS.filter((c) => all.some((t) => t.label === c)).map((c) => <KeyMark key={c} className={`h-[11px] w-[11px] rounded-full ${DOT[c]}`}>{TARGET_CALL_LABELS[c]}: {MEANS[c]}</KeyMark>)}
      </>} />
      <div className="py-2" data-testid="target-lines">{rows.map((t) => <Line key={t.cat} target={t} rows={lines[t.cat]} me={franchiseId} fname={fname} on={t.cat === at?.cat} onPick={() => setPicked(t.cat)} />)}</div>
      {at && <div aria-live="polite" className="min-h-[50px] border-t border-border/70 py-2.5 text-[12.5px] leading-snug"><b className={`font-semibold ${WORD[at.label]}`}>{TARGET_CALL_LABELS[at.label]}</b> {at.line}</div>}
      {odds.length > 0 && (
        <div className="border-t border-border/70 pb-1 pt-2.5 text-[12.5px]">
          <div className="mb-1 font-semibold">Title Odds</div>
          {odds.map((o) => (
            <div key={o.franchiseId} className="grid items-center gap-2.5 py-[3px]" style={{ gridTemplateColumns: "108px minmax(0,1fr) 42px" }}>
              <span className="leading-tight [overflow-wrap:anywhere]">{o.name}</span>
              <span aria-hidden className="h-[7px] overflow-hidden rounded-full bg-border"><i className={`block h-full rounded-full ${o.franchiseId === franchiseId ? "bg-primary" : "bg-[#1C3155] dark:bg-[#A9BEE2]"}`} style={{ width: `${o.odds}%` }} /></span>
              <span className="text-right font-semibold tabular-nums">{o.odds}%</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
