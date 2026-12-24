/**
 * Who Is Hot (hardening plan 5.2): the last seven days across the pool, rostered players and free agents.
 * HotCard is the desktop card: the hottest
 * hitters beside the hottest pitchers, each its own ranked list, with the seven-day line under the name. HotPanel is the
 * phone's table: what made the player hot sits in its own column.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TeamBadge } from "@/components/ui/team-badge";
import { BEST_AVAILABLE_POOL } from "@shared/hosted/bestAvailable";
import { posList, Loading, LoadError, EmptyState, Segmented, SmallButton, fmtStat } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { Segmented as HeadSwitch, useFramePad } from "./leagueFrame";
import { catLabel } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { PlayerName } from "./PlayerCard";
import { RankNum, RowBand, TeamRow, TeamTag, type TeamLinks } from "./teamRows";

export type Scope = "rostered" | "free";
export const SCOPES: { key: Scope; label: string }[] = [{ key: "free", label: "Free Agents" }, { key: "rostered", label: "Rostered" }];
const TH = "whitespace-nowrap border-b border-border bg-card px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
const TD = "border-b border-border/70 px-2 py-2 text-[13px]";
export const EMPTY = <EmptyState title="Nothing Yet" line="Seven-day lines have not loaded for this season yet." />;
const useHot = (leagueId: string) => useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/hot`], staleTime: 10 * 60_000 });

export function HotCard({ leagueId, logoOf, onTeam, onAdd }: TeamLinks & { leagueId: string; /** A member with a team can add a free agent. */ onAdd?: (playerId: string) => void }) {
  const sctx = useLeagueScoring();
  const pad = useFramePad();
  const [scope, setScope] = useState<Scope>("free");
  const q = useHot(leagueId);
  // Best Available's own read says whether the viewer's moves are open; the two cards share it.
  const gate = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/available?slot=H&scope=fa&limit=${BEST_AVAILABLE_POOL}`], staleTime: 5 * 60_000, enabled: !!onAdd });
  const canAdd = !!onAdd && gate.data?.roster?.movesOpen !== false;
  const list: any[] = q.data?.[scope] ?? [];
  const split = q.data?.split?.[scope] ?? { hitters: list.filter((r) => r.slot === "H"), pitchers: list.filter((r) => r.slot === "P") };
  const line = (r: any) => (r.stats ?? r.why ?? []).map((s: any) => `${fmtStat(s.cat, s.value)}\u00a0${catLabel(s.cat, sctx)}`).join(", ");
  const column = (label: string, rows: any[], side: string) => (
    <div className={`min-w-0 ${side}`}>
      <RowBand>{label}</RowBand>
      {rows.length === 0 ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No {label.toLowerCase()} yet.</div> : rows.map((r, i) => (
        <TeamRow key={r.id}>
          <RankNum n={i + 1} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-1.5">
              <PlayerName id={r.id} name={r.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
              <span className="text-[11.5px] text-muted-foreground">{posList(r.positions).join(", ")}</span>
              {r.team && <TeamBadge team={r.team} />}
            </span>
            <span className="mt-0.5 block text-[12px] tabular-nums text-muted-foreground">{line(r)}</span>
          </span>
          {scope === "free"
            ? canAdd && <SmallButton size="xs" variant="outline" onClick={() => onAdd!(r.id)}>Add</SmallButton>
            : r.ownerId && r.owner && <TeamTag id={r.ownerId} name={r.owner} size={22} logoOf={logoOf} onTeam={onTeam} className="max-w-[45%]" />}
        </TeamRow>
      ))}
    </div>
  );
  return (
    <Card>
      <CardHead title="Who Is Hot" info={q.data?.line} right={<HeadSwitch items={SCOPES} active={scope} onChange={setScope} label="Players" />} />
      {q.isLoading ? <Loading pad={pad} /> : q.error ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
        : !split.hitters.length && !split.pitchers.length ? EMPTY : (
          <div className="@container"><div className="@xl:grid @xl:grid-cols-2">
            {column("Hitters", split.hitters, "")}
            {column("Pitchers", split.pitchers, "border-t border-border @xl:border-l @xl:border-t-0")}
          </div></div>
        )}
    </Card>
  );
}

/** The phone's Who Is Hot. */
export function HotPanel({ leagueId }: { leagueId: string }) {
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const [scope, setScope] = useState<Scope>("free");
  const q = useHot(leagueId);
  const pad = "px-4";
  if (q.isLoading) return <Loading pad={pad} />;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const rows: any[] = (scope === "free" ? q.data?.free : q.data?.rostered) ?? [];
  const hotIn = (r: any) => (r.why?.length ? r.why.map((w: any) => `${catLabel(w.cat, sctx)} ${fmtStat(w.cat, w.value)}`).join(", ") : "-");
  return (
    <div>
      <Segmented<Scope> items={SCOPES} value={scope} onChange={setScope} className="mx-4 mb-2 mt-2" />
      {rows.length === 0 ? EMPTY : (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={`${TH} w-7 pl-4 text-right`}>#</th>
              <th className={`${TH} text-left`}>Player</th>
              <th className={`${TH} text-left`}>Hot In</th>
              <th className={`${TH} text-right`}>7-Day Score</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={i % 2 ? "bg-card" : ""}>
                <td className={`${TD} pl-4 text-right tabular-nums text-muted-foreground`}>{i + 1}</td>
                <td className={`${TD}`}><span className="flex min-w-0 flex-wrap items-center gap-x-1.5"><span className="whitespace-nowrap font-semibold"><PlayerName id={r.id} name={r.name} /></span>{r.team && <TeamBadge team={r.team} />}<span className="text-[11px] text-muted-foreground">{posList(r.positions).join(", ")}</span></span></td>
                <td className={`${TD} whitespace-nowrap tabular-nums`}>{hotIn(r)}</td>
                <td className={`${TD} text-right font-bold tabular-nums`}>{r.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{q.data?.line}</div>
    </div>
  );
}
