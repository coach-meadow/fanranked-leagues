/**
 * Add from the team page: Add or Claim on the Players board no
 * longer opens a pop-up with a drop picker. It takes the manager to My Team, in
 * the roster's own format, with the Move Tray pinned to the bottom of the window
 * and a Drop button on every roster row.
 * Tapping a row picks who makes room; the tray confirms the move (bid for a FAAB
 * claim) and posts it. A roster with an open spot can add without a drop.
 *
 * `AddViaTeam` is the hand-off the board builds; `DropForControl` is what the
 * roster tables render per row; `MoveTray` owns the confirm and the POST.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { invalidateLeague } from "./leagueKeys";
import { useOptimisticAction } from "./useOptimisticAction";
import { exactKey, dropFromDay, isFreeAgentBoardKey, takeFromBoard } from "./optimistic";
import { fmtWhenEt, SmallButton, BigButton, HIT } from "./AppShell";
import { CantDropShield, DropDash } from "./rowMoveMarks";
import { PlayerMoveCard, MoveGhost, MoveSides, RosterMeter, BidControl, fromRosterRow, moveLabel, type MovePlayer } from "./PlayerMoveCard";
import { clientNow } from "@/lib/sampleMode";
import { useFooterInsetWanted } from "@/components/ads/footerInsetWanted";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { WAIVERS_SET_LINE } from "@shared/hosted/commishOverrides";
import { dropOutcome, bidProblem, claimSheetLine, waiversClearDay, type BidLimit } from "@shared/hosted/waivers";
import { rosterCountAfter } from "@shared/hosted/rules";
import { pickupSignsLine, type PickupRule } from "@shared/hosted/salaryCost";
import { pickupSurplusLine } from "@shared/hosted/keeperOutlook";
import { waiversToastAction } from "./PendingMoves";

/** The player coming in, with the facts his board row carries (PlayerMoveCard). */
export type AddPlayer = MovePlayer;
export interface AddViaTeam {
  add: AddPlayer;
  /** Waivers: the add is a claim decided at the next run; FAAB leagues bid. */
  claim: { mode: string; nextRunAt: string | null; minBid: number; faabRemaining?: number | null; /** What `faabRemaining` is: FAAB, or a contract league's cap room. */ bidLimit?: BidLimit; pendingCount: number; pendingBids: number; /** Show Pending High Bids: the top bid, null when none yet; left out when bids stay blind. */ highBid?: { bid: number; team: string } | null } | null;
  /** Cap leagues: the pickup rule (salaryCost.pickupRuleOf), so the line prints what this move signs for. */
  contract: PickupRule | null;
  /** League setting: an instant add joins right away or after midnight Eastern. */
  effective?: "same_day" | "next_day";
  /** Weekly leagues: the day the move lands while the week is locked, "Mon, Sep 28". */
  effectiveOn?: string | null;
  /** The player coming in has already played today: the whole move runs after midnight Eastern. */
  addLocked?: boolean;
  /** Days a dropped player sits on waivers, for the receipt's line on what happens to the drop. */
  postDropDays?: number | null;
  /** Force a Drop with Each Claim: an open spot does not excuse the drop. */
  dropRequired?: boolean;
}
/** What a roster row renders while an add is waiting on a drop. `nextDay` = the league runs every move at the day boundary. */
export interface DropForControl { picked: string | null; pick: (p: any) => void; nextDay: boolean }

/** A drop runs tomorrow when the league is next-day, or when the player's game has already started today. */
export const dropsTomorrow = (p: any, nextDay: boolean) => nextDay || !!p?.locked;

/** What happens to a dropped player (the shared dropOutcome rule), or null when the payload has no hold setting. */
export const dropNoteFor = (postDropDays: number | null | undefined, opts: Parameters<typeof dropOutcome>[2] = {}): string | null =>
  postDropDays == null ? null : dropOutcome({ postDropDays }, clientNow(), opts);

/** When a queued move lands, from the server's joinsOn: "Sun, Oct 11", else after midnight Eastern. */
export const queuedWhen = (joinsOn: string | null | undefined): string => (joinsOn ? `${fmtIsoDay(joinsOn)}, shortly after midnight Eastern` : "after midnight Eastern");

/** Scroll My Team to a player's row and light it for a few seconds (the receipt's "Show him"). Rows carry data-player-row. */
export function showRosterRow(playerId: string) {
  const el = document.querySelector<HTMLElement>(`[data-player-row="${CSS.escape(playerId)}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.dataset.highlight = "true";
  window.setTimeout(() => { delete el.dataset.highlight; }, 4000);
}

/** Where the added player landed, from the move's answer (rosterMove's addedSlot). */
const landing = (slot: string | null | undefined): string => (slot === "bench" ? "joins your bench." : slot === "minors" ? "joins your Minors." : slot === "RES" ? "joins your Reserve." : slot ? `joins your lineup at ${slot}.` : "joins your roster.");

function ReceiptRow({ kind, p, text }: { kind: "in" | "out"; p: MovePlayer; text: string }) {
  return (
    <div className="flex items-baseline gap-1.5 text-[13px]">
      <span className={`shrink-0 rounded px-1.5 py-px text-[11px] font-bold ${kind === "in" ? "bg-primary/15 text-primary" : "bg-destructive/15 text-destructive"}`}>{kind === "in" ? "In" : "Out"}</span>
      <span>{p.team && <><TeamBadge team={p.team} className="align-[1px]" />{" "}</>}<b>{p.name}</b> <span className="text-muted-foreground">{text}</span></span>
    </div>
  );
}

/**
 * The receipt after a move that lands now, in place of the bare toast: who came in and
 * where he landed, who went out and where he goes. "Show him" (My Team only) scrolls to his row and lights it.
 */
export function moveReceipt(r: { add: MovePlayer; addedSlot: string | null | undefined; drop: MovePlayer | null; /** dropNoteFor with his name, "Edwin Diaz goes on waivers until ..." */ dropNote: string | null; onShow?: () => void }) {
  return {
    title: "Move Complete",
    description: (
      <div className="mt-1 grid gap-1.5">
        <ReceiptRow kind="in" p={r.add} text={landing(r.addedSlot)} />
        {r.drop && <ReceiptRow kind="out" p={r.drop} text={!r.dropNote ? "leaves your roster." : r.dropNote.startsWith(r.drop.name) ? r.dropNote.slice(r.drop.name.length).trim() : r.dropNote} />}
        {r.onShow && <button type="button" data-no-touch-target="" onClick={r.onShow} className="justify-self-start text-[12px] font-semibold text-primary hover:underline">Show Him</button>}
      </div>
    ),
    duration: 8000,
  };
}

/** The toast for an add that became a claim (a claim league, or a player still on waivers): when it is decided, and the drop riding on it. */
export const claimReceipt = (name: string, processAt: string | null, dropName?: string | null) => ({
  title: `Claim in for ${name}`,
  description: processAt ? `Claims run ${fmtWhenEt(processAt)}.${dropName ? ` ${dropName} goes if the claim wins.` : ""}` : undefined,
  action: waiversToastAction(),
});

/** How many pixels a fixed element is tall, kept current, so the page can leave that much room under the roster. */
function useHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setH(el.offsetHeight);
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return { ref, h };
}

/**
 * The add or claim itself, for the Move Tray and the Players tab's sheet (AddPlayerSheet.tsx): the bid, whether it can
 * go, when it lands, the words on the button and the POST. `alts` are a claim's alternate drops, tried in order.
 */
export function useAddMove({ leagueId, adding, roster, picked, alts = [], onDone, dayKey, onShow = true }: {
  leagueId: string; adding: AddViaTeam; roster: { count: number; max: number }; picked: any | null; alts?: string[]; onDone: () => void; dayKey?: string;
  /** The receipt offers "Show Him", which needs the roster on the page. */ onShow?: boolean;
}) {
  const { toast } = useToast();
  const [bid, setBid] = useState<number>(adding.claim?.minBid ?? 0);
  const claim = adding.claim;
  const faab = claim?.mode === "faab";
  // An open spot counts as room unless the league forces a drop; a team with nobody on its roster has no one to name.
  // The server says where he would land: an open Minors spot he fits, the bench, or a Reserve spot with the bench full.
  const mustDrop = !!adding.dropRequired && roster.count > 0;
  const landingRead = useQuery<{ slot: "bench" | "minors" | "RES" | null }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/roster/landing?add=${encodeURIComponent(adding.add.id)}`] });
  const spot = landingRead.data?.slot ?? null;
  const parks = spot === "minors" || (spot === "RES" && !picked);
  const room = !mustDrop && (roster.count < roster.max || !!spot);
  const roomLine = spot === "minors" ? "Open Minors spot. No drop needed." : spot === "RES" ? "Open Reserve spot. No drop needed." : "Open spot. No drop needed.";
  const after = rosterCountAfter(roster.count, parks ? 0 : 1, picked ? 1 : 0);
  // The bid's problem, in the claim engine's own words (bidProblem); the engine checks again on the POST.
  const problem = faab ? bidProblem(bid, claim.minBid, claim.faabRemaining ?? null, claim.bidLimit) : null;
  const canGo = (!!picked || room) && !problem;
  const verb = claim ? "Claim" : "Add";
  // The whole move runs after midnight Eastern when the league is next-day, or when the picked drop's game has started.
  const tomorrow = !claim && (!!adding.effectiveOn || dropsTomorrow(picked, adding.effective === "next_day") || !!adding.addLocked);
  // Speed pass: an add that lands now closes the tray on the tap, takes the drop off the roster
  // and the player off the free-agent lists; a claim or a next-day move waits for the server's answer. A refusal
  // puts everything back and says why; the league refetches either way.
  const now = !claim && !tomorrow;
  const move = useOptimisticAction<{ picked: any | null; bid: number; now: boolean; alts: string[] }, any>({
    run: async (v) => { const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/move`, { add: adding.add.id, drop: v.picked?.playerId ?? null, bid: claim ? v.bid : undefined, effective: tomorrow ? "tomorrow" : "now", ...(claim && v.picked && v.alts.length ? { altDropPlayerIds: v.alts } : {}) }); return res.json().catch(() => ({})); },
    patches: (v) => !v.now ? [] : [
      { match: isFreeAgentBoardKey(`/api/hosted/leagues/${leagueId}`), patch: (old) => takeFromBoard(old, adding.add.id, !!v.picked) },
      ...(v.picked && dayKey ? [{ match: exactKey(dayKey), patch: (old: any) => dropFromDay(old, v.picked.playerId) }] : []),
    ],
    settle: (c) => invalidateLeague(c, leagueId),
    errorTitle: `Not ${claim ? "claimed" : "added"}`,
    onSuccess: (j, v) => {
      if (j?.claimed && j.instant) toast({ title: `Added ${adding.add.name}`, description: `He joins your roster ${queuedWhen(j.joinsOn)}${v.picked ? `, and ${v.picked.name} goes then. ${dropNoteFor(adding.postDropDays, { effectiveOn: j.joinsOn, deferred: true, name: v.picked.name }) ?? ""}` : "."}`.trim() });
      else if (j?.claimed) toast(claimReceipt(adding.add.name, j.processAt ?? null, v.picked?.name));
      else toast(moveReceipt({ add: adding.add, addedSlot: j?.addedSlot, drop: v.picked ? fromRosterRow(v.picked) : null, dropNote: v.picked ? dropNoteFor(adding.postDropDays, { name: v.picked.name }) : null, onShow: onShow ? () => showRosterRow(adding.add.id) : undefined }));
      if (!v.now) onDone();
    },
    exclusive: true,
  });
  const busy = move.pending;
  const confirm = () => {
    if (!canGo || busy) return;
    if (move.fire({ picked, bid, now, alts }) && now) onDone();
  };
  const label = busy ? "Working" : !picked && !room ? "Pick a drop" : moveLabel({ verb, add: adding.add.name, drop: picked?.name ?? null, bid: faab ? bid : null });
  // The timing, the claim and the contract, in the words the old strip used.
  const notes = (claim || adding.contract || tomorrow) ? (
    <>
      {tomorrow ? (adding.effectiveOn ? `Lineups are locked for the week, so the move runs ${adding.effectiveOn}; the drop goes at the same time. ` : adding.effective === "next_day" ? "Moves take effect after midnight Eastern; the drop goes at the same time. " : adding.addLocked ? `${adding.add.name}'s game has started, so the whole move runs after midnight Eastern${picked ? `; ${picked.name} plays for you today` : ""}. ` : `${picked?.name}'s game has started, so the whole move runs after midnight Eastern; he plays for you today. `) : ""}
      {claim ? claimSheetLine(claim) : ""}
      {adding.contract ? ` ${pickupSignsLine(adding.contract, faab ? bid : null)}` : ""}
      {adding.contract && adding.add.next ? ` ${pickupSurplusLine(adding.contract, adding.add.next, faab ? bid : null)}` : ""}
    </>
  ) : null;
  return { bid, setBid, claim, faab, room, roomLine, parks, after, problem, canGo, verb, tomorrow, busy, confirm, label, notes };
}

/**
 * The Move Tray: pinned to the bottom of the window on every width, above the
 * phone tab bar and the footer ad, so the confirm never scrolls away. Desktop shows the move as
 * one slim row, then the bid (a FAAB claim), the roster meter and the buttons; phones put two compact cards side by side over
 * full-width buttons.
 */
export function MoveTray({ leagueId, adding, roster, picked, onClearPick, onDone, onCancel, compact = false, dayKey }: {
  leagueId: string; adding: AddViaTeam; roster: { count: number; max: number }; picked: any | null;
  onClearPick: () => void; onDone: () => void; onCancel: () => void; compact?: boolean;
  /** The roster day on screen, so a drop that lands now leaves it on the tap (speed pass, Sep 26 2026). */
  dayKey?: string;
}) {
  const { bid, setBid, claim, faab, room, roomLine, parks, after, problem, canGo, verb, tomorrow, busy, confirm, label, notes } = useAddMove({ leagueId, adding, roster, picked, onDone, dayKey });
  const tray = useHeight<HTMLDivElement>();
  // The tray stands above the footer ad on desktop too, so the ad's height is measured while it is open.
  useFooterInsetWanted();
  const chip = claim && adding.add.waiversUntil
    ? <span className={`${adding.add.waiversSet ? "whitespace-normal" : "whitespace-nowrap"} rounded-[9px] bg-warning/15 px-2 py-px text-[11px] font-semibold text-warning`}>Waivers until {waiversClearDay(adding.add.waiversUntil)}{adding.add.waiversSet ? `. ${WAIVERS_SET_LINE}` : ""}</span>
    : tomorrow ? <span className="text-[11px] font-semibold text-orange-700 dark:text-orange-400">Effective {adding.effectiveOn ?? "Tomorrow"}</span> : null;
  const addCard = <PlayerMoveCard player={adding.add} role={claim ? "claim" : "add"} size="sm" aside={chip} />;
  const change = <button type="button" data-no-touch-target="" onClick={onClearPick} className={`${HIT} text-[12px] font-semibold text-primary hover:underline`}>Change</button>;
  const dropCard = picked
    ? <PlayerMoveCard player={fromRosterRow(picked)} role="drop" size="sm" aside={change} />
    : room ? <MoveGhost text={roomLine} /> : <MoveGhost role="drop" size="sm" text="Pick who goes. Tap Drop on any row." />;
  // A full roster with no drop picked has no "then" yet: the move cannot land until someone goes.
  const fits = !!picked || room;
  const meter = <RosterMeter count={roster.count} max={roster.max} after={fits ? after : roster.count} adding={fits && !parks} dropping={!!picked} note={!picked && room && !parks ? `${compact ? "Tap Drop" : "Click the red dash"} on a player to make room, or add him to the open spot.` : undefined} />;
  const bidBox = claim && faab ? <BidControl bid={bid} onBid={setBid} remaining={claim.faabRemaining} limit={claim.bidLimit} problem={problem} /> : null;
  const cancel = compact ? <BigButton variant="outline" onClick={onCancel}>Cancel</BigButton> : <SmallButton variant="outline" className="h-9 px-4 text-[13px]" onClick={onCancel}>Cancel</SmallButton>;
  const go = compact ? <BigButton onClick={confirm} disabled={!canGo || busy}>{label}</BigButton> : <SmallButton className="h-9 px-4 text-[13px]" onClick={confirm} disabled={!canGo || busy}>{label}</SmallButton>;
  return (
    <>
      {/* Room under the roster for the tray, so the last rows scroll clear of it; on desktop, of the footer ad under it
          too (the phone page already leaves the ad's room below its tab bar). */}
      <div aria-hidden="true" style={{ height: compact ? tray.h : `calc(${tray.h}px + var(--fr-ad-footer-h, 0px))` }} />
      <div ref={tray.ref} className="fixed inset-x-0 z-30" style={{ bottom: "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px))" }} role="region" aria-label={`${verb} ${adding.add.name}`}>
        {compact ? (
          <div className="grid gap-1.5 rounded-t-[14px] border-t border-border bg-background px-3 pb-2.5 pt-2 shadow-[0_-8px_24px_rgba(15,30,60,0.16)]">
            {/* Oct 10 2026: the two cards sit side by side from 360px, so the roster stays in view above the tray. */}
            {picked || !room
              ? <div className="grid grid-cols-1 gap-1.5 min-[360px]:grid-cols-2">{addCard}{dropCard}</div>
              : addCard}
            {bidBox}
            {meter}
            {notes && <div className="text-[12px] text-muted-foreground">{notes}</div>}
            {/* The confirm names the move, so it takes the wider share of the row. */}
            <div className="mt-0.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)] gap-2">{cancel}{go}</div>
          </div>
        ) : (
          <div className="mx-auto max-w-[1180px] px-8 pb-3">
            <div className="overflow-hidden rounded-[10px] border border-secondary bg-background shadow-[0_8px_24px_rgba(15,30,60,0.14)]">
              <MoveSides add={adding.add} claim={!!claim} addAside={chip} outAside={picked ? change : null}
                out={picked ? fromRosterRow(picked) : room ? roomLine : "Pick who goes. Click the red dash on any row."} />
              <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2.5 px-5 py-3">
                {/* The bid and the meter both show on a claim, as they do on the phone. */}
                <div className="grid min-w-[260px] flex-1 gap-2.5">{bidBox}{meter}</div>
                {notes && <div className="min-w-[200px] flex-1"><div className="text-[12px] text-muted-foreground">{notes}</div></div>}
                <div className="flex flex-wrap justify-end gap-2">{cancel}{go}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** The per-row button both roster tables render while an add waits on a drop. */
/**
 * Red "Drop" = he leaves right away. Orange "Drop / eff. tmrw" = the move runs after midnight Eastern: every row
 * in a next-day league, and a player whose game has started in a same-day league. A locked player
 * keeps the lock glyph beside the orange button so the reason is on the row.
 */
/** A protected player's place where the Drop control would be. */
export function CantDropMark({ p, wide = false }: { p: any; wide?: boolean }) {
  return (
    <span title={`${p.name} is on the league's can't-drop list`} aria-label={`${p.name} is on the can't-drop list`}
      className={`flex h-7 ${wide ? "w-[60px]" : "w-[52px]"} shrink-0 flex-col items-center justify-center rounded-md border border-border text-center text-[9px] font-bold leading-tight text-muted-foreground`}>
      <span>Can't</span><span>Drop</span>
    </span>
  );
}

/**
 * The one Drop button on every roster: red outline "Drop"; picked, solid red "Dropping". Orange with
 * a second line ("eff. tmrw") when the move runs after midnight Eastern. The add flow, the desktop table and the
 * phone rows all render this.
 */
export function DropButton({ label = "Drop", picked = false, tomorrow = false, sub = "eff. tmrw", wide = false, quiet = false, onClick, ariaLabel, title }: {
  label?: string; picked?: boolean; tomorrow?: boolean; sub?: string; wide?: boolean; onClick: () => void; ariaLabel: string; title?: string;
  /** The standing Drop on every roster row: gray until hovered, so it is not the loudest control on the lineup. */
  quiet?: boolean;
}) {
  const tone = quiet && !picked
    ? (tomorrow ? "border-border text-muted-foreground hover:border-orange-500/70 hover:text-orange-700 dark:hover:text-orange-400" : "border-border text-muted-foreground hover:border-destructive/50 hover:text-destructive")
    : tomorrow
    ? (picked ? "border-orange-600 bg-orange-600 text-white" : "border-orange-500/70 text-orange-700 hover:bg-orange-500/10 dark:text-orange-400")
    : (picked ? "border-destructive bg-destructive text-white" : "border-destructive/50 text-destructive hover:bg-destructive/10");
  return (
    <button type="button" data-no-touch-target="" onClick={(e) => { e.stopPropagation(); onClick(); }} aria-pressed={picked} aria-label={ariaLabel} title={title}
      className={`${HIT} flex h-7 ${wide ? "w-[60px]" : "w-[52px]"} shrink-0 flex-col items-center justify-center rounded-md border bg-background text-[10px] font-bold leading-none ${tone}`}>
      <span>{label}</span>
      {tomorrow && <span className="mt-px text-[8px] font-semibold leading-none opacity-90">{sub}</span>}
    </button>
  );
}

/**
 * Who goes, while an add waits on a drop. The desktop table picks with the same red dash as its standing drop, solid once picked; the phone row (`wide`)
 * keeps its Drop button, a thumb's width.
 */
export function DropForButton({ p, control, wide = false }: { p: any; control: DropForControl; wide?: boolean }) {
  // Can't-drop list: the commissioner protected him, so the row says so instead.
  if (p.cantDrop) return wide ? <CantDropMark p={p} wide={wide} /> : <CantDropShield name={p.name} />;
  const on = control.picked === p.playerId;
  const tomorrow = dropsTomorrow(p, control.nextDay);
  const title = on ? "Picked to drop. Click to change." : tomorrow ? (p.locked ? `${p.name}'s game has started: the move runs after midnight Eastern` : `Drop ${p.name}, effective tomorrow`) : `Drop ${p.name}`;
  if (!wide) return <DropDash picked={on} onClick={() => control.pick(p)} title={title} ariaLabel={on ? `${p.name} picked to drop. Click to change.` : `Drop ${p.name}${tomorrow ? ", effective tomorrow" : ""}`} />;
  // The roster row already shows the lock glyph in the grip's place, so the button carries only the color and the note.
  return <DropButton label={on ? "Dropping" : "Drop"} picked={on} tomorrow={tomorrow} wide={wide} onClick={() => control.pick(p)} title={title}
    ariaLabel={on ? `${p.name} picked to drop. Click to change.` : `Drop ${p.name}${tomorrow ? ", effective tomorrow" : ""}`} />;
}
