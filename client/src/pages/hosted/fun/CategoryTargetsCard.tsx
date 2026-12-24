/**
 * The desktop League tab's Category Targets: a small
 * bar chart per category, a bar for every team from best to worst, with the viewer's team and the one team that matters
 * colored. Push is the team to pass; Hold and Safe the team behind. The calls and gaps are the targets read's
 * (shared/hosted/categoryTargets). TargetsPanel is the table the team page and the phone draw.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { targetChart, targetView, type CategoryTarget, type TargetView } from "@shared/hosted/categoryTargets";
import { isLowerBetter, type RotoCategoryLine } from "@shared/hosted/scoringFormats";
import { fmtStat, Loading, LoadError, ordinal } from "./AppShell";
import { seasonStat, useCategoryStandings } from "./CategoryStandings";
import { Card, CardHead } from "./DesktopShell";
import { KeyMark, Segmented, useFramePad } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { catLabel } from "./rosterRow";

const VIEWS: { key: TargetView; label: string }[] = [{ key: "push", label: "Push" }, { key: "hold", label: "Hold" }, { key: "safe", label: "Safe" }];
const EMPTY: Record<TargetView, string> = { push: "No point is within reach right now.", hold: "No point is at risk right now.", safe: "Every category is close right now." };
const MINE = "bg-primary", RIVAL = "bg-[#1C3155] dark:bg-[#A9BEE2]", OTHER = "bg-[#C6CED9] dark:bg-[#475467]";
/** The worst team still shows a bar: a sixth of the height, and the rest by its total. */
const height = (share: number) => `${17 + share * 83}%`;

function Chart({ target, rows, me, fname }: { target: CategoryTarget; rows: RotoCategoryLine[]; me: string; fname: (id: string) => string }) {
  const sctx = useLeagueScoring();
  const { bars, rank, rival } = targetChart(target, rows, me, isLowerBetter(target.cat, sctx));
  const name = catLabel(target.cat, sctx);
  return (
    <div data-testid="target-chart">
      <div className="flex items-baseline justify-between gap-2"><b className="text-[14px]">{name}</b>{rank != null && <span className="text-[12px] tabular-nums text-muted-foreground">{ordinal(rank)}</span>}</div>
      <div role="img" aria-label={`${name}, best to worst: ${bars.map((b) => `${fname(b.franchiseId)} ${seasonStat(target.cat, b.value)}`).join(", ")}`} className="mt-1 flex h-[60px] border-b border-[#9AA7BA]">
        {bars.map((b) => (
          <span key={b.franchiseId} title={`${fname(b.franchiseId)}: ${seasonStat(target.cat, b.value)}`} className="flex min-w-0 flex-1 items-end px-[1.5px]">
            <i className={`block w-full rounded-t-[2px] ${b.franchiseId === me ? MINE : b.franchiseId === rival?.franchiseId ? RIVAL : OTHER}`} style={{ height: height(b.share) }} />
          </span>
        ))}
      </div>
      <div className="mt-1 text-[12px] leading-snug text-muted-foreground">
        {rank == null ? "No Stats Yet" : rival && <><b className={`text-[13px] tabular-nums ${target.label === "push" ? "text-primary" : "text-foreground"}`}>{fmtStat(target.cat, rival.gap)}</b> {rival.side === "pass" ? "to Pass" : "Ahead of"} {fname(rival.franchiseId)}</>}
      </div>
    </div>
  );
}

const Info = () => (
  <>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${MINE}`}>Your Team</KeyMark>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${RIVAL}`}>The Team to Pass or Stay Ahead Of</KeyMark>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${OTHER}`}>Everyone Else</KeyMark>
    <span>Taller is better. Point at a bar for the team and its total.</span>
    <span>Push is a point within reach. Hold is a point another team could take. Safe is every other category.</span>
  </>
);

export function CategoryTargetsCard({ leagueId, franchiseId, fname }: { leagueId: string; franchiseId: string; fname: (id: string) => string }) {
  const pad = useFramePad();
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/targets?franchiseId=${franchiseId}`], staleTime: 5 * 60_000 });
  const board = useCategoryStandings(leagueId);
  const [picked, setPicked] = useState<TargetView | null>(null);
  // A points league has no categories.
  if (q.data?.kind === "points") return null;
  const failed = q.error ? q : board.error ? board : null;
  const targets: CategoryTarget[] = q.data?.targets ?? [];
  const lines = board.data?.standings?.categories as Record<string, RotoCategoryLine[]> | undefined;
  if (failed || !q.data || !targets.length || !lines) {
    const body = failed ? <LoadError pad={pad} error={failed.error} retry={() => failed.refetch()} />
      : q.isLoading || (targets.length > 0 && board.isLoading) ? <Loading />
      : <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{q.data?.line || "No category totals yet."}</div>;
    return <Card><CardHead title="Category Targets" />{body}</Card>;
  }
  const inView = (v: TargetView) => targets.filter((t) => targetView(t.label) === v && lines[t.cat]);
  // Opens on Push, or on the first view with something in it.
  const view = picked ?? VIEWS.find((v) => inView(v.key).length > 0)?.key ?? "push";
  const shown = inView(view);
  return (
    <Card>
      <CardHead title="Category Targets" info={<Info />} right={<Segmented items={VIEWS} active={view} onChange={setPicked} />} />
      {shown.length === 0 ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{EMPTY[view]}</div>
        : <div className={`grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-[18px] gap-y-3.5 py-3 ${pad}`}>{shown.map((t) => <Chart key={t.cat} target={t} rows={lines[t.cat]} me={franchiseId} fname={fname} />)}</div>}
    </Card>
  );
}
