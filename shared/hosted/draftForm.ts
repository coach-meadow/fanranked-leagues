/**
 * What the Schedule the Draft form knows about a full-season league before the commissioner types anything: whether the startup choice is really the league's yearly Keeper Draft, the
 * board its draft is ranked by, and the words about the pool and the rounds. Pure. The form's other starting values are
 * shared/hosted/draftHub.ts scheduleFormStart; these sit apart because they read the keeper rules, which already
 * import draftHub.
 */
import { keepersTakePicks, startupKeeperRoundsProblem } from "./keeperCost";
import { clockInBounds, pastStartProblem, startupDraftLateProblem } from "./draftMath";
import { isSeasonKind } from "./funRules";
import { isPublicRoom } from "./publicRooms";
import { keeperDraftOf } from "./leagueType";
import { keeperRules } from "./keeperRules";
import { boardModeForDraft, type PoolBoard } from "./preDraft";

/** A keeper league's yearly draft, not a startup: the rule is the league type's (leagueType.ts), read here for the form. */
export { keeperDraftOf };

/**
 * The board a draft freezes when it is scheduled (Rank Players By): the commissioner's choice when he sent one, else the
 * board that suits the league (preDraft.boardModeForDraft, where the default lives: season-long for a redraft league and
 * a keeper league keeping 5 or fewer). A MiLB draft has its own order, so no choice applies to it. `settings` are the
 * league's.
 */
export function draftBoardFor(draftType: string | null | undefined, leagueType: string | null | undefined, settings: unknown, chosen?: unknown): PoolBoard {
  const fits = boardModeForDraft(draftType, leagueType, settings);
  if (fits === "prospects") return "dynasty";
  return chosen === "season_long" || chosen === "dynasty" ? chosen : fits;
}

/** The choices of Rank Players By, the season-long board first. */
export const DRAFT_BOARD_CHOICES: readonly { value: PoolBoard; label: string }[] = [
  { value: "season_long", label: "Season-Long (this season's value)" },
  { value: "dynasty", label: "Dynasty (long-term value)" },
];
/** What the field's hint says. */
export const DRAFT_BOARD_HINT = "The order of the player list and of every automatic pick. Each manager can still sort his own list another way.";
const BOARD_WORDS: Record<PoolBoard, string> = { season_long: "season-long", dynasty: "dynasty" };

/** The form's facts about a league's startup choice. */
export interface ScheduleFormFacts {
  /** The board a startup draft is ranked by unless the commissioner picks the other one. */
  board: PoolBoard;
  /** The startup choice is this keeper league's yearly Keeper Draft (keeperDraftOf). */
  keeperDraft: boolean;
  /** Teams already hold players, so a startup draft's pool is everyone not on a roster. */
  holdsPlayers: boolean;
  /** Keepers per Team where each keeper takes one of his team's snake draft picks (keeperCost.keepersTakePicks), else 0. */
  keepersTakingPicks: number;
}

/** `league` is the form start's (draftHub.scheduleFormStart): the league's type, its contract mode and whether its teams hold players. */
export function scheduleFormFacts(league: { leagueType?: string | null; contract?: boolean; holdsPlayers?: boolean } | null | undefined, settings: unknown): ScheduleFormFacts {
  const i = { leagueType: league?.leagueType ?? null, contract: !!league?.contract, settings };
  const holdsPlayers = !!league?.holdsPlayers;
  return {
    board: draftBoardFor("startup", i.leagueType, i.settings),
    keeperDraft: keeperDraftOf({ type: "startup" }, { leagueType: i.leagueType, settings: i.settings }),
    holdsPlayers,
    keepersTakingPicks: holdsPlayers && !i.contract && keepersTakePicks(i.settings) ? keeperRules(i.settings).count : 0,
  };
}

/** A form with no league read: a new league's startup draft on the dynasty board. */
export const NO_FORM_FACTS: ScheduleFormFacts = { board: "dynasty", keeperDraft: false, holdsPlayers: false, keepersTakingPicks: 0 };

/**
 * The form's line about a startup draft's pool (DS7: a keeper league read "Pool is the full FanRanked dynasty board"
 * for a draft that leaves its kept players out). A league whose teams hold players drafts everyone not on a roster;
 * where keepers take picks, the line says so.
 */
export function startupPoolNote(facts: Pick<ScheduleFormFacts, "holdsPlayers" | "keepersTakingPicks">, board: PoolBoard, format: string): string {
  const ranked = `ranked by the ${BOARD_WORDS[board]} board`;
  if (!facts.holdsPlayers) return `Pool is every player, ${ranked}.`;
  if (facts.keepersTakingPicks > 0) return `Pool is every player not kept, ${ranked}.${format === "auction" ? "" : " Each keeper takes one of his team's picks, so a team makes one fewer pick for each player it keeps."}`;
  return `Pool is every player not on a roster, ${ranked}.`;
}

/**
 * The note under Rounds for a full-season league's startup snake draft (DS7): how the rounds meet the roster's
 * draftable spots (`spots`, setup.leagueStartupRounds), keepers counted where they take picks. Null when the rounds
 * fill the roster and nobody is kept, or when the numbers are not known.
 */
export function roundsFitNote(rounds: number, spots: number | null | undefined, keepers: number): string | null {
  const r = Number(rounds), n = Number(spots);
  if (!Number.isInteger(r) || r < 1 || !Number.isInteger(n) || n < 1) return null;
  const k = Math.max(0, Math.min(Math.floor(Number(keepers) || 0), r));
  const made = k > 0 ? `${r - k} pick${r - k === 1 ? "" : "s"} plus ${k} keeper${k === 1 ? "" : "s"}` : "";
  if (r === n) return k > 0 ? `${r} rounds fill the roster's ${n} spots: ${made}.` : null;
  const gap = Math.abs(n - r);
  return `The roster has ${n} spots to fill${k > 0 ? ", keepers included" : ""}. At ${r} round${r === 1 ? "" : "s"}${k > 0 ? ` (${made})` : ""} each team ends the draft ${gap} ${r < n ? "short" : "over"}.`;
}

/** The Schedule the Draft form's values as the server reads them, with the league facts its checks need. */
export interface ScheduleCheckInput {
  /** `largestRoster`: the most players any team holds (the league read's largestRoster), null when it was not sent. */
  league: { kind: string | null | undefined; mode?: string | null; seasonYear?: number | null; settings?: unknown; largestRoster?: number | null };
  /** `type` is the request's (startup, rookie, supplemental, reserve); `pickClockSeconds` the main clock, null or 0 when the box is blank. */
  draft: { type: string; format: "snake" | "auction"; mode: "live" | "slow" | "offline"; rounds: number; pickClockSeconds: number | null; scheduledAt: string | null };
  nowMs: number;
}

/** Each refusal the form can know before Schedule is pressed, by the field it sits under; null where that field is fine. */
export interface ScheduleFormProblems { rounds: string | null; start: string | null; clock: string | null }

/**
 * The refusals POST /leagues/:id/drafts would give for what the form holds. Each is the server's own check with the server's own
 * words (server/hosted/draftSetup.ts createDraftForLeague), asked with the same inputs, so the form can show it under its
 * field and hold Schedule: the pick clock against its style (validateDraftConfig's clockInBounds), the keeper rounds
 * guard (keeperCost.startupKeeperRoundsProblem), a start less than a minute out (pastStartProblem) and a startup draft on
 * or after the first scored day (startupDraftLateProblem). The server still runs every check. Pure.
 */
export function scheduleFormProblems(i: ScheduleCheckInput): ScheduleFormProblems {
  const { league, draft } = i;
  const season = isSeasonKind(league.kind);
  const offline = draft.mode === "offline";
  // The server reads a blank clock as its default, and an offline draft runs none; an auction checks its own clocks.
  const secs = Number(draft.pickClockSeconds);
  const clock = season && !offline && draft.format === "snake" && secs > 0 ? clockInBounds(draft.mode, secs) : null;
  const rounds = draft.type === "startup" && season && league.largestRoster != null
    ? startupKeeperRoundsProblem(league, draft.rounds, draft.format, league.largestRoster) : null;
  const at = offline && draft.format === "auction" ? null : draft.scheduledAt || null;
  const past = at ? pastStartProblem(at, i.nowMs) : null;
  const late = at && league.seasonYear != null && !isPublicRoom(league.settings)
    ? startupDraftLateProblem({ kind: league.kind, mode: league.mode, seasonYear: Number(league.seasonYear), settings: league.settings }, draft.type, at) : null;
  return { rounds, start: past ?? late, clock };
}
