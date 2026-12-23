/**
 * A team's contracts on the Team tab in a kept-model contract league: payroll,
 * cap room, contract slots held and floating players as four cards, then every player's kind of deal (Floating, Locked
 * with its year and salary path, Tagged, Minors), this season's salary, next season's, and what cutting him costs,
 * with an All / Floating / Locked filter and a legend. The read is GET /api/hosted/leagues/:id/contracts/roster
 * (server/hosted/contractMode.ts keptRosterRead); every number and word comes from there. Shows nothing elsewhere.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { keptModel } from "@shared/hosted/keeperSalaryCap";
import { KEPT_ROSTER_FILTERS, type KeptRosterFilterKey } from "@shared/hosted/contractMode";
import { TeamBadge } from "@/components/ui/team-badge";
import { FOCUS, fmtMoney } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import type { PanelCtx } from "./TradesPanel";

export type KeptShow = KeptRosterFilterKey;
type Show = KeptShow;
/** The panel's All / Floating / Locked choice; Floating holds the minors too, Locked the tagged. Both looks use these. */
export const KEPT_SHOWS: { key: KeptShow; label: string }[] = KEPT_ROSTER_FILTERS.map((f) => ({ key: f.key, label: f.label }));
export const KEPT_SHOWN = Object.fromEntries(KEPT_ROSTER_FILTERS.map((f) => [f.key, (kind: string) => (f.kinds as readonly string[]).includes(kind)])) as Record<KeptShow, (kind: string) => boolean>;
const SHOWS = KEPT_SHOWS;
const SHOWN = KEPT_SHOWN;
/** Each kind's chip. */
const CHIP: Record<string, string> = {
  floating: "bg-primary/10 text-primary", locked: "bg-[#1C3354]/10 text-[#1C3354] dark:text-[#AFC3E0]", tagged: "bg-amber-500/15 text-amber-800 dark:text-amber-300", minors: "bg-muted text-muted-foreground",
};

export function KeptContractsPanel({ ctx, franchiseId, compact = false }: { ctx: PanelCtx; franchiseId: string | null; compact?: boolean }) {
  const on = !!franchiseId && keptModel(ctx.settings);
  const key = `/api/hosted/leagues/${ctx.leagueId}/contracts/roster?team=${franchiseId ?? ""}`;
  const { data } = useQuery<any>({ queryKey: [key], enabled: on });
  const [show, setShow] = useState<Show>("all");
  const pad = compact ? "px-4" : "px-6";
  if (!on || !data?.on) return null;
  const rows: any[] = (data.rows ?? []).filter((r: any) => SHOWN[show](r.kind));
  return (
    <div className="border-t border-border py-3.5 text-[13px]" data-testid="kept-contracts">
      <div className={`flex flex-wrap items-center justify-between gap-3 pb-3 ${pad}`}>
        <h4 className="m-0 font-display text-[18px] font-normal leading-none">Contracts</h4>
        <div role="radiogroup" aria-label="Show Players" className="inline-flex overflow-hidden rounded-lg border border-border">
          {SHOWS.map((s) => (
            <button key={s.key} type="button" role="radio" aria-checked={show === s.key} onClick={() => setShow(s.key)}
              className={`min-h-11 border-r border-border px-3 text-[12.5px] font-semibold last:border-r-0 md:min-h-8 ${show === s.key ? "bg-[#1C3354] text-white" : "bg-background hover:bg-card"} ${FOCUS}`}>{s.label}</button>
          ))}
        </div>
      </div>
      <div className={`grid gap-2.5 pb-3.5 ${compact ? "grid-cols-2" : "grid-cols-4"} ${pad}`}>
        {data.kpis.map((k: any) => (
          <div key={k.label} className="rounded-lg border border-border bg-background px-3.5 py-3">
            <div className="text-[12px] font-bold text-muted-foreground">{k.label}</div>
            <div className="mt-1 font-display text-[28px] leading-none tabular-nums">{k.value}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">{k.note}</div>
          </div>
        ))}
      </div>
      {compact ? (
        <div className="border-t border-border/70">
          {rows.map((r, i) => (
            <div key={r.playerId} className={`border-b border-border/70 py-2.5 ${pad} ${i % 2 === 1 ? "bg-card" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><PlayerName id={r.playerId} name={r.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">{r.mlbTeam && <TeamBadge team={r.mlbTeam} />}<span>{r.positions.join(", ")}</span></div></div>
                <div className="shrink-0 text-right font-bold tabular-nums">{fmtMoney(r.salary, data.unit ?? "$")}</div>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
                <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${CHIP[r.kind] ?? ""}`}>{r.label}</span>
                <span className="text-muted-foreground">Next: {r.next}</span>
                <span className={`font-semibold ${r.cutFree ? "text-primary" : "text-destructive"}`}>Cut: {r.cut}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={`overflow-x-auto ${pad}`}>
          <table className="w-full border-collapse">
            <thead><tr className="border-y border-border bg-card text-left text-[11.5px] font-bold text-muted-foreground">
              <th className="px-3 py-2">Slot</th><th className="px-3 py-2">Player</th><th className="px-3 py-2">Contract</th><th className="px-3 py-2 text-right">{data.season} Salary</th><th className="px-3 py-2">{data.season + 1} Salary</th><th className="px-3 py-2">To Cut Him</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.playerId} className="border-b border-border/70 align-middle">
                  <td className="px-3 py-2"><span className="inline-block min-w-[34px] rounded bg-muted px-1.5 py-0.5 text-center text-[11px] font-bold">{r.slot ?? "-"}</span></td>
                  <td className="px-3 py-2"><PlayerName id={r.playerId} name={r.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">{r.mlbTeam && <TeamBadge team={r.mlbTeam} />}<span>{r.positions.join(", ")}</span></div></td>
                  <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${CHIP[r.kind] ?? ""}`}>{r.label}</span><div className="mt-1 text-[11px] text-muted-foreground">{r.detail}</div></td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums">{fmtMoney(r.salary, data.unit ?? "$")}</td>
                  <td className="px-3 py-2"><div className="font-semibold tabular-nums">{r.next}</div><div className="text-[11px] text-muted-foreground">{r.nextNote}</div></td>
                  <td className={`px-3 py-2 text-[12.5px] font-semibold ${r.cutFree ? "text-primary" : "text-destructive"}`}>{r.cut}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className={`flex flex-wrap gap-x-5 gap-y-1.5 pt-3 text-[12px] text-muted-foreground ${pad}`}>
        {data.legend.map((l: any) => <span key={l.kind}><span className={`mr-1 rounded px-1.5 py-0.5 text-[11px] font-bold ${CHIP[l.kind] ?? ""}`}>{l.label}</span>{l.line}</span>)}
      </div>
    </div>
  );
}
