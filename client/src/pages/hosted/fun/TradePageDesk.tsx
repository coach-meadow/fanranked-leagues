/**
 * The trade page on desktop: one navy-barred card. The
 * answer buttons sit at the top, the four steps run on one line, each team's side is a block with its players in stat
 * tables whose columns line up from side to side, and the checks and Talk It Over sit side by side under them. Facts
 * only: every word and number comes from tradeFlowView.ts and tradeFlowPage.ts, never a value or a verdict.
 */
import type { ReactNode } from "react";
import { fmtMoney } from "@shared/hosted/money";
import { capRoomText, salaryOf } from "@shared/hosted/tradePageBlocks";
import { CALCULATOR_LABEL, rosterSpot, sidesOf, sideSalaryLine, type FactTileData } from "@shared/hosted/tradeFlowPage";
import type { TradeCheck, TradeView } from "@shared/hosted/tradeFlowView";
import type { TradeDealAsset, TradeDollars } from "@shared/hosted/trades";
import { Avatar } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { LeagueFrameProvider } from "./leagueFrame";
import { teamInitials } from "./TradeDeal";
import { CheckRow, MetaLine, type CardTeam } from "./TradeDealCard";
import { dealHeads, deskCats, deskPlayerOf, StatTable, StepDots, useNameWidth, useStatWidth, type DeskCol, type DeskPlayer } from "./tradeDesk";
import { slotText } from "./tradeRows";

export type TradeBtn = { key: string; label: string; cls: string; run: () => void; disabled?: boolean; testid?: string };
type SideRow = DeskPlayer & { asset: TradeDealAsset };
interface RosterRow { franchiseId: string; active: number; after: number; max: number }

interface Props {
  view: TradeView; data: any; deal: TradeDollars | null; teams: readonly CardTeam[]; me: string | null; open: boolean; rosters: RosterRow[]; capSeason: number | null; capUnit: string;
  big: TradeBtn[]; pairs: { label: string | null; btns: TradeBtn[] }[]; note: string | null | undefined; checks: TradeCheck[]; tiles: FactTileData[]; thread: ReactNode;
  /** Opens the share card; left out where Share is already one of the buttons at the top. */ onShare?: () => void; calculator: string | null;
}

const BLOCK = "overflow-hidden rounded-[9px] border border-border";
const BLOCK_HEAD = "flex min-h-[38px] items-center gap-2.5 border-b border-border bg-muted/60 px-5";

export function TradePageDesk({ view, data, deal, teams, me, open, rosters, capSeason, capUnit, big, pairs, note, checks, tiles, thread, onShare, calculator }: Props) {
  const button = (b: TradeBtn) => <button key={b.key} type="button" className={b.cls} onClick={b.run} disabled={b.disabled} data-testid={b.testid}>{b.label}</button>;
  return (
    <LeagueFrameProvider value="navy">
      <div className="mt-3">
        <Card>
          <CardHead title={view.title} info={deal ? <p>Stats are from the {deal.seasons.earned} season.</p> : undefined} right={<span className={`text-[13px] font-semibold ${view.state === "waitingOnYou" ? "text-primary" : ""}`} data-testid="trade-status">{view.chip.word}</span>} />
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 border-b border-border bg-muted/50 px-5 py-3" data-testid="your-move">
            <MetaLine runs={view.meta} className="tx-meta !mt-0 !text-[13px]" />
            <div className="flex flex-wrap items-center gap-2">
              {big.map(button)}
              {pairs.map((p, i) => <span key={i} className="flex flex-wrap items-center gap-2">{p.label && <span className="ml-2 text-[12px] font-semibold text-muted-foreground">{p.label}</span>}{p.btns.map(button)}</span>)}
            </div>
          </div>
          <div className="grid gap-5 px-5 pb-5 pt-5">
            <StepDots steps={view.steps} />
            {deal && <Sides deal={deal} teams={teams} me={me} />}
            <div className="grid grid-cols-2 items-start gap-5">
              <section className={BLOCK}>
                <h2 className={`${BLOCK_HEAD} !text-[13px] font-semibold`}>{checks.length || tiles.length ? "Checks" : "Where It Stands"}</h2>
                <div className="grid gap-3 px-5 py-4 text-[13px]">
                  {tiles.length > 0 && (
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3" data-testid="trade-facts">
                      {tiles.map((x) => <div key={x.key}><dt className="text-[12px] font-semibold text-muted-foreground">{x.k}</dt><dd className={`m-0 font-display text-[24px] leading-tight ${x.tone === "neg" ? "text-destructive" : ""}`}>{x.v}</dd>{x.s && !(x.key === "roster" && checks.length > 0) && <dd className={`m-0 text-[12px] ${x.tone === "warn" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{x.s}</dd>}</div>)}
                    </dl>
                  )}
                  {checks.length > 0 && <div className="grid gap-1.5">{checks.map((c, i) => <CheckRow key={i} {...c} />)}</div>}
                  {note && <p className="text-muted-foreground">{note}</p>}
                  {deal && <CapTable deal={deal} me={me} open={open} rosters={tiles.some((x) => x.key === "roster") ? [] : rosters} cap={data?.blocks?.cap} capSeason={capSeason} capUnit={capUnit} />}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    {onShare && <button type="button" className="tx-btn tx-btn-sm tx-btn-ghost" onClick={onShare}>Share</button>}
                    {calculator && <a className="tx-calc" href={calculator} data-testid="calc-link">{CALCULATOR_LABEL}</a>}
                  </div>
                </div>
              </section>
              <section className={`${BLOCK} [&_.tx-event]:!px-5 [&_.tx-input]:!px-5 [&_.tx-msg]:!px-5`}>
                <h2 className={`${BLOCK_HEAD} !text-[13px] font-semibold`}>Talk It Over</h2>
                {thread}
              </section>
            </div>
          </div>
        </Card>
      </div>
    </LeagueFrameProvider>
  );
}

/** A block per side. Every table shares one set of column widths, so the stats line up down the whole page. */
function Sides({ deal, teams, me }: { deal: TradeDollars; teams: readonly CardTeam[]; me: string | null }) {
  const heads = dealHeads({ deal, teams, me });
  const cats = deskCats(deal.hitCats, deal.pitCats);
  const all = heads.flatMap((h) => h.side.gets).filter((a) => a.kind === "player" && a.playerId);
  const statW = useStatWidth(all.map(deskPlayerOf), cats, { pad: 24, min: 60 });
  const nameW = useNameWidth(all.map(deskPlayerOf));
  const paid = all.some((a) => a.contract);
  const years = all.some((a) => a.contract?.years);
  const leads: DeskCol<SideRow>[] = [
    { key: "spot", label: "Slot", w: 84, left: true, className: "text-muted-foreground", cell: (p) => slotText(p.asset.slot) || rosterSpot(p.asset) },
    ...(paid ? [{ key: "salary", label: "Salary", w: 74, cell: (p: SideRow) => (p.asset.contract ? fmtMoney(p.asset.contract.salary) : "-") }] : []),
    ...(years ? [{ key: "years", label: "Contract", w: 118, cell: (p: SideRow) => p.asset.contract?.years ?? "-" }] : []),
  ];
  return (
    <>
      {heads.map(({ side, name, logo, title, from, drops }) => {
        const players = side.gets.filter((a) => a.kind === "player" && a.playerId).map((a): SideRow => ({ ...deskPlayerOf(a), asset: a }));
        const rest = side.gets.filter((a) => !(a.kind === "player" && a.playerId));
        const total = salaryOf(side.gets);
        const hit = players.filter((p) => !p.pitcher), pit = players.filter((p) => p.pitcher);
        return (
          <section key={side.franchiseId} className={BLOCK} data-testid="deal-side">
            <div className="flex items-center gap-3 border-b-2 border-secondary px-5 py-2.5">
              <Avatar text={teamInitials(name)} src={logo} size={30} textSize={11} />
              <h2 className="!m-0 font-display text-[22px] font-normal leading-none text-secondary dark:text-foreground">{title}</h2>
              {from && <span className="text-[13px] text-muted-foreground">{from}</span>}
              {total != null && <span className="ml-auto text-[13px] font-semibold">{sideSalaryLine(total)}</span>}
            </div>
            {hit.length > 0 && <StatTable head="Hitter" rows={hit} leads={leads} cats={cats.hit} statW={statW} span={cats.span} nameW={nameW} tall />}
            {pit.length > 0 && <div className={hit.length ? "border-t border-border" : ""}><StatTable head="Pitcher" rows={pit} leads={leads} cats={cats.pit} statW={statW} span={cats.span} nameW={nameW} tall /></div>}
            {rest.map((a, i) => <div key={i} className={`flex min-h-[42px] flex-wrap items-center gap-x-3 px-5 text-[13px] ${i || players.length ? "border-t border-border/60" : ""}`}><b className="font-semibold">{a.label}</b>{a.detail && <span className="text-muted-foreground">{a.detail}</span>}</div>)}
            {side.gets.length === 0 && <div className="px-5 py-3 text-[13px] text-muted-foreground">Nothing</div>}
            {drops && <div className="border-t border-border px-5 py-2 text-[13px] text-muted-foreground">{drops}</div>}
          </section>
        );
      })}
    </>
  );
}

/** Both teams' salary in and out, cap room and roster counts: whichever of them this league has. */
function CapTable({ deal, me, open, rosters, cap, capSeason, capUnit }: { deal: TradeDollars; me: string | null; open: boolean; rosters: RosterRow[]; cap: any; capSeason: number | null; capUnit: string }) {
  const sides = sidesOf(deal, me);
  const paid = sides.some((s) => salaryOf(s.gets) != null);
  const counted = open && rosters.length > 0;
  if (!paid && capSeason == null && !counted) return null;
  const th = "pb-1.5 text-right font-semibold";
  const td = "py-2 text-right tabular-nums";
  return (
    <table className="w-full border-collapse text-[13px]" data-testid="trade-cap">
      <thead><tr className="border-b border-border text-[12px] text-muted-foreground"><th scope="col" className="pb-1.5 text-left font-semibold">Team</th>{paid && <><th scope="col" className={th}>Salary In</th><th scope="col" className={th}>Salary Out</th></>}{capSeason != null && <th scope="col" className={th}>{capSeason} Cap Room</th>}{counted && <th scope="col" className={th}>Active Roster</th>}</tr></thead>
      <tbody>
        {sides.map((s) => {
          const cr = (cap?.teams ?? []).find((r: any) => r.franchiseId === s.franchiseId);
          const rr = rosters.find((r) => r.franchiseId === s.franchiseId);
          return (
            <tr key={s.franchiseId} className="border-b border-border/60">
              <td className="py-2 font-semibold">{s.name}</td>
              {paid && <><td className={td}>{fmtMoney(salaryOf(s.gets) ?? 0)}</td><td className={td}>{fmtMoney(salaryOf(s.sends) ?? 0)}</td></>}
              {capSeason != null && <td className={td}>{cr ? `${capRoomText(cr.before[0], capUnit)} → ${capRoomText(cr.after[0], capUnit)}` : "-"}</td>}
              {counted && <td className={td}>{rr ? `${rr.active} → ${rr.after} of ${rr.max}` : "-"}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
