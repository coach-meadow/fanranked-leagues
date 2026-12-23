/** Streams (hardening plan 5.1): free agents to stream this week, ranked by my category needs, with the games or starts they bring. */
import { useQuery } from "@tanstack/react-query";
import { TeamBadge } from "@/components/ui/team-badge";
import { posList, Loading, LoadError, EmptyState, fmtDay } from "./AppShell";
import { fmtValue } from "./numbers";
import { catLabel } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { PlayerName } from "./PlayerCard";

export function StreamsPanel({ leagueId, slot, compact = false }: { leagueId: string; slot: "H" | "P"; compact?: boolean }) {
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const key = `/api/hosted/leagues/${leagueId}/fun/streams?slot=${slot}`;
  const q = useQuery<any>({ queryKey: [key], staleTime: 10 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  if (q.isLoading) return <Loading pad={pad} />;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const rows: any[] = q.data?.rows ?? [];
  if (rows.length === 0) return <EmptyState title="Nothing to Stream" line="No free agent has a game in the next seven days, or the pool has not loaded yet." />;
  return (
    <div>
      <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>{q.data.line} {fmtDay(q.data.from)} to {fmtDay(q.data.to)}.</div>
      {rows.map((r, i) => (
        <div key={r.id} className={`grid items-center gap-3 border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "28px minmax(0,1fr) auto" }}>
          <span className="tabular-nums text-muted-foreground">{i + 1}</span>
          <div className="min-w-0">
            <div className="truncate font-semibold text-primary"><PlayerName id={r.id} name={r.name} /></div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              {r.team && <TeamBadge team={r.team} />}<span>{posList(r.positions).join(", ")}</span>
              <span>{slot === "P" ? (r.starts ? `${r.starts} start${r.starts === 1 ? "" : "s"} (${r.startDays.map((d: string) => fmtDay(d).split(",")[0]).join(", ")})` : "no probable start yet") : `${r.games} game${r.games === 1 ? "" : "s"}`}</span>
              {r.why?.length > 0 && <span>helps {r.why.map((c: string) => catLabel(c, sctx)).join(", ")}</span>}
            </div>
          </div>
          <div className="text-right"><div className="text-[13px] font-bold tabular-nums">{r.score}</div><div className="text-[11px] text-muted-foreground">{r.dollars != null ? fmtValue(r.dollars) : ""}{r.rank ? ` · #${r.rank}` : ""}</div></div>
        </div>
      ))}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>Score: production in each category, scaled across the free-agent pool and weighted by your needs, times the games or probable starts in the window. Tap a name for the card and the add.</div>
    </div>
  );
}
