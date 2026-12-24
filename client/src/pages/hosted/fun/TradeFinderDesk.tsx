/** Find a Trade on desktop: the asks in one row, then the deals as cards, two across. TradeFinderSheet holds the state. */
import { TeamBadge } from "@/components/ui/team-badge";
import { posList } from "@shared/hosted/playerPositions";
import { FINDER_NOTE, finderNeedsLine } from "@shared/hosted/tradeFinder";
import { Avatar, FOCUS, fmtMoney, SmallButton } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import { teamInitials } from "./TradeDeal";
import { NavyDialog, PickMark, SELECT_CLS } from "./tradeDesk";
import type { TradeFinderState } from "./TradeFinderSheet";
import { money } from "./tradeRows";
import type { PanelCtx } from "./TradesPanel";

function Side({ title, players, picks, faab, block }: { title: string; players: any[]; picks?: any[]; faab?: number; /** Marks the players on their team's block. */ block?: boolean }) {
  return (
    <div className="min-w-0 px-3.5 py-2.5">
      <div className="text-[12px] text-muted-foreground">{title}</div>
      {players.map((p) => (
        <div key={p.playerId} className="mt-1 flex items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-x-1.5"><span className="whitespace-nowrap font-semibold text-primary"><PlayerName id={p.playerId} name={p.name} noTouchTarget /></span>{p.team && <TeamBadge team={p.team} />}<span className="text-[12px] text-muted-foreground">{posList(p.positions).join(", ")}{block && p.onBlock ? " · On the Block" : ""}</span></span>
          <b className="shrink-0 font-semibold tabular-nums">{money(p.dollars)}</b>
        </div>
      ))}
      {(picks ?? []).map((p) => <div key={p.pickId} className="mt-1 font-semibold">{p.label}</div>)}
      {faab ? <div className="mt-1 font-semibold">{fmtMoney(faab)} FAAB</div> : null}
      {!players.length && !(picks ?? []).length && !faab && <div className="mt-1 text-muted-foreground">Nothing</div>}
    </div>
  );
}

export function TradeFinderDesk({ ctx, f, onClose }: { ctx: PanelCtx; f: TradeFinderState; onClose: () => void }) {
  const { data } = f;
  const logo = (id: string) => ctx.franchises.find((t) => t.id === id)?.logoUrl;
  const check = (on: boolean, set: (v: boolean) => void, label: string) => <button type="button" role="checkbox" aria-checked={on} data-no-touch-target onClick={() => set(!on)} className={`inline-flex items-center gap-2 whitespace-nowrap rounded ${FOCUS}`}><PickMark on={on} />{label}</button>;
  const deals: any[] = data?.deals ?? [];
  return (
    <NavyDialog title="Find a Trade" onClose={onClose} width={1130} info={<span>{FINDER_NOTE}</span>}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border px-5 py-3">
        <label className="flex items-center gap-2 text-muted-foreground">Team
          <select value={f.partner} onChange={(e) => f.setPartner(e.target.value)} className={SELECT_CLS}><option value="">Every Team</option>{ctx.franchises.filter((t) => t.id !== ctx.myFranchiseId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </label>
        {f.partner && (
          <label className="flex items-center gap-2 text-muted-foreground">What Would It Take For
            <select value={f.target} onChange={(e) => f.setTarget(e.target.value)} className={SELECT_CLS}><option value="">Any Player</option>{(f.theirs.data?.roster ?? []).map((p: any) => <option key={p.playerId} value={p.playerId}>{p.name ?? p.playerId}</option>)}</select>
          </label>
        )}
        {check(f.withPicks, f.setWithPicks, "Picks and FAAB")}
        {check(f.twoForTwo, f.setTwoForTwo, "Two for Two")}
        {check(f.threeWay, f.setThreeWay, "Three-Team Loops")}
        <span className="ml-auto text-[12px] text-muted-foreground">{finderNeedsLine(data?.needs ?? [], data?.extras ?? [])}</span>
      </div>
      <div className="bg-muted/50 px-5 py-4">
        {f.isLoading && <div className="text-muted-foreground">Sizing up every roster.</div>}
        {data && deals.length === 0 && <div className="text-muted-foreground">No deal fits right now. Turn on picks and FAAB, widen to three teams, or try another target.</div>}
        <div className="grid gap-3 min-[1000px]:grid-cols-2">
          {deals.map((d, i) => (
            <article key={i} className="flex flex-col overflow-hidden rounded-[9px] border border-border bg-background" data-testid="finder-deal">
              <div className="flex min-h-[42px] items-center gap-2.5 border-b border-border bg-muted/50 px-3.5 py-1.5">
                {[{ id: d.partner, name: d.partnerName }, ...(d.third ? [{ id: d.third.partner, name: d.third.partnerName }] : [])].map((t) => <span key={t.id} className="flex items-center gap-2"><Avatar text={teamInitials(t.name)} src={logo(t.id)} size={26} textSize={11} /><b className="font-semibold">{t.name}</b></span>)}
                <SmallButton variant="outline" className="ml-auto" onClick={() => f.propose(d)}>Propose</SmallButton>
              </div>
              <div className={`grid flex-1 divide-x divide-border ${d.third ? "grid-cols-3" : "grid-cols-2"}`}>
                <Side title={d.third ? `You Send ${d.third.partnerName}` : "You Send"} players={d.give} picks={d.givePicks} faab={d.giveFaab} />
                <Side title={d.third ? `${d.partnerName} Sends You` : "You Get"} players={d.get} picks={d.getPicks} faab={d.getFaab} block />
                {d.third && <Side title={`${d.third.partnerName} Sends ${d.partnerName}`} players={d.third.fromPartner} block />}
              </div>
              {d.why && <div className="border-t border-border/60 px-3.5 py-1.5 text-[12px] text-muted-foreground">{d.why}</div>}
            </article>
          ))}
        </div>
      </div>
    </NavyDialog>
  );
}
