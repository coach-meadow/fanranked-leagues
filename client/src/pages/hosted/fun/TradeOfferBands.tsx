/**
 * Trade Offers on the desktop League tab: each trade is a band with its state and
 * clock, what each team sends, then the viewer's moves. The words are shared/hosted/tradeFlowView.ts and
 * tradeFlowPage.ts; facts only, never a value. TradesPanel.tsx reads the trades and opens the trade
 * page, where every move runs.
 */
import type { ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { SalaryBox } from "@/components/ui/salary-box";
import type { TradeDealAsset } from "@shared/hosted/trades";
import { dealTeams, type TradeFacts, type TradeView } from "@shared/hosted/tradeFlowView";
import { dropLine, marketColumnTitles, rowMoves, sidesFrom, type RowMoveKey } from "@shared/hosted/tradeFlowPage";
import { Avatar, FOCUS, fmtMoney, posList, SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { Segmented, useFramePad } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { RowBand } from "./teamRows";
import { teamInitials, useTradeDeal } from "./TradeDeal";
import type { PanelCtx } from "./TradesPanel";

interface FrameProps<T extends string> {
  /** The module's own card with the controls in its head; else the controls sit over the list, inside the Trade Block card. */
  card: boolean;
  views: { key: T; label: string }[]; view: T; onView: (v: T) => void;
  onFind?: () => void; /** The commissioner's trade for other teams. */ onOthers?: () => void;
  layers: ReactNode; children: ReactNode;
}

export function OffersFrame<T extends string>({ card, views, view, onView, onFind, onOthers, layers, children }: FrameProps<T>) {
  const pad = useFramePad();
  const controls = (
    <span className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${card ? "" : "w-full"}`}>
      <Segmented items={views} active={view} onChange={onView} label="Which trades" />
      {!card && <span className="flex-1" />}
      {onOthers && <button type="button" onClick={onOthers} className={`rounded-sm text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>For Other Teams</button>}
      {onFind && <SmallButton size="xs" onClick={onFind}>Find a Trade</SmallButton>}
    </span>
  );
  const sheets = <div className="txf">{layers}</div>;
  if (!card) return <><div className={`flex border-b border-border pb-3 pt-1 ${pad}`}>{controls}</div>{children}{sheets}</>;
  return <Card><CardHead title="Trade Offers" right={controls} />{children}{sheets}</Card>;
}

/** One thing a team sends. `to` names who gets it, where more than two teams trade. */
function AssetLine({ a, to }: { a: TradeDealAsset; to: string | null }) {
  const player = a.kind === "player" && !!a.playerId;
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-5">
      {player ? <PlayerName id={a.playerId!} name={a.label} noTouchTarget className="whitespace-nowrap font-semibold text-primary" /> : <span className="font-semibold">{a.label}</span>}
      {player ? <span className="text-[11.5px] text-muted-foreground">{posList(a.positions ?? []).join(", ")}</span> : a.detail && <span className="text-[11.5px] text-muted-foreground">{a.detail}</span>}
      {a.team && <TeamBadge team={a.team} />}
      {a.contract && <SalaryBox amount={fmtMoney(a.contract.salary)} />}
      {to && <span className="text-[11.5px] text-muted-foreground">to {to}</span>}
    </div>
  );
}

interface BandProps {
  ctx: PanelCtx; trade: any; facts: TradeFacts; view: TradeView; clock: { text: string; red: boolean };
  fname: (id: string) => string; /** The asset by its name in the list, until the deal reads. */ plain: (a: any) => TradeDealAsset;
  onTeam?: (franchiseId: string) => void; onOpen: (move?: RowMoveKey) => void;
}

export function OfferBand({ ctx, trade, facts, view, clock, fname, plain, onTeam, onOpen }: BandProps) {
  const pad = useFramePad();
  const deal = useTradeDeal(ctx.leagueId, trade.id).data;
  const listed: any[] = trade.payload?.assets ?? [];
  const sides = sidesFrom(deal?.teams?.length
    ? deal.teams.map((t) => ({ franchiseId: t.franchiseId, sends: t.sends, drops: t.drops ?? [] }))
    : dealTeams(facts).map((id) => ({ franchiseId: id, sends: listed.filter((a) => a.kind !== "drop" && a.from === id).map(plain), drops: listed.filter((a) => a.kind === "drop" && a.from === id).map((a) => ({ ...plain(a), label: plain(a).label.replace(/^drops /, "") })) })),
  facts.proposedBy ?? facts.proposerFranchiseId);
  const two = sides.length === 2;
  const team = (id: string) => ctx.franchises.find((f) => f.id === id);
  const side = (s: (typeof sides)[number]) => {
    const name = fname(s.franchiseId);
    const title = <><Avatar text={teamInitials(name)} src={team(s.franchiseId)?.logoUrl} size={24} textSize={9} /><b className="min-w-0 [overflow-wrap:anywhere]">{marketColumnTitles(false, name).sends}</b></>;
    const drops = dropLine(s.franchiseId, ctx.myFranchiseId, name, s.drops.map((d) => d.label));
    return (
      <div key={s.franchiseId} className={`min-w-0 py-2.5 ${pad} text-[13px]`} data-testid="offer-side">
        {onTeam ? <button type="button" data-no-touch-target onClick={() => onTeam(s.franchiseId)} className={`mb-1.5 flex items-center gap-2.5 rounded-sm text-left ${FOCUS}`}>{title}</button> : <div className="mb-1.5 flex items-center gap-2.5">{title}</div>}
        {s.sends.length ? s.sends.map((a, i) => <AssetLine key={i} a={a} to={two ? null : fname(a.to)} />) : <span className="text-muted-foreground">Nothing</span>}
        {drops && <div className="mt-1 text-[12px] text-muted-foreground">{drops}</div>}
      </div>
    );
  };
  const moves = rowMoves(trade, ctx.myFranchiseId);
  return (
    <section className="@container border-b border-border last:border-b-0" data-testid="offer-band">
      <RowBand right={<span className={`font-normal ${clock.red ? "text-destructive" : ""}`}>{clock.text}</span>}>{view.chip.word}</RowBand>
      {two ? (
        <div className="@lg:grid @lg:grid-cols-[minmax(0,1fr)_34px_minmax(0,1fr)]">
          {side(sides[0])}
          <div aria-hidden className="hidden place-items-center border-x border-border text-secondary @lg:grid dark:text-foreground">⇄</div>
          {side(sides[1])}
        </div>
      ) : <div className="@lg:grid @lg:grid-cols-2">{sides.map(side)}</div>}
      <div className={`flex flex-wrap justify-end gap-2 pb-3 pt-1 ${pad}`}>
        <SmallButton size="xs" variant="outline" onClick={() => onOpen()}>Open</SmallButton>
        {moves.map((m) => <SmallButton key={m.key} size="xs" variant={m.primary ? "primary" : "outline"} onClick={() => onOpen(m.key)}>{m.label}</SmallButton>)}
      </div>
    </section>
  );
}
