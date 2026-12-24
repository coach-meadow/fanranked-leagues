/**
 * The Chopping Block (guillotine leagues, Oct 12 2026): the period being played with every survivor's score and the
 * team that would be cut if it ended now, then the season's periods with each cut so far. Every number comes from
 * /api/hosted/leagues/:id/guillotine (server/hosted/guillotineEngine.ts); this only lays it out.
 */
import { useQuery } from "@tanstack/react-query";
import { categoryLabel } from "@shared/hosted/setup";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { choppingBlockHeadline, GUILLOTINE_CHAMPION_TAIL, guillotinePeriodNote, guillotineUnit, tieBrokenNote, underIpNote } from "@shared/hosted/guillotine";
import { fmtPts, fmtStat, LoadError } from "./AppShell";
import { MY_ROW, useFrameRowPad, useLeagueFrame } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";

interface Board {
  enabled: boolean;
  format?: "roto" | "points";
  categories?: string[];
  teams?: number;
  alive?: { franchiseId: string; name: string }[];
  champion?: { franchiseId: string; name: string } | null;
  periods?: { period: number; startsOn: string; endsOn: string; teams: number; cut: { franchiseId: string; name: string; points: number; tieBreak: string | null } | null }[];
  live?: null | { period: number; startsOn: string; endsOn: string; final: boolean; kind: "roto" | "points"; ipMinimum: number; onTheBlock: string | null; rows: { franchiseId: string; name: string; points: number; underIp: boolean; categories?: Record<string, { value: number | null; points: number }> }[] };
}

const span = (a: string, b: string) => `${fmtIsoMonthDay(a)} to ${fmtIsoMonthDay(b)}`;

export function ChoppingBlock({ leagueId, myFranchiseId, compact, onTeam }: { leagueId: string; myFranchiseId: string | null; compact?: boolean; onTeam?: (id: string) => void }) {
  const q = useQuery<Board>({ queryKey: [`/api/hosted/leagues/${leagueId}/guillotine`], staleTime: 60_000 });
  const sctx = useLeagueScoring();
  const pad = useFrameRowPad(compact ? "px-4" : "px-6");
  const framed = useLeagueFrame() != null;
  const headRow = framed ? "border-b border-border bg-muted/60 text-[12px] text-muted-foreground" : "border-y border-border text-[11px] text-muted-foreground";
  if (q.isLoading) return <div className={`${pad} py-6 text-[13px] text-muted-foreground`}>Loading the Chopping Block...</div>;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const b = q.data;
  if (!b?.enabled) return null;
  const unit = guillotineUnit(b.format);
  const cats = !compact && b.live?.kind === "roto" ? b.categories ?? [] : [];
  const team = (id: string, name: string) => (
    <button type="button" onClick={() => onTeam?.(id)} className="whitespace-nowrap text-left font-semibold">
      {name}{id === myFranchiseId && <span className="ml-1.5 text-[11px] font-bold text-primary">You</span>}
    </button>
  );
  return (
    <div className="pb-2">
      <div className={`${pad} py-2 text-[13px]`}>
        {b.champion
          ? <p><b>{b.champion.name}</b>{GUILLOTINE_CHAMPION_TAIL}</p>
          : <p>{choppingBlockHeadline({ champion: null, teams: b.teams ?? 0, alive: b.alive?.length ?? 0, live: b.live ?? null, firstStartsOn: b.periods?.[0]?.startsOn ?? null })}</p>}
      </div>
      {b.live && b.live.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className={headRow}>
                <th className={`${pad} py-1.5 text-right font-semibold`} style={{ width: 36 }}>#</th>
                <th className="py-1.5 text-left font-semibold">Team</th>
                {cats.map((c) => <th key={c} className="px-2 py-1.5 text-right font-semibold">{categoryLabel(c, sctx)}</th>)}
                <th className={`${pad} py-1.5 text-right font-semibold`}>{unit}</th>
              </tr>
            </thead>
            <tbody>
              {b.live.rows.map((r, i) => {
                const block = r.franchiseId === b.live!.onTheBlock;
                return (
                  <tr key={r.franchiseId} className={`border-b border-border/70 ${block ? "bg-destructive/10" : framed && r.franchiseId === myFranchiseId ? MY_ROW : ""}`}>
                    <td className={`${pad} py-2 text-right tabular-nums text-muted-foreground`}>{i + 1}</td>
                    <td className="py-2">
                      {team(r.franchiseId, r.name)}
                      {block && <span className="ml-2 rounded bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-destructive-foreground">On the Block</span>}
                      {r.underIp && <div className="text-[11px] text-muted-foreground">{underIpNote(b.live!.ipMinimum)}</div>}
                    </td>
                    {cats.map((c) => <td key={c} className="px-2 py-2 text-right tabular-nums">{r.categories?.[c]?.value == null ? "-" : fmtStat(c, r.categories[c].value)}</td>)}
                    <td className={`${pad} py-2 text-right font-bold tabular-nums`}>{fmtPts(r.points)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className={`${pad} pb-1 pt-3 text-[13px] font-bold`}>Periods and Cuts</div>
      <table className="w-full text-[13px]">
        <thead>
          <tr className={headRow}>
            <th className={`${pad} py-1.5 text-left font-semibold`}>Period</th>
            <th className="py-1.5 text-left font-semibold">Dates</th>
            <th className="py-1.5 text-right font-semibold">Teams</th>
            <th className={`${pad} py-1.5 text-left font-semibold`}>Cut</th>
          </tr>
        </thead>
        <tbody>
          {(b.periods ?? []).map((p) => (
            <tr key={p.period} className={`border-b border-border/70 ${b.live?.period === p.period ? "bg-primary/5" : ""}`}>
              <td className={`${pad} py-1.5 tabular-nums`}>{p.period}</td>
              <td className="py-1.5">{span(p.startsOn, p.endsOn)}</td>
              <td className="py-1.5 text-right tabular-nums">{p.teams}</td>
              <td className={`${pad} py-1.5`}>
                {p.cut
                  ? <>{team(p.cut.franchiseId, p.cut.name)} <span className="tabular-nums text-muted-foreground">{fmtPts(p.cut.points)}</span>{p.cut.tieBreak && <div className="text-[11px] text-muted-foreground">{tieBrokenNote(p.cut.tieBreak)}</div>}</>
                  : <span className="text-muted-foreground">{guillotinePeriodNote(p.teams, false) ?? ""}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
