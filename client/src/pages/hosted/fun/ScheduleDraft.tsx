/**
 * Schedule-the-draft sheet for fun leagues, in the app shell (no trip to the
 * old lobby). Posts the same body the lobby dialog did; lands in the draft
 * room. Also the "Enter draft room" button once a draft exists.
 */
import { useId, useState } from "react";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { InfoTip } from "./InfoTip";
import { Field, ToggleChip, inputCls } from "./Sheet";
import { trackDraftScheduled } from "@/lib/analytics";
import { clientNow } from "@/lib/sampleMode";

import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { BigButton, SmallButton } from "./AppShell";
import { AskFirst } from "./AskFirst";
import { DraftRoomWarning } from "./DraftRoomWarning";
import { useGrandPrizeHold } from "@/lib/siteContest";
import { FIELD_LABEL } from "./settingsRows";
import type { DraftMeta } from "./DraftPanel";
import { isFootballKind, isSeasonKind } from "@shared/hosted/funRules";
import { commishDraftAdmin } from "@shared/hosted/commishMenu";
import { filledFromFantrax, scheduleFormFromFantrax, type FantraxDraftLike } from "@/lib/siteImportParts";
import { useKeeperCutHold, withKeeperConfirm } from "./KeeperCutHold";
import { openLeagueView } from "./tabParam";
import { DRAFT_SETUP_VIEW } from "./leagueScreens";
import { DEFAULT_SLEEP, FUN_CLOCK_MAX_SECONDS, FUN_CLOCK_MIN_SECONDS, FUN_CLOCK_PRESETS, LIVE_CLOCK_MAX_MINUTES, LIVE_CLOCK_STEP_MINUTES, PICK_CLOCK_MAX_HOURS, funDraftMode, liveClockMinutesText, liveClockSeconds, pickClockLabel, slowClockHoursText, slowClockSeconds } from "@shared/hosted/funDraftClock";
import { DAY_SHORT, ET_ZONE, TIME_ZONES, fmtIsoDay, hhmmToMinutes, isoToZonedLocal, minutesToHhmm, timeZoneLabel, zonedLocalToIso } from "@shared/hosted/etTime";
import { KEEPER_DRAFT_CHOICE_LABEL, hostOrderLine, randomizeStartsOn, scheduleFormStart, type ScheduleFormStart } from "@shared/hosted/draftHub";
import { DRAFT_BOARD_CHOICES, DRAFT_BOARD_HINT, NO_FORM_FACTS, roundsFitNote, scheduleFormFacts, scheduleFormProblems, startupPoolNote, type ScheduleFormFacts } from "@shared/hosted/draftForm";
import type { PoolBoard } from "@shared/hosted/preDraft";
import { DRAFT_ROUNDS_MAX, DRAFT_ROUNDS_MIN, DRAFT_START_LEAD_MS, THIRD_ROUND, autopilotOptionsFor, contractDraftFormat, openSeatsClaimLine, openSeatsStartLine, offseasonDraftProblem, parseAutopilotChoice, reversalRoundChoices, storedReversal, type OpenSeatsMode } from "@shared/hosted/draftMath";
import { DRAFT_SETTINGS_COPY, autopilotChoices, autopilotStandardLine } from "@shared/hosted/draftSettingsSheet";
import { AUCTION_BIDDING_CHOICES, AUCTION_BID_TOP_UPS, AUCTION_CLOCKS, AUCTION_CLOCK_MIN_SECONDS, AUCTION_TOP_UP_MIN_SECONDS, AUCTION_MIN_BID_MIN, MILB_AUCTION_BUDGET, STANDARD_AUCTION_BIDDING, STANDARD_AUCTION_BUDGET, auctionBiddingOf, type AuctionBidding } from "@shared/hosted/auction";


type DraftChoice = "startup" | "startup_mlb" | "rookie" | "supplemental" | "reserve";
/** The Draft choice as the request's type, with mlbOnly for the MLB-only startup draft. */
const draftTypeBody = (c: DraftChoice) => (c === "startup_mlb" ? { type: "startup", mlbOnly: true } : { type: c });
const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ET_ZONE; } catch { return ET_ZONE; } };
/** What the form calls the draft of every unrostered minors-eligible player; the Rookie choice's line points to it by this name. */
const MILB_DRAFT = "MiLB Draft";
/** F32: a rookie draft offers only the first-year class (shared/hosted/rookieClass.ts), so a league that drafts any unowned prospect is sent to the MiLB draft. */
export const ROOKIE_DRAFT_HINT = `A rookie draft offers this year's first-year class. For a draft of any unowned prospect, choose ${MILB_DRAFT}.`;
/** The form's start when no league read says otherwise: a Startup draft, no host order. */
const FORM_START = scheduleFormStart({});
/** Under a live draft's Pick Clock (Minutes): the box takes quarter minutes, so a league that drafts on 1:30 can say so. */
const LIVE_CLOCK_HINT = "Parts of a minute work: 1.5 is 90 seconds.";
const UNIT_SECONDS = { seconds: 1, minutes: 60, hours: 3600 } as const;
type ClockUnit = keyof typeof UNIT_SECONDS;
/**
 * An auction's standard clocks in the form's own unit for a style: seconds for a live auction, hours for a slow one,
 * and the bid top-up in seconds for a live auction, minutes for a slow one.
 */
const auctionClockText = (mode: "live" | "slow"): { nom: string; bid: string; topUp: string } => {
  const c = AUCTION_CLOCKS[mode];
  const unit = mode === "slow" ? UNIT_SECONDS.hours : UNIT_SECONDS.seconds;
  return { nom: String(c.nominationClockSeconds / unit), bid: String(c.bidClockSeconds / unit), topUp: String(AUCTION_BID_TOP_UPS[mode] / (mode === "slow" ? UNIT_SECONDS.minutes : UNIT_SECONDS.seconds)) };
};
/** The earliest start the server takes (DS1: at least a minute out), as the zone's wall time for a datetime-local input's min. */
const startMinLocal = (tz: string) => isoToZonedLocal(new Date(clientNow() + DRAFT_START_LEAD_MS).toISOString(), tz);
/** Seconds from the Pick Clock control: a preset, or a custom number and unit, clamped to 15 seconds to 48 hours. */
export const clockSecondsOf = (preset: string, custom: string, unit: ClockUnit) => {
  const raw = preset === "custom" ? Math.round(Number(custom) * UNIT_SECONDS[unit]) : Number(preset);
  return Number.isFinite(raw) && raw > 0 ? Math.min(FUN_CLOCK_MAX_SECONDS, Math.max(FUN_CLOCK_MIN_SECONDS, raw)) : 60;
};
/** A saved clock back into the control: a preset when it is one, else custom in the largest whole unit. */
export const clockControlOf = (secs: number | null | undefined): { preset: string; custom: string; unit: ClockUnit } => {
  const s = Number(secs ?? 60);
  if ((FUN_CLOCK_PRESETS as readonly number[]).includes(s)) return { preset: String(s), custom: "5", unit: "minutes" };
  if (s % 3600 === 0) return { preset: "custom", custom: String(s / 3600), unit: "hours" };
  if (s % 60 === 0) return { preset: "custom", custom: String(s / 60), unit: "minutes" };
  return { preset: "custom", custom: String(s), unit: "seconds" };
};

/**
 * Pick Clock and Clock Sleeps for Playoff Draft and Long Ball: snake only, any pick length,
 * and an optional overnight window where the clock freezes. Shared by the schedule and change forms.
 */
function FunClockFields({ preset, setPreset, custom, setCustom, unit, setUnit, sleepOn, setSleepOn, from, setFrom, to, setTo, tz, setTz, showZone = true }: {
  preset: string; setPreset: (v: string) => void; custom: string; setCustom: (v: string) => void; unit: ClockUnit; setUnit: (v: ClockUnit) => void;
  sleepOn: boolean; setSleepOn: (v: boolean) => void; from: string; setFrom: (v: string) => void; to: string; setTo: (v: string) => void; tz: string; setTz: (v: string) => void;
  /** The change form already picks the zone beside the start time. */
  showZone?: boolean;
}) {
  const secs = clockSecondsOf(preset, custom, unit);
  const sub = "h-9 rounded-md border border-border bg-background px-2 text-[13px] font-normal text-foreground";
  const presets: [string, string][] = [...FUN_CLOCK_PRESETS.map((n): [string, string] => [String(n), n < 120 ? `${n} sec` : `${n / 60} min`]), ["custom", "Custom"]];
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      <div className="rounded-md border border-border bg-background px-3 py-2">
        <div className="text-[11px] font-bold text-muted-foreground">Pick Clock</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {presets.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setPreset(k)} className={`h-9 min-w-[64px] rounded-md border px-3 text-[13px] font-semibold ${preset === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background"}`}>{label}</button>
          ))}
        </div>
        {preset === "custom" && <div className="mt-2 flex flex-wrap items-center gap-2">
          <input type="number" min={1} value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom pick clock" className={`${sub} w-24`} />
          <select value={unit} onChange={(e) => setUnit(e.target.value as ClockUnit)} aria-label="Pick clock unit" className={sub}><option value="seconds">seconds</option><option value="minutes">minutes</option><option value="hours">hours</option></select>
        </div>}
        <div className="mt-1.5 text-[11px] text-muted-foreground">{pickClockLabel(secs).replace(/^./, (c) => c.toUpperCase())}. {funDraftMode(secs) === "live" ? "Everyone drafts at once." : "A slow draft: managers pick when they can."} Any length from 15 seconds to 48 hours.</div>
      </div>
      <div className="rounded-md border border-border bg-background px-3 py-2">
        <label className="flex min-h-6 items-center justify-between"><span>Pause the Clock Each Day</span><input type="checkbox" checked={sleepOn} onChange={(e) => setSleepOn(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" /></label>
        {sleepOn ? <>
          <div className={`mt-2 grid grid-cols-2 gap-2 text-[11px] font-bold text-muted-foreground ${showZone ? "sm:grid-cols-3" : ""}`}>
            <label className="flex flex-col gap-1">Pause From<input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className={sub} /></label>
            <label className="flex flex-col gap-1">Pause To<input type="time" value={to} onChange={(e) => setTo(e.target.value)} className={sub} /></label>
            {showZone && <label className="col-span-2 flex flex-col gap-1 sm:col-span-1">Time Zone<select value={tz} onChange={(e) => setTz(e.target.value)} className={sub}>{TIME_ZONES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>}
          </div>
          <div className="mt-1.5 text-[11px] text-muted-foreground">{showZone ? "" : "In the time zone above. "}The clock stops between these times. A pick due while it is paused waits until the window ends.</div>
        </> : <div className="mt-0.5 text-[11px] text-muted-foreground">Off. The clock runs straight through.</div>}
      </div>
    </div>
  );
}

export function DraftActions({ leagueId, kind, state, draft, isCommissioner, compact, defaultRounds, rookieRounds, roundsLocked = false, allowMore = false, hideOpen = false, fantraxDraft, minorsSpots = 0, openSeats, seasonYear, openCount, settings, startupLabel, start, leagueMode, largestRoster }: { /** The league's mode and the most players any team holds (the league read's largestRoster): the form's checks before Schedule (scheduleFormProblems). */ leagueMode?: string | null; largestRoster?: number | null; /** How the form starts: its Draft Type, and whether the order came from the league's old host (shared/hosted/draftHub.ts scheduleFormStart). */ start?: ScheduleFormStart; /** The league settings: a contract league's drafts have one format each (contractDraftFormat). */ settings?: unknown; /** What the startup choice is called (startupChoiceLabel). */ startupLabel?: string; leagueId: string; kind: string; state: string; draft: DraftMeta | null | undefined; isCommissioner: boolean; /** Full-season leagues: the season, for the offseason rollover line (DRAFT-2). */ seasonYear?: number; /** Full-season leagues: teams with no manager, which draft on autopilot (DRAFT-19). */ openCount?: number; /** Playoff Draft and Long Ball: the league's Open Seats setting (openSeatsModeOf). */ openSeats?: OpenSeatsMode; compact?: boolean; defaultRounds?: number; /** The season's highest pick-row round (DS3): a rookie draft starts at it. */ rookieRounds?: number; /** Playoff Draft with a setup tier: rounds come from How Teams Are Built. */ roundsLocked?: boolean; /** Dynasty: rookie drafts every year, so the commissioner may schedule another. */ allowMore?: boolean; /** The caller already lists the rooms. */ hideOpen?: boolean; /** settings.fantraxDraft from a Fantrax import: the first draft's form starts from it. */ fantraxDraft?: FantraxDraftLike | null; /** Minors spots on the roster (minorsSpotCount): with some, a startup draft may be MLB only beside a MiLB draft. */ minorsSpots?: number }) {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  // Cancel Draft (WP4 4.7): one tap asks, a second confirms, in the page.
  const [askCancel, setAskCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const { toast } = useToast();
  const qc = useQueryClient();
  const Btn = compact ? BigButton : SmallButton;
  const hasDraft = !!draft?.draftId && draft.draftStatus !== null;
  // Draft Setup: a season-long league's Schedule the Draft opens the full Draft Setup page (a League
  // screen); the inline form stays for the one-draft leagues (Playoff Draft, Long Ball).
  const setupPage = isSeasonKind(kind);
  const openSchedule = () => (setupPage ? openLeagueView(DRAFT_SETUP_VIEW) : setOpen(true));
  const wrap = compact ? "px-4 pt-3" : "";
  const cancelDraft = async () => {
    if (!draft?.draftId) return;
    setCancelling(true);
    try {
      await apiRequest("DELETE", `/api/hosted/drafts/${draft.draftId}`);
      toast({ title: "Draft cancelled", description: "Rosters are unchanged. Schedule a new draft when you are ready." });
      setAskCancel(false);
      invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Draft not cancelled", description: errMsg(e), variant: "destructive" }); }
    finally { setCancelling(false); }
  };
  if (hasDraft) {
    const label = draft?.draftStatus === "complete" || state === "in_season" ? "Draft Results" : draft?.draftStatus === "active" ? "Enter the Draft Room" : "Open the Draft Room";
    const more = allowMore && isCommissioner && draft?.draftStatus !== "active" && draft?.draftStatus !== "paused";
    const canCancel = isCommissioner && commishDraftAdmin({ status: draft?.draftStatus ?? "", offline: draft?.mode === "offline", football: isFootballKind(kind), leagueState: state }).cancel;
    // Change Time and Start Now. Dynasty, redraft and best ball leagues show them on each draft in the
    // Draft hub, so only the one-draft leagues (not season kinds) show them here.
    const tools = canCancel && !isSeasonKind(kind) && draft?.mode !== "offline";
    if (!more && !canCancel && hideOpen) return null;
    return (
      <div className={`${wrap} flex flex-col gap-2`}>
        {!hideOpen && <Btn variant={(draft?.draftStatus === "active" || !compact ? "primary" : "secondary") as any} onClick={() => navigate(`/leagues/draft/${draft!.draftId}`)}>{label}</Btn>}
        {tools && <ScheduledDraftTools leagueId={leagueId} kind={kind} openSeats={openSeats} openCount={openCount} roundsLocked={roundsLocked} compact={compact}
          draft={{ id: draft!.draftId!, scheduledAt: draft!.draftAt, timezone: draft!.timezone ?? null, mode: draft!.mode ?? null, rounds: draft!.rounds ?? null, pickClockSeconds: draft!.pickClockSeconds ?? null, pauseStartMinutes: draft!.pauseStartMinutes ?? null, pauseEndMinutes: draft!.pauseEndMinutes ?? null }} />}
        {more && (!open ? <Btn variant="outline" onClick={openSchedule}>Schedule Another Draft</Btn> : <ScheduleForm leagueId={leagueId} kind={kind} defaultRounds={defaultRounds} rookieRounds={rookieRounds} minorsSpots={minorsSpots} roundsLocked={roundsLocked} compact={compact} openSeats={openSeats} openCount={openCount} state={state} seasonYear={seasonYear} settings={settings} startupLabel={startupLabel} start={start} leagueMode={leagueMode} largestRoster={largestRoster} onClose={() => setOpen(false)} />)}
        {canCancel && !askCancel && <Btn variant="outline" onClick={() => setAskCancel(true)}>Cancel Draft</Btn>}
        {canCancel && askCancel && (
          <AskFirst question="Cancel this draft? The schedule, order and queues go; nobody is released from a roster. You can schedule a new one any time." yes={cancelling ? "Cancelling" : "Yes, cancel the draft"} no="Keep it" onYes={cancelDraft} onNo={() => setAskCancel(false)} busy={cancelling} Button={Btn} testId="cancel-draft-confirm" />
        )}
      </div>
    );
  }
  if (!isCommissioner) return <div className={`${wrap} text-[12px] text-muted-foreground`}>The commissioner schedules the draft. Once it has a start time, you get a reminder one hour before it starts.</div>;
  return (
    <div className={wrap}>
      {!open ? <Btn variant={(compact ? "secondary" : "primary") as any} onClick={openSchedule}>Schedule the Draft</Btn> : <ScheduleForm leagueId={leagueId} kind={kind} defaultRounds={defaultRounds} rookieRounds={rookieRounds} minorsSpots={minorsSpots} roundsLocked={roundsLocked} compact={compact} openSeats={openSeats} openCount={openCount} state={state} seasonYear={seasonYear} settings={settings} startupLabel={startupLabel} start={start} leagueMode={leagueMode} largestRoster={largestRoster} onClose={() => setOpen(false)} fantraxDraft={fantraxDraft} firstDraft />}
    </div>
  );
}

/** The ask before a commissioner starts a draft by hand: the room's Start Now and the league page's say the same. */
export function startDraftQuestion(kind: string | null | undefined, openSeats: OpenSeatsMode | null | undefined, openCount?: number | null, byHand?: number | null, offline = false): string {
  const seats = openSeatsStartLine(kind, openSeats, openCount, byHand);
  // DSV4, DR7: once it is running, an open seat can still be claimed, and its picks are the new manager's from then on.
  const claim = openSeatsClaimLine(kind, Number(openCount ?? 0) + Number(byHand ?? 0));
  // An offline draft has no clock: its first pick opens, for the commissioner or that team's phone.
  return `Start the draft now?${seats ? ` ${seats}` : ""}${claim ? ` ${claim}` : ""} ${offline ? "The first pick opens at once, with no clock." : "The first pick goes on the clock at once."}`;
}

/** A scheduled draft as the Change Time and Start Now tools read it. */
export interface ScheduledDraft { id: string; scheduledAt: string | null; timezone: string | null; mode: string | null; /** "auction" for an auction, whose clocks are its own. */ format?: string | null; rounds?: number | null; pickClockSeconds?: number | null; pauseStartMinutes?: number | null; pauseEndMinutes?: number | null }

/**
 * Change Time and Start Now for one scheduled draft. Change Time
 * moves the same draft in place (RescheduleForm), so the order and queues stay; Start Now asks once, then opens the
 * room. An offline snake draft has both; an auction held in person has neither.
 */
export function ScheduledDraftTools({ leagueId, kind, draft, openSeats, openCount, roundsLocked = false, compact }: { leagueId: string; kind: string; draft: ScheduledDraft; openSeats?: OpenSeatsMode; /** Full-season leagues: teams with no manager (DRAFT-19). */ openCount?: number; roundsLocked?: boolean; compact?: boolean }) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [changing, setChanging] = useState(false);
  const [askStart, setAskStart] = useState(false);
  const [starting, setStarting] = useState(false);
  const Btn = compact ? BigButton : SmallButton;
  // A start that cuts keepers is held by the server until the commissioner confirms it with the numbers in front of him.
  const keeperCut = useKeeperCutHold((e) => toast({ title: "Draft not started", description: errMsg(e), variant: "destructive" }));
  // An auction held in person has no time or start (its results are entered in the room). An offline snake draft has
  // both.
  if (draft.mode === "offline" && draft.format === "auction") return null;
  const offline = draft.mode === "offline";
  const fun = !isSeasonKind(kind);
  const start = async () => {
    setStarting(true);
    try {
      await keeperCut.run(async (confirm) => {
        await apiRequest("POST", `/api/hosted/drafts/${draft.id}/start`, withKeeperConfirm({}, confirm));
        toast({ title: "Draft started" });
        invalidateLeague(qc, leagueId);
        navigate(`/leagues/draft/${draft.id}`);
      });
    } finally { setStarting(false); setAskStart(false); }
  };
  if (changing) {
    // DS5: a full-season snake draft's pick clock changes here too, in its own style's unit (an auction's clocks are its own).
    const seasonClock = !fun && draft.format !== "auction" && (draft.mode === "live" || draft.mode === "slow") && draft.pickClockSeconds != null ? { mode: draft.mode, seconds: draft.pickClockSeconds } as const : undefined;
    return (
      <RescheduleForm leagueId={leagueId} draftId={draft.id} scheduledAt={draft.scheduledAt} timezone={draft.timezone} mode={draft.mode} compact={compact} onClose={() => setChanging(false)}
        clock={fun} seasonClock={seasonClock} {...(fun ? { pickClockSeconds: draft.pickClockSeconds, pauseStartMinutes: draft.pauseStartMinutes, pauseEndMinutes: draft.pauseEndMinutes, rounds: draft.rounds, roundsLocked } : {})} />
    );
  }
  if (askStart) return <AskFirst question={startDraftQuestion(kind, openSeats, openCount, null, offline)} yes={starting ? "Starting" : "Yes, Start"} no="Not Yet" onYes={start} onNo={() => setAskStart(false)} busy={starting} Button={Btn} testId="start-draft-confirm" />;
  return (
    <div className={`flex gap-2 ${compact ? "flex-col" : "flex-wrap"}`}>
      <Btn variant="outline" onClick={() => setChanging(true)}>{draft.scheduledAt ? "Change Time" : "Set a Start Time"}</Btn>
      <Btn variant="outline" onClick={() => setAskStart(true)}>Start Now</Btn>
      {keeperCut.dialog}
    </div>
  );
}

/** A setting that is on or off, with its (i): the label's words tick the box, the (i) does not. `inBox` sits in a box
 *  that holds more under it; alone it draws its own. */
function CheckRow({ name, help, on, set, inBox, children }: { name: string; help: SettingsHelpKey; on: boolean; set: (on: boolean) => void; inBox?: boolean; children: React.ReactNode }) {
  const id = `${useId()}-${name}`;
  return (
    <label htmlFor={id} className={inBox ? "flex min-h-6 items-center justify-between" : "flex min-h-10 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-1"}>
      <span><span id={`${id}-words`}>{children}</span><InfoTip k={help} /></span>
      <input id={id} aria-labelledby={`${id}-words`} type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" />
    </label>
  );
}

export function ScheduleForm({ leagueId, kind, defaultRounds, rookieRounds, roundsLocked = false, compact, onClose, fantraxDraft, firstDraft = false, minorsSpots = 0, openSeats, openCount, state, seasonYear, settings, startupLabel = "Startup (full player pool)", start = FORM_START, leagueMode = null, largestRoster = null }: { /** The league's mode and the most players any team holds, for the server's checks shown before Schedule (scheduleFormProblems); null when the league read sent none. */ leagueMode?: string | null; largestRoster?: number | null; settings?: unknown; startupLabel?: string; /** The league's first draft here: Draft Start names the league's Draft key date when no time came with it. */ firstDraft?: boolean; /** How the form starts (scheduleFormStart): on Rookie for a dynasty league whose teams already hold players, with Randomize off where the order came from the league's old host. */ start?: ScheduleFormStart; leagueId: string; kind: string; defaultRounds?: number; /** The season's highest pick-row round (DS3): a rookie draft starts at it, else 5. */ rookieRounds?: number; roundsLocked?: boolean; compact?: boolean; onClose: () => void; fantraxDraft?: FantraxDraftLike | null; minorsSpots?: number; openSeats?: OpenSeatsMode; /** Full-season leagues: teams with no manager (DRAFT-19). */ openCount?: number; /** The league state and season: an offseason full-season league rolls over before next season's draft (DRAFT-2). */ state?: string; seasonYear?: number }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const dynasty = isSeasonKind(kind);
  // A Fantrax import's draft settings, when the league has not scheduled a draft yet (fantraxDraftPrefill.ts).
  // The league's board, keepers and rosters as the form reads them (shared/hosted/draftForm.ts): Rank Players By starts
  // on its board, the startup choice may be its yearly Keeper Draft, and the pool and rounds notes read the keepers.
  const [facts] = useState<ScheduleFormFacts>(() => (dynasty ? scheduleFormFacts(start.league, settings) : NO_FORM_FACTS));
  const draftDate = firstDraft ? (settings as { calendar?: { draftDate?: string | null } | null } | null | undefined)?.calendar?.draftDate ?? null : null;
  const [fx] = useState(() => scheduleFormFromFantrax(fantraxDraft, TIME_ZONES.map(([k]) => k), { draftDate, nowMs: clientNow() }));
  // The zone the form opens in: Fantrax's when it named one the form offers, else the browser's.
  const [tz0] = useState(() => { if (fx.tz) return fx.tz; const z = browserZone(); return TIME_ZONES.some(([k]) => k === z) ? z : ET_ZONE; });
  // Rank Players By: the board the draft is ranked by, which every automatic pick follows.
  const [board, setBoard] = useState<PoolBoard>(facts.board);
  const [mode, setMode] = useState<"live" | "slow" | "offline">(fx.mode ?? (dynasty ? "slow" : "live"));
  // Offline: held elsewhere, so no start, no clock and no reminders; the commissioner enters the results.
  const offline = dynasty && mode === "offline";
  // "startup_mlb": a startup draft that leaves out minors-eligible players, sent as type startup + mlbOnly.
  // A dynasty league whose teams already hold players opens on its rookie draft, exactly as picking Rookie sets the form.
  const rookieFirst = dynasty && start.type === "rookie";
  // The host's order is a full-season league's: the server keeps it for those alone.
  const orderStart = { orderFrom: dynasty ? start.orderFrom : null };
  const [type, setType] = useState<DraftChoice>(rookieFirst ? "rookie" : "startup");
  // DRAFT-2: an offseason full-season league rolls over before a startup, rookie or MLB-only draft; the server says the same.
  const rolloverFirst = state && seasonYear != null ? offseasonDraftProblem({ kind, state, seasonYear }, type === "startup_mlb" ? "startup" : type) : null;
  // DRAFT-19: what happens to the seats nobody has claimed when the draft starts.
  // Nobody autopicks in a draft held in person: the commissioner enters every team's players.
  const seatsLine = offline ? "" : openSeatsStartLine(kind, openSeats, openCount);
  const [reversal, setReversal] = useState<number | null>(fx.reversalRound ?? (fx.trr ? THIRD_ROUND : null));
  const [skip, setSkip] = useState(false);
  const [equal, setEqual] = useState(false);
  // Auto-Draft After Missed Picks ("standard", "never" or a count) and Pick at Once for Managers Not in the Room.
  const [autopilot, setAutopilot] = useState("standard");
  const [absent, setAbsent] = useState(false);
  const [order, setOrder] = useState<"snake" | "linear">(fx.order ?? "snake");
  // An auction league's settings (an import's, or its last startup auction's) start the form: scheduleFormStart.
  const [pickedFormat, setFormat] = useState<"snake" | "auction">(fx.format ?? (dynasty ? start.format : null) ?? "snake");
  // A contract league's drafts have one format each (auction for the startup and the Free-Agent Auction, snake for
  // prospects), so the form states it and never sends one the server refuses. An offline draft may be either: a snake
  // entered pick by pick, or an auction held in person, entered player by player with each winning bid.
  const fixedFormat = contractDraftFormat(settings, type === "startup_mlb" ? "startup" : type);
  const format = fixedFormat ?? pickedFormat;
  const savedAuction = dynasty ? start.auction : null;
  const leagueBudget = savedAuction?.budget ?? STANDARD_AUCTION_BUDGET;
  const [budget, setBudget] = useState(String(leagueBudget));
  const [minBid, setMinBid] = useState(String(savedAuction?.minBid ?? AUCTION_MIN_BID_MIN));
  // The auction clocks start from the form's first style: a slow auction opens on 8 hours and 1 hour, a live
  // one on 45 and 30 seconds. A style change resets them below.
  const [clk0] = useState(() => auctionClockText(mode === "live" ? "live" : "slow"));
  const [nomClock, setNomClock] = useState(clk0.nom);
  const [bidClock, setBidClock] = useState(clk0.bid);
  // The late-bid top-up: seconds for a live auction, minutes for a slow one.
  const [topUp, setTopUp] = useState(clk0.topUp);
  const [bidding, setBidding] = useState<AuctionBidding>(STANDARD_AUCTION_BIDDING);
  const [increment, setIncrement] = useState(String(savedAuction?.increment ?? 1));
  // DS12: Draft Start opens on the start Fantrax holds for the coming draft, in the form's zone; blank when none came over.
  const [when, setWhen] = useState(() => (fx.startsAt ? isoToZonedLocal(fx.startsAt, tz0) : ""));
  const [rounds, setRounds] = useState(rookieFirst ? String(rookieRounds ?? 5) : fx.rounds ?? String(defaultRounds ?? (dynasty ? 23 : 10)));
  const [clockMin, setClockMin] = useState(fx.clockMin ?? "2");
  const [clockHr, setClockHr] = useState(fx.clockHr ?? "8");
  const [overnight, setOvernight] = useState(fx.overnight ?? true);
  // Custom freeze windows: the daily pause, its time zone, and whole days off.
  const [pauseFrom, setPauseFrom] = useState(fx.pauseFrom ?? minutesToHhmm(DEFAULT_SLEEP.start));
  const [pauseTo, setPauseTo] = useState(fx.pauseTo ?? minutesToHhmm(DEFAULT_SLEEP.end));
  const [tz, setTz] = useState(tz0);
  const [daysOff, setDaysOff] = useState<number[]>([]);
  // Clock by round: early rounds get their own clock, later rounds the main clock.
  const [byRound, setByRound] = useState(false);
  const [earlyThrough, setEarlyThrough] = useState("2");
  const [earlyClock, setEarlyClock] = useState("12");
  const [randomize, setRandomize] = useState(() => randomizeStartsOn(rookieFirst ? "rookie" : "startup", orderStart));
  // The checkbox rows' ids (W028): each label is for its checkbox and the box is named by the words, so a click on
  // the words ticks it and the (i) inside only opens its tip.
  const uid = useId();
  const absentIds = { input: `${uid}-absent`, words: `${uid}-absent-words` };
  // Skip the Pick When the Clock Expires: the startup and rookie drafts of a full-season league, on a clock.
  const skipShown = dynasty && !offline && format === "snake" && (type === "startup" || type === "startup_mlb" || type === "rookie");
  // Equal Roster Size After the Draft: a full-season league's startup draft on a clock.
  const equalShown = skipShown && type !== "rookie";
  // Auto-Draft After Missed Picks: every full-season snake or linear draft on a clock. Picking at once for managers who
  // are not in the room is a live draft's, and never runs with skipped picks (a skipped pick waits for its manager).
  const autopilotShown = dynasty && !offline && format === "snake";
  const absentShown = autopilotShown && mode === "live";
  const skipOn = skipShown && skip;
  // F18: the order the league brought from its old host stands for a startup draft until Randomize is turned on.
  const fromHost = hostOrderLine(orderStart, { choice: type, format, randomize });
  // Playoff Draft and Long Ball: snake only, Pick Clock presets or custom, optional Clock Sleeps.
  const fun = !dynasty;
  const [clockPreset, setClockPreset] = useState("60");
  const [clockCustom, setClockCustom] = useState("5");
  const [clockUnit, setClockUnit] = useState<ClockUnit>("minutes");
  const [sleepOn, setSleepOn] = useState(false);
  // The Grand Prize draft warning: a startup draft that takes a league built for the Open out of it is held for a confirm.
  // A refusal from the server stays on the form under the buttons, until Schedule is pressed again.
  const [refusal, setRefusal] = useState<string | null>(null);
  const refused = (e: unknown) => { setRefusal(errMsg(e)); toast({ title: "Could not schedule", description: errMsg(e), variant: "destructive" }); };
  const hold = useGrandPrizeHold(refused);
  // A start on or before the keeper deadline is held by the server for a confirm (KeeperCutHold.tsx), inside the Grand
  // Prize hold: any other refusal goes back out to it.
  const keeperCut = useKeeperCutHold(refused);
  const busy = hold.busy || keeperCut.busy;
  const Btn = compact ? BigButton : SmallButton;
  // Rank Players By shows for a full-season league's draft on a clock; a MiLB draft has its own order.
  const boardShown = dynasty && !offline && type !== "reserve";
  const submit = () => { setRefusal(null); return hold.run((confirm) => keeperCut.run(async (confirmKeeperCut) => {
    const funSecs = clockSecondsOf(clockPreset, clockCustom, clockUnit);
    const stored = storedReversal(dynasty && format === "snake" && order === "snake" ? reversal : null);
    const body = fun ? {
      mode: funDraftMode(funSecs), type: "startup", rounds: Number(roundsLocked ? defaultRounds ?? rounds : rounds),
      pickClockSeconds: funSecs,
      pauseStartMinutes: sleepOn ? hhmmToMinutes(pauseFrom) : null,
      pauseEndMinutes: sleepOn ? hhmmToMinutes(pauseTo) : null,
      timezone: tz, thirdRoundReversal: false, randomizeOrder: randomize,
      scheduledAt: when ? zonedLocalToIso(when, tz) : null,
      format: "snake",
    } : offline ? {
      mode: "offline", ...draftTypeBody(type), rounds: Number(rounds), timezone: tz, format,
      thirdRoundReversal: stored.thirdRoundReversal, randomizeOrder: randomize,
      ...(format === "auction"
        // Held in person: the budget and the minimum bid are the auction's rules; no clock ever runs.
        ? { auction: { budget: Number(budget), minBid: Number(minBid) } }
        : { options: { order, reversalRound: stored.reversalRound } }),
      // An offline snake draft keeps a time; the commissioner still starts it.
      scheduledAt: format !== "auction" && when ? zonedLocalToIso(when, tz) : null,
    } : {
      mode, ...(dynasty ? draftTypeBody(type) : { type: "startup" }), rounds: Number(rounds),
      ...(boardShown ? { board } : {}),
      pickClockSeconds: (mode === "slow" ? slowClockSeconds(clockHr) : liveClockSeconds(clockMin)) ?? 0,
      pauseStartMinutes: mode === "slow" && overnight ? hhmmToMinutes(pauseFrom) : null,
      pauseEndMinutes: mode === "slow" && overnight ? hhmmToMinutes(pauseTo) : null,
      timezone: tz,
      thirdRoundReversal: stored.thirdRoundReversal, randomizeOrder: randomize,
      options: format === "snake" ? { order, reversalRound: stored.reversalRound, skipOnExpiry: skipOn ? true : undefined, equalRosters: equalShown && equal ? true : undefined, ...autopilotOptionsFor(parseAutopilotChoice(autopilot) ?? "standard"), pickForAbsent: absentShown && absent && !skipOn ? true : undefined, roundClocks: byRound ? [{ throughRound: Number(earlyThrough), seconds: mode === "slow" ? Number(earlyClock) * 3600 : Number(earlyClock) * 60 }] : undefined, pauseDays: mode === "slow" && daysOff.length ? daysOff : undefined } : undefined,
      scheduledAt: when ? zonedLocalToIso(when, tz) : null,
      format,
      auction: format === "auction" ? { budget: Number(budget), minBid: Number(minBid), nominationClockSeconds: mode === "slow" ? Number(nomClock) * 3600 : Number(nomClock), bidClockSeconds: mode === "slow" ? Number(bidClock) * 3600 : Number(bidClock), ...(mode === "live" || mode === "slow" ? { bidTopUpSeconds: mode === "slow" ? Math.round(Number(topUp) * 60) : Number(topUp) } : {}), bidding, increment: Number(increment) || 1 } : undefined,
    };
    const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/drafts`, withKeeperConfirm(confirm ? { ...body, confirmGrandPrize: true } : body, confirmKeeperCut));
    const { draft } = await res.json();
    trackDraftScheduled(String(leagueId), String(fun ? funDraftMode(clockSecondsOf(clockPreset, clockCustom, clockUnit)) : mode));
    toast(offline && format === "auction"
      ? { title: "In-person auction set up", description: "No clock runs and no one is notified. Enter each player's team and winning bid in the draft room." }
      : offline
      ? { title: "Offline draft set up", description: "No clock runs. Start it from the draft room when everyone is there." }
      : { title: "Draft scheduled", description: `${when ? "Everyone with a seat gets a reminder one hour before it starts." : "The room is open. Start it from the League tab when the league is ready."}${seatsLine ? ` ${seatsLine}` : ""}` });
    invalidateLeague(qc, leagueId);
    navigate(`/leagues/draft/${draft.id}`);
  }, { rethrow: true })); };
  // The server's own refusals for what the form holds (shared/hosted/draftForm.ts scheduleFormProblems), each under its
  // field; Schedule waits while one stands. A full-season league's form only: a fun league's clock has its own bounds.
  const problems = dynasty ? scheduleFormProblems({
    league: { kind, mode: leagueMode, seasonYear: seasonYear ?? null, settings, largestRoster },
    draft: { type: draftTypeBody(type).type, format, mode, rounds: Number(rounds), pickClockSeconds: mode === "slow" ? slowClockSeconds(clockHr) : mode === "live" ? liveClockSeconds(clockMin) : null, scheduledAt: when ? zonedLocalToIso(when, tz) : null },
    nowMs: clientNow(),
  }) : { rounds: null, start: null, clock: null };
  const blocked = !!(problems.rounds || problems.start || problems.clock);
  // DS7: how the rounds meet the roster's draftable spots, for a full-season league's startup snake draft.
  const roundsNote = dynasty && type === "startup" && format === "snake" && !roundsLocked ? roundsFitNote(Number(rounds), defaultRounds, facts.keepersTakingPicks) : null;
  // The league's Draft key date when no time came with it: the day is named and the time is the commissioner's to pick.
  const startHint = !when && fx.draftDay ? `The league's Draft key date is ${fmtIsoDay(fx.draftDay)}. Pick the day and time here, or leave the start blank to start the draft by hand.` : undefined;
  // One labelled field (W028): Field wires the label to its control, so the (i) never takes the label's click or name.
  const field = (label: string, node: React.ReactNode, help?: SettingsHelpKey, hint?: string, problem?: string | null) => problem
    ? <div><Field label={label} help={help} hint={hint}>{node}</Field><div className="mt-1 text-[12px] font-semibold text-destructive" role="alert" data-testid="text-schedule-problem">{problem}</div></div>
    : <Field label={label} help={help} hint={hint}>{node}</Field>;
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <div className="mb-2 font-display text-[22px] leading-none">{offline ? "Set up the draft" : "Schedule the draft"}</div>
      {filledFromFantrax(fx) && <div className="mb-2 text-[12px] text-muted-foreground">Filled in from your Fantrax draft settings. Change anything before you schedule.</div>}
      <div className="grid grid-cols-2 gap-2">
        {dynasty && field("Draft Type", <select value={type} onChange={(e) => { const v = e.target.value as DraftChoice; setType(v); setRandomize(randomizeStartsOn(v, orderStart)); if (v === "reserve" || type === "reserve") setBudget(String(v === "reserve" ? MILB_AUCTION_BUDGET : leagueBudget)); setRounds(v === "rookie" ? String(rookieRounds ?? 5) : v === "supplemental" ? "1" : v === "reserve" ? String(minorsSpots > 0 ? minorsSpots : 3) : String(defaultRounds ?? 23)); }} className={inputCls}><option value="startup">{facts.keeperDraft ? KEEPER_DRAFT_CHOICE_LABEL : startupLabel}</option>{minorsSpots > 0 && contractDraftFormat(settings, "startup") == null && <option value="startup_mlb">Startup, MLB Only (minors-eligible players go to the MiLB draft)</option>}<option value="rookie">Rookie (first-year players)</option><option value="supplemental">Supplemental (in season, unrostered players)</option><option value="reserve">{`${MILB_DRAFT} (minors-eligible players, minors spots first)`}</option></select>, "draftType", type === "rookie" ? ROOKIE_DRAFT_HINT : undefined)}
        {fun && field("Draft Format", <div className={`${inputCls} flex items-center bg-muted/40 font-normal text-foreground`}>Snake</div>)}
        {!fun && fixedFormat && field("Draft Format", <div className={`${inputCls} flex items-center bg-muted/40 font-normal text-foreground`}>{fixedFormat === "auction" ? "Auction" : "Snake"}</div>)}
        {!fun && !fixedFormat && field("Draft Format", <select value={format} onChange={(e) => setFormat(e.target.value as any)} className={inputCls}><option value="snake">Snake (take turns)</option><option value="auction">Auction (nominate and bid)</option></select>)}
        {!fun && format === "snake" && field("Draft Order", <select value={order} onChange={(e) => setOrder(e.target.value as "snake" | "linear")} className={inputCls}><option value="snake">Snake (order flips each round)</option><option value="linear">Linear (same order every round)</option></select>, "draftOrder")}
        {dynasty && format === "snake" && order === "snake" && field("Reversal Round", <select value={String(reversal ?? "")} onChange={(e) => setReversal(e.target.value ? Number(e.target.value) : null)} className={inputCls}><option value="">None</option>{reversalRoundChoices(Number(rounds)).map((n) => <option key={n} value={n}>Round {n}</option>)}</select>, "reversalRound")}
        {!fun && field("Draft Style", <select value={mode} onChange={(e) => { const v = e.target.value as "live" | "slow" | "offline"; setMode(v); if (v === "offline") { setByRound(false); return; } const clk = auctionClockText(v); setNomClock(clk.nom); setBidClock(clk.bid); setTopUp(clk.topUp); }} className={inputCls}><option value="live">Live (everyone at once)</option><option value="slow">Slow (hours per {format === "auction" ? "lot" : "pick"})</option>{dynasty && <option value="offline">{format === "auction" ? "In Person (enter the results)" : "Offline (held elsewhere)"}</option>}</select>, "draftStyle")}
        {field(format === "auction" ? "Roster Spots to Fill" : "Rounds", <input type="number" min={DRAFT_ROUNDS_MIN} max={DRAFT_ROUNDS_MAX} value={roundsLocked ? String(defaultRounds ?? rounds) : rounds} disabled={roundsLocked} title={roundsLocked ? "Set by How Teams Are Built in league settings" : undefined} onChange={(e) => setRounds(e.target.value)} className={`${inputCls} disabled:opacity-60`} />, undefined, roundsNote ?? undefined, problems.rounds)}
        {(!offline || format !== "auction") && field(`Draft Start (${timeZoneLabel(tz)})`, <input type="datetime-local" min={startMinLocal(tz)} value={when} onChange={(e) => setWhen(e.target.value)} className={inputCls} />, undefined, startHint, problems.start)}
        {(!offline || format !== "auction") && field("Time Zone", <select value={tz} onChange={(e) => setTz(e.target.value)} className={inputCls}>{TIME_ZONES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>)}
        {!fun && !offline && format === "snake" && !byRound && (mode === "live"
          ? field("Pick Clock (Minutes)", <input type="number" min={LIVE_CLOCK_STEP_MINUTES} max={LIVE_CLOCK_MAX_MINUTES} step={LIVE_CLOCK_STEP_MINUTES} value={clockMin} onChange={(e) => setClockMin(e.target.value)} className={inputCls} />, "pickClock", LIVE_CLOCK_HINT, problems.clock)
          : field("Pick Clock (Hours)", <input type="number" min={1} max={PICK_CLOCK_MAX_HOURS} value={clockHr} onChange={(e) => setClockHr(e.target.value)} className={inputCls} />, "pickClock", undefined, problems.clock))}
        {boardShown && field("Rank Players By", <select value={board} onChange={(e) => setBoard(e.target.value as PoolBoard)} className={inputCls} data-testid="select-draft-board">{DRAFT_BOARD_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>, undefined, DRAFT_BOARD_HINT)}
        {format === "auction" && <>
          {type === "reserve"
            ? field("MiLB Auction Budget", <input type="number" min={1} value={budget} onChange={(e) => setBudget(e.target.value)} className={inputCls} />, "milbAuctionBudget")
            : field("Auction Budget", <input type="number" min={1} value={budget} onChange={(e) => setBudget(e.target.value)} className={inputCls} />, "auctionBudget")}
          {type === "reserve"
            ? field("MiLB Auction Minimum Bid", <input type="number" min={AUCTION_MIN_BID_MIN} value={minBid} onChange={(e) => setMinBid(e.target.value)} className={inputCls} />, "milbAuctionMinBid")
            : field("Auction Minimum Bid", <input type="number" min={AUCTION_MIN_BID_MIN} value={minBid} onChange={(e) => setMinBid(e.target.value)} className={inputCls} />, "auctionMinBid")}
          {!offline && field("Bidding", <select value={bidding} onChange={(e) => setBidding(auctionBiddingOf(e.target.value))} className={inputCls}>{AUCTION_BIDDING_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>, "auctionBidding")}
          {!offline && field("Bid Increment", <input type="number" min={1} step={1} value={increment} onChange={(e) => setIncrement(e.target.value)} className={inputCls} />, "bidIncrement")}
          {!offline && field(mode === "live" ? "Nomination Clock (Seconds)" : "Nomination Clock (Hours)", <input type="number" min={mode === "live" ? AUCTION_CLOCK_MIN_SECONDS : 1} value={nomClock} onChange={(e) => setNomClock(e.target.value)} className={inputCls} />, "nominationClock")}
          {!offline && field(mode === "live" ? "Bid Clock (Seconds)" : "Bid Clock (Hours)", <input type="number" min={mode === "live" ? AUCTION_CLOCK_MIN_SECONDS : 1} value={bidClock} onChange={(e) => setBidClock(e.target.value)} className={inputCls} />, "bidClock")}
          {!offline && bidding !== "sealed" && field(mode === "live" ? "Bid Top-Up (Seconds)" : "Bid Top-Up (Minutes)", <input type="number" min={mode === "live" ? AUCTION_TOP_UP_MIN_SECONDS : 1} value={topUp} onChange={(e) => setTopUp(e.target.value)} className={inputCls} />, "bidTopUp")}
        </>}
      </div>
      {fun && <div className="mt-2"><FunClockFields preset={clockPreset} setPreset={setClockPreset} custom={clockCustom} setCustom={setClockCustom} unit={clockUnit} setUnit={setClockUnit}
        sleepOn={sleepOn} setSleepOn={setSleepOn} from={pauseFrom} setFrom={setPauseFrom} to={pauseTo} setTo={setPauseTo} tz={tz} setTz={setTz} showZone={false} /></div>}
      <div className="mt-2 flex flex-col gap-1.5 text-[13px]">
        {!fun && !offline && format === "snake" && <div className="rounded-md border border-border bg-background px-3 py-2">
          <CheckRow name="byround" help="clockByRound" on={byRound} set={setByRound} inBox>Clock by Round</CheckRow>
          {byRound && <div className="mt-2 grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1.5 text-[12px]">
            <span className="flex items-center gap-1.5">Rounds 1 to <input type="number" min={1} max={Math.max(1, Number(rounds) - 1)} value={earlyThrough} onChange={(e) => setEarlyThrough(e.target.value)} className="h-8 w-14 rounded-md border border-border bg-background px-2" /></span>
            <span className="flex items-center gap-1.5"><input type="number" min={1} max={mode === "slow" ? PICK_CLOCK_MAX_HOURS : LIVE_CLOCK_MAX_MINUTES} value={earlyClock} onChange={(e) => setEarlyClock(e.target.value)} className="h-8 w-16 rounded-md border border-border bg-background px-2" />{mode === "slow" ? "hours" : "minutes"}</span>
            <span>Round {Number(earlyThrough) + 1} on</span>
            <span className="flex items-center gap-1.5"><input type="number" min={mode === "slow" ? 1 : LIVE_CLOCK_STEP_MINUTES} step={mode === "slow" ? 1 : LIVE_CLOCK_STEP_MINUTES} max={mode === "slow" ? PICK_CLOCK_MAX_HOURS : LIVE_CLOCK_MAX_MINUTES} value={mode === "slow" ? clockHr : clockMin} onChange={(e) => (mode === "slow" ? setClockHr : setClockMin)(e.target.value)} className="h-8 w-16 rounded-md border border-border bg-background px-2" />{mode === "slow" ? "hours" : "minutes"}</span>
          </div>}
          {byRound && problems.clock && <div className="mt-1 text-[12px] font-semibold text-destructive" role="alert" data-testid="text-schedule-problem">{problems.clock}</div>}
        </div>}
        {skipShown && <CheckRow name="skip" help="skipOnExpiry" on={skip} set={setSkip}>Skip the Pick When the Clock Expires</CheckRow>}
        {autopilotShown && <div className="rounded-md border border-border bg-background px-3 py-2">
          <Field label={SETTINGS_HELP.autopilotMisses.label} help="autopilotMisses" hint={autopilotStandardLine({ slow: mode === "slow", skips: skipOn })}>
            <select value={autopilot} onChange={(e) => setAutopilot(e.target.value)} className={inputCls} data-testid="select-autopilot-misses">{autopilotChoices().map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
          </Field>
        </div>}
        {absentShown && <div className="rounded-md border border-border bg-background px-3 py-1">
          <label htmlFor={absentIds.input} className="flex min-h-10 items-center justify-between gap-3"><span><span id={absentIds.words}>{SETTINGS_HELP.pickForAbsent.label}</span><InfoTip k="pickForAbsent" /></span><input id={absentIds.input} aria-labelledby={absentIds.words} type="checkbox" checked={absent && !skipOn} disabled={skipOn} onChange={(e) => setAbsent(e.target.checked)} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))] disabled:cursor-not-allowed disabled:opacity-60" data-testid="checkbox-pick-for-absent" /></label>
          {skipOn && <div className="pb-1.5 text-[12px] text-muted-foreground">{DRAFT_SETTINGS_COPY.pickForAbsentWithSkip}</div>}
        </div>}
        {equalShown && <CheckRow name="equal" help="equalRosters" on={equal} set={setEqual}>Equal Roster Size After the Draft</CheckRow>}
        {!fun && mode === "slow" && <div className="rounded-md border border-border bg-background px-3 py-2">
          <CheckRow name="pause" help="pauseClock" on={overnight} set={setOvernight} inBox>Pause the Clock Each Day</CheckRow>
          {overnight && <div className={`mt-2 grid grid-cols-2 gap-2 ${FIELD_LABEL}`}>
            <label className="flex flex-col gap-1">Pause From<input type="time" value={pauseFrom} onChange={(e) => setPauseFrom(e.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-[13px] font-normal text-foreground" /></label>
            <label className="flex flex-col gap-1">Pause To<input type="time" value={pauseTo} onChange={(e) => setPauseTo(e.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-[13px] font-normal text-foreground" /></label>
          </div>}
          {format === "snake" && <Field as="div" label="Days Off" help="draftDaysOff" hint="The clock does not run on these days." className="mt-2">
            <div className="flex flex-wrap gap-1.5">{DAY_SHORT.map((label, i) => { const on = daysOff.includes(i); return <ToggleChip key={label} on={on} onClick={() => setDaysOff(on ? daysOff.filter((x) => x !== i) : [...daysOff, i].sort())}>{label}</ToggleChip>; })}</div>
          </Field>}
        </div>}
        <CheckRow name="random" help="randomizeOrder" on={randomize} set={setRandomize}>{format === "auction" ? "Randomize the Nomination Order" : "Randomize the Draft Order"}</CheckRow>
        {/* DS2: an offline draft never waits for every team to be claimed; its random order is drawn when it is set up. */}
        {fromHost && <div className="px-1 text-[11px] text-muted-foreground" data-testid="text-host-order">{fromHost}</div>}
        {offline && randomize && <div className="px-1 text-[11px] text-muted-foreground" data-testid="text-offline-random-now">The order is drawn when you set up the draft, so the board shows each team's slots before you enter any picks.</div>}
      </div>
      <div className="mt-2 text-[11px] text-muted-foreground">{kind === "long_ball" ? "Hitters only. The pool is the season board." : kind === "playoff_draft" ? "Pool is every player on the playoff field you set above." : dynasty ? (type === "rookie" ? "Pool is this year's first-year players. Worst team picks first (reverse standings) unless you randomize. Picks who qualify for the minors spot go to an open one, then a taxi or NA spot they fit, else the bench." : type === "supplemental" ? "Pool is every player not on a roster. Worst team picks first unless you randomize. Teams may pass, and the clock passes for them." : type === "reserve" ? "MiLB draft. Pool is every unrostered player who qualifies for the minors spot under your roster rules. Picks go to the minor-league spots while a team has room, then a taxi or NA spot they fit, else the bench." : type === "startup_mlb" ? "Pool is the dynasty board without the players who qualify for the minors spot. Draft those in a MiLB draft: schedule one after this." : startupPoolNote(facts, board, format)) : ""} {format === "auction" ? (offline ? "Each player's team and winning bid are entered as the auction goes." : bidding === "sealed" ? "Teams take turns nominating; everyone bids once in secret and the highest bid wins at its own price." : "Teams take turns nominating; everyone bids a max and pays one step over the runner-up.") + (type === "reserve" ? " The MiLB budget is its own: nothing spent in the MLB draft counts against it, and kept players are not charged to it." : " Kept players count against the budget.") : order === "linear" ? "Linear order." : "Snake order."}{seatsLine ? ` ${seatsLine}` : ""} {offline ? (format === "auction" ? "An offline draft is held somewhere else. No one is notified and no clock runs. Enter the results in the draft room, pick by pick or pasted." : "No clock runs. The draft starts when you press Start Now in the draft room.") : "Leave the start blank to open the room now and start it by hand."}</div>
      {dynasty && <DraftRoomWarning leagueId={leagueId} type={type} rounds={Number(rounds)} />}
      {rolloverFirst && <div className="mt-2 text-[12px] font-semibold text-destructive" data-testid="text-rollover-first">{rolloverFirst}</div>}
      {refusal && <div className="mt-2 text-[12px] font-semibold text-destructive" role="alert" data-testid="text-schedule-refused">Not scheduled: {refusal}</div>}
      <div className={`mt-3 flex gap-2 ${compact ? "flex-col" : "justify-end"}`}>
        <Btn variant="outline" onClick={onClose}>Cancel</Btn>
        <Btn onClick={() => { void submit(); }} disabled={busy || !rounds || !!rolloverFirst || blocked}>{offline ? "Set Up Draft" : "Schedule"}</Btn>
      </div>
      {hold.dialog}
      {keeperCut.dialog}
    </div>
  );
}

/**
 * Change time (Draft tab, Sep 27 2026): move a scheduled draft in place. The order, queues and pool stay;
 * members get the new time by chat line and email. Date and time read as wall time in the chosen zone.
 */
export function RescheduleForm({ leagueId, draftId, scheduledAt, timezone, pickClockSeconds, pauseStartMinutes, pauseEndMinutes, rounds: savedRounds, roundsLocked = false, mode, compact, onClose, clock = true, seasonClock }: { /** DS5: a full-season snake draft's pick clock, changed here in its style's own unit (minutes live, hours slow); left out for an auction. */ seasonClock?: { mode: "live" | "slow"; seconds: number }; leagueId: string; draftId: string; scheduledAt: string | null; timezone: string | null; pickClockSeconds?: number | null; pauseStartMinutes?: number | null; pauseEndMinutes?: number | null; /** Rounds change here while the draft has not started. */ rounds?: number | null; /** Playoff Draft with a setup tier: rounds come from How Teams Are Built. */ roundsLocked?: boolean; /** "offline": a time and no clock; the commissioner starts it. */ mode?: string | null; compact?: boolean; onClose: () => void; /** Playoff Draft and Long Ball change the pick clock here too; a dynasty, redraft or best ball draft moves its time only (its clocks, by round and per auction lot, change in the room). */ clock?: boolean }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tz, setTz] = useState(() => (timezone && TIME_ZONES.some(([k]) => k === timezone) ? timezone : ET_ZONE));
  const [when, setWhen] = useState(() => isoToZonedLocal(scheduledAt, timezone ?? ET_ZONE));
  // Pick Clock and Clock Sleeps change in place too, while the draft has not started.
  const [cc] = useState(() => clockControlOf(pickClockSeconds));
  const [clockPreset, setClockPreset] = useState(cc.preset);
  const [clockCustom, setClockCustom] = useState(cc.custom);
  const [clockUnit, setClockUnit] = useState<ClockUnit>(cc.unit);
  const [sleepOn, setSleepOn] = useState(pauseStartMinutes != null && pauseEndMinutes != null);
  const [from, setFrom] = useState(minutesToHhmm(pauseStartMinutes ?? DEFAULT_SLEEP.start));
  const [to, setTo] = useState(minutesToHhmm(pauseEndMinutes ?? DEFAULT_SLEEP.end));
  // The Grand Prize draft warning: a rounds change that takes a league built for the Open out of it is held for a confirm.
  const hold = useGrandPrizeHold((e) => toast({ title: "Not changed", description: errMsg(e), variant: "destructive" }));
  // A start moved to on or before the keeper deadline is held for a confirm (KeeperCutHold.tsx), inside the Grand Prize hold.
  const keeperCut = useKeeperCutHold((e) => toast({ title: "Not changed", description: errMsg(e), variant: "destructive" }));
  const busy = hold.busy || keeperCut.busy;
  // DS5: the season draft's clock as its box shows it, and the seconds the box now says (null while it is not a number).
  const [seasonClockText, setSeasonClockText] = useState(() => (seasonClock ? (seasonClock.mode === "slow" ? slowClockHoursText(seasonClock.seconds) : liveClockMinutesText(seasonClock.seconds)) : ""));
  const seasonClockSecs = seasonClock ? (seasonClock.mode === "slow" ? slowClockSeconds(seasonClockText) : liveClockSeconds(seasonClockText)) : null;
  const seasonClockChanged = !!seasonClock && seasonClockSecs != null && seasonClockSecs !== seasonClock.seconds;
  const [rounds, setRounds] = useState(savedRounds != null ? String(savedRounds) : "");
  const roundsChanged = !roundsLocked && rounds.trim() !== "" && savedRounds != null && Number(rounds) !== Number(savedRounds);
  const offline = mode === "offline";
  const Btn = compact ? BigButton : SmallButton;
  const put = (body: Record<string, unknown>, confirm: boolean) =>
    apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/draft/schedule`, confirm ? { ...body, confirmGrandPrize: true } : body);
  const save = async () => {
    const iso = zonedLocalToIso(when, tz);
    // A draft with no start time yet may still have its clock changed; anything else needs the time.
    if (!iso && !(seasonClockChanged && !scheduledAt)) { toast({ title: "Pick a date and time" }); return; }
    const timeMoved = !!iso && (!scheduledAt || Date.parse(iso) !== Date.parse(scheduledAt));
    if (!clock && !timeMoved && !roundsChanged && !seasonClockChanged) { onClose(); return; }
    const body = {
      ...(timeMoved ? { scheduledAt: iso } : {}), ...(roundsChanged ? { rounds: Number(rounds) } : {}), timezone: tz, draftId,
      ...(clock ? {
        pickClockSeconds: clockSecondsOf(clockPreset, clockCustom, clockUnit),
        pauseStartMinutes: sleepOn ? hhmmToMinutes(from) : null, pauseEndMinutes: sleepOn ? hhmmToMinutes(to) : null,
      } : {}),
      ...(seasonClockChanged ? { pickClockSeconds: seasonClockSecs } : {}),
    };
    await hold.run((confirm) => keeperCut.run(async (confirmKeeperCut) => {
      await put(withKeeperConfirm(body, confirmKeeperCut), confirm);
      toast({ title: "Draft settings saved", description: timeMoved && !offline ? "Everyone with a seat is told the new time. The order and queues stay as they are." : "The order and queues stay as they are." });
      invalidateLeague(qc, leagueId);
      onClose();
    }, { rethrow: true }));
  };
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <div className="grid grid-cols-2 gap-2">
        {<label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">New Start<input type="datetime-local" min={startMinLocal(tz)} value={when} onChange={(e) => setWhen(e.target.value)} className={inputCls} /></label>}
        {<label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">Time Zone<select value={tz} onChange={(e) => setTz(e.target.value)} className={inputCls}>{TIME_ZONES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>}
        {savedRounds != null && <label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">Rounds<input type="number" min={DRAFT_ROUNDS_MIN} max={DRAFT_ROUNDS_MAX} value={rounds} disabled={roundsLocked} title={roundsLocked ? "Set by How Teams Are Built in league settings" : undefined} onChange={(e) => setRounds(e.target.value)} className={`${inputCls} disabled:opacity-60`} /></label>}
        {!offline && seasonClock && (seasonClock.mode === "live"
          ? <label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">Pick Clock (Minutes)<input type="number" min={LIVE_CLOCK_STEP_MINUTES} max={LIVE_CLOCK_MAX_MINUTES} step={LIVE_CLOCK_STEP_MINUTES} value={seasonClockText} onChange={(e) => setSeasonClockText(e.target.value)} className={inputCls} data-testid="input-reschedule-clock" /><span className="font-normal">{LIVE_CLOCK_HINT}</span></label>
          : <label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">Pick Clock (Hours)<input type="number" min={1} max={PICK_CLOCK_MAX_HOURS} value={seasonClockText} onChange={(e) => setSeasonClockText(e.target.value)} className={inputCls} data-testid="input-reschedule-clock" /></label>)}
      </div>
      {!offline && clock && <div className="mt-2"><FunClockFields preset={clockPreset} setPreset={setClockPreset} custom={clockCustom} setCustom={setClockCustom} unit={clockUnit} setUnit={setClockUnit}
        sleepOn={sleepOn} setSleepOn={setSleepOn} from={from} setFrom={setFrom} to={to} setTo={setTo} tz={tz} setTz={setTz} showZone={false} /></div>}
      <div className="mt-2 text-[11px] text-muted-foreground">{offline ? "Offline draft: no pick clock. The draft starts when you press Start Now." : clock ? "Same draft, same order and queues. Snake order. The room opens an hour before the start. Rounds can change until the draft starts." : `Same draft, same order and queues. Everyone with a seat is told the new time.${seasonClock ? " A new pick clock is posted to league chat." : ""} Rounds change in the draft room under Draft Settings; the draft order is on the classic room's Board tab, in the Order panel.`}</div>
      <div className={`mt-3 flex gap-2 ${compact ? "flex-col" : "justify-end"}`}>
        <Btn variant="outline" onClick={onClose}>Cancel</Btn>
        <Btn onClick={() => { void save(); }} disabled={busy || (!when && !(seasonClockChanged && !scheduledAt)) || (roundsChanged && (Number(rounds) < DRAFT_ROUNDS_MIN || Number(rounds) > DRAFT_ROUNDS_MAX))}>Save Changes</Btn>
      </div>
      {hold.dialog}
      {keeperCut.dialog}
    </div>
  );
}
