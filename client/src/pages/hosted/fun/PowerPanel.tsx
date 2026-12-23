/**
 * Contend or rebuild and power rankings (dynasty build plan 6.4). The
 * Team tab shows the viewed team's window with the numbers behind it; the
 * League tab lists every team by projected finish.
 */
import { useQuery } from "@tanstack/react-query";
import { WINDOW_LABELS } from "@shared/hosted/powerRankings";

import { ordinal, fmtMove } from "./AppShell";

/** The window word and its color, the one look for Contend, Retool and Rebuild (the synced league look's Team Grade card and League tab read it too, Nov 3 2026). */
export const WINDOW: Record<string, { label: string; cls: string }> = { contend: { label: WINDOW_LABELS.contend, cls: "text-primary" }, retool: { label: WINDOW_LABELS.retool, cls: "text-amber-700" }, rebuild: { label: WINDOW_LABELS.rebuild, cls: "text-destructive" } };

export function WindowCard({ leagueId, franchiseId, compact = false }: { leagueId: string; franchiseId: string; compact?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  const t = data?.teams?.find((x: any) => x.franchiseId === franchiseId);
  if (!t) return null;
  const w = WINDOW[t.window] ?? WINDOW.retool;
  return (
    <div className={`border-b border-border ${pad} py-3 text-[13px]`}>
      <div className="flex items-baseline justify-between gap-3"><span className={`font-display text-[22px] leading-none ${w.cls}`}>{w.label}</span><span className="text-[12px] text-muted-foreground">Projected {ordinal(t.projected)} · power {t.power}</span></div>
      {/* The one-word call and the numbers, no written advice ("should push now"). */}
      <div className={`mt-2 grid grid-cols-3 gap-2 text-[12px] ${compact ? "" : "sm:grid-cols-6"}`}>
        <Stat label="Roster Value" v={t.rosterValue} /><Stat label="Core (Top 10)" v={t.coreValue} /><Stat label="Picks" v={t.pickValue} />
        <Stat label="25 and Under" v={`${Math.round(t.youthShare * 100)}%`} /><Stat label="30 and Over" v={`${Math.round(t.vetShare * 100)}%`} /><Stat label="Avg Age" v={t.avgAge ?? "-"} />
      </div>
    </div>
  );
}

const Stat = ({ label, v }: { label: string; v: any }) => <div><div className="text-[10px] font-bold text-muted-foreground">{label}</div><div className="tabular-nums font-semibold">{v}</div></div>;

export function PowerTable({ leagueId, myFranchiseId, compact = false }: { leagueId: string; myFranchiseId: string | null; compact?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  if (!data) return null;
  // Oct 5 2026: the last-three form is its own column so the team name wraps instead of clipping it.
  const cols = compact ? "24px minmax(0,1fr) 36px 46px 52px 58px" : "40px minmax(0,1.6fr) 64px 70px 80px 90px 90px 80px";
  return (
    <div>
      <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
        <span>#</span><span>Team</span><span className="text-right">Last 3</span><span className="text-right">Power</span><span className="text-right">{compact ? "Now" : "Standing"}</span>{!compact && <><span className="text-right">Roster</span><span className="text-right">Picks</span></>}<span className="text-right">Window</span>
      </div>
      {data.teams.map((t: any, i: number) => { const w = WINDOW[t.window] ?? WINDOW.retool; const move = t.move ?? 0; return (
        <div key={t.franchiseId} className={`grid items-center border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
          <span className="tabular-nums text-muted-foreground">{t.projected}</span>
          <span className={`min-w-0 leading-tight [overflow-wrap:anywhere] ${t.franchiseId === myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{t.name}</span>
          <span className="text-right tabular-nums text-muted-foreground">{t.form ? String(t.form).replace(/ last 3$/, "") : "-"}</span>
          <span className="text-right tabular-nums font-bold">{t.power}</span>
          <span className="text-right tabular-nums text-muted-foreground">{t.place != null ? `${t.place}${move ? ` ${fmtMove(move)}` : ""}` : "-"}</span>
          {!compact && <><span className="text-right tabular-nums">{t.rosterValue}</span><span className="text-right tabular-nums">{t.pickValue}</span></>}
          <span className={`text-right text-[11px] font-bold ${w.cls}`}>{w.label}</span>
        </div>
      ); })}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{data.basis}</div>
    </div>
  );
}
