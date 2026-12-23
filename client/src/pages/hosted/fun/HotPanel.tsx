/** Who Is Hot (hardening plan 5.2): the last seven days across the pool, rostered players and free agents side by
 *  side. A table since Sep 22 2026: what made the player hot sits in its own column, not under the name.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TeamBadge } from "@/components/ui/team-badge";
import { posList, Loading, LoadError, EmptyState, Segmented, fmtStat } from "./AppShell";
import { fmtValue } from "./numbers";
import { catLabel } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { PlayerName } from "./PlayerCard";

type Scope = "rostered" | "free";
const TH = "whitespace-nowrap border-b border-border bg-card px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
const TD = "border-b border-border/70 px-2 py-2 text-[13px]";

export function HotPanel({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const [scope, setScope] = useState<Scope>("free");
  const key = `/api/hosted/leagues/${leagueId}/fun/hot`;
  const q = useQuery<any>({ queryKey: [key], staleTime: 10 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  const padL = compact ? "pl-4" : "pl-6";
  const padR = compact ? "pr-4" : "pr-6";
  if (q.isLoading) return <Loading pad={pad} />;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const rows: any[] = (scope === "free" ? q.data?.free : q.data?.rostered) ?? [];
  const hotIn = (r: any) => (r.why?.length ? r.why.map((w: any) => `${catLabel(w.cat, sctx)} ${fmtStat(w.cat, w.value)}`).join(", ") : "-");
  return (
    <div>
      <Segmented<Scope> items={[{ key: "free", label: "Free Agents" }, { key: "rostered", label: "Rostered" }]} value={scope} onChange={setScope} className={`${compact ? "mx-4" : "mx-6"} mb-2 mt-2`} />
      {rows.length === 0 ? <EmptyState title="Nothing Yet" line="Seven-day lines have not loaded for this season yet." /> : (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={`${TH} w-7 ${padL} text-right`}>#</th>
              <th className={`${TH} text-left`}>Player</th>
              {!compact && <th className={`${TH} text-left`}>Pos</th>}
              <th className={`${TH} text-left`}>Hot In</th>
              {!compact && <th className={`${TH} text-right`}>G</th>}
              <th className={`${TH} text-right`}>7-Day Score</th>
              {!compact && <th className={`${TH} ${padR} text-right`}>{scope === "rostered" ? "Team" : "$ Season"}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={i % 2 ? "bg-card" : ""}>
                <td className={`${TD} ${padL} text-right tabular-nums text-muted-foreground`}>{i + 1}</td>
                <td className={`${TD}`}><span className="flex min-w-0 flex-wrap items-center gap-x-1.5"><span className="whitespace-nowrap font-semibold"><PlayerName id={r.id} name={r.name} /></span>{r.team && <TeamBadge team={r.team} />}{compact && <span className="text-[11px] text-muted-foreground">{posList(r.positions).join(", ")}</span>}</span></td>
                {!compact && <td className={`${TD} whitespace-nowrap text-muted-foreground`}>{posList(r.positions).join(", ")}</td>}
                <td className={`${TD} whitespace-nowrap tabular-nums`}>{hotIn(r)}</td>
                {!compact && <td className={`${TD} text-right tabular-nums text-muted-foreground`}>{r.games ?? "-"}</td>}
                <td className={`${TD} text-right font-bold tabular-nums`}>{r.score}</td>
                {!compact && <td className={`${TD} ${padR} leading-tight [overflow-wrap:anywhere] text-right tabular-nums text-muted-foreground`}>{scope === "rostered" ? (r.owner ?? "-") : r.dollars != null ? fmtValue(r.dollars) : r.rank != null ? `#${r.rank}` : "-"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{q.data?.line}{scope === "free" && !compact ? " $ Season is the player's value this season." : ""}</div>
    </div>
  );
}
