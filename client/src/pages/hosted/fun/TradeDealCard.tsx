/**
 * The trade flow's pieces: one deal card everywhere (each side a band with the team's avatar, "<Team> Get" and its salary, then
 * house player lines: green name, club badge, position, salary chip, years, last season's line and roster spot), the
 * status chip, the four-step tracker, the facts tiles and the Trade Market's phone card. Facts only: no dollar
 * values, ranks, meters or projections. The look is tradeFlow.css.
 */
import "./tradeFlowStyles";
import type { ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { SalaryBox } from "@/components/ui/salary-box";
import { fmtMoney } from "@shared/hosted/money";
import { posList } from "@shared/hosted/playerPositions";
import { salaryOf } from "@shared/hosted/tradePageBlocks";
import type { TradeDealAsset, TradeDealSide, TradeDollars } from "@shared/hosted/trades";
import { PlayerName } from "./PlayerCard";
import { teamInitials } from "./TradeDeal";
import type { ChipTone, MetaRun, TradeStep } from "@shared/hosted/tradeFlowView";
import { dropLine, rosterSpot, sideSalaryLine, sidesOf, sideTitle, statLine } from "@shared/hosted/tradeFlowPage";
import { clsx as cx } from "clsx";
// The deal card's line rules live in shared (the app's trade page reads them too); re-exported for the website's imports.
export { rosterSpot, sidesOf, statLine };

export interface CardTeam { id: string; name: string; logoUrl?: string | null }

export function TeamAva({ team, name }: { team?: CardTeam | null; name: string }) {
  return <span className="tx-ava" aria-hidden>{team?.logoUrl ? <img src={team.logoUrl} alt="" /> : teamInitials(name)}</span>;
}

export function StatusChip({ word, tone }: { word: string; tone: ChipTone }) {
  return <span className={`tx-chip tx-${tone}`} data-testid="trade-chip"><i aria-hidden />{word}</span>;
}

export function MetaLine({ runs, className = "tx-meta" }: { runs: MetaRun[][]; className?: string }) {
  return <div className={className}>{runs.map((seg, i) => <span key={i}>{i > 0 ? " · " : ""}{seg.map((r, j) => (r.b ? <b key={j}>{r.t}</b> : <span key={j}>{r.t}</span>))}</span>)}</div>;
}

export function Tracker({ steps, phone = false }: { steps: TradeStep[]; phone?: boolean }) {
  return (
    <div className={phone ? "ph-steps" : "tx-steps"} data-testid="trade-tracker">
      {steps.map((s, i) => <div key={i} className={cx("tx-step", s.mark === "done" && "is-done", s.mark === "now" && "is-now")}><b>{s.label}</b>{s.sub}</div>)}
    </div>
  );
}

/** A side's salary, "$2", or null where the league carries no salaries. */
export const sideSalary = (side: TradeDealSide, dir: "gets" | "sends" = "gets"): number | null => salaryOf(side[dir]);

/** The house player line: green name, club badge, position, salary chip, years (and a pick or money asset in words). */
export function PlayerLine({ a, small = false, extra }: { a: TradeDealAsset; small?: boolean; extra?: ReactNode }) {
  const player = a.kind === "player" || a.kind === "drop";
  return (
    <div className={cx("tx-player", small && "tx-sm")}>
      <div className="tx-pname">{player && a.playerId ? <PlayerName id={a.playerId} name={a.label} noTouchTarget /> : a.label}</div>
      {player ? (
        <div className="tx-psub">
          {a.team && <TeamBadge team={a.team} />}
          {(a.positions ?? []).length > 0 && <span>{posList(a.positions ?? []).join(", ")}</span>}
          {a.contract && <SalaryBox amount={fmtMoney(a.contract.salary)} />}
          {a.contract?.years && <span>{a.contract.years}</span>}
          {extra}
        </div>
      ) : a.detail ? <div className="tx-psub">{a.detail}</div> : null}
    </div>
  );
}

interface DealProps { deal: TradeDollars; teams: CardTeam[]; me: string | null }

/** Who a side gets its players from: "You, from Harbor Hawks", "From you", "From Riverside Rockets". */
function fromLine(side: TradeDealSide, me: string | null, nameOf: (id: string) => string): string {
  const from = Array.from(new Set(side.gets.map((a) => a.from))).filter((f) => f !== side.franchiseId);
  const words = from.map((f) => (f === me ? "you" : nameOf(f)));
  const list = words.length <= 2 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  if (side.franchiseId === me) return list ? `You, from ${list}` : "You";
  return list ? `From ${list}` : "";
}

/** The two-sided deal card (desktop D-Offer, phone P-Offer). `phone` stacks the sides and titles yours "You Get". */
export function DealCard({ deal, teams, me, phone = false }: DealProps & { phone?: boolean }) {
  const sides = sidesOf(deal, me);
  const team = (id: string) => teams.find((t) => t.id === id) ?? null;
  const nameOf = (id: string) => team(id)?.name ?? deal.teams.find((s) => s.franchiseId === id)?.name ?? "A team";
  const card = (s: TradeDealSide, i: number) => {
    const them = i > 0;
    const total = sideSalary(s);
    const name = sideTitle(s.franchiseId, me, nameOf(s.franchiseId), phone);
    const sub = fromLine(s, me, nameOf);
    return (
      <div key={s.franchiseId} className="tx-side" data-testid="deal-side">
        <div className={cx("tx-band", them && "is-them")}>
          <TeamAva team={team(s.franchiseId)} name={nameOf(s.franchiseId)} />
          <div><div className="tx-band-name">{name}</div>{!phone && sub && <div className="tx-band-sub">{sub}</div>}</div>
          {total != null && <div className="tx-band-total">{phone ? <b>{sideSalaryLine(total)}</b> : <><b>{fmtMoney(total)}</b><small>Salary</small></>}</div>}
        </div>
        {s.gets.length === 0 && <div className="tx-empty">Nothing</div>}
        {s.gets.map((a, k) => (
          <div key={`${a.kind}:${a.playerId ?? a.pickId ?? k}`} className="tx-prow">
            <div className="min-w-0"><PlayerLine a={a} />{statLine(a, deal) && <div className="tx-pline">{statLine(a, deal)}</div>}</div>
            {a.kind === "player" ? <div className="tx-pslot">{rosterSpot(a)}</div> : <span />}
          </div>
        ))}
        {s.drops.length > 0 && <div className="tx-dropnote">{dropLine(s.franchiseId, me, nameOf(s.franchiseId), s.drops.map((d) => d.label))}</div>}
      </div>
    );
  };
  if (phone) return <div className="tx-phone" style={{ padding: "0 12px" }}>{sides.map(card)}</div>;
  if (sides.length === 2) {
    return (
      <div className="tx-deal" data-testid="deal-card">
        {card(sides[0], 0)}
        <div className="tx-swap" aria-hidden><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 7h13l-4-4M17 17H4l4 4" /></svg></div>
        {card(sides[1], 1)}
      </div>
    );
  }
  return <div className="tx-deal" data-testid="deal-card" style={{ gridTemplateColumns: `repeat(${Math.min(sides.length, 2)}, minmax(0, 1fr))`, gap: 12 }}>{sides.map(card)}</div>;
}

/** The deal as the sheets and the compact state cards draw it: a mini band per side, "You Get" on yours. */
export function DealMini({ deal, teams, me }: DealProps) {
  const sides = sidesOf(deal, me);
  const team = (id: string) => teams.find((t) => t.id === id) ?? null;
  const nameOf = (id: string) => team(id)?.name ?? deal.teams.find((s) => s.franchiseId === id)?.name ?? "A team";
  return (
    <>
      {sides.map((s, i) => {
        const total = sideSalary(s);
        return (
          <div key={s.franchiseId} className="tb-mini">
            <div className={cx("tb-miniband", i > 0 && "is-them")}><TeamAva team={team(s.franchiseId)} name={nameOf(s.franchiseId)} /><b>{sideTitle(s.franchiseId, me, nameOf(s.franchiseId))}</b>{total != null && <span className="tot">{sideSalaryLine(total)}</span>}</div>
            {s.gets.length === 0 && <div className="tb-minirow"><span className="tx-psub">Nothing</span></div>}
            {s.gets.map((a, k) => <div key={`${a.kind}:${a.playerId ?? a.pickId ?? k}`} className="tb-minirow"><PlayerLine a={a} small /><span /></div>)}
          </div>
        );
      })}
    </>
  );
}

/** You Get / You Send in two columns (the phone's list card and accept sheet). `years` adds the contract years. */
export function GetSendCols({ deal, me, years = false }: { deal: TradeDollars; me: string | null; years?: boolean }) {
  const side = deal.teams.find((s) => s.franchiseId === me) ?? sidesOf(deal, me)[0];
  if (!side) return null;
  const strip = (a: TradeDealAsset): TradeDealAsset => (years ? a : { ...a, contract: a.contract ? { salary: a.contract.salary } : a.contract });
  return (
    <div className="ph-cols">
      <div className="ph-col"><div className="tx-label">{side.franchiseId === me ? "You Get" : `${side.name} Gets`}</div>{side.gets.length ? side.gets.map((a, k) => <PlayerLine key={k} a={strip(a)} small />) : <div className="tx-psub">Nothing</div>}</div>
      <div className="ph-col"><div className="tx-label">{side.franchiseId === me ? "You Send" : `${side.name} Sends`}</div>{side.sends.length ? side.sends.map((a, k) => <PlayerLine key={k} a={strip(a)} small />) : <div className="tx-psub">Nothing</div>}</div>
    </div>
  );
}

/** A facts tile: key, the big value, the line under it. */
export function FactTile({ k, v, s, tone }: { k: string; v: string; s?: string | null; tone?: "warn" | "neg" }) {
  return <div className="tx-tile"><div className="tx-tile-k">{k}</div><div className={cx("tx-tile-v", tone === "warn" && "is-warn", tone === "neg" && "is-neg")}>{v}</div>{s && <div className="tx-tile-s">{s}</div>}</div>;
}

/** A check under Your Move: a green tick, an amber warning or a red blocker. */
export function CheckRow({ tone, text, bold }: { tone: "ok" | "warn" | "block"; text: string; bold?: string }) {
  const icon = tone === "ok"
    ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="hsl(var(--primary))" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12l5 5L20 7" /></svg>
    : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={tone === "warn" ? "#9a5300" : "#b00f0f"} strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M12 7v6M12 17h.01" /></svg>;
  const rest = bold && text.startsWith(bold) ? text.slice(bold.length) : null;
  return <div className={cx("tx-check", tone === "warn" && "is-warn", tone === "block" && "is-block")} data-testid={`check-${tone}`}>{icon}<span>{rest != null ? <><b>{bold}</b>{rest}</> : text}</span></div>;
}
