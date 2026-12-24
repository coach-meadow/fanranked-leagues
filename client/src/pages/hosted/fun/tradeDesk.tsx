/**
 * The desktop trade screens' shared pieces: the navy-headed dialog every answer sheet opens in,
 * one stat table (hitters and pitchers under their own column heads, every stat column one width, each stat in a column
 * of its own and never a typed line under a name), a deal's sides as two cards, and the four steps as stops on one line.
 * The phone's trade screens keep their own pieces.
 */
import { useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { textMeasurer } from "@/lib/textWidth";
import { useFooterInsetWanted } from "@/components/ads/footerInsetWanted";
import { fmtMoney } from "@shared/hosted/money";
import { fmtStat } from "@shared/hosted/numberFormats";
import { posList } from "@shared/hosted/playerPositions";
import type { TradeStep } from "@shared/hosted/tradeFlowView";
import { dropLine, rosterSpot, sidesOf, sideTitle } from "@shared/hosted/tradeFlowPage";
import type { TradeDealAsset, TradeDollars } from "@shared/hosted/trades";
import { Avatar, FOCUS } from "./AppShell";
import { FRAME_HEAD, FrameHeadProvider, InfoPop, LeagueFrameProvider } from "./leagueFrame";
import { evenStatWidth } from "./leagueStats";
import { PlayerName } from "./PlayerCard";
import { ASC_FIRST } from "./playersFilters";
import { catLabel, orderCats } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { useSheetChrome } from "./Sheet";
import { teamInitials } from "./TradeDeal";
import { HIT_COLS, PIT_COLS, slotText } from "./tradeRows";

// ── The dialog ──

/** A desktop sheet under a filled navy head, with one outlined way out and its actions in a foot that never scrolls away. */
export function NavyDialog({ title, onClose, width, info, right, foot, children, bodyClass = "" }: { title: string; onClose: () => void; width: number; /** What the marks mean, behind an "i". */ info?: ReactNode; right?: ReactNode; foot?: ReactNode; children: ReactNode; bodyClass?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  useFooterInsetWanted();
  return (
    <div className="fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-black/40 p-4 pb-[calc(16px_+_var(--fr-ad-footer-h,0px))] text-left text-[13px] font-normal text-foreground" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ maxWidth: width }}
        className="flex max-h-full w-full flex-col overflow-hidden rounded-[12px] border border-secondary bg-background shadow-xl">
        <LeagueFrameProvider value="navy">
          <FrameHeadProvider value>
            <div className={`flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-1.5 ${FRAME_HEAD.navy}`}>
              <span className="mr-auto inline-flex items-center gap-2"><span className="font-display text-[24px] leading-none">{title}</span>{info && <InfoPop>{info}</InfoPop>}</span>
              {right}
              <button type="button" data-sheet-close onClick={onClose} className={HEAD_BTN}>Close</button>
            </div>
          </FrameHeadProvider>
          <div className={`min-h-0 flex-1 overflow-y-auto ${bodyClass}`}>{children}</div>
          {foot && <div className="flex shrink-0 items-center gap-2 border-t border-border bg-background px-5 py-3">{foot}</div>}
        </LeagueFrameProvider>
      </div>
    </div>
  );
}

/** An outlined button on a navy head. */
export const HEAD_BTN = `inline-flex h-8 items-center whitespace-nowrap rounded-md border border-[#50648A] px-3 text-[12px] font-semibold text-white hover:bg-white/10 disabled:opacity-50 ${FOCUS}`;
/** A select on a navy head, or in a row under it. */
export const SELECT_CLS = `h-8 min-w-0 rounded-md border border-border bg-background px-2 text-[13px] font-medium text-foreground ${FOCUS}`;

// ── The stat table ──

export interface DeskPlayer {
  playerId: string; name: string; team?: string | null; positions?: string[] | null; pitcher?: boolean; minors?: boolean;
  slot?: string | null; rank?: number | null; dollars?: number | null; age?: number | null; eta?: string | number | null;
  stats?: Record<string, number | null> | null; line?: Record<string, number | null> | null;
}

/**
 * The stat columns for each kind of player: the league's own categories, with innings first for a pitcher when the
 * league does not score them. A points league has no categories, so its tables show the standard line.
 */
export function deskCats(hitCats: readonly string[] | null | undefined, pitCats: readonly string[] | null | undefined): { hit: string[]; pit: string[]; span: number } {
  const hit = hitCats?.length ? orderCats([...hitCats], "H") : HIT_COLS;
  const pit = pitCats?.length ? orderCats([...pitCats], "P") : PIT_COLS;
  const arms = pit.includes("IP") ? pit : ["IP", ...pit];
  return { hit, pit: arms, span: Math.max(hit.length, arms.length) };
}

const statValue = (p: DeskPlayer, cat: string): number | null => p.stats?.[cat] ?? p.line?.[cat] ?? null;
export const statText = (p: DeskPlayer, cat: string): string => fmtStat(cat, statValue(p, cat));

/** One width for every stat column on a screen, hitters' and pitchers' alike. */
export function useStatWidth(players: readonly DeskPlayer[], cats: { hit: string[]; pit: string[] }, o: { px?: number; headPx?: number; pad?: number; min?: number } = {}): number {
  const { px = 13, headPx = 12, pad = 18, min = 50 } = o;
  const sctx = useLeagueScoring();
  const heads = [...cats.hit, ...cats.pit].map((c) => catLabel(c, sctx));
  const rows = players.map((p) => (p.pitcher ? cats.pit : cats.hit).map((c) => statText(p, c)));
  const key = JSON.stringify([heads, rows]);
  return useMemo(() => evenStatWidth(heads, rows, { px, headPx, pad, min }), [key, px, headPx, pad, min]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Room for the longest name on the screen with its club and positions, so every table there starts its columns at one place. */
export function useNameWidth(players: readonly DeskPlayer[], picks = false): number {
  const key = players.map((p) => p.playerId).join();
  return useMemo(() => { const m = textMeasurer(); return Math.ceil(Math.max(0, ...players.map((p) => m(p.name, "600", 13) + (p.team ? 40 : 0) + m(posList(p.positions ?? []).join(", "), "400", 12) + 8))) + 30 + (picks ? 28 : 0); }, [key, picks]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A column that is not a stat: rank, dollars, the slot, a button. `sort` makes its head a sort control. */
export interface DeskCol<P> { key: string; label: string; w: number; left?: boolean; cell: (p: P) => ReactNode; className?: string; sort?: (p: P) => number | string | null; /** Low values first on the first press (a rank, a name). */ asc?: boolean }
export interface TableSort { key: string; dir: "asc" | "desc" }

/** The rows in the sorted column's order; a blank goes last either way and equal rows keep the order they came in. */
export function sortPlayers<P extends DeskPlayer>(rows: readonly P[], sort: TableSort | null, cols: readonly DeskCol<P>[]): P[] {
  if (!sort) return [...rows];
  const col = cols.find((c) => c.key === sort.key);
  const val = (p: P): number | string | null => (sort.key === "name" ? p.name : col?.sort ? col.sort(p) : statValue(p, sort.key));
  const dir = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
  });
}

/** A player on one line: green name, club badge, positions. */
export function PlayerCell({ p, after }: { p: Pick<DeskPlayer, "playerId" | "name" | "team" | "positions">; after?: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span className="font-semibold text-primary"><PlayerName id={p.playerId} name={p.name} noTouchTarget /></span>
      {p.team && <TeamBadge team={p.team} />}
      {(p.positions ?? []).length > 0 && <span className="text-[12px] font-normal text-muted-foreground">{posList(p.positions ?? []).join(", ")}</span>}
      {after}
    </span>
  );
}

/** A picked box or dot at the head of a row. */
export function PickMark({ on, round = false }: { on: boolean; round?: boolean }) {
  return (
    <span aria-hidden className={`flex h-[17px] w-[17px] shrink-0 items-center justify-center border-[1.5px] ${round ? "rounded-full" : "rounded-[4px]"} ${on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/60 bg-background"}`}>
      {on && (round ? <span className="h-[7px] w-[7px] rounded-full bg-current" /> : <svg viewBox="0 0 12 12" className="h-3 w-3"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>)}
    </span>
  );
}

/**
 * One kind of player under one head. The player's column takes the room that is left, and everything after it has a set
 * width, so a hitters' table and a pitchers' table above and below each other line up on the right.
 */
export function StatTable<P extends DeskPlayer>({ head, rows, leads = [], cats, statW, span = cats.length, tail = [], nameW: given, sort, onSort, pick, plainHead = false, tall = false }: {
  /** The player column's head: "Hitter", "Pitcher", "Player". */ head: string; rows: readonly P[]; leads?: DeskCol<P>[]; cats: readonly string[]; statW: number; /** The most stat columns any table on the screen has: a table with fewer leaves the room before its first, so ranks, dollars and buttons line up too. */ span?: number; tail?: DeskCol<P>[]; /** The screen's one name width (useNameWidth), where several tables share it. */ nameW?: number;
  sort?: TableSort | null; onSort?: (s: TableSort) => void;
  /** Rows that can be picked: a box, or a dot when only one can be. */ pick?: { on: (id: string) => boolean; toggle: (id: string) => void; label: (p: P, on: boolean) => string; round?: boolean; off?: (id: string) => boolean };
  /** The head on the page's own ground, not a tinted band. */ plainHead?: boolean; /** 42px rows. */ tall?: boolean;
}) {
  const sctx = useLeagueScoring();
  const cols = [...leads, ...cats.map((c): DeskCol<P> => ({ key: c, label: catLabel(c, sctx), w: statW, cell: (p) => statText(p, c), sort: (p) => statValue(p, c), asc: ASC_FIRST.has(c) })), ...tail];
  const press = (c: { key: string; asc?: boolean }) => onSort?.(sort?.key === c.key ? { key: c.key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: c.asc ? "asc" : "desc" });
  const label = (c: { key: string; label: string; asc?: boolean; sort?: unknown }) => {
    if (!onSort || !c.sort) return c.label;
    const on = sort?.key === c.key;
    return <button type="button" data-no-touch-target onClick={() => press(c)} className={`whitespace-nowrap font-semibold hover:text-foreground ${FOCUS} ${on ? "text-secondary dark:text-foreground" : ""}`}>{c.label}{on && <span aria-hidden className="ml-0.5">{sort!.dir === "asc" ? "↑" : "↓"}</span>}</button>;
  };
  const edge = (i: number) => (i === cols.length - 1 ? "pr-5" : "pr-2.5");
  const ariaSort = (key: string) => (sort?.key === key ? (sort.dir === "asc" ? "ascending" as const : "descending" as const) : undefined);
  const gap = Math.max(0, span - cats.length) * statW;
  // The first stat takes the spare room, so its number stays beside the others.
  const width = (c: { key: string; w: number }, i: number) => c.w + (i === leads.length ? gap : 0) + (i === cols.length - 1 ? 10 : 0);
  // A name never wraps or runs under the next column, so the player's column is never narrower than its longest row.
  const own = useNameWidth(rows, !!pick);
  const nameW = given ?? own;
  const min = nameW + cols.reduce((n, c, i) => n + width(c, i), 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-collapse text-[13px]" style={{ minWidth: min }}>
        <colgroup><col />{cols.map((c, i) => <col key={c.key} style={{ width: width(c, i) }} />)}</colgroup>
        <thead>
          <tr className={`h-[33px] border-b border-border text-[12px] font-semibold text-muted-foreground ${plainHead ? "" : "bg-muted/60"}`}>
            <th scope="col" aria-sort={ariaSort("name")} className="whitespace-nowrap pl-5 pr-2 text-left font-semibold">{label({ key: "name", label: head, asc: true, sort: true })}</th>
            {cols.map((c, i) => <th key={c.key} scope="col" aria-sort={ariaSort(c.key)} className={`whitespace-nowrap font-semibold ${c.left ? "text-left" : "text-right"} ${edge(i)}`}>{label(c)}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const on = !!pick?.on(p.playerId);
            const off = !!pick?.off?.(p.playerId);
            return (
              <tr key={p.playerId} aria-selected={pick ? on : undefined} onClick={pick && !off ? () => pick.toggle(p.playerId) : undefined}
                className={`${tall ? "h-[42px]" : "h-8"} border-b border-border/60 last:border-b-0 ${pick && !off ? "cursor-pointer" : ""} ${on ? "bg-primary/10 font-semibold" : `even:bg-card ${pick ? "hover:bg-primary/5" : ""}`}`}>
                <td className="whitespace-nowrap pl-5 pr-2">
                  <span className="flex items-center gap-2.5">
                    {pick && <button type="button" role={pick.round ? "radio" : "checkbox"} aria-checked={on} aria-label={pick.label(p, on)} disabled={off} data-no-touch-target onClick={(e) => { e.stopPropagation(); pick.toggle(p.playerId); }} className={`rounded-[4px] disabled:opacity-40 ${FOCUS}`}><PickMark on={on} round={pick.round} /></button>}
                    <PlayerCell p={p} />
                  </span>
                </td>
                {cols.map((c, i) => <td key={c.key} className={`whitespace-nowrap tabular-nums ${c.left ? "text-left" : "text-right"} ${edge(i)} ${c.className ?? ""}`}>{c.cell(p)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The slot a player fills on his team, as the team page prints it. */
export const slotCol = <P extends DeskPlayer>(w = 62): DeskCol<P> => ({ key: "slot", label: "Slot", w, left: true, className: "text-muted-foreground", cell: (p) => slotText(p.slot) || "-" });

// ── A deal's sides ──

/** A deal's player as a stat table row. */
export const deskPlayerOf = (a: TradeDealAsset): DeskPlayer => ({ playerId: String(a.playerId), name: a.label, team: a.team, positions: a.positions, pitcher: a.pitcher, minors: a.minors, age: a.age, eta: a.eta, stats: a.stats, line: a.line });

interface SideTeam { id: string; name: string; logoUrl?: string | null }
interface DealProps { deal: TradeDollars; teams: readonly SideTeam[]; me: string | null }

/** Each side's title, its team, and who it gets its players from, the viewer's side first. */
export function dealHeads({ deal, teams, me }: DealProps) {
  const team = (id: string) => teams.find((t) => t.id === id) ?? null;
  const nameOf = (id: string) => team(id)?.name ?? deal.teams.find((s) => s.franchiseId === id)?.name ?? "A team";
  return sidesOf(deal, me).map((side) => {
    const from = Array.from(new Set(side.gets.map((a) => a.from))).filter((f) => f !== side.franchiseId).map((f) => (f === me ? "you" : nameOf(f)));
    return { side, name: nameOf(side.franchiseId), logo: team(side.franchiseId)?.logoUrl ?? null, title: sideTitle(side.franchiseId, me, nameOf(side.franchiseId)), from: from.length ? `From ${from.join(" and ")}` : null, drops: dropLine(side.franchiseId, me, nameOf(side.franchiseId), side.drops.map((d) => d.label)) };
  });
}

/** The deal as the answer sheets draw it: a card per side, the first under a navy band, each player over his season line. */
export function DealSides({ stacked = false, ...deal }: DealProps & { /** One under the other, for a narrow column. */ stacked?: boolean }) {
  const heads = dealHeads(deal);
  return (
    <div className={stacked ? "grid gap-3" : "grid items-start gap-3 md:grid-cols-2"} data-testid="deal-sides">
      {heads.map(({ side, name, logo, title, from, drops }, i) => (
        <div key={side.franchiseId} className="overflow-hidden rounded-[9px] border border-border">
          <div className={`flex items-center gap-2.5 px-3.5 py-2 ${i ? "border-b-2 border-secondary" : "bg-secondary text-secondary-foreground"}`}>
            <span className={i ? "" : "rounded-full ring-1 ring-white/50"}><Avatar text={teamInitials(name)} src={logo} size={30} textSize={11} /></span>
            <span className="min-w-0"><span className={`block font-display text-[20px] leading-none ${i ? "text-secondary dark:text-foreground" : ""}`}>{title}</span>{from && <span className={`mt-0.5 block text-[12px] ${i ? "text-muted-foreground" : "text-white/80"}`}>{from}</span>}</span>
          </div>
          {side.gets.length === 0 && <div className="px-3.5 py-3 text-muted-foreground">Nothing</div>}
          {side.gets.map((a, k) => <SideAsset key={`${a.kind}:${a.playerId ?? a.pickId ?? k}`} a={a} deal={deal.deal} />)}
          {drops && <div className="border-t border-border px-3.5 py-2 text-[12px] text-muted-foreground">{drops}</div>}
        </div>
      ))}
    </div>
  );
}

function SideAsset({ a, deal }: { a: TradeDealAsset; deal: TradeDollars }) {
  const player = a.kind === "player" && a.playerId;
  const sctx = useLeagueScoring();
  const p = deskPlayerOf(a);
  const cats = deskCats(deal.hitCats, deal.pitCats);
  // One short line: the standard few of the league's own categories (every category is a column on the trade page).
  const mine = a.pitcher ? cats.pit : cats.hit;
  const usual = a.pitcher ? PIT_COLS : HIT_COLS;
  const few = mine.filter((c) => usual.includes(catLabel(c, sctx)) && !(c === "OBP" && mine.includes("AVG")));
  const parts = player ? (few.length ? few : mine.slice(0, 5)).filter((c) => statValue(p, c) != null).map((c) => (c === "AVG" ? statText(p, c) : `${statText(p, c)}\u00a0${catLabel(c, sctx)}`)) : [];
  const line = player ? (parts.length ? parts.join(" · ") : null) : a.detail;
  const deal$ = a.contract ? [fmtMoney(a.contract.salary), a.contract.years].filter(Boolean).join(", ") : null;
  return (
    <div className="border-b border-border/70 px-3.5 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        {player ? <PlayerCell p={p} /> : <span className="font-semibold">{a.label}</span>}
        {player && <span className="text-[12px] text-muted-foreground">{[deal$, rosterSpot(a)].filter(Boolean).join(" · ")}</span>}
      </div>
      {line && <div className="mt-0.5 text-[12px] text-muted-foreground">{line}</div>}
    </div>
  );
}

// ── The steps ──

/** The trade's four steps as stops on one line: filled when done, ringed where it stands now. */
export function StepDots({ steps }: { steps: TradeStep[] }) {
  return (
    <ol className="flex" data-testid="trade-tracker">
      {steps.map((s, i) => {
        const done = s.mark === "done", now = s.mark === "now";
        const line = (reached: boolean): CSSProperties => ({ background: reached ? "hsl(var(--primary))" : "hsl(var(--border))" });
        return (
          <li key={i} aria-current={now ? "step" : undefined} className="relative min-w-0 flex-1 px-2 text-center">
            {i > 0 && <span aria-hidden className="absolute left-0 right-1/2 top-[7px] h-0.5" style={line(done || now)} />}
            {i < steps.length - 1 && <span aria-hidden className="absolute left-1/2 right-0 top-[7px] h-0.5" style={line(done)} />}
            <span aria-hidden className={`relative mx-auto block h-4 w-4 rounded-full border-2 ${done ? "border-primary bg-primary" : now ? "border-primary bg-background" : "border-muted-foreground/40 bg-background"}`} />
            <span className={`mt-2 block text-[13px] font-semibold ${now ? "text-primary" : ""}`}>{s.label}</span>
            {s.sub && <span className="block text-[12px] text-muted-foreground">{s.sub}</span>}
          </li>
        );
      })}
    </ol>
  );
}
