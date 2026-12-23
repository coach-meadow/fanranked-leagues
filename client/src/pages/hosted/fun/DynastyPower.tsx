/**
 * Dynasty Power on the League tab: each team's
 * Frank value over its roster for the next three seasons, so a rebuilding team sees where it lands. Small multiples, one
 * chart per season on one axis, each team ranked high to low with its rank on the label, your team in the series color
 * and the rest behind it in gray, a hover readout, and the same numbers as a table. Every number and word comes from
 * GET /keeper-outlook?view=power (shared/hosted/keeperBoards.ts dynastyPower); this file lays it out. `compact` is the
 * phone's section and the desktop rail's version: one season at a time, picked by a switch, with the table as its fourth
 * choice.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DynastyPower, DynastyPowerPayload, PowerBar, PowerPanel } from "@shared/hosted/keeperBoards";
import { CardRowsSkeleton } from "./Skeletons";
import { Segmented, FOCUS } from "./AppShell";
import { KEEPER_COST, KEEPER_MUTED, BarKey } from "./keeperChartParts";
import { KeeperTeamBars } from "./KeeperTeamBars";

export const dynastyPowerKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/keeper-outlook?view=power`;

/** One season: every team high to low on the shared axis, its rank before its name. */
function PowerChart({ panel, max, compact }: { panel: PowerPanel; max: number; compact: boolean }) {
  return (
    <KeeperTeamBars bars={panel.bars} summary={panel.summary} compact={compact} rowH={compact ? 34 : 28} labelW={compact ? 120 : 132} right={58} domain={[0, max]} ticks={[0, Math.round(max / 2), max]} nameOf={(b) => `${b.rank}. ${b.name}`} testId={`dynasty-power-${panel.season}`}
      tip={(b) => (<>
        <div><b className="tabular-nums text-foreground">{b.label}</b> <span className="text-muted-foreground">{b.season} value</span></div>
        <div><b className="tabular-nums text-foreground">{b.rankLabel}</b> <span className="text-muted-foreground">of {panel.bars.length}</span></div>
      </>)} />
  );
}

/** The same numbers as a table: each team in next season's order, each season's value with its rank under it. */
function PowerTable({ p }: { p: DynastyPower }) {
  return (
    <div className="overflow-x-auto rounded-[10px] border border-border bg-card" data-testid="dynasty-power-table">
      <table className="w-full min-w-[320px] border-collapse text-[13px] tabular-nums">
        <thead>
          <tr className="bg-secondary text-[11.5px] text-secondary-foreground">
            <th scope="col" className="px-2.5 py-2 text-left font-semibold">{p.heads.team}</th>
            {p.heads.seasons.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-2.5 py-2 text-right font-semibold">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r, i) => (
            <tr key={r.franchiseId} className={`border-t border-border/60 ${i % 2 ? "bg-muted/30" : ""}`}>
              <th scope="row" className={`px-2.5 py-1.5 text-left [overflow-wrap:anywhere] ${r.mine ? "font-bold" : "font-normal"}`}>{r.name}</th>
              {r.cells.map((c) => (
                <td key={c.season} className="whitespace-nowrap px-2.5 py-1.5 text-right">
                  <span className={r.mine ? "font-bold" : ""}>{c.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{c.rankLabel}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The legend: your team against the rest (a viewer without a team sees one series and needs none). */
function Legend({ p }: { p: DynastyPower }) {
  if (!p.rows.some((r) => r.mine)) return null;
  return (
    <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5"><BarKey color={KEEPER_COST} />Your Team</span>
      <span className="inline-flex items-center gap-1.5"><BarKey color={KEEPER_MUTED} />Other Teams</span>
    </span>
  );
}

/** The lines over the charts: where your team lands, and who leads. */
function Lines({ p }: { p: DynastyPower }) {
  if (!p.mine && !p.lead) return null;
  return (
    <div className="text-[13px] leading-snug" data-testid="dynasty-power-lines">
      {p.mine && <div className="font-semibold text-foreground">{p.mine}</div>}
      {p.lead && <div className="text-muted-foreground">{p.lead}</div>}
    </div>
  );
}

/** The phone's section (and the rail's): the switch picks a season's chart or the table. */
function CompactPower({ p }: { p: DynastyPower }) {
  const [view, setView] = useState<string>(String(p.seasons[0]));
  const panel = p.panels.find((x) => String(x.season) === view) ?? null;
  return (
    <>
      <div className="px-4 py-2"><Lines p={p} /></div>
      <Segmented className="mx-4" aria-label="Season" items={[...p.panels.map((x) => ({ key: String(x.season), label: x.title })), { key: "table", label: "Table" }]} value={view} onChange={setView} />
      <div className="px-4 pb-1 pt-2.5">
        {panel ? <><Legend p={p} /><div className="mt-1.5"><PowerChart panel={panel} max={p.max} compact /></div></> : <PowerTable p={p} />}
      </div>
    </>
  );
}

/** The desktop card's charts or table, side by side by season. */
function WidePower({ p }: { p: DynastyPower }) {
  const [table, setTable] = useState(false);
  const toggle = (on: boolean, label: string) => (
    <button type="button" aria-pressed={table === on} onClick={() => setTable(on)} className={`rounded px-3 py-1 text-[12.5px] font-semibold ${FOCUS} ${table === on ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{label}</button>
  );
  return (
    <div className="px-4 pb-2 pt-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <Lines p={p} />
        <div className="flex items-center gap-4">
          {!table && <Legend p={p} />}
          <div className="flex rounded-md border border-border p-[3px]" role="group" aria-label="View">{toggle(false, "Charts")}{toggle(true, "Table")}</div>
        </div>
      </div>
      <div className="mt-3">
        {table ? <PowerTable p={p} /> : (
          <div className="grid gap-4 lg:grid-cols-3">
            {p.panels.map((panel) => (
              <div key={panel.season} className="min-w-0 rounded-[10px] border border-border bg-card px-3 py-3">
                <div className="font-display text-[22px] leading-none text-secondary">{panel.title}</div>
                <div className="mt-2"><PowerChart panel={panel} max={p.max} compact={false} /></div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function DynastyPowerCard({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  const q = useQuery<DynastyPowerPayload>({ queryKey: [dynastyPowerKey(leagueId)], staleTime: 5 * 60_000 });
  if (q.isLoading) return compact ? <CardRowsSkeleton pad="px-4" rows={4} rowH={34} label="Loading Dynasty Power." /> : <div className="mb-4 rounded-[9px] border border-border bg-background"><CardRowsSkeleton pad="px-6" rows={4} rowH={34} label="Loading Dynasty Power." /></div>;
  if (!q.data || !q.data.available) return null;
  const p = q.data.power;
  const note = <div className="px-4 pb-3 pt-1 text-[12px] leading-snug text-muted-foreground" data-testid="dynasty-power-note">{p.note}</div>;
  if (compact) {
    return (
      <section aria-label="Dynasty Power" data-testid="dynasty-power">
        <div className="border-t border-border bg-card px-4 pb-1 pt-3"><span className="font-display text-[20px] leading-none">Dynasty Power</span></div>
        <div className="px-4 text-[12px] text-muted-foreground">{p.head}</div>
        {!p.empty && <CompactPower p={p} />}
        {note}
      </section>
    );
  }
  return (
    <section aria-label="Dynasty Power" className="mb-4 overflow-hidden rounded-[10px] border border-border bg-background" data-testid="dynasty-power">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-t-[10px] bg-secondary px-4 py-2.5 text-secondary-foreground">
        <span className="font-display text-[24px] leading-none">Dynasty Power</span>
        <span className="text-[12px] opacity-85">{p.head}</span>
      </div>
      {!p.empty && <WidePower p={p} />}
      {note}
    </section>
  );
}
