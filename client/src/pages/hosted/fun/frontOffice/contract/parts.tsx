/**
 * What the contract Front Office's desktop cards share: a team
 * with its circle, a player on two lines or one, the row of controls under a head, a divided row of figures, one deal's
 * figures, a color key and the Show All button. The frame itself (navy bar, open sheet, the segmented switch, the "i")
 * is ../../leagueFrame and ../../DesktopShell.
 */
import { createContext, useContext, type ReactNode } from "react";
import { LoadFail, LoadingRows } from "@/components/leagues/look/kit";
import { TeamBadge } from "@/components/ui/team-badge";
import { cn } from "@/lib/utils";
import { posList } from "@shared/hosted/playerPositions";
import type { FoContract, FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import { Avatar, FOCUS } from "../../AppShell";
import { FRAME_CELL, FRAME_TH, KeyMark, useFrameRowPad, useLeagueFrame } from "../../leagueFrame";
import { evenStatWidth } from "../../leagueStats";
import { PlayerTwo as PlayerLines } from "../../contractLook";
import { teamInitials } from "../../teamInitials";
import { Card, CardHead } from "../../DesktopShell";
import { NAME_GREEN, NAVY, Pn, isHeld, playerSub, toneOf, type FoFmt, type SortState } from "../foParts";

/** Each team's logo by its id, for the circle beside its name. */
const LogoContext = createContext<ReadonlyMap<string, string | null | undefined>>(new Map());
export const FoLogosProvider = LogoContext.Provider;

export function TeamDot({ id, name, size = 24 }: { id?: string | null; name: string; size?: number }) {
  const logos = useContext(LogoContext);
  return <Avatar text={teamInitials(name)} src={id ? logos.get(id) : null} size={size} textSize={size < 26 ? 10 : 11} teamId={id} />;
}

/** A team: its circle, its green name and a line under it. */
export function TeamTag({ id, name, size = 24, sub }: { id?: string | null; name: string; /** 0 draws no circle. */ size?: number; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5 text-left">
      {size > 0 && <TeamDot id={id} name={name} size={size} />}
      <span className="min-w-0"><span className={cn("font-semibold [overflow-wrap:anywhere]", NAME_GREEN)}>{name}</span>{sub && <span className="block text-[12px] font-normal leading-snug text-muted-foreground">{sub}</span>}</span>
    </span>
  );
}

interface Who { playerId: string; name: string; positions: string[]; mlbTeam: string | null; age: number | null; typeLabel?: string }

/** A player on two lines: his name, then his club, positions, age and kind of deal. */
export function PlayerTwo({ p, note }: { p: Who; note?: ReactNode }) {
  return <><PlayerLines id={p.playerId} name={p.name} club={p.mlbTeam} extra={playerSub(p)} />{note && <span className="block max-w-[340px] whitespace-normal text-[11.5px] font-normal text-muted-foreground">{note}</span>}</>;
}

/** A player on one line: his name, positions, club and kind of deal. */
export function PlayerOne({ p }: { p: Who }) {
  return (
    <span className="whitespace-nowrap">
      <Pn id={p.playerId} name={p.name} />
      <span className="ml-1.5 text-[11.5px] font-normal text-muted-foreground">{posList(p.positions).join(", ")}</span>
      {p.mlbTeam && <TeamBadge team={p.mlbTeam} className="ml-1.5 align-[1px]" />}
      {p.typeLabel && <span className="ml-1.5 text-[11.5px] font-normal text-muted-foreground">{p.typeLabel}</span>}
    </span>
  );
}

/** The row of controls under a card's head. */
export function ToolRow({ children, last }: { children: ReactNode; /** At the foot of a card: no rule under it. */ last?: boolean }) {
  return <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5", !last && "border-b border-border", useFrameRowPad("px-5"))}>{children}</div>;
}

const SMALL_BTN = `inline-flex min-h-[28px] items-center justify-center whitespace-nowrap rounded-[7px] border px-2.5 text-[12px] font-semibold disabled:cursor-default disabled:opacity-50 ${FOCUS}`;
export const PLAIN_BTN = `${SMALL_BTN} border-border bg-background text-foreground hover:border-muted-foreground`;
export const GO_BTN = `${SMALL_BTN} border-primary bg-primary text-primary-foreground hover:opacity-90`;

/** "Show All 137", or back to the first ones; nothing when they all fit. */
export function MoreRow({ all, onAll, count, top, less = `Show the Top ${top}` }: { all: boolean; onAll: (v: boolean) => void; count: number; top: number; less?: string }) {
  if (count <= top) return null;
  return <ToolRow last><button type="button" data-no-touch-target onClick={() => onAll(!all)} className={PLAIN_BTN}>{all ? less : `Show All ${count}`}</button></ToolRow>;
}

export const BIG = `font-display leading-none ${NAVY}`;

/** Figures in one divided row under a head. */
export function FigureRow({ items, testId }: { items: { key: string; value: ReactNode; label: ReactNode; sub?: ReactNode }[]; testId?: string }) {
  return (
    <div className="flex flex-wrap" data-testid={testId}>
      {items.map((it, i) => (
        <div key={it.key} className={cn("min-w-[150px] flex-1 px-[18px] pb-[13px] pt-3", i === 0 ? "pl-5" : "border-l border-border")}>
          <div className={cn("text-[34px]", BIG)}>{it.value}</div>
          <div className="mt-[3px] text-[12.5px] font-semibold">{it.label}</div>
          {it.sub && <div className="mt-px text-[11.5px] text-muted-foreground">{it.sub}</div>}
        </div>
      ))}
    </div>
  );
}

/** The colors a deal's bar or dot can take: green where he is worth his cost or more, navy where he costs more. Navy is lighter on the dark theme, so it reads. */
export const NAVY_FILL = "bg-secondary";
export const RED_FILL = "bg-[#C9372C]";
export const PALE_FILL = "bg-[#B9C5D8] dark:bg-[#5B7090]";
export const TRACK = "bg-[#E9EDF1] dark:bg-muted";
export const SQUARE = "h-[11px] w-[11px] rounded-[2px]";

export function WorthKey({ worth = true, room, dead }: { /** Frank's values show; without them every block is a salary. */ worth?: boolean; /** Open room is on the picture too. */ room?: boolean; dead?: string | null }) {
  return (
    <>
      {worth ? <><KeyMark className={`${SQUARE} bg-primary`}>Worth More Than He Costs</KeyMark><KeyMark className={`${SQUARE} ${NAVY_FILL}`}>Costs More Than He Is Worth</KeyMark></> : <KeyMark className={`${SQUARE} ${NAVY_FILL}`}>Salary</KeyMark>}
      {dead && <KeyMark className={`${SQUARE} ${RED_FILL}`}>{dead}</KeyMark>}
      {room && <KeyMark className={`${SQUARE} border border-[#A9B6C8] bg-background`}>Cap Room</KeyMark>}
    </>
  );
}

/** One figure under its label, in the strip that opens a deal. */
export function Fig({ label, children }: { label: string; children: ReactNode }) {
  return <span className="tabular-nums"><span className="block text-[11.5px] text-muted-foreground">{label}</span><b className="font-semibold">{children}</b></span>;
}

export const DETAIL = "flex flex-wrap items-center gap-x-[26px] gap-y-2.5 border-y border-border bg-primary/10 px-5 py-2.5";

/** One contract's figures in a row, one with no figure left out: what the dot or the block picked says in full. */
export function DealStrip({ c, page, f, values }: { c: FoContract; page: FrontOfficePage; f: FoFmt; values: boolean }) {
  const now = c.seasons[0], head = page.valuesHead;
  return (
    <div className={DETAIL} data-testid="fo-deal-strip" aria-live="polite">
      <PlayerTwo p={c} note={isHeld(c) ? c.note : null} />
      <TeamTag id={c.franchiseId} name={c.teamName} />
      <Fig label={`${page.season} Salary`}>{f.usd(now?.hit)}</Fig>
      <Fig label="Years Left">{c.yearsLeft > 0 ? `${c.yearsLeft}, through ${c.finalSeason}` : c.yearsText}</Fig>
      {values && now?.value != null && <Fig label={`${head} ${page.season}`}>{f.fv(now.value)}</Fig>}
      {values && c.netNow != null && <Fig label="Less Salary"><span className={toneOf(c.netNow)}>{f.signedTenth(c.netNow)}</span></Fig>}
      {values && c.valueOverDeal != null && <Fig label={`${head} Over Deal`}>{f.fv(c.valueOverDeal)}</Fig>}
      <Fig label="Cost Over Deal">{f.usd(c.costOverDeal)}</Fig>
      {values && c.netOverDeal != null && <Fig label="Net Over Deal"><span className={toneOf(c.netOverDeal)}>{f.signedTenth(c.netOverDeal)}</span></Fig>}
      <Fig label="Cut Cost">{f.usd(c.cutCost)}</Fig>
    </div>
  );
}

/** The one width of a table's figure columns, sorted header arrow and cell padding included. A table with many columns wraps
 *  its headers (`wrap` here and on its header cells), so the longest word sets the width, not the whole label. */
export const figureWidth = (heads: readonly string[], rows: readonly (readonly (string | null | undefined)[])[], wrap = false) => evenStatWidth(wrap ? heads.flatMap((h) => h.split(" ")) : heads.map((h) => `${h} ▼`), rows, { headPx: 12, pad: wrap ? 22 : 20 });

/** A card while its read is on the way, or when it did not come. */
export function DeskWaiting({ loading, title, what, onRetry }: { loading: boolean; title: string; what: string; onRetry: () => void }) {
  return <Card><CardHead title={title} />{loading ? <LoadingRows rows={8} tall /> : <LoadFail what={what} onRetry={onRetry} />}</Card>;
}

/** Header cells for the tables that draw their own rows: the frame's, first and last flush to its padding. */
export function useThClass() {
  const frame = useLeagueFrame() ?? "navy";
  return (o: { first?: boolean; last?: boolean; right?: boolean; center?: boolean; sep?: boolean; wrap?: boolean } = {}) =>
    cn(o.wrap ? "whitespace-normal align-bottom" : "whitespace-nowrap", "border-b py-2 text-[12px] font-semibold leading-tight", FRAME_TH[frame], o.first ? FRAME_CELL[frame].first : "pl-2.5", o.last ? FRAME_CELL[frame].last : "pr-2.5", o.right ? "text-right" : o.center ? "text-center" : "text-left", o.sep && "border-l border-border");
}
export function useTdClass() {
  const frame = useLeagueFrame() ?? "navy";
  return (o: { first?: boolean; last?: boolean; right?: boolean; center?: boolean; sep?: boolean } = {}) =>
    cn("border-b border-border/70 py-1.5", o.first ? FRAME_CELL[frame].first : "pl-2.5", o.last ? FRAME_CELL[frame].last : "pr-2.5", o.right ? "text-right" : o.center ? "text-center" : "text-left", o.sep && "border-l border-border/70");
}

/** A header that sorts its column. */
export function SortBtn<K extends string>({ k, label, sort, onSort }: { k: K; label: string; sort: SortState<K>; onSort: (k: K) => void }) {
  const on = sort.key === k;
  // The arrow stays on the line of the last word when a header wraps.
  const cut = label.lastIndexOf(" ") + 1;
  return <button type="button" data-no-touch-target onClick={() => onSort(k)} className={cn("text-[length:inherit] font-semibold [text-align:inherit]", FOCUS, on && "font-bold text-secondary dark:text-foreground")}>{label.slice(0, cut)}<span className="whitespace-nowrap">{label.slice(cut)}{on ? (sort.dir === -1 ? " ▼" : " ▲") : ""}</span></button>;
}
export const ariaSort = (s: SortState<string>, k: string) => (s.key === k ? (s.dir === 1 ? "ascending" as const : "descending" as const) : undefined);

/** The team list in a card's head or tool row. */
export function TeamSelect({ page, value, onPick }: { page: FrontOfficePage; value: string; onPick: (id: string) => void }) {
  return (
    <label className="inline-flex items-center gap-2 text-[12px]">
      <span>Team</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} aria-label="Team" className={cn("h-8 rounded-[7px] border border-border bg-background px-2 text-[13px] text-foreground", FOCUS)}>
        {page.teams.map((t) => <option key={t.franchiseId} value={t.franchiseId}>{t.name}</option>)}
      </select>
    </label>
  );
}

/** A band of rows' own class: the viewer's row, or every other row. */
export const listRow = (i: number, mine?: boolean) => (mine ? "bg-primary/10 font-semibold" : i % 2 ? "bg-card" : "");
