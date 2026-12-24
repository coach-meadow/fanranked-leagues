/**
 * Trade finder sheet (dynasty build plan 6.3, trade engine plan 4.3): deals
 * from your roster to every other team that are close to even, fill a spot
 * you are short at, and fit the cap. Picks and FAAB can be the piece or the
 * sweetener, two for two is a switch, three-team loops are a switch, and a
 * target player narrows the search to packages that land him. Pick one and
 * it lands in the trade table. Each player shows this league's dollars
 * earned; picks are unpriced and nothing reads a verdict.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Sheet, Select } from "./Sheet";
import { SmallButton, fmtMoney } from "./AppShell";
import { money } from "./tradeRows";
import { useWideScreen } from "./TradeDeal";
import { TradeFinderDesk } from "./TradeFinderDesk";
import type { PanelCtx } from "./TradesPanel";
import { FINDER_NOTE, dealAssets, finderNeedsLine, type DealAsset } from "@shared/hosted/tradeFinder";

/** One trade-table asset of a finder deal (shared dealAssets builds them; the app's finder reads the same). */
export type FinderAsset = DealAsset;

interface FinderProps { ctx: PanelCtx; onPick: (partner: string, give: string[], get: string[], assets?: FinderAsset[]) => void; onClose: () => void; initialPartner?: string; initialTarget?: string }

export function TradeFinderSheet(props: FinderProps) {
  const f = useTradeFinder(props);
  return useWideScreen("(min-width: 900px)") ? <TradeFinderDesk ctx={props.ctx} f={f} onClose={props.onClose} /> : <PhoneFinderSheet ctx={props.ctx} f={f} onClose={props.onClose} />;
}
export type TradeFinderState = ReturnType<typeof useTradeFinder>;

/** What the finder is asked for, its deals, and handing one to the trade table. */
function useTradeFinder({ ctx, onPick, initialPartner = "", initialTarget = "" }: FinderProps) {
  const [partner, setPartner] = useState(initialPartner);
  const [target, setTarget] = useState(initialTarget);
  const [withPicks, setWithPicks] = useState(true);
  const [twoForTwo, setTwoForTwo] = useState(false);
  const [threeWay, setThreeWay] = useState(false);
  const q = new URLSearchParams();
  if (partner) q.set("partner", partner);
  if (target) q.set("target", target);
  if (!withPicks) q.set("withPicks", "0");
  if (twoForTwo) q.set("twoForTwo", "1");
  if (threeWay) q.set("threeWay", "1");
  const key = `/api/hosted/leagues/${ctx.leagueId}/trades/finder${q.toString() ? `?${q}` : ""}`;
  const { data, isLoading } = useQuery<any>({ queryKey: [key], staleTime: 5 * 60_000 });
  const theirs = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/roster?franchiseId=${partner}`], enabled: !!partner });
  const propose = (d: any) => onPick(d.partner, d.give.map((p: any) => p.playerId), d.get.map((p: any) => p.playerId), dealAssets(ctx.myFranchiseId ?? "", d));
  return { partner, setPartner: (v: string) => { setPartner(v); setTarget(""); }, target, setTarget, withPicks, setWithPicks, twoForTwo, setTwoForTwo, threeWay, setThreeWay, data, isLoading, theirs, propose };
}

function PhoneFinderSheet({ ctx, f, onClose }: { ctx: PanelCtx; f: TradeFinderState; onClose: () => void }) {
  const { partner, setPartner, target, setTarget, withPicks, setWithPicks, twoForTwo, setTwoForTwo, threeWay, setThreeWay, data, isLoading, theirs, propose } = f;
  const toggle = (on: boolean, set: (v: boolean) => void, label: string) => <SmallButton size="xs" variant={on ? "primary" : "outline"} onClick={() => set(!on)}>{label}</SmallButton>;
  const side = (title: string, players: any[], picks: any[] | undefined, faab: number | undefined, mine: boolean) => (
    <div>
      <span className="text-[11px] font-bold text-muted-foreground">{title}</span>
      {players.map((p: any) => <div key={p.playerId} className="flex justify-between gap-2"><span className="min-w-0">{p.name} <span className="text-[11px] text-muted-foreground">{p.positions.join("/")}</span>{!mine && p.onBlock ? <span className="ml-1 text-[10px] font-bold text-primary">On Block</span> : null}</span><span className="shrink-0 tabular-nums text-muted-foreground">{money(p.dollars)}</span></div>)}
      {(picks ?? []).map((p: any) => <div key={p.pickId}>{p.label}</div>)}
      {faab ? <div>{fmtMoney(faab)} FAAB</div> : null}
      {players.length === 0 && !(picks ?? []).length && !faab && <div className="text-[11px] text-muted-foreground">nothing</div>}
    </div>
  );
  return (
    <Sheet title="Find a Trade" onClose={onClose} wide>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Select value={partner} onChange={setPartner}><option value="">Every team</option>{ctx.franchises.filter((f) => f.id !== ctx.myFranchiseId).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>
        {partner ? (
          <Select value={target} onChange={setTarget}><option value="">Any player of theirs</option>{(theirs.data?.roster ?? []).map((p: any) => <option key={p.playerId} value={p.playerId}>What would it take: {p.name ?? p.playerId}</option>)}</Select>
        ) : <div className="text-[12px] text-muted-foreground sm:pt-2">Pick a team to ask what it would take for one of their players.</div>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {toggle(withPicks, setWithPicks, "Picks and FAAB")}
        {toggle(twoForTwo, setTwoForTwo, "Two for two")}
        {toggle(threeWay, setThreeWay, "Three-team loops")}
        <span className="text-[12px] text-muted-foreground">{finderNeedsLine(data?.needs ?? [], data?.extras ?? [])}</span>
      </div>
      {isLoading && <div className="py-3 text-[13px] text-muted-foreground">Sizing up every roster.</div>}
      {data && data.deals.length === 0 && <div className="py-3 text-[13px] text-muted-foreground">No deal fits right now. Turn on picks and FAAB, widen to three teams, or try another target.</div>}
      <div className="mt-2 grid gap-2">
        {(data?.deals ?? []).map((d: any, i: number) => (
          <div key={i} className="rounded-md border border-border px-3 py-2 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{d.third ? `Three teams: with ${d.partnerName} and ${d.third.partnerName}` : `With ${d.partnerName}`}</span>
            </div>
            <div className="mt-1 grid gap-1 sm:grid-cols-2">
              {side(d.third ? `You send ${d.third.partnerName}` : "You send", d.give, d.givePicks, d.giveFaab, true)}
              {side(d.third ? `${d.partnerName} sends you` : "You get", d.get, d.getPicks, d.getFaab, false)}
              {d.third && side(`${d.third.partnerName} sends ${d.partnerName}`, d.third.fromPartner, undefined, undefined, false)}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2"><span className="text-[11px] text-muted-foreground">{d.why}</span><SmallButton onClick={() => propose(d)}>Propose</SmallButton></div>
          </div>
        ))}
      </div>
      {data && <div className="mt-3 text-[11px] text-muted-foreground">{FINDER_NOTE}</div>}
    </Sheet>
  );
}
