/**
 * The League tab's Keeper Market card: what the
 * league keeps for next season (Salary Kept or the Round Value of the rounds kept, Value Kept), the money left for the
 * auction and the inflation it makes, then each team's cap room (cap leagues) or rounds used (pick leagues), What
 * Inflation Means and the Best Keeper on Each Team. While the league hides other teams' keepers it shows league totals
 * only. Every number and word comes from GET /keeper-outlook?view=market (shared/hosted/keeperOutlook.ts
 * keeperMarket); this file lays it out. `compact` is the phone's section (and the desktop rail's version).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MARKET_BEST_ROWS, type KeeperMarket, type KeeperMarketPayload, type MarketBar } from "@shared/hosted/keeperBoards";
import { CardRowsSkeleton } from "./Skeletons";
import { KeeperTeamBars } from "./KeeperTeamBars";
import { toneText } from "./keeperTone";

export const keeperMarketKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/keeper-outlook?view=market`;

function Tiles({ m, compact }: { m: KeeperMarket; compact: boolean }) {
  return (
    <div className={`grid gap-3 ${compact ? "grid-cols-2 px-4 py-3" : "p-4"}`} style={compact ? undefined : { gridTemplateColumns: `repeat(${m.tiles.length}, minmax(0, 1fr))` }} data-testid="keeper-market-tiles">
      {m.tiles.map((t) => (
        <div key={t.key} className="rounded-[10px] border border-border bg-card px-3.5 py-3">
          <div className="text-[12px] font-semibold text-muted-foreground">{t.label}</div>
          <div className={`mt-1.5 font-display leading-none ${compact ? "text-[28px]" : "text-[32px]"}`}>{t.value}</div>
          <div className="mt-1 text-[12px] leading-snug text-muted-foreground">{t.sub}</div>
        </div>
      ))}
    </div>
  );
}

/** Cap Room by Team: one bar a team, high to low, the viewer's in the series color and the rest behind it in gray. */
function CapRoomChart({ c, compact }: { c: NonNullable<KeeperMarket["capRoom"]>; compact: boolean }) {
  return (
    <div>
      <div className={`font-display leading-none text-secondary ${compact ? "text-[20px]" : "text-[22px]"}`}>{c.title}</div>
      <div className="mt-1 text-[12px] text-muted-foreground">{c.sub}</div>
      <KeeperTeamBars className="mt-2.5" bars={c.bars} summary={c.summary} compact={compact} rowH={compact ? 34 : 30} labelW={compact ? 104 : 140} right={46} testId="keeper-market-cap"
        domain={[c.min, c.max]} ticks={c.min < 0 ? [c.min, 0, c.max] : [0, Math.round(c.max / 2), c.max]} nameOf={(b) => b.name}
        tip={(b) => <div><b className="tabular-nums text-foreground">{b.label}</b> <span className="text-muted-foreground">cap room after keepers</span></div>} />
    </div>
  );
}

/** Rounds Used by Team (pick leagues): each team's keeper rounds, seated the way the draft seats them. */
function RoundsUsed({ r, compact }: { r: NonNullable<KeeperMarket["rounds"]>; compact: boolean }) {
  return (
    <div>
      <div className={`font-display leading-none text-secondary ${compact ? "text-[20px]" : "text-[22px]"}`}>{r.title}</div>
      <div className="mt-1 text-[12px] text-muted-foreground">{r.sub}</div>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-[13px]" data-testid="keeper-market-rounds">
        {r.rows.map((x) => (
          <div key={x.franchiseId} className="contents">
            <span className={`border-t border-border/60 py-1.5 [overflow-wrap:anywhere] ${x.mine ? "font-bold" : ""}`}>{x.name}{x.moved && <span className="block text-[11.5px] font-normal text-muted-foreground">{x.moved}</span>}</span>
            <span className="border-t border-border/60 py-1.5 text-right tabular-nums">{x.rounds}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SideCards({ m, compact }: { m: KeeperMarket; compact: boolean }) {
  const [all, setAll] = useState(false);
  const best = m.best;
  const rows = best ? (all ? best.rows : best.rows.slice(0, MARKET_BEST_ROWS)) : [];
  const box = compact ? "border-t border-border px-4 py-3" : "rounded-[10px] border border-border bg-card px-4 py-3.5";
  return (
    <>
      {m.inflation && (
        <div className={box}>
          <div className="font-display text-[20px] leading-none text-secondary">{m.inflation.title}</div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{m.inflation.body}</p>
        </div>
      )}
      {best && (
        <div className={box} data-testid="keeper-market-best">
          <div className="font-display text-[20px] leading-none text-secondary">{best.title}</div>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5 text-[13px]">
            {rows.map((r) => (
              <div key={r.franchiseId} className="contents">
                <span className="[overflow-wrap:anywhere]"><span className={r.mine ? "font-bold" : ""}>{r.team}</span>{r.player ? <span> · <span className="whitespace-nowrap">{r.player}</span></span> : <span className="text-muted-foreground"> · No keepers</span>}</span>
                <b className={`text-right tabular-nums ${toneText(r.tone, "text-muted-foreground")}`}>{r.amount}</b>
              </div>
            ))}
          </div>
          {best.more && <button type="button" onClick={() => setAll((v) => !v)} className="mt-2.5 text-[13px] font-bold text-primary hover:underline">{all ? "Show fewer" : best.more}</button>}
        </div>
      )}
    </>
  );
}

export function KeeperMarketCard({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  const q = useQuery<KeeperMarketPayload>({ queryKey: [keeperMarketKey(leagueId)], staleTime: 5 * 60_000 });
  if (q.isLoading) return compact ? <CardRowsSkeleton pad="px-4" rows={3} rowH={60} label="Loading the keeper market." /> : <div className="mb-4 rounded-[9px] border border-border bg-background"><CardRowsSkeleton pad="px-6" rows={3} rowH={60} label="Loading the keeper market." /></div>;
  if (!q.data || !q.data.available) return null;
  const m = q.data.market;
  const chart = m.capRoom ? <CapRoomChart c={m.capRoom} compact={compact} /> : m.rounds ? <RoundsUsed r={m.rounds} compact={compact} /> : null;
  const note = m.note ? <div className={`${compact ? "px-4 pb-3" : "px-4 pb-4"} text-[12.5px] text-muted-foreground`} data-testid="keeper-market-note">{m.note}</div> : null;
  if (compact) {
    return (
      <section aria-label="Keeper Market" data-testid="keeper-market">
        <div className="border-t border-border bg-card px-4 pb-1 pt-3"><span className="font-display text-[20px] leading-none">Keeper Market</span></div>
        <div className="px-4 text-[12px] text-muted-foreground">{m.head}</div>
        <Tiles m={m} compact />
        {note}
        {chart && <div className="border-t border-border px-4 py-3">{chart}</div>}
        <SideCards m={m} compact />
      </section>
    );
  }
  const side = m.inflation || m.best;
  return (
    <section aria-label="Keeper Market" className="mb-4 overflow-hidden rounded-[10px] border border-border bg-background" data-testid="keeper-market">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-t-[10px] bg-secondary px-4 py-2.5 text-secondary-foreground">
        <span className="font-display text-[24px] leading-none">Keeper Market</span>
        <span className="text-[12px] opacity-85">{m.head}</span>
      </div>
      <Tiles m={m} compact={false} />
      {note}
      {(chart || side) && (
        <div className={`grid gap-4 px-4 pb-4 ${chart && side ? "lg:grid-cols-[minmax(0,1fr)_360px]" : side ? "md:grid-cols-2" : ""}`}>
          {chart && <div className="min-w-0 rounded-[10px] border border-border bg-card px-4 py-3.5">{chart}</div>}
          {side && <div className={chart ? "flex min-w-0 flex-col gap-3" : "contents"}><SideCards m={m} compact={false} /></div>}
        </div>
      )}
    </section>
  );
}
