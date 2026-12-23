/**
 * Category targets and title odds (dynasty build plan 6.5) for the viewed
 * team: where a point is cheap, where to defend, where to let go, and the
 * odds of finishing first. Team tab, roto and category leagues.
 */
import { useQuery } from "@tanstack/react-query";
import { TARGET_CALL_LABELS, type TargetLabel } from "@shared/hosted/categoryTargets";

import { ordinal, fmtStat } from "./AppShell";
import { catLabel } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";

const TONE: Record<string, string> = { push: "text-primary", hold: "text-amber-700", punt: "text-muted-foreground", safe: "text-primary/70", even: "text-muted-foreground" };
const fmt = fmtStat;

export function TargetsPanel({ leagueId, franchiseId, compact = false, lead = true }: { leagueId: string; franchiseId: string; compact?: boolean; /** The "Category Targets" label; the League page module has its own card head and leaves it out. */ lead?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/targets?franchiseId=${franchiseId}`], staleTime: 5 * 60_000 });
  return <TargetsTable data={data} compact={compact} lead={lead} />;
}

/**
 * The targets table from a targets answer (the hosted read's, or the synced league look's own read in the same shape,
 * Nov 3 2026): the panel above fetches and hands it here.
 */
export function TargetsTable({ data, compact = false, lead = true }: { data: any; compact?: boolean; lead?: boolean }) {
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const pad = compact ? "px-4" : "px-6";
  if (!data || data.kind !== "roto") return null;
  if (data.targets.length === 0) return <div className={`border-b border-border ${pad} py-3 text-[12px] text-muted-foreground`}>{data.line}</div>;
  const cols = compact ? "56px minmax(0,1fr) 64px 64px 60px" : "72px minmax(0,1fr) 80px 80px 80px 90px";
  return (
    <div className="border-b border-border">
      {/* No written advice; the one-word call per category and the numbers say it. */}
      <div className={`${pad} pt-3 text-[13px]`}>{lead && <b className="mr-2">Category Targets</b>}<span className="text-muted-foreground">{Math.round(data.remaining * 100)}% of the season left</span></div>
      <div className={`grid ${pad} pt-2 pb-1 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
        <span>Cat</span><span>Call</span><span className="text-right">Yours</span><span className="text-right">Rank</span><span className="text-right">Next</span>{!compact && <span className="text-right">Cushion</span>}
      </div>
      {data.targets.map((t: any, i: number) => (
        <div key={t.cat} className={`grid items-center ${pad} py-1.5 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
          <span className="font-semibold">{catLabel(t.cat, sctx)}</span>
          <span className={`leading-tight [overflow-wrap:anywhere] text-[12px] ${TONE[t.label]}`}><b>{TARGET_CALL_LABELS[t.label as TargetLabel]}</b></span>
          <span className="text-right tabular-nums">{fmt(t.cat, t.value)}</span>
          <span className="text-right tabular-nums text-muted-foreground">{ordinal(t.rank)}</span>
          <span className="text-right tabular-nums">{t.gapUp != null ? fmt(t.cat, t.gapUp) : "-"}</span>
          {!compact && <span className="text-right tabular-nums text-muted-foreground">{t.cushion != null ? fmt(t.cat, t.cushion) : "-"}</span>}
        </div>
      ))}
      {data.odds?.length > 0 && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>Title odds: {data.odds.slice(0, 4).map((o: any) => `${o.name} ${o.odds}%`).join(" · ")}</div>}
    </div>
  );
}
