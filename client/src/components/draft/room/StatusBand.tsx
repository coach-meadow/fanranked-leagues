/**
 * The live room's status band, for full-season league rooms. On a desktop one 56px row says who
 * is on the clock, the clock with a drain bar, any position run and your next pick; it turns dark green while you are on
 * the clock, where Draft holds your next pick's spot so nothing moves, and amber while the draft is paused. Under it sits
 * the board strip: every team across with its picks beneath,
 * scrolling. In a slow draft's overnight window nothing counts down: the band says when the clock wakes.
 *
 * Phone: one 70px strip (the clock, who is up, one line under it and the room's menu), a thin
 * drain line, and the ticker, whose drafted picks wear the player's club tag. Display only: the band's state and every cell come worked out (statusBand.ts); the clock ticks inside `clock`, so
 * only its readout re-renders each second.
 */
import { type ReactNode } from "react";
import { Link } from "wouter";
import { ChevronLeft } from "lucide-react";
import { currentOverall } from "@shared/mockDraft/engine";
import { pickLabel } from "@shared/mockDraft/tiers";
import type { DraftState } from "@shared/mockDraft/types";
import { ORDER_WAITING_HEADLINE, ORDER_WAITING_HEADLINE_PHONE, ORDER_WAITING_KICKER } from "@shared/hosted/draftOrderView";
import { clockUrgent, drainFraction, type BandMode, type NextPickNote } from "./bandState";
import { BoardStrip, type StripPickTrade } from "./BoardStrip";
import type { BoardTargets } from "./leagueBoardView";
import { AutoDraftMark } from "@/components/draft/InTheRoomCard";

/** The band's surfaces: navy while you wait, dark green on your turn, amber while paused. Dark mode keeps the hue on the
 *  theme's card (navy), or a primary tint (yours). */
type Surface = "navy" | "green" | "amber";
const SURFACE: Record<Surface, string> = {
  navy: "bg-[#16264A] shadow-[0_0_0_100vmax_#16264A] dark:bg-card dark:shadow-[0_0_0_100vmax_hsl(var(--card))]",
  green: "bg-[#1F5C17] shadow-[0_0_0_100vmax_#1F5C17] dark:bg-[#1B3A17] dark:shadow-[0_0_0_100vmax_#1B3A17]",
  amber: "bg-[#7A5200] shadow-[0_0_0_100vmax_#7A5200] dark:bg-[#4A3500] dark:shadow-[0_0_0_100vmax_#4A3500]",
};
const SUB: Record<Surface, string> = { navy: "text-[#B9C6DE]", green: "text-[#CFE8C4]", amber: "text-[#FFE7B3]" };
/** The desktop band fills its row, so it needs no bleed. */
const FLAT: Record<Surface, string> = { navy: "bg-[#16264A] dark:bg-card", green: "bg-[#1F5C17] dark:bg-[#1B3A17]", amber: "bg-[#7A5200] dark:bg-[#4A3500]" };
/** The band's colors for another room's header (the DraftMachine, draft/live/LiveDraftRoom.tsx). */
export { FLAT as BAND_FLAT, SUB as BAND_SUB };
/** The edge-to-edge strip under the page's container: the color runs to both screen edges, the content stays aligned. */
const BLEED = "[clip-path:inset(0_-100vmax)]";

export interface StatusBandProps {
  state: DraftState;
  /** The Mock Draft Machine's plan at your picks, shown on the strip. */
  targets?: BoardTargets | null;
  mode: BandMode;
  phone: boolean;
  /** The team on the clock (or up first), by name. */
  onClockTeam: string;
  /** That team is on Auto-Draft: a green loop beside its name. */
  onClockAuto?: boolean;
  /** Seats on Auto-Draft, for the board strip's heads. */
  autoSeats?: ReadonlySet<number>;
  /** Before the start, while the random order waits for its draw (draftOrderView orderWaitingLine): the band says so
   *  in place of a team up first, your next pick and the board strip, which would all read the seat order. */
  orderWaiting?: string | null;
  /** Renders the clock readout; the room's ClockSeconds, so only the readout ticks. */
  clock: (render: (secs: number | null) => ReactNode) => ReactNode;
  /** The room's clock text ("1:05", "2h 14m", "Time is up. Auto-picking..." at 0:00). */
  clockText: (secs: number) => string;
  /** The draft's pick clock in seconds, for the drain bar (null: no bar). */
  clockSeconds: number | null;
  /** Read on every tick, so it comes and goes by itself: what to say in place of the clock while the draft's clock sleeps, else null. */
  sleepLine?: () => string | null;
  next: NextPickNote | null;
  /** The position run chip ("Catcher Run · 3 Straight"), or null when the room is calm. */
  run: string | null;
  /** Your turn on a traded pick: the team whose slot it was. */
  from: string | null;
  /** Your turn with auto-pick from your queue on: who goes in at 0:00. */
  autoPick: { name: string; queueNo: number } | null;
  /** Skip the Pick When the Clock Expires (DC2): the pick on the clock is skipped at 0:00, so nobody goes in then. */
  skipsAtZero?: boolean;
  /** An offline draft: no clock, so nothing goes in on its own. */
  noClock?: boolean;
  pickBusy: boolean;
  /** The pick that just landed (the cell flips in). */
  flipOverall: number | null;
  /** The phone's way back to the league (the chevron at the head of the strip); null with no league to go to. */
  backHref?: string | null;
  /** The phone's ⋮: opens the room's menu (room/RoomMenuSheet.tsx). */
  onMenu?: () => void;
  /** Desktop: a made pick in the board strip opens that player's card; keep it stable (the strip is memoized). */
  onOpenPlayer?: (playerId: string) => void;
  /** The board strip's open picks the viewer can offer and what a tap on one does (the Draft Board's Trade action);
   *  null for none. Keep it stable (the strip is memoized). */
  pickTrade?: StripPickTrade | null;
  /** Your turn on a desktop: who the band's Draft button takes, through the room's own confirm; null with nobody left. */
  turnPick?: { name: string; /** His whole name, for the phone's Auto-Pick line. */ full?: string; why: string | null } | null;
  onTurnPick?: () => void;
  /** Desktop, off your turn: the room's own buttons beside Your Next Pick (the mock's Skip to My Pick and Pause). */
  actions?: ReactNode;
}

/** Your turn on a pick that skips at 0:00 (DC2): the pick waits for you and the draft goes on to the next team. */
export const SKIP_AT_ZERO = "At 0:00 the draft moves on";

export function StatusBand(props: StatusBandProps) {
  const { state, mode, phone } = props;
  const surface: Surface = mode === "yourTurn" ? "green" : mode === "paused" ? "amber" : "navy";
  const teams = state.config.teams;
  const total = teams * state.config.rounds;
  const overall = state.complete ? total : currentOverall(state);
  const label = pickLabel(state, overall);
  const waiting = mode === "scheduled" ? props.orderWaiting ?? null : null;
  const done = mode === "complete";
  const urgentRed = "rounded-md bg-[#A3261B] px-1.5 text-white";
  // The readout and the drain bar sit in different slots (beside the headline on the phone, together on the desktop),
  // so each is its own ticking render.
  const readoutOf = (big: boolean) => props.clock((secs) => {
    const parts = clockParts(big, secs);
    return parts ? parts.readout : null;
  });
  const barOf = (big: boolean) => props.clock((secs) => {
    const parts = clockParts(big, secs);
    return parts ? parts.bar : null;
  });
  function clockParts(big: boolean, secs: number | null): { readout: ReactNode; bar: ReactNode } | null {
    if (done || mode === "scheduled" || secs == null) return null;
    // While the clock sleeps nothing counts down: the desktop says so in the clock's slot, the phone in the line under the headline.
    const sleeping = props.sleepLine?.() ?? null;
    if (sleeping) return { readout: phone ? null : <span className={`text-[13px] font-semibold ${mode === "yourTurn" ? "text-white" : SUB[surface]}`} data-testid="band-sleeps">{sleeping}</span>, bar: null };
    const urgent = clockUrgent(mode, secs);
    const frac = mode === "paused" ? null : drainFraction(secs, props.clockSeconds);
    const timeUp = secs === 0 && mode !== "paused";
    const text = props.clockText(secs);
    // A slow draft's "12h 30m" is too wide for the slot at a seconds clock's size.
    const size = secs >= 3600 ? (phone ? "text-[21px]" : "text-[24px]") : phone ? "text-[27px]" : big ? "text-[30px]" : "text-[22px]";
    const bar = frac != null ? phone ? (
      <span className={`block h-full ${urgent ? "bg-[#D9483B]" : "bg-[#2D7A22]"}`} style={{ width: `${Math.round(frac * 100)}%` }} aria-hidden="true" data-testid="band-drain" />
    ) : (
      <span className={`mt-[7px] block h-1 overflow-hidden rounded-sm ${mode === "yourTurn" ? "bg-white/[.22]" : "bg-white/[.18]"}`} aria-hidden="true" data-testid="band-drain">
        <span className={`block h-full rounded-[inherit] ${urgent ? "bg-[#FF8A80]" : "bg-white"}`} style={{ width: `${Math.round(frac * 100)}%` }} />
      </span>
    ) : null;
    // The phone's clock slot holds a clock, so 0:00 reads as one there; the desktop says what happens next.
    const readout = timeUp && !phone
      ? <span className={`text-[13px] font-semibold ${mode === "yourTurn" ? "text-white" : SUB[surface]}`} data-testid="badge-timer">{text}</span>
      : <span className={`font-bold tabular-nums leading-none ${size}${urgent ? ` ${urgentRed}` : ""}`} data-testid="badge-timer" data-urgent={urgent ? "true" : undefined}>{timeUp ? "0:00" : text}</span>;
    return { readout, bar };
  }

  const yours = mode === "yourTurn";
  const headline = yours ? "You're on the Clock" : mode === "paused" ? "Draft Paused" : done ? "Draft Complete" : waiting ? (phone ? ORDER_WAITING_HEADLINE_PHONE : ORDER_WAITING_HEADLINE)
    : props.onClockAuto ? <span className="inline-flex items-center gap-2">{props.onClockTeam}<AutoDraftMark onDark size={phone ? 18 : 20} /></span> : props.onClockTeam;
  const kicker = yours || mode === "paused" || done ? null : waiting ? ORDER_WAITING_KICKER : mode === "scheduled" ? "Up First" : "On the Clock";
  const pickLine = done
    ? `${state.picks.length} of ${total} picks`
    : waiting ? `${waiting}.`
    : [`Pick ${label}`, `#${overall}`, yours && props.from ? `From ${props.from}` : null].filter(Boolean).join(" · ");
  const runChip = props.run && !yours && !done && (
    <span className="whitespace-nowrap rounded-full bg-[rgba(252,233,210,.14)] px-2.5 py-1.5 text-[12px] font-semibold text-[#FCE9D2]" data-testid="band-run">{props.run}</span>
  );
  const sectionLabel = yours ? "You're on the clock" : "Draft status";

  const stripLabel = mode === "scheduled" ? "Up First" : mode === "paused" ? "Paused" : "On the Clock";
  const stripClock = mode === "waiting" || mode === "onDeck" || yours ? props.clock((secs) => (secs != null && !props.sleepLine?.() ? `${props.clockText(secs)} left` : null)) : undefined;

  if (phone) {
    // The iPhone app's header: the way back, the
    // clock, who is up over one line, the pick on the right, the menu; a drain line; then the app's board strip.
    const clocked = !done && mode !== "scheduled";
    const n = props.next;
    // The right block is the viewer's own pick. With none coming (a spectator, or your picks are done) it stays empty:
    // the pick on the clock is already in the line under the headline.
    const right: { big: string; small: string } | null = done || waiting ? null
      : yours ? { big: label, small: "Your Pick" }
      : mode === "paused" ? { big: label, small: "Paused" }
      : n && n.kind !== "done" ? { big: n.pick, small: n.kind === "later" ? `In ${n.away} Picks` : n.kind === "first" ? "You're First" : "You're Next" }
      : null;
    const who = props.autoPick?.name ?? props.turnPick?.full ?? props.turnPick?.name ?? null;
    // Before the start the headline is the team up first, so the line under it says so ("Up First · Pick 1.01 · #1"):
    // nobody is on the clock yet.
    const under = done ? pickLine
      : mode === "paused" ? "Clocks are stopped"
      : yours ? (props.noClock ? pickLine : props.skipsAtZero ? SKIP_AT_ZERO : who ? `Auto-Pick: ${who}` : pickLine)
      : mode === "scheduled" && !waiting && kicker ? `${kicker} · ${pickLine}`
      : pickLine;
    return (
      <div data-testid="status-band" data-mode={mode}>
        {/* The way back is a 44px square from the screen's edge (no padding before it): 8px more than the old 32px target
            and its 4px of padding, taken from the headline, which keeps about 130px at 360px wide beside the clock. */}
        <section aria-label={sectionLabel} className={`-mx-4 flex min-h-[62px] items-center gap-1.5 pr-0.5 text-white ${props.backHref ? "pl-0" : "pl-1"} ${SURFACE[surface]} ${BLEED}`}>
          {props.backHref
            ? <Link href={props.backHref} aria-label="Back to the league" className="flex h-11 w-11 flex-none items-center justify-center text-white" data-testid="band-back"><ChevronLeft className="h-6 w-6" strokeWidth={2.5} aria-hidden /></Link>
            : <span className="w-2 flex-none" aria-hidden />}
          {clocked && <div className="min-w-[58px] flex-none empty:hidden">{readoutOf(true)}</div>}
          <div className="min-w-0 flex-1 py-1.5 text-center">
            <div className="font-display text-[21px] leading-[1.02]" data-testid="band-headline">{headline}</div>
            <div className="mt-px text-[11.5px] leading-[14px] text-[#DCE4F2]" data-testid="band-pick">{props.clock(() => props.sleepLine?.() ?? under)}</div>
          </div>
          {right && (
            <div className="flex-none text-center leading-none" data-testid="band-next">
              <div className="text-[17px] font-bold tabular-nums">{right.big}</div>
              <div className="mt-1 text-[11px] text-[#DCE4F2]">{right.small}</div>
            </div>
          )}
          {props.onMenu && (
            <button type="button" onClick={props.onMenu} aria-label="Room menu" className="flex h-11 w-9 flex-none items-center justify-center text-white" data-testid="room-menu-button">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
            </button>
          )}
        </section>
        <div className="-mx-4 h-[3px] bg-[#132640]/[.14]">{barOf(true)}</div>
        {!waiting && <BoardStrip phone autoSeats={props.autoSeats} state={state} flipOverall={props.flipOverall} nowLabel={stripLabel} clockLeft={stripClock} onOpenPlayer={props.onOpenPlayer} pickTrade={props.pickTrade} targets={props.targets} />}
      </div>
    );
  }

  // Desktop: one 56px row, who is up on the left, the clock with its drain in the
  // middle, your next pick on the right (on your turn, Draft holds that spot, so nothing moves); under it the board strip,
  // every team across with its picks beneath (room/BoardStrip.tsx), in place of the row's few ticker cells.
  const deskBar = props.clock((secs) => (secs == null ? null : clockParts(true, secs)?.bar ?? null));
  return (
    <section aria-label={sectionLabel} className="flex-none" data-testid="status-band" data-mode={mode}>
      <div className={`grid h-[56px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-5 px-4 text-white ${FLAT[surface]}`}>
        <div className="min-w-0">
          <div className={`flex items-center gap-2 text-[12px] font-semibold leading-[1.2] ${SUB[surface]}`}><span data-testid="band-pick">{yours ? [`Pick ${label}`, props.from ? `From ${props.from}` : null].filter(Boolean).join(" · ") : mode === "paused" ? "Clocks Are Stopped" : kicker ?? pickLine}</span>{runChip}</div>
          <div className="whitespace-nowrap font-display text-[26px] leading-[1.05]" data-testid="band-headline">{headline}</div>
        </div>
        <div className="w-[132px] text-center" data-testid="band-clock">{readoutOf(true)}{deskBar}</div>
        <div className="flex min-w-0 items-center justify-end gap-3 text-right">
          {waiting ? (
            <p className={`min-w-0 text-[14px] font-semibold leading-[1.3] ${SUB[surface]}`} data-testid="band-order-waiting">{pickLine}</p>
          ) : yours ? (
            <>
              {props.turnPick?.why && <div className="whitespace-nowrap text-[11.5px] text-[#CFE8C4]" data-testid="band-autopick">{props.turnPick.why}</div>}
              <button type="button" onClick={props.onTurnPick} disabled={props.pickBusy || !props.turnPick}
                className="min-h-[38px] w-[170px] flex-none rounded-lg border-0 bg-white px-2 py-[3px] text-[13px] font-bold leading-[1.15] text-[#1F5C17] hover:bg-[#EEF6EA] disabled:opacity-60" data-testid="band-draft">
                {props.turnPick ? `Draft ${props.turnPick.name}` : "Draft"}
              </button>
            </>
          ) : props.next ? (
            <>
            {props.actions}
            <div>
              <div className={`text-[12px] font-semibold leading-[1.2] ${SUB[surface]}`}>{mode === "paused" ? "Paused at" : "Your Next Pick"}</div>
              <div className="mt-0.5 whitespace-nowrap text-[15px] font-bold" data-testid="band-next">{mode === "paused" ? label : next(props.next)}</div>
            </div>
            </>
          ) : props.actions ?? null}
        </div>
      </div>
      {!waiting && <BoardStrip autoSeats={props.autoSeats} state={state} flipOverall={props.flipOverall} nowLabel={stripLabel} clockLeft={stripClock} onOpenPlayer={props.onOpenPlayer} pickTrade={props.pickTrade} targets={props.targets} />}
    </section>
  );
}

/** The band's own line for your next pick. */
function next(n: NextPickNote): string {
  if (n.kind === "done") return "Your Picks Are Done";
  if (n.kind === "later") return `${n.pick} · In ${n.away} Picks`;
  return `${n.pick} · ${n.kind === "first" ? "You're First" : "You're Next"}`;
}
