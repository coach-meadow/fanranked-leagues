/**
 * Draft math — pure functions, no I/O. The server-authoritative core of the
 * FanRanked Leagues draft engine (FR-DFT-1..7). Everything here is
 * deterministic and unit-tested; the storage/route layers are thin wrappers.
 */
import { FUN_CLOCK_MAX_SECONDS, FUN_CLOCK_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, PICK_CLOCK_WHOLE } from "./funDraftClock";
import { wholeNumberProblem } from "./wholeNumber";
import { DAY_SHORT } from "./etTime";
import { isSeasonKind, kindsWhere } from "./funRules";
import { reserveCapacity } from "./reserveSpots";
import { draftStartProblem, resolveCalendar } from "./calendar";
import { contractModeOn } from "./keeperSalaryCap";
import { isReversedRound, reversalOrder } from "../mockDraft/order";
import type { OrderType } from "../mockDraft/types";
import type { DraftRoomSettingsBag } from "./draftRoomSettings";
import type { FillBase } from "./draftRun";

export interface PickPosition {
  round: number; // 1-based
  slotInRound: number; // 1-based position within the round
}

/** Overall pick number (1-based) -> round + slot. */
export function overallToRoundSlot(pickNo: number, teamCount: number): PickPosition {
  if (pickNo < 1 || !Number.isInteger(pickNo)) throw new Error(`bad pickNo ${pickNo}`);
  const round = Math.floor((pickNo - 1) / teamCount) + 1;
  const slotInRound = ((pickNo - 1) % teamCount) + 1;
  return { round, slotInRound };
}

/** The third-round reversal's round: the one reversal round stored on the draft row itself (third_round_reversal). */
export const THIRD_ROUND = 3;
/** The earliest reversal round: round 2 repeats round 1's direction. */
export const REVERSAL_ROUND_MIN = 2;

/** A draft's reversal as the order functions take it: its round, or true for the third round, or none. */
export type Reversal = number | boolean | null | undefined;

/**
 * Is this round drafted in reverse order?
 * Standard snake: even rounds reverse. Third-round reversal (D5 dynasty
 * startup norm): rounds go F, R, R, F, R, F, ... (round 3 repeats round 2's
 * direction, alternation continues from there). Reversal at Any Round (Fantrax parity, Nov 6 2026) moves that repeat
 * to the round the commissioner picks.
 */
export function isReverseRound(round: number, reversal: Reversal): boolean {
  return isReversedRound(round, reversal === true ? THIRD_ROUND : typeof reversal === "number" ? reversal : null);
}

// ── Draft style (D5; offline added Oct 1 2026) ────────────────────────────────

/**
 * live: everyone at once on a short clock. slow: hours per pick. offline: the draft is held
 * somewhere else, so it has no start time and no clock, never starts or autopicks on its own, and the
 * commissioner enters the results (pasted, or pick by pick into any open slot).
 */
export type DraftMode = "live" | "slow" | "offline";

/** An offline draft: no clock, no autopick, no reminders; the commissioner enters the picks. */
export function isOfflineDraft(draft: { mode?: string | null } | null | undefined): boolean {
  return draft?.mode === "offline";
}

/**
 * An auction held in person: the room's note in place of the block and the nomination queue, worded for
 * the commissioner (who enters the results) and for everyone else. One owner of the words: the website's
 * room and the app's draft state both read it. Null for an online auction, a snake draft and a finished auction.
 */
export function inPersonAuctionNote(o: { auction: boolean; offline: boolean; status: string | null | undefined; isCommissioner: boolean }): { title: string; lead: string; body: string } | null {
  if (!o.auction || !o.offline || o.status === "complete") return null;
  return {
    title: "This auction is held in person.",
    lead: "No clock runs: the commissioner says Sold.",
    body: o.isCommissioner
      ? "Put up the player each team names, tap in the bids called out in the room, and say Sold. Enter Results still takes players won off the site, one at a time or all at once."
      : "Bid from the draft room on your phone or call out your bid in the room. The board and every budget fill in as players are sold.",
  };
}

/**
 * Does a full-season league's draft run in the live Mock Draft Machine room? Its snake and linear
 * startup and rookie drafts, live, slow or offline. Supplemental and reserve drafts (passes, in-season rosters) and
 * auctions keep the classic room.
 */
export function seasonDraftInLiveRoom(draft: { mode?: string | null; type?: string | null } | null | undefined, auction: boolean): boolean {
  if (!draft || auction) return false;
  return draft.type === "startup" || draft.type === "rookie";
}

/**
 * Which room the website opens a draft in (client/src/pages/hosted/DraftRoom.tsx), for everyone but a site admin who asks
 * for ?room=classic: an auction, and a season league's draft that seasonDraftInLiveRoom keeps out, open the classic
 * room; a season league's startup or rookie snake draft opens the live room with the stats table ("season_live"); every
 * other kind's draft opens the live room ("live"). Pure.
 */
export type DraftRoomKind = "classic" | "live" | "season_live";
export function draftRoomKind(leagueKind: string | null | undefined, draft: { mode?: string | null; type?: string | null } | null | undefined, auction: boolean): DraftRoomKind {
  if (auction) return "classic";
  if (!isSeasonKind(leagueKind)) return "live";
  return seasonDraftInLiveRoom(draft, auction) ? "season_live" : "classic";
}

/**
 * The team counts any league and its draft may have (W058). Defined here, not in setup.ts beside teamCountRange, because
 * setup.ts already reads DRAFT_ROUNDS_MAX from this module: importing setup here would make a cycle. setup.ts re-exports
 * both, so callers read them with DYNASTY_TEAM_COUNT_MIN and teamCountRange.
 */
export const TEAM_COUNT_MIN = 2;
export const TEAM_COUNT_MAX = 64;
/** The one wording for a team count out of range, named by the field's label "Teams" (W087 B2): "Teams must be 4 to 64." */
export const teamsRangeProblem = (range: { min: number; max: number }): string => `Teams must be ${range.min} to ${range.max}.`;

/** Rounds a commissioner may set on a draft that has not started. */
export const DRAFT_ROUNDS_MIN = 1;
export const DRAFT_ROUNDS_MAX = 40;
/**
 * The one rounds rule: a whole number from DRAFT_ROUNDS_MIN to DRAFT_ROUNDS_MAX, worded with the field's
 * own label ("Roster Spots to Fill" for an auction). A value that is not a number is refused, never read as one.
 */
export function roundsProblem(rounds: unknown, label = "Rounds"): string | null {
  return wholeNumberProblem(label, typeof rounds === "number" ? rounds : NaN, DRAFT_ROUNDS_MIN, DRAFT_ROUNDS_MAX);
}

// ── Per-draft options ───────────────────────────────────────────
// Stored under `options` inside the draft's existing pool_filter jsonb, like the two-way rule and
// the league pool, so no column is needed and the whole bag rides along with every draft row.

/** Snake flips the order every round; linear keeps round one's order every round. */
// ── Separate MLB and MiLB drafts ─────────────────────────────

/**
 * A league with minors spots may split its startup into two drafts: an MLB-only draft that leaves out every player
 * who qualifies for a minors spot, and a MiLB (reserve) draft of just those players that fills the minors spots
 * first. The MiLB draft's rounds default to the league's minors spots.
 */
export const minorsSpotCount = (settings: unknown): number => reserveCapacity(settings, "MiLB");

/**
 * Newest draft first, for "the league's draft" (League tab) and the draft list. The setup wizard makes the MLB-only
 * startup draft and its MiLB draft in one transaction, so they share a created time; then an unfinished draft comes
 * before a finished one, and the startup before the MiLB (reserve) draft.
 */
export function compareDraftsNewestFirst(a: { createdAt?: Date | string | null; status?: string | null; type?: string | null }, b: { createdAt?: Date | string | null; status?: string | null; type?: string | null }): number {
  const t = (d: { createdAt?: Date | string | null }) => (d.createdAt ? new Date(d.createdAt).getTime() : 0);
  return t(b) - t(a) || Number(a.status === "complete") - Number(b.status === "complete") || Number(a.type === "reserve") - Number(b.type === "reserve");
}

/**
 * A team's slot in round one (1 picks first) from a draft's stored order; null when the team is not in it, and while
 * the draft's random order still waits for its draw (orderDrawWaits): the order on the row is then the seat order, not
 * the one the teams pick in, so a league card says no "you pick 3rd" from it.
 */
export function roundOneSlot(draft: { draftOrder?: unknown; status?: string | null; poolFilter?: unknown } | null | undefined, franchiseId: string | null | undefined): number | null {
  if (!draft || orderDrawWaits(draft)) return null;
  const order: unknown[] = Array.isArray(draft.draftOrder) ? draft.draftOrder : [];
  const i = franchiseId ? order.indexOf(franchiseId) : -1;
  return i >= 0 ? i + 1 : null;
}

/** Why a draft cannot be MLB-only, or null: season-long leagues with minors spots, startup drafts only. */
export function mlbOnlyProblem(d: { kind: string | null | undefined; settings: unknown; type: string }): string | null {
  if (!isSeasonKind(d.kind)) return "MLB-only drafts are for dynasty, keeper and redraft leagues.";
  if (d.type !== "startup") return "Only a startup draft can be MLB-only.";
  if (minorsSpotCount(d.settings) <= 0) return "An MLB-only draft needs minors spots on the roster. Add MiLB spots under Rosters first.";
  return null;
}

/**
 * A contract league's auction is for players who are not prospect-eligible: the startup
 * auction and the later Free-Agent Auction (both are startup drafts) leave out everyone who qualifies for the league's
 * Minors spot, the way an MLB-only startup draft does, so prospects are drafted in a snake draft (the MiLB draft). True
 * wherever an MLB-only draft can run; a league with no Minors spots has nowhere to hold a prospect and keeps its whole pool.
 */
export function contractAuctionLeavesOutProspects(d: { kind: string | null | undefined; settings: unknown; type: string; format: string }): boolean {
  return d.format === "auction" && contractModeOn(d.settings) && mlbOnlyProblem(d) == null;
}

/**
 * A contract league whose roster has Minors spots drafts in two parts (rules v2, rule 8): the startup auction for the
 * players who are not prospect-eligible, sized to the starting and bench spots, and a snake draft for the prospects that
 * fills the Minors spots. It is how such a league drafts, not a choice: the setup wizard makes both drafts.
 */
export const contractSplitsDrafts = (settings: unknown): boolean => contractModeOn(settings) && minorsSpotCount(settings) > 0;

/** How a contract league with Minors spots drafts, as the setup wizard says it. */
export const contractSplitLine = (minorsSpots: number): string =>
  `A contract league drafts in two parts. The startup auction is for players who are not prospect-eligible and fills the starting and bench spots. A snake draft for the prospects then fills the ${minorsSpots === 1 ? "1 Minors spot" : `${minorsSpots} Minors spots`}, and each pick signs a $1 rookie deal. Start it from the League tab when the auction is done.`;

/**
 * Why a draft for prospects cannot be set up this way in a contract league, or null: its MiLB draft and its rookie draft
 * are snake drafts (rules v2, rule 8: prospects are drafted, and each pick signs the $1 rookie deal, never a bid).
 */
export function contractProspectDraftProblem(d: { settings: unknown; type: string; format: string }): string | null {
  if (!contractModeOn(d.settings) || d.format !== "auction" || (d.type !== "reserve" && d.type !== "rookie")) return null;
  return `In a contract league prospects are drafted in a snake draft, and each pick signs a $1 rookie deal. Make the ${d.type === "reserve" ? "MiLB" : "rookie"} draft a snake draft.`;
}

/**
 * The one format a draft of this type runs in for a contract league, or null where the commissioner chooses: its startup
 * and its yearly Free-Agent Auction are auctions (keeperDraftProblem), its rookie and MiLB drafts are snake drafts
 * (contractProspectDraftProblem). Schedule Draft shows it as a fact, so it never offers a format the server refuses.
 */
export function contractDraftFormat(settings: unknown, type: string): "snake" | "auction" | null {
  if (!contractModeOn(settings)) return null;
  if (type === "startup") return "auction";
  return type === "rookie" || type === "reserve" ? "snake" : null;
}

/** Why a new contract league's drafts cannot be made as sent, or null: a startup auction comes with its prospect draft. */
export function contractSplitProblem(settings: unknown, made: { startup: boolean; minors: boolean }): string | null {
  return contractSplitsDrafts(settings) && made.startup && !made.minors
    ? "A contract league with Minors spots drafts its prospects in a snake draft after the startup auction. Make the MiLB draft with the auction."
    : null;
}

export type DraftOrderKind = "snake" | "linear";

/** Rounds 1..throughRound run on `seconds`; later rounds use the draft's pick clock. */
export interface RoundClock { throughRound: number; seconds: number }

export interface DraftOptions {
  order?: DraftOrderKind;
  /**
   * Reversal at Any Round (Fantrax parity, Nov 6 2026): the round that repeats the direction of the round before it,
   * any round but the third, which stays on the draft row's third_round_reversal column so every league that has it
   * keeps it with no data change. Read it with reversalRoundOf.
   */
  reversalRound?: number;
  roundClocks?: RoundClock[];
  /** Local weekdays (0 = Sunday .. 6 = Saturday) on which the clock never runs. */
  pauseDays?: number[];
  /**
   * Skip the Pick When the Clock Expires (Fantrax parity, Nov 6 2026). A team with a manager whose clock runs out is
   * skipped instead of autopicked: the draft moves on and the pick waits in owedPicks. The team makes it any time, with
   * no clock, or the commissioner makes or forfeits it. When the board's last pick is done each pick still owed comes
   * up once more on the normal clock, lowest first, and a second miss autopicks, so a draft always finishes.
   */
  skipOnExpiry?: boolean;
  /** The skipped picks still owed, set by the engine, never from a client's options bag. The team that owns one is its pick row's. */
  owedPicks?: number[];
  /** The picks made from that list, by the engine: Undo puts one back on it and leaves the clock where it is. */
  owedMade?: number[];
  /**
   * Equal Roster Size After the Draft (Fantrax parity, Nov 6 2026): every team ends a startup draft with as many players
   * as there are rounds, however picks were traded. A team that has that many gives up each pick it still holds, as the
   * pick comes up, to the team furthest short (equalRosterReceiver). The move is a pick row's, so the board shows it as
   * a traded pick.
   */
  equalRosters?: boolean;
  /** Teams that draft their top queued player the moment they come on the clock. */
  instantPick?: Record<string, boolean>;
  /** Set by an undo after the draft completed and filled rosters: fill them again when it completes again. */
  rostersStale?: boolean;
  /**
   * Undo after a completed dynasty, keeper or redraft draft: the lowest pick number taken back since the
   * rosters were filled. When the draft completes again only picks from here on fill rosters, so a player dropped after
   * the draft is never put back.
   */
  refillFrom?: number;
  /**
   * Rosters fill pick by pick: the first pick whose
   * player went onto his team's roster the moment it was made (rosterEngine.fillDraftPick). Set by the engine. The fill
   * at the draft's end adds only the picks before it, so a player traded or dropped during the draft stays where he went.
   */
  rosterFillFrom?: number;
  /** Picks numbered below rosterFillFrom that also went onto rosters as they were made (a skipped pick made up later, a pick re-made after an undo). Set by the engine. */
  rosterFilledEarly?: number[];
  /**
   * Picks placed on the bench because a fact their Minors spot needs (a career line, the 40-man map) was not in memory at
   * the pick; the fill at the draft's end judges each again with the full read. Set by the engine.
   */
  rosterSettle?: number[];
  /** Open seats kept as auto-drafted teams at the start: their picks are made at once, no clock. */
  phantoms?: string[];
  /**
   * Auto-draft: these teams pick AUTO_DRAFT_MS after they come on the clock, from the queue and then
   * the best available. "chosen": the manager switched it on. "missed": the clock ran out on their last live pick; their
   * own next pick switches it off again.
   */
  autoDraft?: Record<string, "chosen" | "missed">;
  /**
   * Open teams the commissioner picks for by hand. A team with no manager is on Auto-Draft without any
   * flag (autoDraftOf), so nobody waits out a full clock for a seat nobody is in; the commissioner's Auto-Draft switch
   * turned off for such a team lists it here, and it keeps the draft's own clock. Set by the engine (setAutoDraft),
   * never from a client's options bag. A team that later gets a manager is on the normal clock either way.
   */
  openTeamsOnClock?: string[];
  /**
   * Autopilot (Best Ball 40 plan D1, Oct 15 2026): a team whose clock runs out on this many of its picks in a row goes
   * on auto-draft ("missed"), in a live or a slow draft. Unset, a live draft's first miss does it and a slow draft's
   * never does (autopilotThresholdOf).
   */
  autopilotAfterMisses?: number;
  /**
   * Auto-Draft After Missed Picks set to Never (Fantrax parity, Nov 17 2026): missing a pick never puts a team on
   * auto-draft, in a live draft too. Stored only as true; a count in autopilotAfterMisses wins over it. With neither
   * stored the draft keeps the standard (autopilotThresholdOf).
   */
  autopilotNever?: boolean;
  /**
   * Pick at Once for Managers Not in the Room (Fantrax parity, Nov 17 2026): in a live draft, a team none of whose
   * managers is in the draft room when its turn comes is picked for after the auto-draft countdown instead of its full
   * clock. Stored only as true; read it with picksForAbsent, which also asks for a live clock and no skipped picks.
   */
  pickForAbsent?: boolean;
  /** The pick the engine put on the short clock because nobody was in the room for it, set by the engine, never from a client's options bag: its clock running out is not a missed pick. */
  absentPickNo?: number;
  /** The engine's count of each team's misses in a row toward autopilotAfterMisses; the manager's own pick clears it. */
  missStreak?: Record<string, number>;
  /**
   * Open teams draft themselves (Best Ball 40 plan D2, Oct 15 2026): in a public room every team with no manager has
   * its picks made the moment it comes up. That covers the open teams at the start and a team whose manager is removed
   * mid-draft, from its next turn. Set by the server for a room's draft, never from a client's options bag.
   */
  autodraftOpenTeams?: boolean;
  /**
   * The Opening Day backstop (Best Ball 40 plan D4, Oct 15 2026), set by the server on a public room's draft, never
   * from a client's options bag: when its members were warned, and when every team went on auto-draft for the rest of
   * the draft. From backstopAt on, nobody can switch auto-draft off.
   */
  backstopWarnedAt?: string;
  backstopAt?: string;
  /**
   * A public room's house teams (Best Ball 40 plan E7), set by the server on the room's draft in the transaction that
   * passes the vote, never from a client's options bag. The copy of settings.room.houseTeams that a write of the whole
   * settings object from an older read can't drop; houseTeamsOf (shared/hosted/publicRooms.ts) reads both.
   */
  houseTeams?: string[];
  /**
   * The Football Playoff Draft's room lines already posted (spec 5.6, D6b), set by the server, never from a client's
   * options bag: the last round recapped, whether the first kicker line went out, and whether the completion lines did.
   */
  fbLines?: FbLinesPosted;
  /**
   * The round-one (or nomination) order is still to be drawn at random, set by the
   * server, never from a client's options bag: the order on the row is the seat order until the last team is claimed
   * or the draft starts. Any order the commissioner sets clears it.
   */
  orderDrawPending?: boolean;
  /**
   * Draft Room Settings: where picks come
   * from, whether a phone pick waits for the commissioner, The Pick Is In on the TV, and what the TV shows. Saved by the
   * commissioner's own route, never from a client's options bag. Read it with roomSettingsOf.
   */
  room?: DraftRoomSettingsBag;
  /**
   * The draft's start is under way (DS12): prepareDraftStart stamps the instant (ms) before it cuts keepers, draws a
   * waiting order and settles protected picks and swap rights, and the order tools, the lottery and Draft Settings
   * refuse while it holds (draftStarting). Set by the server only.
   */
  startingAt?: number;
  /**
   * Until Rosters Are Full: the draft runs on the picks teams
   * hold, then one pick per team per round for every team with an open spot. The engine adds rounds to the row as it goes
   * and ends the draft once every team is full or out. Implies skipFull.
   */
  untilFull?: boolean;
  /** Skip a full team's picks (Draft Setup, When a Team Is Full: Skip Its Picks): a team whose active and bench spots are full makes no more picks. */
  skipFull?: boolean;
  /** A pass ends the team's draft: its later picks are skipped until the commissioner puts it back in. */
  passEnds?: boolean;
  /** Into a Roster Spot (Draft Setup): each pick goes into its best open spot, placed by the server (draftRun.bestSpot). */
  placeInSlot?: boolean;
  /**
   * The draft is the season's whole board (Draft Setup, Fixed Number of Rounds): the season's pick rows past its last
   * round (an import's rounds 8 to 30) come off the board and are spent with the rest when it ends.
   */
  spendsSeasonPicks?: boolean;
  /** The teams that passed and are out of the draft (passEnds), set by the engine, never from a client's options bag. */
  passedOut?: string[];
  /** The roster spot each pick went to (placeInSlot, or a pick the fill put in a Minors spot), by pick number; set by the engine. */
  pickSlots?: Record<string, string>;
  /** What each team held when the draft started, for the full-roster rule (draftRun.FillBase); set by the engine at the start. */
  fillBase?: FillBase;
}

/** How long a start's mark holds when the start never finished and could not clear it (a crash mid-start). */
export const DRAFT_STARTING_HOLD_MS = 10 * 60_000;

/**
 * Is this scheduled draft in the middle of its start (DS12)? Between the steps before the start (protected picks and
 * swap rights settle on the order then) and the start itself the draft still reads "scheduled", so the order tools
 * check this too. A mark older than DRAFT_STARTING_HOLD_MS, or from another clock, no longer holds. Pure.
 */
export function draftStarting(draft: { status?: string | null; poolFilter?: unknown; options?: DraftOptions | null } | null | undefined, nowMs: number): boolean {
  const at = Number(draftOptionsOf(draft).startingAt);
  return draft?.status === "scheduled" && Number.isFinite(at) && Math.abs(nowMs - at) < DRAFT_STARTING_HOLD_MS;
}

/** What the order tools and Draft Settings say while a draft is starting (DS12). */
export const DRAFT_STARTING_MESSAGE = "The draft is starting, so its order and settings are locked.";

/**
 * A random draft order waits for a full league. A dynasty,
 * keeper or redraft draft that asks for a random order while any team has no manager is drawn when the last team is
 * claimed, or when the draft starts with teams still open. A public room fills and orders itself. An offline draft
 * never waits (DS2): its first entered pick starts it, so a draw then would move every slot off the team the board
 * showed. Its random order is drawn when it is set up.
 */
export function randomOrderWaits(i: { seasonKind: boolean; publicRoom: boolean; openSeats: number; offline?: boolean }): boolean {
  return i.seasonKind && !i.publicRoom && !i.offline && i.openSeats > 0;
}

/**
 * Is this draft's order still waiting for its random draw (randomOrderWaits)? Only a scheduled draft waits: the start
 * draws it, and any order the commissioner sets ends the wait. Until then the order on the row is the seat order, not
 * the order the teams will pick in. Pure.
 */
export function orderDrawWaits(draft: { status?: string | null; poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): boolean {
  return draft?.status === "scheduled" && !!draftOptionsOf(draft).orderDrawPending;
}

/** What the order panel says while the draw waits: "Drawn at random when every team is claimed (3 of 24 so far)". */
export function orderDrawPendingLine(claimed: number, teams: number): string {
  return `Drawn at random when every team is claimed (${claimed} of ${teams} so far)`;
}

/** What fbRoomLinesDue (shared/hosted/fbPlayoffDraft.ts) has posted in one draft's room. */
export interface FbLinesPosted { round: number; kicker: boolean; done: boolean }

/**
 * Is this team on Auto-Draft, and why? The one rule the engine's clock and every screen read. "chosen": its manager, or
 * the commissioner for it, switched it on. "missed": its clock ran out. "open": it has no manager, so its
 * picks go in after the Auto-Draft countdown instead of the whole pick clock (ten open teams on a one minute clock held
 * a 28 round draft for more than four hours), unless the commissioner chose to pick for it by hand (openTeamsOnClock).
 * Null: the draft's own clock. `team` carries its manager, null for an open team. Pure.
 */
export type AutoDraftWhy = "chosen" | "missed" | "open";
export function autoDraftOf(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined, team: { id: string; userId?: string | null } | null | undefined): AutoDraftWhy | null {
  if (!team) return null;
  const o = draftOptionsOf(draft);
  const flag = o.autoDraft?.[team.id];
  if (flag) return flag;
  return !team.userId && !(o.openTeamsOnClock ?? []).includes(team.id) ? "open" : null;
}

/**
 * Is this team on auto-pick, and why: on Auto-Draft for any
 * reason (autoDraftOf), or "queue" when its manager has Auto-Pick From My Queue on (instantPick: the top queued player
 * goes in the moment the team is up). Null: someone picks by hand. Pure.
 */
export type AutoPickWhy = AutoDraftWhy | "queue";
export function autoPickOf(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined, team: { id: string; userId?: string | null } | null | undefined): AutoPickWhy | null {
  const why = autoDraftOf(draft, team);
  if (why || !team) return why;
  return draftOptionsOf(draft).instantPick?.[team.id] ? "queue" : null;
}

/** Why an Auto-Draft switch is refused (autoDraftSwitchTarget). */
export type AutoDraftSwitchRefusal = "commissioner_only" | "team_not_found" | "no_team";

/**
 * Which team an Auto-Draft switch sets, and whether it is another manager's: with no team named, the
 * caller's acting team; a team of the caller's own; or, for the commissioner (a co-commissioner too), any team in the
 * league, open or managed. The one rule the website's switch and the app's (write and read) ask. Pure.
 */
export function autoDraftSwitchTarget(
  caller: { mineId: string | null; ownedIds: readonly string[]; isCommissioner: boolean; teamIds: readonly string[] },
  named: string | null | undefined,
): { franchiseId: string; forOther: boolean } | { refused: AutoDraftSwitchRefusal } {
  const team = typeof named === "string" && named ? named : null;
  if (team != null && !caller.ownedIds.includes(team)) {
    if (!caller.isCommissioner) return { refused: "commissioner_only" };
    if (!caller.teamIds.includes(team)) return { refused: "team_not_found" };
    return { franchiseId: team, forOther: true };
  }
  if (!caller.mineId) return { refused: "no_team" };
  return { franchiseId: team ?? caller.mineId, forOther: false };
}

/** A team as the Auto-Draft readers take it: its id, name and manager (null for an open team). */
export interface AutoDraftTeam { id: string; name?: string | null; userId?: string | null }

/**
 * A draft's open teams, counted the way the screens say them: on Auto-Draft, or waiting for the commissioner to pick
 * (openSeatsStartLine takes the two numbers). Only teams in the draft's order count. None in a public room, whose open
 * teams draft themselves the moment they come up (autodraftOpenTeams), with no countdown to speak of. Pure.
 */
export function openSeatCounts(draft: { draftOrder?: unknown; poolFilter?: unknown; options?: DraftOptions | null } | null | undefined, teams: readonly AutoDraftTeam[]): { auto: number; byHand: number } {
  if (draftOptionsOf(draft).autodraftOpenTeams) return { auto: 0, byHand: 0 };
  const order = new Set(Array.isArray(draft?.draftOrder) ? (draft!.draftOrder as string[]) : []);
  const open = teams.filter((t) => order.has(t.id) && !t.userId);
  const auto = open.filter((t) => autoDraftOf(draft, t) != null).length;
  return { auto, byHand: open.length - auto };
}

export const AUTO_DRAFT_TEAMS_TITLE = "Auto-Draft Teams";
/** The commissioner's Auto-Draft Teams sheet, under its title. */
export const autoDraftTeamsIntro = (): string =>
  `A team on Auto-Draft is picked for ${AUTO_DRAFT_MS / 1000} seconds after it comes up, from its queue and then the best player available. A team with no manager starts on it. Turn it off for a team to pick for it yourself on the full clock.`;

/**
 * The Auto-Draft Teams sheet's rows: every team in draft order, whether it is on Auto-Draft (autoDraftOf)
 * and the line under its name. Pure.
 */
export function autoDraftTeamRows(draft: { draftOrder?: unknown; poolFilter?: unknown; options?: DraftOptions | null } | null | undefined, teams: readonly AutoDraftTeam[]): { id: string; label: string; on: boolean; note: string }[] {
  const order = Array.isArray(draft?.draftOrder) ? (draft!.draftOrder as string[]) : [];
  const byId = new Map(teams.map((t) => [t.id, t]));
  const secs = AUTO_DRAFT_MS / 1000;
  return order.map((id, i) => {
    const team = byId.get(id) ?? { id };
    const why = autoDraftOf(draft, team);
    const note = !team.userId
      ? why ? `No manager. Picked for ${secs} seconds after it comes up.` : "No manager. Waits on the full clock for your pick."
      : why === "missed" ? "Its clock ran out, so Auto-Draft came on." : why === "chosen" ? "Auto-Draft is on for this team." : "";
    return { id, label: `${i + 1}. ${team.name ?? "Team"}`, on: why != null, note };
  });
}

/** The range Autopilot After Misses may take. */
export const AUTOPILOT_MISSES_MIN = 1;
export const AUTOPILOT_MISSES_MAX = 10;

/**
 * What happens to a Playoff Draft or Long Ball seat nobody claimed when the draft starts:
 * "remove" (the default) drops the team, "autodraft" keeps it as a team FanRanked drafts for.
 */
export type OpenSeatsMode = "remove" | "autodraft";

/** The kinds that draft only with the teams that were claimed and so carry the Open Seats setting,
 *  from the kind registry. Dynasty keeps open seats for later managers.
 */
export const CLAIMED_ONLY_KINDS: ReadonlySet<string> = new Set(kindsWhere((k) => k.claimedOnly));
export const isClaimedOnlyKind = (kind: string | null | undefined): boolean => CLAIMED_ONLY_KINDS.has(String(kind ?? ""));
export function openSeatsModeOf(settings: any): OpenSeatsMode {
  return settings?.game?.openSeats === "autodraft" ? "autodraft" : "remove";
}

/**
 * What the draft screens say about unclaimed seats at the start, from the league's Open Seats setting
 *. A full-season league keeps every
 * team, and an unclaimed one is on Auto-Draft: with `openCount` given, the line says how many; without it, or with none open, it is empty.
 * `byHand`: the open teams the commissioner switched Auto-Draft off for, which wait for a pick on the full clock
 * (`openCount` leaves them out). Pure.
 */
export function openSeatsStartLine(kind: string | null | undefined, mode: OpenSeatsMode | null | undefined, openCount?: number | null, byHand?: number | null): string {
  if (!isClaimedOnlyKind(kind)) {
    const n = Number(openCount ?? 0);
    const hand = Number(byHand ?? 0);
    if (!isSeasonKind(kind) || !(n > 0 || hand > 0)) return "";
    const secs = AUTO_DRAFT_MS / 1000;
    const auto = n === 1 ? `1 open seat is on Auto-Draft: its picks go in ${secs} seconds after it comes up.`
      : n > 1 ? `${n} open seats are on Auto-Draft: each one's picks go in ${secs} seconds after it comes up.` : "";
    const waits = hand === 1 ? "1 open seat waits for the commissioner to pick." : hand > 1 ? `${hand} open seats wait for the commissioner to pick.` : "";
    return [auto, waits].filter(Boolean).join(" ");
  }
  return mode === "autodraft" ? "Open seats are drafted automatically." : "Unclaimed seats are removed when the draft starts.";
}

/**
 * The line that tells a full-season league that an open seat can still be taken once the draft is running: the join rule (shared/hosted/join.ts joinBlockedByDraft) seats a manager on an open team while the
 * draft runs, with no pause, and the team's picks are his from then on (draftEngine.lateClaimTakesClock). Empty with no
 * open seat, and for the kinds whose open seats do not stay. Pure.
 */
export function openSeatsClaimLine(kind: string | null | undefined, openCount: number | null | undefined): string {
  return isSeasonKind(kind) && Number(openCount ?? 0) > 0 ? OPEN_SEAT_CLAIM_LINE : "";
}
/** DR7: what a full-season league is told about an open team once its draft runs. */
export const OPEN_SEAT_CLAIM_LINE = "A manager can still claim an open team once the draft is running and makes that team's picks from then on.";

/**
 * A draft a full-season league cannot schedule in its offseason (DRAFT-2): a startup, rookie or MLB-only draft opens
 * next season, so the rollover comes first (it advances the season year and the league to predraft). Scheduling one
 * before it moved the league to predraft on the old year and shut the rollover off. Supplemental and MiLB (reserve)
 * drafts stay open. Null when allowed. Pure.
 */
export function offseasonDraftProblem(league: { kind?: string | null; state?: string | null; seasonYear: number }, type: string | null | undefined): string | null {
  if (league.state !== "offseason" || !isSeasonKind(league.kind)) return null;
  if (type === "supplemental" || type === "reserve") return null;
  return `Roll the league over to ${Number(league.seasonYear) + 1} first (Settings › Offseason › Season Rollover), then schedule the rookie draft.`;
}

/**
 * Whether a draft runs on the season's pick rows (DS5): a full-season league's startup or rookie draft held pick by
 * pick (snake, linear or offline). Pick rows are keyed by season, round and original team, and the draft engine reads
 * the league's current season's rows for these two types (ownerForPick, pickRowsFor). A MiLB or supplemental draft
 * never reads them, an auction has no pick rows, and a fun kind makes none. Pure.
 */
export function usesPickRows(d: { seasonKind: boolean; type: string | null | undefined; format?: string | null }): boolean {
  return d.seasonKind && (d.type === "startup" || d.type === "rookie") && d.format !== "auction";
}

/**
 * Why a second pick-row draft cannot be scheduled in the same season, naming the draft that
 * already uses the season's picks. Both would read and spend the same pick rows, so a startup trade would carry into the
 * rookie draft and its picks would show as used. `scheduled`: the other draft has not started, so cancelling it is a way out.
 */
export function pickRowDraftClashMessage(x: { existing: string; next: string; season: number; scheduled: boolean }): string {
  const name = (t: string) => (t === "rookie" ? "rookie draft" : "startup draft");
  const what = x.existing === x.next ? `a second ${name(x.next)}` : `a ${name(x.next)}`;
  const way = x.scheduled ? `Cancel the ${name(x.existing)} first, or schedule this draft after the rollover to ${x.season + 1}.` : `Schedule this draft after the rollover to ${x.season + 1}.`;
  return `The ${x.season} ${name(x.existing)} already uses this season's draft picks, so ${what} cannot run in ${x.season}: both would use the same picks. ${way}`;
}

/** How far ahead of now a draft's start must be when it is scheduled or moved (DS1): at least a minute out. */
export const DRAFT_START_LEAD_MS = 60_000;

/**
 * A start time that is not at least DRAFT_START_LEAD_MS ahead of now (DS1): a past time would start the draft on the
 * clock worker's next tick, with nobody in the room. Scheduling a draft and Change Time both refuse it. Null when the
 * time is far enough out. Pure.
 */
export function pastStartProblem(at: Date | string | number, nowMs: number): string | null {
  return new Date(at).getTime() <= nowMs + DRAFT_START_LEAD_MS ? "Pick a start time in the future" : null;
}

/**
 * A full-season league's startup draft set on or after the first scored day of its season, read
 * from the league's calendar (its saved dates over the season's defaults). The create wizard asks draftStartProblem
 * with the calendar it built; scheduling and moving a draft ask this. Null for other draft types, other kinds and no
 * start time. Pure.
 */
export function startupDraftLateProblem(league: { kind?: string | null; mode?: string | null; seasonYear: number; settings?: any }, type: string | null | undefined, scheduledAt: Date | string | null | undefined): string | null {
  if ((type ?? "startup") !== "startup" || !isSeasonKind(league.kind) || !scheduledAt) return null;
  return draftStartProblem(scheduledAt, resolveCalendar(league.settings?.calendar, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season"));
}

/**
 * The draft chat line when a draft starts with teams that draft themselves (D2 open teams, or open seats kept as
 * auto-drafted teams): how many are open teams and how many are a public room's house teams (E7), which Frank drafts.
 * Pure.
 */
export function autodraftStartLine(teams: number, open: number, house: number): string {
  const openText = open === 1 ? "One open team is drafted automatically." : `${open} open teams are drafted automatically.`;
  const houseText = house === 1 ? "One house team is drafted by the computer." : `${house} house teams are drafted by the computer.`;
  return `Draft started with ${teams} teams. ${[house > 0 ? houseText : "", open > 0 || house === 0 ? openText : ""].filter(Boolean).join(" ")}`;
}

/** How long an auto-drafting team's clock runs: a short countdown, then the pick. */
export const AUTO_DRAFT_MS = 2_000;

/**
 * A slow draft runs a pick clock over 15 minutes (LIVE_CLOCK_MAX_SECONDS, the live/slow line funDraftClock.ts
 * draws). A missed pick in one is autodrafted on its own and the next manager gets the normal clock; only a live
 * draft puts the team on the two-second rapid mode after a miss (WP10 10.19, Oct 3 2026).
 */
export function isSlowDraft(draft: { pickClockSeconds: number | null | undefined }): boolean {
  return Number(draft.pickClockSeconds ?? 0) > LIVE_CLOCK_MAX_SECONDS;
}

/**
 * How many of its picks in a row a team may miss before it goes on auto-draft, or null when missing never does it
 * (D1): the draft's own autopilotAfterMisses, else a live draft's first miss and never in a slow
 * draft (WP10 10.19).
 */
export function autopilotThresholdOf(draft: { pickClockSeconds: number | null | undefined; poolFilter?: unknown; options?: DraftOptions | null }): number | null {
  const { autopilotAfterMisses: n, autopilotNever, skipOnExpiry } = draftOptionsOf(draft);
  if (isAutopilotCount(n)) return n;
  // Never: the commissioner's choice, in a live draft too.
  if (autopilotNever === true) return null;
  // A skipped pick is the league's chosen answer to a missed clock, so only a threshold it set puts the team on auto-draft.
  return isSlowDraft(draft) || skipOnExpiry ? null : 1;
}

/** A count Auto-Draft After Missed Picks may hold: a whole number in its range. Anything else in the row is no choice. */
function isAutopilotCount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= AUTOPILOT_MISSES_MIN && n <= AUTOPILOT_MISSES_MAX;
}

// ── Auto-Draft After Missed Picks, and picking for managers who are away (Fantrax parity, Nov 17 2026) ──────────────

/** Auto-Draft After Missed Picks as the commissioner chose it: the standard (nothing stored), Never, or a count. */
export type AutopilotChoice = "standard" | "never" | number;

/** The draft's choice. A stored count wins over Never, as autopilotThresholdOf reads them. */
export function autopilotChoiceOf(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): AutopilotChoice {
  const o = draftOptionsOf(draft);
  if (isAutopilotCount(o.autopilotAfterMisses)) return o.autopilotAfterMisses;
  return o.autopilotNever === true ? "never" : "standard";
}

/** A choice as a form sends it ("standard", "never", or a count as a number or its digits), or null when it is none of them. */
export function parseAutopilotChoice(raw: unknown): AutopilotChoice | null {
  if (raw === "standard" || raw === "never") return raw;
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
  return isAutopilotCount(n) ? n : null;
}

/** The choice as the options bag stores it: both keys, each undefined when it is not the one chosen, so a save clears the other. */
export function autopilotOptionsFor(choice: AutopilotChoice): { autopilotAfterMisses: number | undefined; autopilotNever: true | undefined } {
  return { autopilotAfterMisses: typeof choice === "number" ? choice : undefined, autopilotNever: choice === "never" ? true : undefined };
}

/** Whether the draft's choice changes anything: its threshold against the one the same draft has with nothing stored. */
export function autopilotOffStandard(draft: { pickClockSeconds: number | null | undefined; poolFilter?: unknown; options?: DraftOptions | null }): boolean {
  const { autopilotAfterMisses: _count, autopilotNever: _never, ...rest } = draftOptionsOf(draft);
  return autopilotThresholdOf(draft) !== autopilotThresholdOf({ pickClockSeconds: draft.pickClockSeconds, options: rest });
}

/**
 * The drafts whose commissioner sets Auto-Draft After Missed Picks: any draft that picks in turn on a clock. An offline
 * draft has no clock, and an auction's nominations and bids run on the auction's own clocks with no auto-draft.
 */
export const autopilotOffered = (draft: { mode?: string | null }, auction: boolean): boolean => !auction && (draft.mode === "live" || draft.mode === "slow");

/** Pick at Once for Managers Not in the Room is for a live draft: everyone is expected in the room at once. */
export const pickForAbsentOffered = (draft: { mode?: string | null }, auction: boolean): boolean => !auction && draft.mode === "live";

/**
 * Does this draft pick at once for a team whose managers are not in the room? The option, on a live clock, in a draft
 * that does not skip picks (a skipped pick waits for its manager, so the two never run together).
 */
export function picksForAbsent(draft: { mode?: string | null; pickClockSeconds: number | null | undefined; poolFilter?: unknown; options?: DraftOptions | null }): boolean {
  const o = draftOptionsOf(draft);
  return o.pickForAbsent === true && !o.skipOnExpiry && !isOfflineDraft(draft) && !isSlowDraft(draft);
}

/** What the room tells every manager before a draft that picks for absent managers starts. */
export const ABSENT_PICK_NOTE = "Be in the room when your turn comes: a team with no manager here is picked for right away.";

/** The draft types that may skip a pick: the startup and rookie drafts a commissioner runs in the live room. Offline
 *  has no clock, an auction no picks in turn, a supplemental draft already passes on an empty queue. */
export const skipOnExpiryOffered = (draft: { mode?: string | null; type?: string | null }, auction: boolean): boolean =>
  !isOfflineDraft(draft) && seasonDraftInLiveRoom(draft, auction);

/** The drafts that may hold rosters equal: a full-season league's startup draft on a clock. A rookie draft's picks are
 *  traded to be spent, an auction fills every team's spots already, and an offline draft's results are what they were. */
export const equalRostersOffered = (draft: { mode?: string | null; type?: string | null }, auction: boolean): boolean =>
  draft.type === "startup" && !isOfflineDraft(draft) && seasonDraftInLiveRoom(draft, auction);

/**
 * Who takes a pick whose owner already has a full roster, or null when it stays put. `filled` counts each team's board
 * slots with a player or a spent pick in them (a keeper's included) and `open` the picks it holds still to be made.
 * Every slot on the board is one or the other, so while a team is full with a pick left, some team is short: the one
 * furthest short takes it, the earliest in the draft order on a tie.
 */
export function equalRosterReceiver(x: { owner: string; rounds: number; order: readonly string[]; filled: Readonly<Record<string, number>>; open: Readonly<Record<string, number>> }): string | null {
  if ((x.filled[x.owner] ?? 0) < x.rounds) return null;
  let best: string | null = null;
  let most = 0;
  for (const id of x.order) {
    const short = x.rounds - (x.filled[id] ?? 0) - (x.open[id] ?? 0);
    if (short > most) { best = id; most = short; }
  }
  return best;
}

/** The room's chat line when a full team's pick moves to a team that is short. */
export function equalRosterLine(from: string, to: string, pick: string, rounds: number): string {
  return `${from} has ${rounds} players, so pick ${pick} goes to ${to}.`;
}

/** The skipped picks still owed, lowest first. */
export function owedPicksOf(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): number[] {
  const list = draftOptionsOf(draft).owedPicks;
  return Array.isArray(list) ? [...list].sort((a, b) => a - b) : [];
}

/**
 * Does the pick on the clock skip, rather than autopick, when its clock runs out (Skip the Pick When the Clock Expires)?
 * Only in a draft that skips, only the first time it runs out (a pick already owed is on its last clock), and only for a
 * team with a manager who may come back: an open seat, a phantom team and a team on auto-draft keep picking as they do in
 * every draft. `team` is the team on the clock, with its manager (null for an open seat). The rule the draft engine's
 * skipsOnExpiry applies; the live room words its clock from it (DC2, Nov 22 2026).
 */
export function pickSkipsOnExpiry(draft: { poolFilter?: unknown; options?: DraftOptions | null; currentPickNo?: number | null } | null | undefined, team: { id: string; userId?: string | null } | null | undefined): boolean {
  const o = draftOptionsOf(draft);
  if (!o.skipOnExpiry || !team || draft?.currentPickNo == null) return false;
  if (owedPicksOf(draft).includes(Number(draft.currentPickNo)) || o.autoDraft?.[team.id] || (o.phantoms ?? []).includes(team.id)) return false;
  return !!team.userId;
}

/** The skipped picks still owed, lowest first, less any a selection has filled since (the board is the word until the draft row catches up). */
export function openOwedPicks(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined, isPicked: (pickNo: number) => boolean): number[] {
  return owedPicksOf(draft).filter((pn) => !isPicked(pn));
}

/** A manager's owed picks the line above the room names: while the draft runs, every one but the pick on the clock. */
export function owedPicksElsewhere(myOwed: readonly number[], draft: { status?: string | null; currentPickNo?: number | null } | null | undefined): number[] {
  return draft?.status === "active" ? myOwed.filter((pn) => pn !== draft.currentPickNo) : [];
}

/**
 * Whether the room offers an overall pick in a trade (in-room pick trades, Sep 26 2026): a season league's pick that has
 * a pick row, not yet used or made, to a viewer with a team, before the draft is over.
 */
export function roomPickTradable(row: { used: boolean } | null | undefined, x: { picked: boolean; hasTeam: boolean; status: string | null | undefined; seasonLeague: boolean }): boolean {
  return !!row && !row.used && !x.picked && x.hasTeam && x.status !== "complete" && x.seasonLeague;
}

/** The room's chat line when a skipped pick is left owed. */
export function skippedPickLine(team: string, pick: string): string {
  return `${team} ran out of time at pick ${pick}. The draft moves on and ${team} can make that pick any time.`;
}

/** The line above the room for a manager who owes picks: "You owe pick 3.05." with what to do. */
export function owedPickLine(picks: readonly string[]): string {
  const first = picks[0];
  return picks.length > 1 ? `You owe ${picks.length} picks, starting with ${first}. Draft a player any time to make it.` : `You owe pick ${first}. Draft a player any time to make it.`;
}

/**
 * The selection Undo takes back. The last one on the board, unless the draft skips picks: a pick can land behind the
 * clock there, so it is the one made last. Keeper slots are never undone. Null when no pick has been made.
 */
export function undoTargetOf<T extends { pickNo: number; madeBy: string; createdAt?: Date | string | null }>(selections: readonly T[], draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): T | null {
  const at = (s: T) => (s.createdAt ? new Date(s.createdAt).getTime() : 0);
  const byTime = !!draftOptionsOf(draft).skipOnExpiry;
  return [...selections].filter((s) => s.madeBy !== "keeper").sort((a, b) => (byTime ? at(b) - at(a) : 0) || b.pickNo - a.pickNo)[0] ?? null;
}

/** The options bag of a draft row (pool_filter.options), or `{}`. */
/** Did this pick go onto his team's roster the moment it was made (rosters fill pick by pick, Dec 11 2026)? */
export function filledAtPick(o: Pick<DraftOptions, "rosterFillFrom" | "rosterFilledEarly">, pickNo: number): boolean {
  return o.rosterFillFrom != null && (pickNo >= o.rosterFillFrom || (o.rosterFilledEarly ?? []).includes(pickNo));
}

export function draftOptionsOf(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): DraftOptions {
  const pf: any = draft?.poolFilter;
  const o = (pf && typeof pf === "object" ? pf.options : null) ?? draft?.options ?? null;
  return o && typeof o === "object" ? (o as DraftOptions) : {};
}

export function orderKindOf(draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): DraftOrderKind {
  return draftOptionsOf(draft).order === "linear" ? "linear" : "snake";
}

/** What a draft row's reversal reads from: its third_round_reversal column and its options. */
type ReversalRow = { thirdRoundReversal?: boolean | null; poolFilter?: unknown; options?: DraftOptions | null };

/** The draft's reversal round, or null for none: the round in its options, else the third round when the row says so. */
export function reversalRoundOf(draft: ReversalRow): number | null {
  const round = draftOptionsOf(draft).reversalRound;
  if (typeof round === "number" && Number.isInteger(round) && round >= REVERSAL_ROUND_MIN) return round;
  return draft.thirdRoundReversal ? THIRD_ROUND : null;
}

/** A reversal round as a draft row stores it: the third round on its column, any other round in the options. */
export function storedReversal(round: number | null): { thirdRoundReversal: boolean; reversalRound?: number } {
  return round == null ? { thirdRoundReversal: false } : round === THIRD_ROUND ? { thirdRoundReversal: true } : { thirdRoundReversal: false, reversalRound: round };
}

/** The rounds a draft of `rounds` may reverse at, for the Reversal Round fields. */
export function reversalRoundChoices(rounds: number): number[] {
  const out: number[] = [];
  for (let r = REVERSAL_ROUND_MIN; r <= rounds; r++) out.push(r);
  return out;
}

/** A reversal round in a line of copy: "third-round reversal", "round 5 reversal". */
export function reversalText(round: number): string {
  return round === THIRD_ROUND ? "third-round reversal" : `round ${round} reversal`;
}

/** The order a draft row runs in, as the draft room names it: its reversal, else its order kind. */
export function roomOrderOf(draft: ReversalRow): OrderType {
  const round = reversalRoundOf(draft);
  return round != null ? reversalOrder(round) : orderKindOf(draft);
}

/** The order a draft row runs in, as the start of a line of copy ("Snake, 10 rounds, 1 minute clock"). */
export function orderLineOf(draft: ReversalRow): string {
  const round = reversalRoundOf(draft);
  return round != null ? `Snake with ${reversalText(round)}` : orderKindOf(draft) === "linear" ? "Linear" : "Snake";
}

/** franchiseForPick for a draft row: its order, reversal and order kind. */
export function franchiseForDraftPick(pickNo: number, draft: { draftOrder: unknown } & ReversalRow): string {
  return franchiseForPick(pickNo, draft.draftOrder as string[], reversalRoundOf(draft), orderKindOf(draft));
}

/** The clock for a round: the first matching round clock, else the draft's pick clock. */
export function clockSecondsForRound(pickClockSeconds: number, roundClocks: RoundClock[] | null | undefined, round: number): number {
  for (const rc of roundClocks ?? []) {
    if (round <= Number(rc.throughRound) && Number(rc.seconds) > 0) return Number(rc.seconds);
  }
  return pickClockSeconds;
}

/** Which franchise (from round-1 order) is on the clock for an overall pick. */
export function franchiseForPick(
  pickNo: number,
  draftOrder: string[],
  reversal: Reversal,
  orderKind: DraftOrderKind = "snake",
): string {
  const teamCount = draftOrder.length;
  const { round, slotInRound } = overallToRoundSlot(pickNo, teamCount);
  const reverse = orderKind === "linear" ? false : isReverseRound(round, reversal);
  const idx = reverse ? teamCount - slotInRound : slotInRound - 1;
  return draftOrder[idx];
}

/** Total picks in a draft. */
export function totalPicks(rounds: number, teamCount: number): number {
  return rounds * teamCount;
}

// ── Clock math with overnight pause windows ──────────────────────────────────
//
// Slow drafts pause overnight (FR-DFT-1): the pick clock does not run between
// pauseStartMinutes and pauseEndMinutes (league-local minutes of day). The
// deadline is computed by walking forward from the start time, spending clock
// seconds only inside active windows. DST is handled by re-deriving the local
// minutes-of-day at every step boundary via Intl (America/New_York etc).

// One formatter per zone and kind: the clock walks minute by minute and each step reads the zone's time,
// so building a new Intl.DateTimeFormat per step made a long walk (a draft's pick times) slow. Same output.
const ZONE_FORMATS = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(timezone: string, kind: "time" | "weekday"): Intl.DateTimeFormat {
  const key = `${kind}|${timezone}`;
  let fmt = ZONE_FORMATS.get(key);
  if (!fmt) {
    fmt = kind === "time"
      ? new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "numeric", hourCycle: "h23" })
      : new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" });
    ZONE_FORMATS.set(key, fmt);
  }
  return fmt;
}

/** League-local minutes-of-day (0..1439) for a UTC instant. */
export function localMinutesOfDay(utcMs: number, timezone: string): number {
  const fmt = zoneFormat(timezone, "time");
  const parts = fmt.formatToParts(new Date(utcMs));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

/** League-local weekday (0 = Sunday .. 6 = Saturday) for a UTC instant. */
export function localWeekday(utcMs: number, timezone: string): number {
  const fmt = zoneFormat(timezone, "weekday");
  const w = fmt.formatToParts(new Date(utcMs)).find((p) => p.type === "weekday")?.value ?? "Sun";
  const idx = DAY_SHORT.indexOf(w);
  return idx < 0 ? 0 : idx;
}

/** Whether a local minutes-of-day value falls inside the pause window.
 *  Window may wrap midnight (e.g. 23:00 -> 08:00). Start inclusive, end exclusive. */
export function isPausedAt(
  minutesOfDay: number,
  pauseStartMinutes: number,
  pauseEndMinutes: number,
): boolean {
  if (pauseStartMinutes === pauseEndMinutes) return false; // degenerate: no pause
  if (pauseStartMinutes < pauseEndMinutes) {
    return minutesOfDay >= pauseStartMinutes && minutesOfDay < pauseEndMinutes;
  }
  // wraps midnight
  return minutesOfDay >= pauseStartMinutes || minutesOfDay < pauseEndMinutes;
}

/** The days off a clock can read: weekday numbers, 0 = Sunday to 6 = Saturday. */
const pauseDaysOf = (days: number[] | null): number[] => (days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);

/**
 * Compute the deadline (UTC ms) for a pick clock started at `startMs` with
 * `clockSeconds` of active time, skipping the overnight pause window.
 * Pass null pause bounds for no pause (live drafts). Walks in minute steps
 * so DST transitions land on the right side of the window; precision to the
 * minute is more than enough for hours-scale slow clocks, and second-scale
 * live clocks never define pause windows.
 */
export function computePickDeadline(
  startMs: number,
  clockSeconds: number,
  pauseStartMinutes: number | null,
  pauseEndMinutes: number | null,
  timezone: string,
  pauseDays: number[] | null = null,
): number {
  const days = pauseDaysOf(pauseDays);
  const hasWindow = pauseStartMinutes != null && pauseEndMinutes != null;
  if (!hasWindow && days.length === 0) {
    return startMs + clockSeconds * 1000;
  }
  const MIN = 60_000;
  let remainingMs = clockSeconds * 1000;
  let t = startMs;
  // Hard bound: clock time + up to CLOCK_PAUSE_LIMIT_DAYS of pauses. Prevents infinite loops on pathological
  // configs; validation (clockFitProblem) refuses every clock that could need more, so no accepted pick stops here.
  const hardStop = startMs + remainingMs + CLOCK_PAUSE_LIMIT_DAYS * 24 * 60 * MIN;
  while (remainingMs > 0 && t < hardStop) {
    // Walk to the next whole minute: a 60-second live pick
    // started at 10:59:30 PM burns 30 seconds, sleeps, and burns the other 30 after the window, instead of
    // running a full minute into the sleep. Zone offsets are whole minutes, so UTC minute edges are local ones.
    const toEdge = MIN - (t % MIN);
    if (isFrozenAt(t, pauseStartMinutes, pauseEndMinutes, timezone, days)) {
      t += toEdge; // paused: time passes, clock doesn't burn
      continue;
    }
    const step = Math.min(remainingMs, toEdge);
    t += step;
    remainingMs -= step;
  }
  return t;
}

/** The most frozen time a pick deadline's walk may skip (computePickDeadline): pauses past it are not walked. */
export const CLOCK_PAUSE_LIMIT_DAYS = 14;

/**
 * Why a slow clock this long cannot run with this overnight pause and these days off, or null (DR-03, Dec 26 2026).
 * A pick needs at most this many calendar days: the running days its clock takes (a running day gives the day less
 * the pause), one more for where it starts, one for the clock change, and every day off in the weeks those running
 * days span. Its pauses must fit in CLOCK_PAUSE_LIMIT_DAYS, or the clock would run out with time left on it.
 */
export function clockFitProblem(clockSeconds: number, pauseStartMinutes: number | null, pauseEndMinutes: number | null, pauseDays: number[] | null): string | null {
  const days = pauseDaysOf(pauseDays);
  const daysOff = new Set(days).size;
  if (!(clockSeconds > 0) || daysOff >= 7) return null;
  const span = pauseStartMinutes == null || pauseEndMinutes == null || pauseStartMinutes === pauseEndMinutes ? 0
    : pauseStartMinutes < pauseEndMinutes ? pauseEndMinutes - pauseStartMinutes : 1440 - pauseStartMinutes + pauseEndMinutes;
  if (span === 0 && daysOff === 0) return null;
  const perDay = 1440 - span;
  if (perDay <= 0) return null; // the pause rule refuses this on its own
  const clockMinutes = clockSeconds / 60;
  const running = Math.ceil(clockMinutes / perDay) + 1;
  const worstDays = running + 1 + daysOff * Math.ceil(running / (7 - daysOff));
  if (worstDays * 1440 - clockMinutes <= CLOCK_PAUSE_LIMIT_DAYS * 1440) return null;
  return "This pick clock is too long for the overnight pause and days off: a pick could take weeks. Shorten the clock, the pause or the days off.";
}

/** Is the clock frozen at this instant: inside the daily window, or on a day off? */
export function isFrozenAt(
  utcMs: number,
  pauseStartMinutes: number | null,
  pauseEndMinutes: number | null,
  timezone: string,
  pauseDays: number[],
): boolean {
  if (pauseDays.length > 0 && pauseDays.length < 7 && pauseDays.includes(localWeekday(utcMs, timezone))) return true;
  if (pauseStartMinutes == null || pauseEndMinutes == null) return false;
  return isPausedAt(localMinutesOfDay(utcMs, timezone), pauseStartMinutes, pauseEndMinutes);
}

/**
 * Clock seconds still to burn between now and a deadline, skipping frozen
 * minutes: what a paused draft hands back to the pick on resume. The
 * inverse of computePickDeadline, to the minute.
 */
export function remainingClockSeconds(
  nowMs: number,
  deadlineMs: number,
  pauseStartMinutes: number | null,
  pauseEndMinutes: number | null,
  timezone: string,
  pauseDays: number[] | null = null,
): number {
  if (deadlineMs <= nowMs) return 0;
  const days = pauseDaysOf(pauseDays);
  const hasWindow = pauseStartMinutes != null && pauseEndMinutes != null;
  if (!hasWindow && days.length === 0) return Math.ceil((deadlineMs - nowMs) / 1000);
  const MIN = 60_000;
  let active = 0;
  let t = nowMs;
  while (t < deadlineMs) {
    const step = Math.min(MIN - (t % MIN), deadlineMs - t);
    if (!isFrozenAt(t, pauseStartMinutes, pauseEndMinutes, timezone, days)) active += step;
    t += step;
  }
  return Math.ceil(active / 1000);
}

/** The first instant at or after `startMs` the clock runs (SD6): past the overnight pause and any day off. */
export function firstUnfrozenAt(
  startMs: number,
  pauseStartMinutes: number | null,
  pauseEndMinutes: number | null,
  timezone: string,
  pauseDays: number[] | null = null,
): number {
  const days = pauseDaysOf(pauseDays);
  if ((pauseStartMinutes == null || pauseEndMinutes == null) && days.length === 0) return startMs;
  const MIN = 60_000;
  const hardStop = startMs + 14 * 24 * 60 * MIN;
  let t = startMs;
  while (t < hardStop && isFrozenAt(t, pauseStartMinutes, pauseEndMinutes, timezone, days)) t += MIN - (t % MIN);
  return t;
}

/**
 * When a pick's "most of your clock is gone" warning goes out (SD6): once three quarters of its clock time has burned,
 * frozen minutes skipped, so a pick that sleeps through the overnight pause is warned in the morning with a quarter of
 * its clock left, not overnight with half of it left. Without a pause it is three quarters of the way to the deadline.
 */
export function clockWarningAt(
  nowMs: number,
  deadlineMs: number,
  pauseStartMinutes: number | null,
  pauseEndMinutes: number | null,
  timezone: string,
  pauseDays: number[] | null = null,
): number {
  const days = pauseDaysOf(pauseDays);
  if ((pauseStartMinutes == null || pauseEndMinutes == null) && days.length === 0) return nowMs + (deadlineMs - nowMs) * 0.75;
  const left = remainingClockSeconds(nowMs, deadlineMs, pauseStartMinutes, pauseEndMinutes, timezone, days);
  return computePickDeadline(nowMs, left * 0.75, pauseStartMinutes, pauseEndMinutes, timezone, days);
}

// ── Autopick (FR-DFT-3) ──────────────────────────────────────────────────────

export interface AutopickInput {
  /** Franchise's ordered queue (player ids, best first). */
  queue: string[];
  /** Player ids already selected in this draft. */
  taken: Set<string>;
  /** Ranked pool (player ids, best first) for best-available fallback. */
  rankedPool: string[];
}

/** First queued player still available; else best available by rank; else null. */
export function autopickChoice({ queue, taken, rankedPool }: AutopickInput): string | null {
  for (const id of queue) if (!taken.has(id)) return id;
  for (const id of rankedPool) if (!taken.has(id)) return id;
  return null;
}

// ── Validation helpers ───────────────────────────────────────────────────────

export interface DraftConfigInput {
  teamCount: number;
  rounds: number;
  pickClockSeconds: number;
  mode: DraftMode;
  pauseStartMinutes: number | null;
  pauseEndMinutes: number | null;
  thirdRoundReversal?: boolean;
  /** The draft's type when it is known, for the options only some drafts offer. Unset reads as a startup draft. */
  type?: string | null;
  options?: DraftOptions | null;
  /** Playoff Draft and Long Ball: a live clock may sleep overnight too. */
  livePauseOk?: boolean;
}

/** A pick clock against its draft mode's bounds (live 15 seconds to 15 minutes, slow 15 minutes to 48 hours), or null.
 *  Scheduling checks the draft's clock and round clocks with it; Set Clock (setClock.ts) checks a running draft's. */
export function clockInBounds(mode: DraftMode, seconds: number): string | null {
  if (mode === "offline") return null; // no clock runs
  if (!Number.isInteger(seconds)) return PICK_CLOCK_WHOLE; // pick_clock_seconds is an integer column
  if (mode === "slow" && (seconds < LIVE_CLOCK_MAX_SECONDS || seconds > FUN_CLOCK_MAX_SECONDS)) return "Pick Clock must be from 15 minutes to 48 hours in a slow draft";
  if (mode === "live" && (seconds < FUN_CLOCK_MIN_SECONDS || seconds > LIVE_CLOCK_MAX_SECONDS)) return "Pick Clock must be from 15 seconds to 15 minutes in a live draft";
  return null;
}

export function validateDraftConfig(c: DraftConfigInput): string[] {
  const errs: string[] = [];
  if (c.teamCount < TEAM_COUNT_MIN || c.teamCount > TEAM_COUNT_MAX) errs.push(teamsRangeProblem({ min: TEAM_COUNT_MIN, max: TEAM_COUNT_MAX }));
  const rp = roundsProblem(c.rounds);
  if (rp) errs.push(rp);
  const clockErr = clockInBounds(c.mode, c.pickClockSeconds);
  if (clockErr) errs.push(clockErr);
  const hasStart = c.pauseStartMinutes != null;
  const hasEnd = c.pauseEndMinutes != null;
  if (hasStart !== hasEnd) errs.push("Pause From and Pause To must both be set");
  if (hasStart && hasEnd) {
    const s = c.pauseStartMinutes!;
    const e = c.pauseEndMinutes!;
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || s > 1439 || e < 0 || e > 1439) errs.push("pause minutes must be 0-1439");
    const span = s < e ? e - s : 1440 - s + e;
    if (span >= 20 * 60) errs.push("pause window cannot cover 20+ hours of the day");
    if (c.mode === "live" && !c.livePauseOk) errs.push("live drafts do not support pause windows");
    if (c.mode === "offline") errs.push("an offline draft has no clock to pause");
  }
  errs.push(...validateDraftOptions(c.options, c));
  if (c.mode === "slow" && errs.length === 0) {
    const clocks = [c.pickClockSeconds, ...(c.options?.roundClocks ?? []).map((rc) => Number(rc.seconds))];
    const fit = clockFitProblem(Math.max(...clocks), c.pauseStartMinutes, c.pauseEndMinutes, c.options?.pauseDays ?? null);
    if (fit) errs.push(fit);
  }
  return errs;
}

/** The options bag against the rest of the config. */
export function validateDraftOptions(o: DraftOptions | null | undefined, c: { rounds: number; mode: DraftMode; thirdRoundReversal?: boolean; type?: string | null }): string[] {
  const errs: string[] = [];
  if (!o) return errs;
  if (o.order != null && o.order !== "snake" && o.order !== "linear") errs.push("Draft Order must be snake or linear");
  if (o.order === "linear" && c.thirdRoundReversal) errs.push("third-round reversal needs a snake order");
  if (o.order === "linear" && o.reversalRound != null) errs.push("Reversal Round needs a snake order");
  if (o.reversalRound != null && c.thirdRoundReversal) errs.push("Reversal Round takes one round");
  const reversal = wholeNumberProblem("Reversal Round", o.reversalRound, REVERSAL_ROUND_MIN, Math.max(REVERSAL_ROUND_MIN, c.rounds));
  if (reversal) errs.push(reversal);
  if (c.mode === "offline" && (o.roundClocks?.length || o.pauseDays?.length || o.autopilotAfterMisses != null || o.skipOnExpiry || o.autopilotNever || o.pickForAbsent)) errs.push("an offline draft has no clock");
  if (o.autopilotNever && o.autopilotAfterMisses != null) errs.push("Auto-Draft After Missed Picks takes Never or a number, not both");
  if (o.pickForAbsent && c.mode === "slow") errs.push("Pick at Once for Managers Not in the Room is for live drafts");
  if (o.pickForAbsent && o.skipOnExpiry) errs.push("Pick at Once for Managers Not in the Room does not go with Skip the Pick When the Clock Expires");
  if (o.skipOnExpiry && !skipOnExpiryOffered({ type: c.type ?? "startup", mode: c.mode === "offline" ? null : c.mode }, false)) errs.push("Skip the Pick When the Clock Expires is for startup and rookie drafts");
  if (o.equalRosters && !equalRostersOffered({ type: c.type ?? "startup", mode: c.mode }, false)) errs.push("Equal Roster Size After the Draft is for startup drafts on a clock");
  const autopilot = wholeNumberProblem("Autopilot After Misses", o.autopilotAfterMisses, AUTOPILOT_MISSES_MIN, AUTOPILOT_MISSES_MAX);
  if (autopilot) errs.push(autopilot);
  for (const rc of o.roundClocks ?? []) {
    const through = Number(rc.throughRound);
    if (!Number.isInteger(through) || through < 1 || through >= c.rounds) errs.push("Early Rounds Through must end before the last round");
    const e = clockInBounds(c.mode, Number(rc.seconds));
    if (e) errs.push(`round clock: ${e}`);
  }
  if (o.pauseDays?.length) {
    if (c.mode === "live") errs.push("live drafts do not support days off");
    if (o.pauseDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) errs.push("Days Off must be days of the week");
    if (new Set(o.pauseDays).size >= 7) errs.push("the clock needs at least one day a week to run");
  }
  return errs;
}

/**
 * Clock by Round after the rounds change (DS11): each early-rounds clock ends before the last round, so one that
 * reaches the new last round ends a round earlier, one with no round left before the last goes, and two that land on
 * the same round keep the first. Unchanged when every clock still fits. Pure.
 */
export function clampRoundClocks(clocks: readonly { throughRound: number; seconds: number }[], rounds: number): { throughRound: number; seconds: number }[] {
  const out: { throughRound: number; seconds: number }[] = [];
  for (const rc of clocks) {
    const throughRound = Math.min(Number(rc.throughRound), rounds - 1);
    if (throughRound < 1 || out.some((o) => o.throughRound === throughRound)) continue;
    out.push(throughRound === Number(rc.throughRound) ? rc : { ...rc, throughRound });
  }
  return out;
}

/** A client bag reduced to the keys the engine understands, so nothing else lands in the row. */
export function normalizeDraftOptions(raw: any): DraftOptions {
  const out: DraftOptions = {};
  if (!raw || typeof raw !== "object") return out;
  if (raw.order === "linear") out.order = "linear";
  if (raw.reversalRound != null && raw.reversalRound !== "") out.reversalRound = Number(raw.reversalRound);
  if (Array.isArray(raw.roundClocks)) {
    const rcs = raw.roundClocks
      .filter((rc: any) => rc && Number.isFinite(Number(rc.throughRound)) && Number.isFinite(Number(rc.seconds)))
      .map((rc: any) => ({ throughRound: Number(rc.throughRound), seconds: Number(rc.seconds) }))
      .slice(0, 4);
    if (rcs.length) out.roundClocks = rcs;
  }
  if (Array.isArray(raw.pauseDays)) {
    const days = Array.from(new Set(raw.pauseDays.map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))) as number[];
    if (days.length) out.pauseDays = days.sort((a, b) => a - b);
  }
  if (raw.autopilotAfterMisses != null && raw.autopilotAfterMisses !== "") out.autopilotAfterMisses = Number(raw.autopilotAfterMisses);
  if (raw.autopilotNever === true) out.autopilotNever = true;
  if (raw.pickForAbsent === true) out.pickForAbsent = true;
  if (raw.skipOnExpiry === true) out.skipOnExpiry = true;
  if (raw.equalRosters === true) out.equalRosters = true;
  // Draft Setup: the rules a draft opts into; the engine's own keys (passedOut, pickSlots, fillBase) never come from here.
  if (raw.untilFull === true) out.untilFull = true;
  if (raw.skipFull === true || raw.untilFull === true) out.skipFull = true;
  if (raw.passEnds === true) out.passEnds = true;
  if (raw.placeInSlot === true) out.placeInSlot = true;
  if (raw.spendsSeasonPicks === true) out.spendsSeasonPicks = true;
  return out;
}
