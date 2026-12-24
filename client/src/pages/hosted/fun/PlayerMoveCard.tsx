/**
 * The pieces of a roster move: PlayerMoveCard pictures who comes in
 * or goes out, the place holder when nobody goes, the roster meter, and the FAAB bid control. The move tray on My
 * Team and the confirm sheets build from these, so a move looks the same wherever it is made. (MoveCard.tsx is
 * the ledger's card for a move already made.)
 */
import { fmtAge } from "@shared/baseball/playerAge";
import { useId } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { posList, fmtMoney } from "./AppShell";
import { bidLeftShort, type BidLimit } from "@shared/hosted/waivers";
import { clubTintBackground } from "./PlayerArt";
import { playerSurname } from "@shared/hosted/names";

/** A player in a move. The facts are whatever the board or roster row already carries; absent ones are left out. */
export interface MovePlayer {
  id: string; name: string; team?: string | null; positions?: string[];
  age?: number | null; rank?: number | null; dollars?: number | null;
  /** The day he clears waivers, from the board row, for the claim card's chip. */
  waiversUntil?: string | null;
  /** The commissioner set his waiver status (Waiver Dates), for the chip's mark. */
  waiversSet?: boolean;
  /** Frank's next season for a free agent in a salary league (the board row's Pickup Surplus), so the confirm prices the bid entered. */
  next?: { season: number; value: number } | null;
}

/** A free agent board row as a move player (board rows carry rank and dollars at the top level). */
export const fromBoardRow = (p: any): MovePlayer => ({
  id: p.id, name: p.name, team: p.team, positions: p.positions,
  age: p.age ?? null, rank: p.rank ?? null, dollars: p.dollars ?? null, waiversUntil: p.waiversUntil ?? null, waiversSet: !!p.waiversSet, next: p.pickup?.next ?? null,
});

/** A roster row as a move player (roster rows carry today's Player Values as `value`). */
export const fromRosterRow = (p: any): MovePlayer => ({
  id: p.playerId, name: p.name, team: p.team, positions: p.positions,
  age: p.age ?? null, rank: p.value?.rank ?? null, dollars: p.value?.dollars ?? null,
});

export type MoveRole = "add" | "drop" | "claim";
const ROLE: Record<MoveRole, { label: string; tone: string }> = {
  add: { label: "Adding", tone: "text-primary" },
  drop: { label: "Dropping", tone: "text-destructive" },
  claim: { label: "Claiming", tone: "text-warning" },
};

// "sm" is the phone Move Tray's card: small enough that two sit side by side and the roster stays in view. No arched initials; the card is the tint, the role, the name and the facts.
const shell = (sm: boolean) => `flex min-w-0 items-stretch overflow-hidden rounded-[9px] border ${sm ? "px-2.5 pt-1.5" : "px-4 pt-2.5"}`;

/** One player in a move: his club tint, the role, his name in Bebas, and the facts we have. */
export function PlayerMoveCard({ player, role, size = "md", aside }: { player: MovePlayer; role: MoveRole; size?: "md" | "sm"; /** Beside the role: a chip or the Change link. */ aside?: React.ReactNode }) {
  const sm = size === "sm";
  const r = ROLE[role];
  const pos = posList(player.positions).join(", ");
  const hasFacts = player.rank != null || player.dollars != null;
  return (
    <div className={`${shell(sm)} ${role === "drop" ? "border-destructive/40" : "border-border"}`} style={{ background: clubTintBackground(player.team) }}>
      <div className={`grid min-w-0 flex-1 content-start ${sm ? "gap-0.5 pb-1.5" : "gap-[3px] pb-2.5"}`}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span className={`${sm ? "text-[11px]" : "text-[12px]"} font-bold ${r.tone}`}>{r.label}</span>{aside}</div>
        <div className={`font-display leading-none text-secondary [overflow-wrap:anywhere] dark:text-foreground ${sm ? "text-[18px]" : "text-[28px]"}`}>{player.name}</div>
        <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ${sm ? "text-[11px]" : "text-[12px]"} text-muted-foreground`}>
          {player.team && <TeamBadge team={player.team} />}
          {pos && <span>{pos}</span>}
          {player.age != null && <span>Age {fmtAge(player.age)}</span>}
        </div>
        {hasFacts && (
          <div className={`mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 ${sm ? "text-[11px]" : "text-[12px]"} tabular-nums`}>
            {player.rank != null && <span><span className="text-muted-foreground">Rank</span> {player.rank}</span>}
            {player.dollars != null && <span><span className="text-muted-foreground">Value</span> {fmtMoney(Math.round(Number(player.dollars)))}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/** A player on one line, as Recent Moves names him: his name, his positions, his club. */
const MoveName = ({ p }: { p: MovePlayer }) => (
  <span className="flex flex-wrap items-center gap-x-1.5">
    <span className="whitespace-nowrap font-semibold text-primary">{p.name}</span>
    {p.positions?.length ? <span className="text-[12px] text-muted-foreground">{posList(p.positions).join(", ")}</span> : null}
    {p.team && <TeamBadge team={p.team} />}
  </span>
);

/**
 * A move as one slim row: who comes in, an arrow, who goes out. No age, rank or value (his
 * note). `out` is the player going, or the words where nobody has been picked. The Players tab's add sheet and the
 * desktop Move Tray draw it.
 */
export function MoveSides({ add, claim, out, addAside, outAside }: { add: MovePlayer; claim: boolean; out: MovePlayer | string; addAside?: React.ReactNode; outAside?: React.ReactNode }) {
  const side = "min-w-0 px-5 py-2.5 text-[13px]", label = "mb-0.5 flex flex-wrap items-center gap-x-2 text-[12px] font-semibold";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_34px_minmax(0,1fr)] border-b border-border">
      <div className={side}><div className={`${label} text-primary`}>{ROLE[claim ? "claim" : "add"].label}{addAside}</div><MoveName p={add} /></div>
      <span aria-hidden="true" className="flex items-center justify-center border-x border-border text-secondary dark:text-foreground">›</span>
      <div className={side}><div className={`${label} text-destructive`}>{ROLE.drop.label}{outAside}</div>{typeof out === "string" ? <span>{out}</span> : <MoveName p={out} />}</div>
    </div>
  );
}

/** The place a second card would hold: an open spot, or the prompt to pick who goes. */
export function MoveGhost({ text, role, size = "md" }: { text: string; /** With a role the ghost keeps the card's shape and label; without, it is one slim line. */ role?: MoveRole; size?: "md" | "sm" }) {
  const sm = size === "sm";
  if (!role) return <div className="flex min-w-0 items-center rounded-[9px] border border-dashed border-border bg-background p-3 text-[13px] text-muted-foreground">{text}</div>;
  return (
    <div className={`${shell(sm)} border-dashed border-border bg-background`}>
      <div className={`grid min-w-0 flex-1 content-center ${sm ? "gap-0.5 pb-1.5" : "gap-1 pb-2.5"}`}>
        <span className={`${sm ? "text-[11px]" : "text-[12px]"} font-bold ${ROLE[role].tone}`}>{ROLE[role].label}</span>
        <span className={`${sm ? "text-[12px] leading-snug" : "text-[13px]"} text-muted-foreground`}>{text}</span>
      </div>
    </div>
  );
}

export type MeterSegment = "kept" | "going" | "coming" | "open" | "swap";
/**The players kept, the one going, then the
 * open spots. The player coming takes the first open spot. On a full roster he takes the spot of the one going, and
 * that spot reads as a swap, half striped (going) and half green (coming), so both show.
 */
export function meterSegments(count: number, max: number, adding: boolean, dropping: boolean): MeterSegment[] {
  const going = dropping ? 1 : 0;
  const segs: MeterSegment[] = Array.from({ length: Math.max(max, count) }, (_, i) => (i < count - going ? "kept" : i < count ? "going" : "open"));
  if (adding) {
    const open = segs.indexOf("open");
    const goingAt = segs.indexOf("going");
    if (open >= 0) segs[open] = "coming";
    else if (goingAt >= 0) segs[goingAt] = "swap";
  }
  return segs;
}

const STRIPE = { backgroundImage: "repeating-linear-gradient(45deg, hsl(var(--destructive)) 0 3px, transparent 3px 5px)" };
const SEG: Record<MeterSegment, string> = {
  kept: "bg-secondary dark:bg-foreground/70",
  going: "border border-destructive",
  coming: "bg-primary",
  open: "border border-border bg-muted",
  swap: "flex overflow-hidden border border-destructive",
};

/**
 * The roster meter: "Active Roster 18 of 18, then 17" over one segment per spot. The spots are the lineup and bench
 * spots (rosterLimit; IL and minors spots never count, and neither do the players in them), so it says Active. `after` is the count once the move lands.
 */
export function RosterMeter({ count, max, after, adding, dropping, note, split = false }: { count: number; max: number; after: number; adding: boolean; dropping: boolean; note?: React.ReactNode;
  /** The count at the row's far end and a taller bar (the Players tab's add sheet). */ split?: boolean }) {
  const h = split ? "h-3" : "h-2";
  return (
    <div className="grid min-w-0 gap-1.5 text-[12px]">
      {split ? <div className="flex justify-between gap-3"><b className="font-semibold">Active Roster</b><span className="tabular-nums">{count} of {max}{after !== count ? `, then ${after}` : ""}</span></div> : <b>Active Roster {count} of {max}{after !== count ? `, then ${after}` : ""}</b>}
      <div className="flex gap-0.5" aria-hidden="true">
        {meterSegments(count, max, adding, dropping).map((s, i) => s === "swap"
          ? <i key={i} className={`${h} min-w-0 flex-1 rounded-[2px] ${SEG.swap}`}><i className="h-full flex-1" style={STRIPE} /><i className="h-full flex-1 bg-primary" /></i>
          : <i key={i} className={`${h} min-w-0 flex-1 rounded-[2px] ${SEG[s]}`} style={s === "going" ? STRIPE : undefined} />)}
      </div>
      {note && <span className="text-muted-foreground">{note}</span>}
    </div>
  );
}

/** The waiver bid: dollars with quick steps and what is left to bid beside it (FAAB, or a contract league's cap room); the problem sentence (bidProblem) shows under it. */
export function BidControl({ bid, onBid, remaining, limit, problem }: { bid: number; onBid: (n: number) => void; remaining: number | null | undefined; limit?: BidLimit; problem: string | null }) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        <label htmlFor={id} className="font-semibold">Bid</label>
        <span className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 focus-within:ring-2 focus-within:ring-primary">
          <span className="text-muted-foreground">$</span>
          <input id={id} type="number" inputMode="numeric" min={0} value={bid} onChange={(e) => onBid(Number(e.target.value) || 0)}
            aria-invalid={!!problem} aria-describedby={problem ? `${id}-err` : undefined}
            className="w-14 bg-transparent text-[15px] tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
        </span>
        {[1, 5, 10].map((n) => (
          <button key={n} type="button" data-no-touch-target="" onClick={() => onBid(bid + n)} aria-label={`Raise the bid by $${n}`}
            className="h-9 rounded-md border border-border bg-background px-2.5 font-semibold text-muted-foreground hover:text-foreground">+{n}</button>
        ))}
        {remaining != null && <span className="text-muted-foreground">{bidLeftShort(remaining, limit)}</span>}
      </div>
      {problem && <div id={`${id}-err`} role="alert" className="text-[12px] font-semibold text-destructive">{problem}</div>}
    </div>
  );
}

/** The confirm button names the move: "Add Steven Kwan", "Add Soderstrom, Drop Diaz", "Claim Hader for $12". */
export function moveLabel(m: { verb: "Add" | "Claim"; add: string; drop: string | null; bid: number | null }): string {
  const who = m.drop || m.verb === "Claim" ? playerSurname(m.add) : m.add;
  // No "eff. tomorrow" on the button; the card's chip and the note say when the move lands.
  return `${m.verb} ${who}${m.bid != null ? ` for ${fmtMoney(m.bid)}` : ""}${m.drop ? `, Drop ${playerSurname(m.drop)}` : ""}`;
}
