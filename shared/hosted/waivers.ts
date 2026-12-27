/**
 * Waiver modes and schedules (dynasty build plan 2.2, Sep 2 2026). Pure
 * module shared by server and client.
 *
 * Modes a Fantrax commissioner recognizes:
 *   continual          first come, first served: adds go through at once
 *   faab               blind bids from a season budget; highest bid wins
 *   rolling            a priority list; each win drops the team to the bottom at once, inside a run too (WA4)
 *   reverse_standings  priority is the standings, worst team first
 *
 * Claims process on run days at a set Eastern time. A dropped player sits
 * on waivers for `postDropDays` before he is a free agent again, in every
 * mode, first come included. Stored at settings.waivers;
 * fun kinds default to continual, dynasty leagues to FAAB (the behavior they
 * already had).
 */

import { DAY_SHORT, ET_ZONE, etDate, etMidnightMs, etWallMs, etWeekday, fmtHhmm, fmtWhenEt, isoToZonedLocal } from "./etTime";
import { wholeNumberProblem } from "./wholeNumber";
import { fmtMoney } from "./money";
import { fieldAt, spreadOf } from "./jsonRead";
import { inClaimOrder } from "./claimGroups";
import { waiverBidsFromCapRoom } from "./keeperSalaryCap";

export const WAIVER_MODES = ["continual", "faab", "rolling", "reverse_standings"] as const;
export type WaiverMode = typeof WAIVER_MODES[number];

/** The waiver mode names in sentence case for selects, sentences and previews; the setup cards say the same words in Title Case. */
export const WAIVER_MODE_LABELS: Record<WaiverMode, string> = {
  continual: "First come, first served",
  faab: "FAAB",
  rolling: "Rolling priority",
  reverse_standings: "Reverse standings",
};

/** Players NOT on waivers in a claim mode: a claim at the run (the old behavior) or an add at once. */
export const FREE_AGENT_MODES = ["claim", "instant"] as const;
export type FreeAgentMode = typeof FREE_AGENT_MODES[number];
/** Players Not on Waivers choices as League Settings names them. */
export const FREE_AGENT_MODE_LABELS: Record<FreeAgentMode, string> = { claim: "Claim at the run", instant: "Add at once" };
/** When an instant add joins the roster: right away, or after midnight Eastern (the move runs at the day boundary). */
export const ADD_EFFECTIVE = ["same_day", "next_day"] as const;
export type AddEffective = typeof ADD_EFFECTIVE[number];
/** Instant Adds Take Effect choices as League Settings names them. */
export const ADD_EFFECTIVE_LABELS: Record<AddEffective, string> = { same_day: "Right away", next_day: "The next day" };
/** Claim-row note that marks a queued instant add (an add taking effect the next day). */
export const INSTANT_NOTE = "instant";
/** Claim-row note that marks a queued DROP with no add. */
export const DROP_NOTE = "instant-drop";
/**
 * Claim-row note that marks a claim a run already decided while the week was locked (runsInLockedWeek): the team won him
 * and paid, and he joins its roster when the next week opens. The row stays pending until then.
 */
export const WON_NOTE = "won-joins";
/** A move already settled that waits only for its day (a queued add or drop, or a won claim), not a claim a waiver run decides. */
export const isQueuedNote = (note: string | null | undefined): boolean => note === INSTANT_NOTE || note === DROP_NOTE || note === WON_NOTE;
/**
 * The refusal for a second claim or queued move on a player the team already has one pending for (the database holds
 * one per team and player, hosted_waivers_unique_pending_idx). Every surface says it, the website's routes and the app.
 */
export const PENDING_MOVE_EXISTS = "You already have a pending move for that player. Change or cancel it in your claims.";
/** The refusal when anyone edits a won claim, or its own manager cancels it. */
export const WON_CLAIM_LOCKED = "You already won this claim. He joins your roster when the new week opens.";
/** Why another team can't take a player a run awarded this week. */
export const wonHoldMessage = (name: string | null | undefined): string => `${name || "That player"} was won on waivers and joins his new team when the new week opens.`;
/** What a queued next-day move does, for its chat line and the line when it is cancelled: "added A for B", "dropped B". */
export function queuedMoveWords(addName: string | null, dropName: string | null): string {
  return addName ? `added ${addName}${dropName ? ` for ${dropName}` : ""}` : `dropped ${dropName ?? "a player"}`;
}
/** The league chat line when a manager cancels a queued move (WAIV-11), so the earlier line does not stand alone. */
export const queuedMoveCancelLine = (team: string, words: string): string => `${team} cancelled its queued move (${words}), so it will not take effect.`;
/**
 * The system that decides claims on free agents: the waiver mode's own ("same", what every league had),
 * or its own processed system, so a league can bid on free agents and run a priority order for players on waivers, or
 * the reverse. Read it through freeAgentSystemOf, which also knows a league that adds free agents at once.
 */
export const FREE_AGENT_SYSTEMS = ["same", "faab", "rolling", "reverse_standings"] as const;
export type FreeAgentSystem = typeof FREE_AGENT_SYSTEMS[number];
export const FREE_AGENT_SYSTEM_LABELS: Record<FreeAgentSystem, string> = { same: "Same as waiver mode", faab: "FAAB", rolling: "Rolling priority", reverse_standings: "Reverse standings" };
/** Open pickups end at the league's next lineup lock, or on a set weekday and Eastern time. */
export const OPEN_UNTIL = ["lineup_lock", "weekday"] as const;
export type OpenUntil = typeof OPEN_UNTIL[number];
export const OPEN_UNTIL_LABELS: Record<OpenUntil, string> = { lineup_lock: "The next lineup lock", weekday: "A set day and time" };
/** When open pickups end on a set day unless the league picks another time: noon Eastern. */
export const DEFAULT_OPEN_UNTIL_TIME = "12:00";
/**
 * Claim-row note that marks a claim on a free agent in a league whose free agents and waived players run on two
 * systems, so the run knows which system decides it. A league on one system writes no marker: its rows are as before.
 */
export const FREE_AGENT_NOTE = "free-agent";
/** Claim-row status for a claim its manager took back before the run (claims management, Oct 10 2026). */
export const CLAIM_CANCELLED = "cancelled";
/** Who sees another team's pending claims beyond the team itself. */
export const PENDING_CLAIM_VIEWERS = ["own", "commissioner", "all"] as const;
export type PendingClaimViewer = typeof PENDING_CLAIM_VIEWERS[number];
export const PENDING_CLAIM_VIEWER_LABELS: Record<PendingClaimViewer, string> = { own: "Own Team", commissioner: "Commissioner", all: "All Managers" };

/** Block Claims on Injured Players: off, every injured player, or only those on the MLB injured list. */
export const INJURED_CLAIM_BLOCKS = ["off", "any", "mlb_il"] as const;
export type InjuredClaimBlock = typeof INJURED_CLAIM_BLOCKS[number];
export const INJURED_CLAIM_BLOCK_LABELS: Record<InjuredClaimBlock, string> = { off: "Off", any: "Any Injured Player", mlb_il: "MLB Injured List Only" };

/**
 * Block Claims on Minor Leaguers: off, a player in the minor leagues right now, or anyone who fits this league's Minors spot by its own
 * minors rules, a called-up rookie included. The setting was on or off before; a stored `true` reads as "minors".
 */
export const MINORS_CLAIM_BLOCKS = ["off", "minors", "eligible"] as const;
export type MinorsClaimBlock = typeof MINORS_CLAIM_BLOCKS[number];
export const MINORS_CLAIM_BLOCK_LABELS: Record<MinorsClaimBlock, string> = { off: "Off", minors: "Players in the Minors", eligible: "Minors-Eligible Players" };
/** A stored Block Claims on Minor Leaguers: one of the choices, or the old on and off (`true` is "minors"). Anything else is off. */
export function minorsClaimBlockOf(v: unknown): MinorsClaimBlock {
  if (v === true) return "minors";
  return (MINORS_CLAIM_BLOCKS as readonly unknown[]).includes(v) ? (v as MinorsClaimBlock) : "off";
}

/**
 * What a winning FAAB bid pays: its own bid (the standard), or $1 more than the next-highest bid on the player, never
 * more than its own bid. waiverPrice owns the arithmetic.
 */
export const WAIVER_WINNER_PAYS = ["bid", "next_bid"] as const;
export type WaiverWinnerPays = typeof WAIVER_WINNER_PAYS[number];
export const WAIVER_WINNER_PAYS_LABELS: Record<WaiverWinnerPays, string> = { bid: "What He Bid", next_bid: "$1 More Than the Next Bid" };

/**
 * What the winning claim pays: its bid, or (next_bid) $1 more than `runnerUp`, the next-highest bid on the player from
 * another team, never more than its own bid and never under the league's minimum bid. A lone bid pays $1 or the minimum;
 * a tie pays its own bid.
 */
export function waiverPrice(bid: number, runnerUp: number | null, minBid: number, winnerPays: WaiverWinnerPays): number {
  if (winnerPays !== "next_bid") return bid;
  return Math.min(bid, Math.max(minBid, (runnerUp ?? 0) + 1));
}

/** The price rule in one sentence, for the rules book and the settings help. `capRoom`: bids come from cap room, so the price is his salary. */
export function winnerPaysText(winnerPays: WaiverWinnerPays, capRoom: boolean): string {
  const what = capRoom ? "his salary" : "what comes off its FAAB";
  return winnerPays === "next_bid"
    ? `The highest bid wins and pays $1 more than the next-highest bid on the player, never more than its own bid. A lone bid pays $1 (or the minimum bid), and a tie pays its own bid. The price is ${what}.`
    : `The highest bid wins and pays what it bid. That is ${what}.`;
}

/**
 * Bid Tie-Breaker: who wins two equal bids on one player. `budget_left` is the rule
 * every league had (more FAAB left, or more cap room, then the waiver priority). The others are Fantrax's choices: the
 * league's rolling priority list, the standings (the team lower wins), a random draw for each run, the first bid in.
 */
export const BID_TIE_BREAKS = ["budget_left", "priority", "standings", "random", "first_bid"] as const;
export type BidTieBreak = typeof BID_TIE_BREAKS[number];
export const BID_TIE_BREAK_LABELS: Record<BidTieBreak, string> = { budget_left: "Most FAAB Left", priority: "Rolling Priority", standings: "Lower in the Standings", random: "Random Draw", first_bid: "First Bid In" };

/**
 * Inside a manager's claim group (claimGroups.ts), a FAAB run decides the claims by bid, highest first (`bid`, what
 * every league had), or in the order the manager ranked them: a $20 first choice is decided before a $30 backup in the same group, so the backup runs only if it is still wanted.
 */
export const GROUP_ORDERS = ["bid", "rank"] as const;
export type GroupOrder = typeof GROUP_ORDERS[number];
export const GROUP_ORDER_LABELS: Record<GroupOrder, string> = { bid: "Highest Bid First", rank: "My Order" };

/** What Claim Groups Decide By does, in one sentence, for the rules book and the settings. */
export function groupOrderText(order: GroupOrder): string {
  return order === "rank"
    ? "Inside a claim group, claims are decided in the order the manager ranked them, whatever their bids, so a backup runs only while the group still has room. A bid that waits on its group still counts against other teams' bids on the same player."
    : "Inside a claim group, claims are decided like every other claim, highest bid first.";
}

/** League options on who sees claims and what a claim may do. Every one is off by default. */
export interface ClaimOptions {
  /** Who sees other teams' pending claims. Own Team by default: a claim is its team's alone until the run. */
  pendingVisibleTo: PendingClaimViewer;
  /** FAAB: every manager sees the highest pending bid on a player and the team behind it (Show Pending High Bids). */
  showHighBids: boolean;
  /** FAAB: what a winning bid pays, its own bid or $1 over the next bid (Winning Bid Pays). */
  winnerPays: WaiverWinnerPays;
  /** FAAB: who wins equal bids on one player (Bid Tie-Breaker). */
  bidTieBreak: BidTieBreak;
  /** FAAB: a claim group's claims go by bid or by the manager's ranking (Claim Groups Decide By). */
  groupOrder: GroupOrder;
  /** Refuses an add or a claim on an injured player. */
  blockInjured: InjuredClaimBlock;
  /** Refuses an add or a claim on a player in the minor leagues right now, or on anyone who fits the league's Minors spot. */
  blockMinors: MinorsClaimBlock;
  /** Every add or claim must name a drop, even with an open spot (Force a Drop with Each Claim). */
  requireDrop: boolean;
  /** A drop must come with an add or a claim (Force a Claim for Each Drop). */
  requireAdd: boolean;
  /** A player added or claimed and dropped by the same team inside one scoring period skips the post-drop hold. */
  preventChurn: boolean;
}
export const CLAIM_OPTIONS_OFF: ClaimOptions = { pendingVisibleTo: "own", showHighBids: false, winnerPays: "bid", bidTieBreak: "budget_left", groupOrder: "bid", blockInjured: "off", blockMinors: "off", requireDrop: false, requireAdd: false, preventChurn: false };
/** The options turned on in a section: the ones that differ from off, so a league that leaves them alone stores none. */
export function claimOptionsOn(w: Partial<ClaimOptions> | null | undefined): Partial<ClaimOptions> {
  // Block Claims on Minor Leaguers may still hold its old on or off: an old on rides as it is (it still reads as
  // Players in the Minors), and an old off is off.
  const isOn = (k: string, v: unknown) => (k === "blockMinors" ? minorsClaimBlockOf(v) !== "off" : v !== fieldAt(CLAIM_OPTIONS_OFF, k));
  const on = Object.keys(CLAIM_OPTIONS_OFF).filter((k) => { const v = fieldAt(w, k); return v != null && isOn(k, v); });
  return Object.fromEntries(on.map((k) => [k, fieldAt(w, k)]));
}

export interface WaiverSettings extends ClaimOptions {
  mode: WaiverMode;
  /** In a claim mode, players nobody dropped: "claim" waits for the run, "instant" adds at once. Ignored in continual. */
  freeAgents: FreeAgentMode;
  /** When an instant add takes effect. */
  addEffective: AddEffective;
  /** Days of the week claims run, 0 = Sunday. Empty = every day. */
  runDays: number[];
  /** Eastern clock time the run happens, HH:MM. */
  runTime: string;
  /** Days a dropped player stays on waivers before he is a free agent. */
  postDropDays: number;
  /** FAAB: smallest bid allowed (0 lets a $0 claim through). */
  minBid: number;
  /** ISO time of the last scheduled run this league processed. */
  lastRunAt?: string | null;
  /** The system for claims on free agents, where they wait for the run: "same" is the waiver mode. Read freeAgentSystemOf. */
  freeAgentSystem: FreeAgentSystem;
  /** Open pickups after the run: free agents turn first come, first served after one run each week. Read openPickupsOn. */
  openPickups: boolean;
  /** The run day (0 = Sunday) whose run opens pickups; always one of the run days. */
  openAfterRunDay: number;
  /** When free agents go back to claims: the next lineup lock, or `openUntilDay` at `openUntilTime` Eastern. */
  openUntil: OpenUntil;
  openUntilDay: number;
  openUntilTime: string;
}

/**
 * How a FAAB run picks between claims on one player (server/hosted/transactionEngine.ts): the highest bid, then the
 * league's Bid Tie-Breaker. In order, first to last. `capRoom`: bids come from cap room (a contract league).
 */
export function bidTieOrder(tie: BidTieBreak, capRoom: boolean): string[] {
  if (tie === "budget_left") return ["Highest bid", capRoom ? "Most cap room" : "Most FAAB left", "Best waiver priority"];
  return ["Highest bid", { priority: "Best rolling priority", standings: "Lower in the standings", random: "Random draw", first_bid: "Earliest claim" }[tie]];
}

/** The tie rule in a few words, for a rules row. */
export function bidTieShort(tie: BidTieBreak, capRoom: boolean): string {
  if (tie === "budget_left") return capRoom ? "More cap room, then priority" : "More FAAB left, then priority";
  return { priority: "Rolling priority", standings: "Lower in the standings", random: "Random draw", first_bid: "Earliest claim" }[tie];
}

/** The tie rule in full, for the rules book and the settings help. */
export function bidTieText(tie: BidTieBreak, capRoom: boolean): string {
  const bottom = "A team that wins a player drops to the bottom of that priority for the rest of the run.";
  switch (tie) {
    case "budget_left": return `The highest bid wins. A tie on the same bid goes to the team with more ${capRoom ? "cap room" : "FAAB left"}, then to the better waiver priority. ${bottom}`;
    case "priority": return "The highest bid wins. A tie on the same bid goes to the team higher on the league's rolling priority list, and a team that wins a player drops to the bottom of that list, inside a run too.";
    case "standings": return "The highest bid wins. A tie on the same bid goes to the team lower in the standings, as they stand when the claims run.";
    case "random": return "The highest bid wins. A tie on the same bid is settled by a random draw, made fresh for each run.";
    case "first_bid": return "The highest bid wins. A tie on the same bid goes to the claim made first.";
  }
}

export const FAAB_TIE_TEXT = bidTieText("budget_left", false);

/**
 * WA4: what rolling priority does, in the rules book and the help. Each win drops the team to the
 * bottom at once, so a second claim of its in the same run is decided on the new order (transactionEngine.processWaivers).
 */
export const ROLLING_RULE_TEXT = "Each claim a team wins drops it to the bottom of the list at once, even when it has more claims in the same run.";

/**
 * A contract league's blind bids: the same run, with cap room where a FAAB league has its
 * budget. The rules book prints these in place of the budget and the FAAB tie rule.
 */
export const CAP_ROOM_BIDS_SHORT = "Blind bids, limited by cap room";
export const CAP_ROOM_BIDS_TEXT = "A claim is a blind bid limited by the team's cap room, and the winning bid is his salary. There is no separate waiver budget.";
export const CAP_ROOM_TIE_SHORT = bidTieShort("budget_left", true);

/** The lowest FAAB bid in a few words, for a phone row. */
export const faabBidShort = (minBid: number): string => (minBid > 0 ? `${fmtMoney(minBid)} minimum, no $0 bids` : "$0 bids allowed");

/** The lowest FAAB bid, as one sentence (bidProblem refuses any bid under it). */
export function faabBidRuleText(minBid: number): string {
  return minBid > 0 ? `Bids start at ${fmtMoney(minBid)}, so a $0 bid is not allowed.` : "Bids start at $0, so a $0 bid is allowed.";
}

/** When claims run unless the league picks another time: 3:00 AM Eastern. */
export const DEFAULT_RUN_TIME = "03:00";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** When claims run, as one sentence: "Claims run every day at 3:00 AM Eastern." or "Claims run on Sun at 3:00 AM Eastern." */
export function runScheduleLine(ws: Pick<WaiverSettings, "runDays" | "runTime">): string {
  return `Claims run ${ws.runDays.length === 0 ? "every day" : `on ${ws.runDays.map((x) => DAY_SHORT[x]).join(", ")}`} at ${fmtHhmm(ws.runTime || DEFAULT_RUN_TIME)} Eastern.`;
}

/** The free agent system and open pickups as every league had them before they were settings: one mode for both, no open window. */
export const FREE_AGENT_PLAY_OFF: Pick<WaiverSettings, "freeAgentSystem" | "openPickups" | "openAfterRunDay" | "openUntil" | "openUntilDay" | "openUntilTime"> =
  { freeAgentSystem: "same", openPickups: false, openAfterRunDay: 0, openUntil: "lineup_lock", openUntilDay: 1, openUntilTime: DEFAULT_OPEN_UNTIL_TIME };

export function defaultWaiverSettings(kind: string | null | undefined): WaiverSettings {
  const fun = kind === "playoff_draft" || kind === "long_ball" || kind === "one_and_done" || kind === "october_box";
  return { mode: fun ? "continual" : "faab", freeAgents: "claim", addEffective: "same_day", runDays: [], runTime: DEFAULT_RUN_TIME, postDropDays: fun ? 0 : 2, minBid: 0, lastRunAt: null, ...CLAIM_OPTIONS_OFF, ...FREE_AGENT_PLAY_OFF };
}

const weekday = (v: unknown): number | null => (v != null && v !== "" && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 6 ? Number(v) : null);

/** `v` when it is one of `list`, else `fallback`. */
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : fallback);

export function resolveWaiverSettings(settings: unknown, kind: string | null | undefined): WaiverSettings {
  const d = defaultWaiverSettings(kind);
  const w = spreadOf(fieldAt(settings, "waivers"));
  const runDays: number[] = Array.isArray(w.runDays) ? (w.runDays as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : d.runDays;
  // Pickups open after a run, so the day follows the run days: a day the league no longer runs on moves to its first run day.
  const openDay = weekday(w.openAfterRunDay);
  return {
    mode: oneOf(WAIVER_MODES, w.mode, d.mode),
    freeAgents: oneOf(FREE_AGENT_MODES, w.freeAgents, d.freeAgents),
    addEffective: oneOf(ADD_EFFECTIVE, w.addEffective, d.addEffective),
    runDays,
    runTime: typeof w.runTime === "string" && TIME.test(w.runTime) ? w.runTime : d.runTime,
    postDropDays: Number.isFinite(Number(w.postDropDays)) ? Math.max(0, Math.min(POST_DROP_DAYS_MAX, Number(w.postDropDays))) : d.postDropDays,
    minBid: Number.isFinite(Number(w.minBid)) ? Math.max(0, Number(w.minBid)) : d.minBid,
    lastRunAt: typeof w.lastRunAt === "string" ? w.lastRunAt : null,
    pendingVisibleTo: oneOf(PENDING_CLAIM_VIEWERS, w.pendingVisibleTo, d.pendingVisibleTo),
    showHighBids: w.showHighBids === true,
    winnerPays: oneOf(WAIVER_WINNER_PAYS, w.winnerPays, d.winnerPays),
    bidTieBreak: oneOf(BID_TIE_BREAKS, w.bidTieBreak, d.bidTieBreak),
    groupOrder: oneOf(GROUP_ORDERS, w.groupOrder, d.groupOrder),
    blockInjured: oneOf(INJURED_CLAIM_BLOCKS, w.blockInjured, d.blockInjured),
    blockMinors: minorsClaimBlockOf(w.blockMinors),
    requireDrop: w.requireDrop === true,
    requireAdd: w.requireAdd === true,
    preventChurn: w.preventChurn === true,
    freeAgentSystem: oneOf(FREE_AGENT_SYSTEMS, w.freeAgentSystem, d.freeAgentSystem),
    openPickups: w.openPickups === true,
    openAfterRunDay: openDay != null && (runDays.length === 0 || runDays.includes(openDay)) ? openDay : runDays.length ? Math.min(...runDays) : d.openAfterRunDay,
    openUntil: oneOf(OPEN_UNTIL, w.openUntil, d.openUntil),
    openUntilDay: weekday(w.openUntilDay) ?? d.openUntilDay,
    openUntilTime: typeof w.openUntilTime === "string" && TIME.test(w.openUntilTime) ? w.openUntilTime : d.openUntilTime,
  };
}

/** Most days a dropped player waits before he is a free agent. */
export const POST_DROP_DAYS_MAX = 14;
/** The largest season FAAB budget a league may set. */
export const FAAB_BUDGET_MAX = 10_000;
/** The season FAAB budget a league runs on when it stores none. */
export const FAAB_BUDGET_DEFAULT = 100;
/** A league's season FAAB budget: the stored one, else the standard. */
export function faabBudgetOf(settings: unknown): number {
  return Number((settings as { faab?: { budget?: unknown } | null } | null | undefined)?.faab?.budget ?? FAAB_BUDGET_DEFAULT);
}

/** What a team has used of its season budget: the budget less what is left, so FAAB it traded away or was docked counts. */
export const faabUsed = (budget: number, left: number): number => Math.max(0, budget - left);

export function validateWaiverSettings(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "waivers must be an object";
  const w = v as Record<string, unknown>;
  if (w.mode != null && !(WAIVER_MODES as readonly unknown[]).includes(w.mode)) return "Waiver Mode must be FAAB, rolling priority, reverse standings or first come, first served.";
  if (w.freeAgents != null && !(FREE_AGENT_MODES as readonly unknown[]).includes(w.freeAgents)) return "Players Not on Waivers must be claim at the run or add at once.";
  if (w.addEffective != null && !(ADD_EFFECTIVE as readonly unknown[]).includes(w.addEffective)) return "Instant Adds Take Effect must be right away or the next day.";
  if (w.runDays != null && (!Array.isArray(w.runDays) || (w.runDays as unknown[]).some((n) => !Number.isInteger(n) || (n as number) < 0 || (n as number) > 6))) return "Run Days must be days of the week.";
  if (w.runTime != null && !TIME.test(String(w.runTime))) return "Run Time must be a time of day, such as 03:00.";
  if (w.pendingVisibleTo != null && !(PENDING_CLAIM_VIEWERS as readonly unknown[]).includes(w.pendingVisibleTo)) return "Pending Claims Visible To must be Own Team, Commissioner or All Managers.";
  if (w.showHighBids != null && typeof w.showHighBids !== "boolean") return "Show Pending High Bids must be on or off.";
  if (w.winnerPays != null && !(WAIVER_WINNER_PAYS as readonly unknown[]).includes(w.winnerPays)) return "Winning Bid Pays must be what he bid or $1 more than the next bid.";
  if (w.bidTieBreak != null && !(BID_TIE_BREAKS as readonly unknown[]).includes(w.bidTieBreak)) return "Bid Tie-Breaker must be most FAAB left, rolling priority, lower in the standings, a random draw or the first bid in.";
  if (w.groupOrder != null && !(GROUP_ORDERS as readonly unknown[]).includes(w.groupOrder)) return "Claim Groups Decide By must be the highest bid first or the manager's order.";
  if (w.blockInjured != null && !(INJURED_CLAIM_BLOCKS as readonly unknown[]).includes(w.blockInjured)) return "Block Claims on Injured Players must be off, any injured player or the MLB injured list only.";
  if (w.blockMinors != null && typeof w.blockMinors !== "boolean" && !(MINORS_CLAIM_BLOCKS as readonly unknown[]).includes(w.blockMinors)) return "Block Claims on Minor Leaguers must be off, players in the minors or minors-eligible players.";
  if (w.requireDrop != null && typeof w.requireDrop !== "boolean") return "Force a Drop with Each Claim must be on or off.";
  if (w.requireAdd != null && typeof w.requireAdd !== "boolean") return "Force a Claim for Each Drop must be on or off.";
  if (w.preventChurn != null && typeof w.preventChurn !== "boolean") return "Prevent Waiver Churning must be on or off.";
  if (w.freeAgentSystem != null && !(FREE_AGENT_SYSTEMS as readonly unknown[]).includes(w.freeAgentSystem)) return "Free Agent System must be same as waiver mode, FAAB, rolling priority or reverse standings.";
  if (w.openPickups != null && typeof w.openPickups !== "boolean") return "Open Pickups After the Run must be on or off.";
  if (w.openAfterRunDay != null && weekday(w.openAfterRunDay) == null) return "Open Pickups Start After must be a day of the week.";
  if (w.openUntil != null && !(OPEN_UNTIL as readonly unknown[]).includes(w.openUntil)) return "Open Pickups End must be the next lineup lock or a set day and time.";
  if (w.openUntilDay != null && weekday(w.openUntilDay) == null) return "Open Pickups End Day must be a day of the week.";
  if (w.openUntilTime != null && !TIME.test(String(w.openUntilTime))) return "Open Pickups End Time must be a time of day, such as 12:00.";
  return wholeNumberProblem("Post-Drop Waiver Days", w.postDropDays, 0, POST_DROP_DAYS_MAX)
    ?? wholeNumberProblem("FAAB Minimum Bid", w.minBid, 0, FAAB_BUDGET_MAX, "dollars");
}

/** Waivers hold claims (anything but first come, first served). */
export function usesClaims(ws: WaiverSettings): boolean {
  return ws.mode !== "continual";
}

/**
 * What a viewer may read of other teams' pending claims (Pending Claims Visible To). A bid is money, so a manager who
 * sees another team's claim never sees its bid: that stays with the team and the commissioner, and Show Pending High
 * Bids is the one way a bid reaches the league. Someone with no team and no commissioner seat sees nothing.
 */
export type OthersClaims = "hidden" | "without_bids" | "full";
export function othersClaimsView(ws: Pick<WaiverSettings, "pendingVisibleTo">, viewer: { isCommissioner: boolean; franchiseIds: readonly string[] }): OthersClaims {
  if (ws.pendingVisibleTo === "own") return "hidden";
  if (viewer.isCommissioner) return "full";
  return ws.pendingVisibleTo === "all" && viewer.franchiseIds.length > 0 ? "without_bids" : "hidden";
}

/**
 * League chat reaches every manager, so a pending claim or a queued move is said there only when any manager may read
 * it (othersClaimsView). Commissioner-only claims stay out too, since the whole league reads the line.
 */
export const pendingMovesInChat = (ws: Pick<WaiverSettings, "pendingVisibleTo">): boolean => othersClaimsView(ws, { isCommissioner: false, franchiseIds: ["any team"] }) !== "hidden";

/**
 * The claims the Waivers list serves a viewer. The commissioner reads every claim there in every league, since they
 * process, edit and cancel them. A manager reads their acting team's claims, decided or not, plus other teams' pending
 * claims when `others` allows it, with the bid blanked. Other teams' decided claims stay out, as before.
 */
export function claimsForViewer<T extends { franchiseId: string; status: string; bid?: unknown }>(claims: readonly T[], viewer: { isCommissioner: boolean; mine: string | null; owned: readonly string[] }, others: OthersClaims): T[] {
  if (viewer.isCommissioner) return [...claims];
  return claims
    .filter((c) => c.franchiseId === viewer.mine || (others !== "hidden" && c.status === "pending"))
    .map((c) => (c.franchiseId === viewer.mine || viewer.owned.includes(c.franchiseId) ? c : { ...c, bid: null }));
}

/**
 * Keep a manager to their own plans in a Waivers answer: claim order, claim groups and alternate drops stay each
 * manager's own however far the league opens the claims themselves (redactSettings keeps the same rule). `ownClaimIds`
 * are the claims this viewer may plan with; a commissioner reads every plan.
 */
export function ownClaimPlans<T extends { claimOrder: Record<string, string[]>; claimGroups: Record<string, unknown>; claimAltDrops: Record<string, string[]> }>(info: T, viewer: { isCommissioner: boolean; mine: string | null }, ownClaimIds: ReadonlySet<string>): T {
  const altDrops = Object.fromEntries(Object.entries(info.claimAltDrops).filter(([id]) => ownClaimIds.has(id)));
  if (viewer.isCommissioner) return { ...info, claimAltDrops: altDrops };
  const mine = <V,>(map: Record<string, V>): Record<string, V> => (viewer.mine && viewer.mine in map ? { [viewer.mine]: map[viewer.mine] } : {});
  return { ...info, claimAltDrops: altDrops, claimOrder: mine(info.claimOrder), claimGroups: mine(info.claimGroups) };
}

/** The facts a claim option reads about the player coming in (rosterStatus.ts). */
export interface ClaimedPlayer { name?: string | null; /** On the injured list, or a league injury type that fits an IL spot. */ onIl: boolean; /** On the MLB injured list itself. */ onMlbIl: boolean; /** In the minor leagues right now. */ minorLeaguer: boolean; /** Fits this league's Minors spot by its minors rules (rosterStatus minorsOk). */ minorsEligible?: boolean }

/** Why the league's claim options refuse this player, as the sentence the engines and the run say, or null. */
export function claimedPlayerProblem(ws: Pick<ClaimOptions, "blockInjured" | "blockMinors">, p: ClaimedPlayer): string | null {
  const who = p.name || "That player";
  if (ws.blockMinors === "minors" && p.minorLeaguer) return `${who} is in the minor leagues, and this league blocks claims on minor leaguers.`;
  if (ws.blockMinors === "eligible" && p.minorsEligible) return `${who} is eligible for this league's Minors spot, and this league blocks claims on minors-eligible players.`;
  if (ws.blockInjured === "mlb_il" && p.onMlbIl) return `${who} is on the MLB injured list, and this league blocks claims on injured players.`;
  if (ws.blockInjured === "any" && p.onIl) return `${who} is injured, and this league blocks claims on injured players.`;
  return null;
}

/** Force a Drop with Each Claim: the refusal for a move with no drop. A team with nobody on its roster has no one to name. */
export function requiredDropProblem(ws: Pick<ClaimOptions, "requireDrop">, hasDrop: boolean, rosterCount: number): string | null {
  return ws.requireDrop && !hasDrop && rosterCount > 0 ? "This league requires a drop with each claim. Pick a player to drop." : null;
}

/** Force a Claim for Each Drop: the refusal for a drop on its own, as the engines and the day boundary say it. */
export const DROP_ALONE_MESSAGE = "This league pairs every drop with an add or a claim. Add a player and drop this one with him.";

/** The league shows pending high bids: its option is on and it bids at all (for waived players, free agents or both). */
export const highBidsShown = (ws: Pick<WaiverSettings, "mode" | "showHighBids"> & Partial<SystemSettings>): boolean => usesFaab({ freeAgents: "claim", freeAgentSystem: "same", ...ws }) && ws.showHighBids;

/**
 * The highest pending bid on each player, keyed by player id. Only real
 * claims count: a queued next-day add or drop carries no bid. Tied bids name the earliest claim. This is what the
 * league can see before the run, not who wins it: the run breaks a tie on FAAB left and waiver priority.
 */
export function pendingHighBids(claims: readonly { playerId: string; franchiseId: string; status: string; bid?: unknown; note?: string | null; createdAt?: Date | string | null }[]): Record<string, { bid: number; franchiseId: string }> {
  const best = new Map<string, { bid: number; franchiseId: string; at: number }>();
  for (const c of claims) {
    if (c.status !== "pending" || isQueuedNote(c.note)) continue;
    const bid = Number(c.bid ?? 0);
    const at = c.createdAt ? new Date(c.createdAt).getTime() : 0;
    const had = best.get(c.playerId);
    if (!had || bid > had.bid || (bid === had.bid && at < had.at)) best.set(c.playerId, { bid, franchiseId: c.franchiseId, at });
  }
  return Object.fromEntries(Array.from(best, ([id, b]) => [id, { bid: b.bid, franchiseId: b.franchiseId }]));
}

/**
 * Who reads the pending high bids: in a league that shows them, a commissioner
 * and any manager with a team; a visitor never does.
 */
export const highBidsVisibleTo = (ws: Pick<WaiverSettings, "mode" | "showHighBids"> & Partial<SystemSettings>, viewer: { isCommissioner: boolean; franchiseIds: readonly string[] }): boolean =>
  highBidsShown(ws) && (viewer.isCommissioner || viewer.franchiseIds.length > 0);

/** pendingHighBids with each bid's team named (`teamName`; "A team" for one the league no longer has). */
export function namedHighBids(claims: Parameters<typeof pendingHighBids>[0], teamName: (franchiseId: string) => string | null | undefined): Record<string, { bid: number; franchiseId: string; team: string }> {
  return Object.fromEntries(Object.entries(pendingHighBids(claims)).map(([id, b]) => [id, { ...b, team: teamName(b.franchiseId) ?? "A team" }]));
}

/** The bid line on the claim sheets: "Blind bid." unless the league shows high bids (`high` undefined when it does not, null when nobody has bid). */
export function faabClaimLine(high: { bid: number; team: string } | null | undefined): string {
  if (high === undefined) return "Blind bid. ";
  return high ? `High bid ${fmtMoney(high.bid)}, ${high.team}. ` : "No bids yet. ";
}

/** What a claim on the sheet is up against, by the league's waiver mode: the FAAB bid line, the priority list, or the standings. */
export function claimModeLine(mode: string, high: { bid: number; team: string } | null | undefined): string {
  return mode === "faab" ? faabClaimLine(high) : mode === "rolling" ? "Priority list decides. " : mode === "reverse_standings" ? "Worst record wins ties. " : "";
}

/**
 * The claim sheets' line under the bid (the add and claim confirms): what decides the claim, when claims run, and the
 * team's claims already in ("You have 2 claims in for $14."). `pendingBids` counts in a FAAB league only.
 */
export function claimSheetLine(c: { mode: string; highBid?: { bid: number; team: string } | null; nextRunAt?: string | null; pendingCount?: number; pendingBids?: number }): string {
  const runs = c.nextRunAt ? `Claims run ${fmtWhenEt(c.nextRunAt)}.` : "";
  const mine = c.pendingCount ? `You have ${c.pendingCount} claim${c.pendingCount === 1 ? "" : "s"} in${c.mode === "faab" ? ` for ${fmtMoney(c.pendingBids ?? 0)}` : ""}.` : "";
  return [claimModeLine(c.mode, c.highBid).trim(), runs, mine].filter(Boolean).join(" ");
}

/**
 * The commissioner's Process Claims answer, in words. The button runs only the claims already due, so with
 * none due it says how many wait and when their run is (`waiting`, `nextClaimAt`), not "0 awarded".
 */
export function processClaimsToast(r: { processed?: number; awarded?: readonly unknown[]; invalid?: number; waiting?: number; nextClaimAt?: string | null }): { title: string; description: string } {
  const waiting = Number(r.waiting ?? 0);
  if (!Number(r.processed ?? 0)) {
    if (!waiting) return { title: "No claims to process", description: "No claims are pending." };
    const claims = `${waiting} claim${waiting === 1 ? "" : "s"}`;
    const when = r.nextClaimAt ? `the run at ${fmtWhenEt(r.nextClaimAt)}` : "the next run";
    return { title: "No claims due yet", description: `${claims} ${waiting === 1 ? "waits" : "wait"} for ${when}. Process Claims runs only claims whose run time has passed.` };
  }
  return { title: "Waivers processed", description: `${r.awarded?.length ?? 0} awarded, ${r.invalid ?? 0} invalid` };
}

/**
 * A save that moves the league from claims to first come, first served: there is no run to wait for any
 * more, so the claims already in are settled with the save and every add after it is instant.
 */
export const switchesToFirstCome = (before: WaiverSettings, after: WaiverSettings): boolean => usesClaims(before) && !usesClaims(after);

/** The claims that switch settles, and those it leaves waiting on a dropped player's hold. */
export interface SettlingClaims { settle: number; wait: number }

/** The commissioner's warning before that switch is saved; null with no claim to settle. */
export function settlingClaimsNote(c: SettlingClaims | null | undefined): string | null {
  if (!c?.settle) return null;
  const one = c.settle === 1;
  const now = `${c.settle} waiver claim${one ? " is" : "s are"} waiting to settle. ${one ? "It" : "They"} will ${one ? "" : "all "}go through automatically when you save.`;
  return c.wait ? `${now} ${c.wait} more on dropped players will wait until those players clear waivers.` : now;
}

/** A player nobody dropped adds at once: every continual league, and a claim league that opted in. */
export function instantAdds(ws: WaiverSettings): boolean {
  return !usesClaims(ws) || ws.freeAgents === "instant";
}

// ── Free agents on their own system, and open pickups after the run ────────────────────────

/** The settings the two systems are read from. */
type SystemSettings = Pick<WaiverSettings, "mode" | "freeAgents" | "freeAgentSystem">;

/**
 * The system free agents are acquired under: first come ("continual") where the league adds them at once, else the
 * league's own choice for free agents, else the waiver mode. A league that stores no choice reads as it always did.
 */
export function freeAgentSystemOf(ws: SystemSettings): WaiverMode {
  if (ws.mode === "continual" || ws.freeAgents === "instant") return "continual";
  // Anything but a named system is the waiver mode: "same", and a settings object read before the choice existed.
  const own: string | undefined = ws.freeAgentSystem;
  return own === "faab" || own === "rolling" || own === "reverse_standings" ? own : ws.mode;
}

/** Whose claim it is: one on a player still on waivers after a drop or a cut, or one on a free agent. */
export type ClaimPool = "waivers" | "free_agents";
/** A player inside a hold is on waivers; anyone else nobody rosters is a free agent. */
export const claimPoolFor = (heldUntilMs: number | null | undefined, nowMs: number): ClaimPool => (heldUntilMs != null && heldUntilMs > nowMs ? "waivers" : "free_agents");
/** The pool a stored claim row belongs to (FREE_AGENT_NOTE). A row with no marker is decided by the waiver mode, as every row was. */
export const claimPoolOf = (note: string | null | undefined): ClaimPool => (note === FREE_AGENT_NOTE ? "free_agents" : "waivers");

/**
 * The system that decides a claim in a pool. Waived players go by the waiver mode. Free agents go by their own system;
 * where they add at once (so a claim on one is the odd one a manager put in by hand) the waiver mode decides it, as before.
 */
export function claimSystemOf(ws: SystemSettings, pool: ClaimPool): WaiverMode {
  const fa = freeAgentSystemOf(ws);
  return pool === "free_agents" && fa !== "continual" ? fa : ws.mode;
}

/** The league decides free agents and waived players by two different systems. */
export const splitSystems = (ws: SystemSettings): boolean => claimSystemOf(ws, "free_agents") !== ws.mode;

/** The systems a league's claims run under: the waiver mode, and the free agent system where it is another one. */
export function claimSystems(ws: SystemSettings): WaiverMode[] {
  return splitSystems(ws) ? [ws.mode, claimSystemOf(ws, "free_agents")] : [ws.mode];
}

/** The league bids FAAB somewhere: for waived players, for free agents, or both. */
export const usesFaab = (ws: SystemSettings): boolean => claimSystems(ws).includes("faab");
/** The league keeps a rolling priority list for one of its systems. */
export const usesRolling = (ws: SystemSettings): boolean => claimSystems(ws).includes("rolling");

/** The note a new claim row carries: the free agent marker in a league on two systems, else whatever the caller queued it with. */
export function claimRowNote(ws: SystemSettings, pool: ClaimPool, note?: string | null): string | null {
  return note ?? (pool === "free_agents" && splitSystems(ws) ? FREE_AGENT_NOTE : null);
}

/** The system a stored pending claim is decided by. Queued adds and drops are not claims and have none. */
export function claimRowSystem(ws: SystemSettings, note: string | null | undefined): WaiverMode {
  return claimSystemOf(ws, claimPoolOf(note));
}

/**
 * Whether a claim row prints a bid. A league on one system: its mode decides, as before. A league on two: a pending
 * claim by its own system, a decided one by the bid it carried (the marker is gone once the run writes its result).
 */
export function claimHasBid(ws: SystemSettings, c: { status: string; note?: string | null; bid?: unknown }): boolean {
  if (!splitSystems(ws)) return ws.mode === "faab";
  if (c.status === "pending") return c.note === WON_NOTE ? Number(c.bid ?? 0) > 0 : !isQueuedNote(c.note) && claimRowSystem(ws, c.note) === "faab";
  return Number(c.bid ?? 0) > 0;
}

/** The claims a FAAB reader counts (pending high bids): every claim in a league on one system, the FAAB pool's in a league on two. */
export function faabPoolClaims<T extends { note?: string | null }>(ws: SystemSettings, claims: readonly T[]): T[] {
  return splitSystems(ws) ? claims.filter((c) => claimRowSystem(ws, c.note) === "faab") : [...claims];
}

/** A pending claim's pool and system in a league on two systems ("Free agent claim, FAAB"), for its row; null in a league on one. */
export function claimPoolLabel(ws: SystemSettings, note: string | null | undefined): string | null {
  if (!splitSystems(ws) || isQueuedNote(note)) return null;
  const pool = claimPoolOf(note);
  return `${pool === "free_agents" ? "Free agent claim" : "Waiver claim"}, ${WAIVER_MODE_LABELS[claimSystemOf(ws, pool)]}`;
}

/** The league's waiver mode for a header: "FAAB", or both systems where free agents run on their own. */
export function waiverSystemsLine(ws: SystemSettings): string {
  return splitSystems(ws) ? `Waivers: ${WAIVER_MODE_LABELS[ws.mode]} · Free agents: ${WAIVER_MODE_LABELS[claimSystemOf(ws, "free_agents")]}` : WAIVER_MODE_LABELS[ws.mode];
}

/** Open pickups run in this league: the switch is on and its free agents otherwise wait for a run. */
export function openPickupsOn(ws: SystemSettings & Pick<WaiverSettings, "openPickups">): boolean {
  return ws.openPickups && freeAgentSystemOf(ws) !== "continual";
}

/**
 * What the open window reads beyond the settings. `lockAfterOpenMs`: the league's first lineup lock after the run that
 * opens pickups (server/hosted/waiverEngine.ts pickupClock reads it; only a league that ends at the lineup lock needs
 * it). `runPending`: that run still has claims to decide (the cron is a minute behind, or the run failed), so pickups
 * stay closed until it has. With no clock at all the window is closed, which is every league before this setting.
 */
export interface PickupClock { nowMs: number; lockAfterOpenMs?: number | null; runPending?: boolean }

/** The first scheduled moment on a weekday at an Eastern clock time, at or before `fromMs` (dir -1) or strictly after it (dir 1). */
function weekdayInstant(day: number, hhmm: string, fromMs: number, dir: -1 | 1): number | null {
  const [hh, mm] = hhmm.split(":").map(Number);
  const p = easternParts(fromMs);
  for (let i = 0; i < 9; i++) {
    const d = new Date(Date.UTC(p.y, p.m - 1, p.d + dir * i));
    if (d.getUTCDay() !== day) continue;
    const at = easternInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh * 60 + mm);
    if (dir === -1 ? at <= fromMs : at > fromMs) return at;
  }
  return null;
}

/** The run that last opened pickups: the latest scheduled run on the league's open day at or before now. Null where open pickups are off. */
export function openPickupsStart(ws: WaiverSettings, nowMs: number): number | null {
  return openPickupsOn(ws) ? weekdayInstant(ws.openAfterRunDay, ws.runTime, nowMs, -1) : null;
}

export interface OpenPickupsWindow {
  /** The run that opened this week's window. */
  opensAt: number;
  /** When free agents go back to claims. */
  closesAt: number;
  /** Free agents are first come, first served right now. */
  open: boolean;
  /** The run that opens the next window. */
  nextOpensAt: number | null;
}

/**
 * This week's open window, or null where open pickups are off. It opens at the chosen day's run, once that run has
 * decided its claims, and closes at the set day and time, or at the first lineup lock after the run. With no lineup
 * lock to read (no games on the schedule) it closes at the end of the run's day, Eastern, and no window outlasts the
 * run that opens the next one.
 */
export function openPickupsWindow(ws: WaiverSettings, clock: PickupClock): OpenPickupsWindow | null {
  const opensAt = openPickupsStart(ws, clock.nowMs);
  if (opensAt == null) return null;
  const nextOpensAt = weekdayInstant(ws.openAfterRunDay, ws.runTime, opensAt, 1);
  const asked = ws.openUntil === "weekday" ? weekdayInstant(ws.openUntilDay, ws.openUntilTime, opensAt, 1) : clock.lockAfterOpenMs ?? etMidnightMs(etDate(opensAt, 1));
  const closesAt = Math.min(asked ?? Infinity, nextOpensAt ?? Infinity);
  if (!Number.isFinite(closesAt)) return null;
  return { opensAt, closesAt, open: !clock.runPending && clock.nowMs >= opensAt && clock.nowMs < closesAt, nextOpensAt };
}

/** Free agents are added at once right now: a league that always adds them at once, or one inside its open window. */
export function freeAgentsOpen(ws: WaiverSettings, clock?: PickupClock | null): boolean {
  return instantAdds(ws) || (!!clock && !!openPickupsWindow(ws, clock)?.open);
}

/**
 * How a player nobody rosters is acquired right now, the one answer every add path reads (the add and claim routes,
 * the Players list, the claim sheets, Discord, the app):
 *   add    first come, first served: he joins the first team to add him. `until` is when an open window closes,
 *          null in a league that always adds free agents at once.
 *   claim  the add is a claim. A player on waivers (`waiversUntil`) is decided by the waiver mode at the first run
 *          after his hold clears; a free agent by the free agent system at the next run.
 */
export type Acquisition =
  | { how: "add"; until: number | null }
  | { how: "claim"; pool: ClaimPool; system: WaiverMode; runsAt: number | null; waiversUntil: number | null };
export function acquisitionOf(ws: WaiverSettings, player: { heldUntilMs?: number | null }, clock: PickupClock): Acquisition {
  if (claimPoolFor(player.heldUntilMs, clock.nowMs) === "waivers") {
    return { how: "claim", pool: "waivers", system: claimSystemOf(ws, "waivers"), runsAt: claimRunsAt(ws, clock.nowMs, player.heldUntilMs), waiversUntil: player.heldUntilMs ?? null };
  }
  if (freeAgentsOpen(ws, clock)) return { how: "add", until: instantAdds(ws) ? null : openPickupsWindow(ws, clock)?.closesAt ?? null };
  return { how: "claim", pool: "free_agents", system: claimSystemOf(ws, "free_agents"), runsAt: nextRunAt(ws, clock.nowMs), waiversUntil: null };
}

/**
 * The system a claim on a listed player goes by, or null when he is added at once. A player on waivers (`waiversUntil`)
 * goes by the waiver mode; a free agent by the league's answer for free agents right now (`freeAgents`, which
 * server/hosted/waiverEngine.ts freeAgentRead builds from acquisitionOf). The Players list, the claim sheets and the
 * app pick Add or Claim, and whether a bid shows, from this one read.
 */
export function rowClaimSystem(mode: string, freeAgents: { how: string; system: string } | null | undefined, waiversUntil: unknown): string | null {
  if (waiversUntil) return mode;
  return freeAgents?.how === "claim" ? freeAgents.system : null;
}

/**
 * The Waivers panel's claim sheet for one player: the system his claim goes by, or "continual" (an add at once) for a
 * free agent the league adds at once, always or while open pickups run. The server adds such a player at once whatever
 * sheet sent him (WA9), so the sheet never offers a bid or says "claim" for him. With no
 * read of the league's free agents yet, the sheet speaks for the waiver mode.
 */
export function claimSheetMode(mode: string, freeAgents: { how: string; system: string } | null | undefined, openNow: boolean, waiversUntil: unknown): string {
  return rowClaimSystem(mode, freeAgents, waiversUntil) ?? (openNow || freeAgents?.how === "add" ? "continual" : mode);
}

/**
 * The refusal while a run that is due still has claims to decide and pickups are about to open. The waiver job ticks every
 * 15 minutes (server/jobs/hostedWaivers.jobs.ts), so the wait can be that long, not a minute.
 */
export const RUN_PENDING_MESSAGE = "This run's claims are still being decided. Free agents open as soon as it finishes, within 15 minutes of the run time.";

/**
 * Why a free agent cannot be added this minute, or null. Open pickups start once the run's claims are decided; an add
 * tapped in the minute between the run's time and the run itself would otherwise sit as a claim until the next run,
 * while everyone a minute later added at once. A player on waivers is a claim either way and is never refused here.
 */
export function pickupWaitProblem(ws: WaiverSettings, player: { heldUntilMs?: number | null }, clock: PickupClock): string | null {
  if (!clock.runPending || claimPoolFor(player.heldUntilMs, clock.nowMs) === "waivers") return null;
  return openPickupsWindow(ws, { ...clock, runPending: false })?.open ? RUN_PENDING_MESSAGE : null;
}

/** Open pickups as a rule: "After the Sun run, free agents are first come, first served until the next lineup lock." Null where they are off. */
export function openPickupsRuleText(ws: WaiverSettings): string | null {
  if (!openPickupsOn(ws)) return null;
  const until = ws.openUntil === "weekday" ? `${DAY_SHORT[ws.openUntilDay]} at ${fmtHhmm(ws.openUntilTime)} Eastern` : "the next lineup lock";
  return `After the ${DAY_SHORT[ws.openAfterRunDay]} run, free agents are first come, first served until ${until}. Then they go back to claims at the run.`;
}

// The hints under the fields, one copy for League Settings (WaiversEditor) and the setup wizard's rows.

/** The Free Agent System hint: the two systems where they differ, or that one decides every claim. */
export const freeAgentSystemHint = (ws: SystemSettings): string => (splitSystems(ws)
  ? `Free agents: ${WAIVER_MODE_LABELS[claimSystemOf(ws, "free_agents")]}. Players on waivers: ${WAIVER_MODE_LABELS[ws.mode]}. Each run decides the players on waivers first.`
  : "One system decides every claim.");
/** The Open Pickups After the Run hint: the rule as the league set it, or what off means. */
export const openPickupsHint = (ws: WaiverSettings): string => openPickupsRuleText(ws) ?? "Free agents wait for the run all week.";
/** The Open Pickups Start After hint. */
export const OPEN_PICKUPS_AFTER_HINT = "Pickups open as soon as this day's run has decided its claims.";
/** The Open Pickups End hint, by the choice. */
export const openPickupsUntilHint = (until: OpenUntil): string => (until === "weekday" ? "Free agents go back to claims at the day and Eastern time below." : "Free agents go back to claims when lineups next lock after that run.");
/** The days Open Pickups Start After offers: the league's run days, every day where it runs daily. */
export const openPickupsRunDays = (ws: Pick<WaiverSettings, "runDays">): number[] => (ws.runDays.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : [...ws.runDays]);

/** Where the open window stands right now, for the Waivers screens: open until when, or when it next opens. Null where open pickups are off. */
export function openPickupsStatusLine(ws: WaiverSettings, clock: PickupClock): string | null {
  const win = openPickupsWindow(ws, clock);
  if (!win) return null;
  if (win.open) return `Open pickups: free agents are first come, first served until ${fmtWhenEt(win.closesAt)}.`;
  if (clock.runPending && clock.nowMs < win.closesAt) return "Open pickups start once this run's claims are decided.";
  return win.nextOpensAt != null ? `Free agents are claims at the run. Open pickups start after the run ${fmtWhenEt(win.nextOpensAt)}.` : null;
}

/**
 * When a roster move happens. One rule for every format, so the Playoff Draft engine
 * and the dynasty route cannot drift apart again.
 *   claim     the add waits for the waiver run: a claim league that has not opted in, or a player
 *             still inside the post-drop hold;
 *   deferred  the whole move runs after the next Eastern midnight: a next-day league, or the manager
 *             chose "effective tomorrow" so a player whose game has started can still go;
 *   now       right away. A commissioner's move for another team always runs now.
 * `clock` opens the league's open pickups window (freeAgentsOpen); every write passes the one pickupClock reads.
 */
export type MoveTiming = "claim" | "deferred" | "now";
export function moveTiming(ws: WaiverSettings, m: { add: string | null; held: boolean; effective?: string | null; isCommissioner?: boolean; clock?: PickupClock | null }): MoveTiming {
  if (m.isCommissioner) return "now";
  if (m.add && (m.held || !freeAgentsOpen(ws, m.clock))) return "claim";
  if (ws.addEffective === "next_day" || m.effective === "tomorrow") return "deferred";
  return "now";
}

/**
 * The system a move's bid goes by, for a card that builds the move before it is made (Discord's /claim): a claim's own
 * system (claimSystemOf), or "continual" for a move that is not a claim, an add at once or one queued for the next day
 * or week, which carries no bid.
 */
export const moveBidSystem = (ws: SystemSettings, timing: MoveTiming, pool: ClaimPool): WaiverMode => (timing === "claim" ? claimSystemOf(ws, pool) : "continual");

/** Where a weekly league's week stands for a move (server/hosted/weeklyRoster.ts weekLock): locked, and when the next week opens. */
export interface WeekMoveLock { locked: boolean; effectiveAt?: number | null }

/**
 * A season league's move timing: a weekly league whose week has locked holds a manager's move for
 * the next week; otherwise moveTiming decides. A commissioner's move for another team is never held.
 * LU5: an add that would be a claim (a player on waivers, or free agents that wait for the run) stays a claim in a locked
 * week, with its bid, the waiver order and the post-drop hold; the run decides it once the next week opens.
 */
export function weekMoveTiming(ws: WaiverSettings, week: WeekMoveLock, m: { add: string | null; held: boolean; effective?: string | null; isCommissioner?: boolean; clock?: PickupClock | null }): MoveTiming {
  if (week.locked && !m.isCommissioner) return moveTiming(ws, m) === "claim" ? "claim" : "deferred";
  return moveTiming(ws, m);
}

/**
 * A league that names its Run Days decides claims on those days even while a weekly lineup is locked: the winner is
 * settled and charged at the run and joins the roster when the next week opens. A league that runs every day keeps its
 * claims for the first run of the next week.
 */
export const runsInLockedWeek = (ws: WaiverSettings): boolean => usesClaims(ws) && ws.runDays.length > 0 && new Set(ws.runDays).size < 7;

/** That rule as the rules book prints it, for a league with weekly lineups. */
const LOCKED_WEEK_RUN_TEXT = "Players won after lineups lock join when the new week opens.";
/** The same rule with what a team gets back when a player it won no longer fits its roster that day: the bid, never the waiver priority. */
export function lockedWeekRunText(ws: WaiverSettings): string {
  const systems = claimSystems(ws);
  const faab = systems.includes("faab"), rolling = systems.includes("rolling");
  const back = faab && rolling ? "; a bid is returned, waiver priority is not" : faab ? "; his bid is returned" : rolling ? "; the waiver priority used on him is not returned" : "";
  return `${LOCKED_WEEK_RUN_TEXT} One who no longer fits the roster then goes back to the pool${back}.`;
}

/** The earliest a claim's run may be in a locked week: the next week's start, or no wait where the league decides claims on its Run Days. */
export function claimWeekFloor(ws: WaiverSettings, week: WeekMoveLock | null | undefined): number | null {
  return week?.locked && week.effectiveAt && !runsInLockedWeek(ws) ? week.effectiveAt : null;
}

/** When a deferred move runs: the next week's start in a locked week, else five past the next Eastern midnight. */
export function deferredMoveAt(week: WeekMoveLock, nowMs: number): number {
  return week.locked && week.effectiveAt ? week.effectiveAt : nextDayAddAt(nowMs);
}

/** When a move queued for an ISO day runs: five minutes past Eastern midnight that day. */
export function dayBoundaryRunAt(dayIso: string): number {
  return etMidnightMs(dayIso) + 5 * 60_000;
}

/** When a next-day add runs: five minutes past the next Eastern midnight. */
export function nextDayAddAt(nowMs: number): number {
  return dayBoundaryRunAt(etDate(nowMs, 1));
}

// ── Schedule (Eastern time) ─────────────────────────────────────────────────

// Both read the Eastern clock through the time zone (etTime), so the daylight-saving change
// lands on its real date; a fixed March 9 to November 1 window ran the waivers an hour off for a few days a year.

/** Eastern calendar parts of an instant. */
function easternParts(ms: number): { y: number; m: number; d: number; dow: number; minutes: number } {
  const local = new Date(`${isoToZonedLocal(new Date(ms).toISOString(), ET_ZONE)}:00Z`);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth() + 1, d: local.getUTCDate(), dow: local.getUTCDay(), minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

function easternInstant(y: number, m: number, d: number, minutes: number): number {
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return etWallMs(iso, `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
}

/** The next scheduled run strictly after `fromMs`. Continual leagues never run. */
export function nextRunAt(ws: WaiverSettings, fromMs: number): number | null {
  if (!usesClaims(ws)) return null;
  const [hh, mm] = ws.runTime.split(":").map(Number);
  const target = hh * 60 + mm;
  const days = ws.runDays.length ? ws.runDays : [0, 1, 2, 3, 4, 5, 6];
  const p = easternParts(fromMs);
  for (let i = 0; i < 8; i++) {
    const day = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate(), dow = day.getUTCDay();
    if (!days.includes(dow)) continue;
    const at = easternInstant(y, m, d, target);
    if (at > fromMs) return at;
  }
  return null;
}

/** When a pending claim is actually decided, from its stored processAfter: a queued instant add or drop lands at processAfter; a claim in a claim mode is taken by the
 *  first run at or after processAfter (a claim put in now waits for the next run, one on a held player for the
 *  first run after his hold); a continual league decides at processAfter.
 */
export function claimDecidesAt(ws: WaiverSettings, claim: { processAfterMs: number; note?: string | null }): number | null {
  if (isQueuedNote(claim.note) || !usesClaims(ws)) return claim.processAfterMs;
  return nextRunAt(ws, claim.processAfterMs - 1);
}

/** When a claim is decided. A player still inside his post-drop hold (`heldUntilMs`) is decided no
 *  sooner than the hold clears, in every mode: a claim mode waits for the first run
 *  at or after that moment, a continual league for the moment itself. Otherwise a claim mode decides at
 *  its next run and a continual league now.
 */
export function claimRunsAt(ws: WaiverSettings, nowMs: number, heldUntilMs?: number | null): number | null {
  const from = heldUntilMs != null && heldUntilMs > nowMs ? heldUntilMs : null;
  if (usesClaims(ws)) return nextRunAt(ws, from != null ? from - 1 : nowMs);
  return from ?? nowMs;
}

/** True when a scheduled run falls in (lastRun, now]. With no last run, any run at or before now within the last day counts. */
export function runDue(ws: WaiverSettings, lastRunIso: string | null | undefined, nowMs: number): boolean {
  if (!usesClaims(ws)) return false;
  const since = lastRunIso ? Date.parse(lastRunIso) : nowMs - 24 * 3_600_000;
  const next = nextRunAt(ws, since);
  return next != null && next <= nowMs;
}

/**
 * The player a ledger row brought onto a team, or null. An add names him in `add`, a claim in `playerId`. A queued drop
 * is also a waiver row, naming the dropped player twice, and brings nobody in.
 */
export function pickedUpPlayer(kind: string, payload: Record<string, unknown> | null | undefined): string | null {
  const p = payload ?? {};
  if (kind === "waiver") return typeof p.playerId === "string" && p.playerId !== p.dropPlayerId ? p.playerId : null;
  return typeof p.add === "string" ? p.add : null;
}

/**A move names him in `drop`, a plain drop and a queued drop in `playerId`. A
 * waiver award's `playerId` is the player coming in: the one going out is `dropPlayerId`, the drop that actually ran.
 */
export function droppedPlayer(action: string, payload: Record<string, unknown> | null | undefined): string | null {
  const p = payload ?? {};
  const id = action === "waiver_awarded" ? p.dropPlayerId : p.drop ?? (action === "roster_drop" || action === "queued_drop_run" ? p.playerId : null);
  return typeof id === "string" && id ? id : null;
}

/** Prevent Waiver Churning: this team picked him up since the drop's scoring period began, and before the drop. */
export function churnedDrop(drop: { franchiseId: string; playerId: string; atMs: number; periodStartMs: number }, pickups: readonly { franchiseId: string; playerId: string | null; atMs: number }[]): boolean {
  return pickups.some((u) => u.franchiseId === drop.franchiseId && u.playerId === drop.playerId && u.atMs >= drop.periodStartMs && u.atMs <= drop.atMs);
}

/**
 * The hold the drop sheets and receipts quote (dropOutcome), or null for no line. With Prevent Waiver Churning on, a
 * drop's hold depends on when the team picked the player up, so the sheets stay silent rather than say something false.
 */
export const dropNoteDays = (ws: Pick<WaiverSettings, "postDropDays" | "preventChurn">): number | null => (ws.preventChurn ? null : ws.postDropDays);

/** When a player dropped at `droppedMs` clears waivers. Null = never on waivers (0 days).
 *  The hold applies in every mode (SCV pass 2, Sep 4 2026): first come, first served
 *  leagues still keep a dropped player off the wire for the hold; the first claim wins. */
export function waiversClearAt(ws: Pick<WaiverSettings, "postDropDays">, droppedMs: number): number | null {
  if (ws.postDropDays <= 0) return null;
  return droppedMs + ws.postDropDays * 86_400_000;
}

/**
 * What happens to a player once the drop goes through: he sits on waivers through the
 * league's hold, or he is a free agent at once. When the drop runs: `atMs` when the caller has the time (a
 * claim's run), else `effectiveOn` (an ISO day: a weekly league's next week start, or a queued move's day),
 * else the next day boundary when `deferred` (a next-day league, or "effective tomorrow"), else now.
 * `name` replaces "He" where a sentence names two players.
 */
export function dropOutcome(ws: Pick<WaiverSettings, "postDropDays">, nowMs: number, opts: { atMs?: number | null; deferred?: boolean; effectiveOn?: string | null; name?: string | null } = {}): string {
  const droppedMs = opts.atMs ?? (opts.effectiveOn ? dayBoundaryRunAt(opts.effectiveOn) : opts.deferred ? nextDayAddAt(nowMs) : nowMs);
  const clears = waiversClearAt(ws, droppedMs);
  const who = opts.name || "He";
  if (clears == null) return `${who} becomes a free agent right away.`;
  return `${who} goes on waivers until ${fmtWhenEt(clears, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`;
}

/**
 * What limits a waiver bid: the team's FAAB left, or its cap room where bids come from cap room: no separate waiver budget, and a
 * winning bid is charged to none; it is the player's salary. keeperSalaryCap.waiverBidsFromCapRoom is the one gate.
 */
export type BidLimit = "faab" | "cap_room";
export const bidLimitOf = (settings: unknown): BidLimit => (waiverBidsFromCapRoom(settings) ? "cap_room" : "faab");

/** What is left to bid, in words: "$40 FAAB left", "$40 of cap room". */
export const bidLeftText = (left: number, limit: BidLimit = "faab"): string => (limit === "cap_room" ? `${fmtMoney(left)} of cap room` : `${fmtMoney(left)} FAAB left`);
/** The same beside a bid box, where the box already says what it is: "$40 left", "$40 of cap room". */
export const bidLeftShort = (left: number, limit: BidLimit = "faab"): string => (limit === "cap_room" ? `${fmtMoney(left)} of cap room` : `${fmtMoney(left)} left`);
/** Under the standings, what the column counts. */
export const bidLeftNote = (limit: BidLimit = "faab"): string => (limit === "cap_room" ? "Cap Room is what a team has left to bid on waivers this season." : "FAAB is the bidding budget left this season.");
/** The label over what is left: the waivers card's row and the standings column. */
export const bidLeftLabel = (limit: BidLimit = "faab"): string => (limit === "cap_room" ? "Cap Room" : "FAAB Left");
/** What a bid is paid from, as a short label: "FAAB", or "Cap Room" where bids come from cap room. */
export const bidLimitLabel = (limit: BidLimit = "faab"): string => (limit === "cap_room" ? "Cap Room" : "FAAB");
/**
 * The standings' waiver column header: what a bidding league's dollars are ("FAAB", "Cap Room"), or "Waiver" where the
 * column is the claim order.
 */
export const waiverColumnLabel = (kind: "priority" | "faab", limit: BidLimit = "faab"): string => (kind === "faab" ? bidLimitLabel(limit) : "Waiver");

/**
 * What a won claim paid, from its ledger row's payload: `paid`, written by the award since Dec 3 2026 (the price under
 * Winning Bid Pays, in FAAB or cap room alike); before that, the FAAB charged when it was over $0. Null when the row
 * cannot say: an older cap room award, a $0 win, or a claim no bid decided.
 */
export function waiverPaidOf(payload: Readonly<Record<string, unknown>> | null | undefined): number | null {
  const paid = payload?.paid;
  if (paid != null && Number.isFinite(Number(paid))) return Number(paid);
  const charged = Number(payload?.faabCharged);
  return Number.isFinite(charged) && charged > 0 ? charged : null;
}

/**
 * What is wrong with a waiver bid, as one sentence, or null when it is fine. The claim engine
 * refuses with these sentences and the move tray shows them inline before the tap, so both say the same thing.
 * Pass null for a check that does not apply: `minBid` when the add is instant, `remaining` when it is unknown.
 * `limit`: what `remaining` is, FAAB left (the default) or a contract league's cap room.
 */
export function bidProblem(bid: number, minBid: number | null, remaining: number | null, limit: BidLimit = "faab"): string | null {
  if (minBid != null && bid < minBid) return `Bids start at $${minBid}.`;
  // WA6: a $0 bid is never over the limit, even where a lowered budget left the team below zero.
  if (remaining != null && bid > 0 && bid > remaining) {
    if (limit === "cap_room") return remaining > 0 ? `Your $${bid} bid is more than your $${remaining} of cap room. Bid $${remaining} or less.` : "Your team has no cap room, so it can bid $0 only.";
    return remaining > 0 ? `Your $${bid} bid is more than your $${remaining} left. Bid $${remaining} or less.` : "Your team has no FAAB left, so it can bid $0 only.";
  }
  return null;
}

/**
 * A FAAB league whose minimum bid is above its season budget: no team could ever make a bid. Checked on
 * the whole settings (the waivers and faab sections together) by the wizard, the create route and the settings save,
 * since the section validators see one section at a time. `kind` picks the waiver mode a league with none stored runs
 * on, as the engine does. Null when fine, when the league does not bid, or when its bids come from cap room.
 */
export function faabMinBidProblem(settings: unknown, kind?: string | null): string | null {
  const ws = resolveWaiverSettings(settings, kind);
  // Bids on waived players or free agents alike (Free Agent System), and only from a FAAB budget: cap room has none.
  if (!usesFaab(ws) || waiverBidsFromCapRoom(settings)) return null;
  const budget = faabBudgetOf(settings);
  if (!(ws.minBid > budget)) return null;
  return `The minimum bid (${fmtMoney(ws.minBid)}) is more than the FAAB budget (${fmtMoney(budget)}). Lower the minimum bid to ${fmtMoney(budget)} or less, or raise the budget.`;
}

/** The day a held player clears waivers, "Sun", for the players board's status and the Claim button. */
export const waiversClearDay = (untilIso: string | null | undefined): string => etWeekday(untilIso);

/**
 * Roster status on the players board, the way the Yahoo table says it: the owner's team, "W" on waivers, else
 * "FA". The server sorts on it; the board shows "W" as "Waivers" plus the clear day.
 */
export const boardStatus = (p: { owner?: string | null; waiversUntil?: string | null }): string => (p.owner ? String(p.owner) : p.waiversUntil ? "W" : "FA");

/** Modes where the priority list, not a bid, decides who gets a contested player. */
export const priorityDecides = (mode: string | null | undefined): boolean => mode === "rolling" || mode === "reverse_standings";

/** True when a losing bid equals the winning one: the claim lost on the league's tie rule, not on money. */
export const bidTied = (ownBid: unknown, winningBid: unknown): boolean =>
  ownBid != null && winningBid != null && Number.isFinite(Number(ownBid)) && Number(ownBid) === Number(winningBid);

/**
 * Why a claim lost, for the push, inbox and email: outranked on the priority list in a
 * rolling or reverse standings league, outbid otherwise (FAAB, and old notifications that carry no mode).
 * `player` is the display name, already escaped for HTML where the caller needs it. `ownBid` is the loser's own bid: a
 * bid equal to the winning one lost on the tie rule, not on money, and says so.
 */
export function waiverLostLead(mode: string | null | undefined, player?: string | null, winningBid?: number | null, ownBid?: number | null): string {
  if (priorityDecides(mode)) return `A team higher on the priority list outranked your claim${player ? ` for ${player}` : ""}.`;
  if (bidTied(ownBid, winningBid)) return `Your $${Number(ownBid)} bid${player ? ` for ${player}` : ""} tied the winning bid, and the tie went to the other team.`;
  return `Another team outbid you${player ? ` for ${player}` : ""}${winningBid ? ` at $${winningBid}` : ""}.`;
}

/**
 * A claim that did not go through says its FAAB was not charged only where it had a bid to charge: a priority league's claim, a $0 bid and a queued drop have none, and their notices said "No FAAB charged" anyway.
 */
export const bidUntouched = (p: { bid?: unknown; move?: unknown } | null | undefined): boolean => p?.move !== "drop" && Number(p?.bid) > 0;

/**
 * The line a refused claim's notice ends its bid on: "No FAAB was charged.", or where bids come from cap
 * room (the notice's `bidFrom`, rules v2) "Your cap room is unchanged."; null where the claim had no bid (bidUntouched).
 * `short`: the push's clipped form.
 */
export function bidUntouchedLine(p: { bid?: unknown; move?: unknown; bidFrom?: unknown } | null | undefined, short = false): string | null {
  if (!bidUntouched(p)) return null;
  if (p?.bidFrom === "cap_room") return "Your cap room is unchanged.";
  return short ? "No FAAB charged." : "No FAAB was charged.";
}

/**
 * The run's short reasons for a claim it refused (server/hosted/waiverRun.ts, kept on the claim row and in Claim
 * History) as the sentences a notice prints. One home for both: the run writes these keys, the notices read the lines.
 */
export const CLAIM_REFUSAL = {
  dropGone: "drop player no longer rostered",
  dropLeaving: "drop player already leaves in another move",
  dropCantDrop: "drop player is on the can't-drop list",
  cantDrop: "player is on the can't-drop list",
  rosterFull: "roster full",
  noFaab: "insufficient FAAB",
  taken: "player already rostered",
  overCap: "over the cap",
  outsidePool: "player is outside the league's pool",
  underFloor: "drop would put the team under the salary floor",
} as const;

const CLAIM_REFUSAL_LINES: Record<string, string> = {
  [CLAIM_REFUSAL.dropGone]: "The player you chose to drop is no longer on your roster.",
  [CLAIM_REFUSAL.dropLeaving]: "The player you chose to drop is already leaving in another move.",
  [CLAIM_REFUSAL.dropCantDrop]: "The player you chose to drop is on the league's can't-drop list.",
  [CLAIM_REFUSAL.cantDrop]: "That player is on the league's can't-drop list.",
  [CLAIM_REFUSAL.rosterFull]: "Your roster is full. Add a player to drop with the claim to make room.",
  [CLAIM_REFUSAL.noFaab]: "Your bid is more than the FAAB you have left.",
  [CLAIM_REFUSAL.taken]: "Another team already has that player.",
  [CLAIM_REFUSAL.overCap]: "Adding him would put your team over the salary cap.",
  [CLAIM_REFUSAL.outsidePool]: "That player is outside the league's player pool.",
  [CLAIM_REFUSAL.underFloor]: "Dropping that player would put your team under the salary floor.",
};

/** Why a claim was refused, as a sentence for its notice: the run's short reasons in words, any other reason (already a sentence) as it is, ending in a full stop. Null with none. */
export function claimRefusalLine(reason: unknown): string | null {
  const r = String(reason ?? "").trim();
  if (!r) return null;
  const line = CLAIM_REFUSAL_LINES[r] ?? r.charAt(0).toUpperCase() + r.slice(1);
  return /[.!?]$/.test(line) ? line : `${line}.`;
}

/**
 * What a won claim paid, for the email's "is on your roster" sentence: " for $13 FAAB", " for $13 of cap room" where bids
 * come from cap room (the notice's `limit`, since Dec 3 2026), and "(you bid $30)" after it when Winning Bid Pays priced
 * it under the bid. `bid` is the price the award charged. Empty for a $0 or no-bid claim.
 */
export function waiverWonPriceText(p: { bid?: unknown; offered?: unknown; limit?: unknown } | null | undefined): string {
  const price = Number(p?.bid);
  if (!(price > 0)) return "";
  const offered = Number(p?.offered);
  const under = Number.isFinite(offered) && offered > price ? ` (you bid ${fmtMoney(offered)})` : "";
  return ` for ${p?.limit === "cap_room" ? `${fmtMoney(price)} of cap room` : `${fmtMoney(price)} FAAB`}${under}`;
}

const shortDay = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
/** A run inside a locked week says when its winners join, after what they won. `day` is an ISO date. */
export const waiverJoinsLine = (day: string): string => `Players join their new teams ${shortDay(day)}.`;
/** How a won claim's notice reads: on the roster now, or joining the day the new week opens (`joinsOn`, an ISO date). */
export const waiverWonWords = (joinsOn: unknown): { player: string; drop: string; push: string } => (typeof joinsOn === "string" && joinsOn
  ? { player: `joins your roster ${shortDay(joinsOn)}`, drop: "leaves then", push: ` He joins your roster ${shortDay(joinsOn)}.` }
  : { player: "is on your roster", drop: "was dropped", push: "" });

// ── Priority ────────────────────────────────────────────────────────────────

/** Rolling list: the winner goes to the bottom. Ids not on the list append in place. */
export function rollPriority(order: string[], winnerId: string): string[] {
  const rest = order.filter((id) => id !== winnerId);
  return [...rest, winnerId];
}

/**
 * WA4: the systems whose order moves inside a run, each win dropping the team to the bottom at once.
 * Rolling priority, whose list is saved after the run; and FAAB, whose waiver priority only breaks a tie on the same bid
 * and FAAB left (it starts each run in reverse draft order). Reverse standings and first come keep one order all run.
 */
export const rollsInRun = (system: WaiverMode, tie: BidTieBreak = "budget_left"): boolean =>
  system === "rolling" || (system === "faab" && (tie === "budget_left" || tie === "priority"));

/**
 * The order that breaks equal FAAB bids for one run, by the league's Bid Tie-Breaker. `reverseDraft` is the teams in
 * reverse draft order (the starting priority); `stored` the league's rolling list; `ranked` the standings, best first;
 * `seed` names the run (league and run time), so the draw is fixed for the run and the same if the run is replayed.
 * First bid in goes by each claim's time in the run and keeps reverse draft order behind it.
 */
export function bidTieOrderFor(tie: BidTieBreak, v: { reverseDraft: string[]; stored?: string[] | null; ranked?: string[] | null; seed: string }): string[] {
  if (tie === "priority") return normalizePriority(v.stored, v.reverseDraft);
  if (tie === "standings") return normalizePriority(reverseStandingsPriority(v.ranked ?? []), v.reverseDraft);
  if (tie === "random") return seededShuffle(v.reverseDraft, v.seed);
  return [...v.reverseDraft];
}

/** A shuffle fixed by `seed` (a string hash into a small PRNG): the same seed and list give the same order. */
export function seededShuffle<T>(list: readonly T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rand = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Reverse standings: worst team first. `ranked` is best first. */
export function reverseStandingsPriority(ranked: string[]): string[] {
  return [...ranked].reverse();
}

/** Merge a stored order with the league's franchises: keep the order, add newcomers at the end, drop leavers. */
export function normalizePriority(order: string[] | null | undefined, franchiseIds: string[]): string[] {
  const kept = (order ?? []).filter((id) => franchiseIds.includes(id));
  for (const id of franchiseIds) if (!kept.includes(id)) kept.push(id);
  return kept;
}

// ── The Waivers list (the website's Waivers panel and the app's GET /waivers) ─────────────────────────────────

/** How many decided claims the Waivers list shows, newest first. */
export const CLAIM_HISTORY_LIMIT = 30;

/** What a claim row is: a claim for the run, or an add or a drop queued for a later day. */
export type ClaimKind = "claim" | "queued_add" | "queued_drop";
export const claimKindOf = (note: string | null | undefined): ClaimKind => (note === DROP_NOTE ? "queued_drop" : isQueuedNote(note) ? "queued_add" : "claim");

/** A decided claim's status as the Claim History rows print it. */
export function claimStatusLabel(status: string): string {
  return status === "won" ? "Won" : status === "lost" ? "Lost" : status === "invalid" ? "Invalid" : status === "skipped" ? "Skipped" : status;
}

/** The league's waiver order is printed above the claims in a rolling or reverse standings league, not in FAAB or first come. */
export const waiverOrderShown = (mode: string | null | undefined): boolean => mode !== "faab" && mode !== "continual";

/**
 * Process Claims where it opens under its row (Round 2, Dec 13 2026): the claims a run just decided, won or lost, are the
 * decided claims that were not decided before it ran, in the list's order (most recently decided first).
 */
export function claimsDecidedByRun<T extends { id: string }>(decidedBefore: ReadonlySet<string>, decidedNow: readonly T[]): T[] {
  return decidedNow.filter((c) => !decidedBefore.has(c.id));
}

/**
 * The claims a Waivers answer serves (claimsForViewer), split the way the list shows them: the acting team's pending
 * claims in its claim order (oldest first where it set none), then other teams' pending claims as served, then up to
 * CLAIM_HISTORY_LIMIT decided claims, most recently decided first.
 */
export function waiverListOf<T extends { id: string; franchiseId: string; status: string; createdAt?: unknown; resolvedAt?: unknown }>(
  claims: readonly T[], mine: string | null | undefined, claimOrder: readonly string[],
): { minePending: T[]; otherPending: T[]; history: T[] } {
  const minePending = inClaimOrder(claims.filter((c) => c.status === "pending" && c.franchiseId === mine).sort((a, b) => stampOf(a.createdAt).localeCompare(stampOf(b.createdAt))), claimOrder);
  const otherPending = claims.filter((c) => c.status === "pending" && c.franchiseId !== mine);
  const history = claims.filter((c) => c.status !== "pending").sort((a, b) => stampOf(b.resolvedAt ?? b.createdAt).localeCompare(stampOf(a.resolvedAt ?? a.createdAt))).slice(0, CLAIM_HISTORY_LIMIT);
  return { minePending, otherPending, history };
}

/** A time as a sortable string: a Date (the server's rows) as ISO, anything else (the website's JSON) as it is. */
const stampOf = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

/**
 * A manager's claim order after one claim steps up (-1) or down (1): it trades places with the nearest claim that
 * `movable` allows (every one by default), and the rest keep their places, so a step can pass over a queued next-day
 * move. Null when the claim is not in the order or has nowhere to go.
 */
export function stepClaimOrder(ids: readonly string[], id: string, dir: -1 | 1, movable: (id: string) => boolean = () => true): string[] | null {
  const i = ids.indexOf(id);
  if (i < 0) return null;
  let j = i + dir;
  while (j >= 0 && j < ids.length && !movable(ids[j])) j += dir;
  if (j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Pending High Bids as the list shows them: highest bid first. */
export function highBidsInOrder<B extends { bid: number }>(highBids: Record<string, B> | null | undefined): [string, B][] {
  return Object.entries(highBids ?? {}).sort(([, a], [, b]) => b.bid - a.bid);
}

/**
 * What a viewer sees of other teams' claims on the Waivers list, ready to print under it (the app's GET /waivers):
 * Pending Claims Visible To, whether bids are blind, and whose decided claims the Claim History lists.
 */
export function waiverListNote(v: { others: OthersClaims; faab: boolean; highBidsShown: boolean; isCommissioner: boolean }): string {
  const claims = v.others === "full" ? "You see every team's pending claims with their bids, as commissioner."
    : v.others === "without_bids" ? "Other teams' pending claims show without their bids."
    : "This league keeps other teams' pending claims private.";
  const bids = !v.faab || v.others === "full" ? "" : v.highBidsShown ? " The highest pending bid on each player shows, with the team that made it." : " Bids are blind until the run.";
  const history = v.isCommissioner ? " Claim History lists every team's decided claims." : " Claim History lists your team's decided claims.";
  return claims + bids + history;
}
