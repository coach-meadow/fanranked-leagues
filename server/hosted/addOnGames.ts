/**
 * The seam for the side games a site plays beside its season leagues: the league code asks here by `league.kind` and
 * never imports a game, so it runs without any of them. Each game is one object in ./games; ./games/index.ts plugs in
 * FanRanked's four at boot, and scripts and tests that play one do the same. What a game says about itself on both
 * sides (its name, settings and rules text) is in shared/hosted/addOnGames.ts.
 *
 * Every hook past `standings` and `standingsPage` is optional: a game answers only what it does differently.
 */
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import type { BoardLookup, BoardPlayer } from "./fun/gaps";
import type { LineupLookup, PlayerLookup } from "./fun/playerFacts";
import type { CardData } from "./fun/shareCard";
import type { PlayersBoard } from "./fun/playersBoard";
import type { loadMembership } from "./membership";
import type { DraftPool } from "./pool";
import type { Round } from "./fun/kinds";

/** A hosted_leagues row, or the part of one the caller holds. Its settings are jsonb with no schema. */
export interface GameLeague { id: string; kind?: string | null; mode: string; seasonYear: number; settings: any; visibility?: string | null }
export interface GameTeam { id: string; name: string; userId: string | null }
export type GameMembership = NonNullable<Awaited<ReturnType<typeof loadMembership>>>;

/** A postseason draft room's stats (fun/draftRoomStats.ts works them out). */
export interface ClubRow {
  /** Expected games left this postseason. */
  g: number;
  reach: Record<Round, number>;
  out: boolean;
  bye: boolean;
  next: { opp: string | null; round: string | null; date: string | null; home: boolean } | null;
  /** The opponent's probable starters for the club's next games, last names in order. */
  oppStarters: string[];
  /** This club's own probable starters (mlbam ids), for "starts Game 2". */
  starters: number[];
}

/**
 * One player: [slot, ppg, share, proj, seasonG, ...season cols (6), l14G, ...l14 cols (6)].
 * slot 0 hitter, 1 pitcher. ppg is points per team game; share is his games (or starts) per team game, which
 * the room uses for the Projected stat view and a pitcher's workload. Rounded; null where there is no line.
 */
export type StatRow = (number | null)[];

export interface DraftRoomStats {
  asOf: string;
  pointsLeague: boolean;
  clubs: Record<string, ClubRow>;
  players: Record<string, StatRow>;
  /** Column keys for the season and last-14 blocks. */
  cols: { H: readonly string[]; P: readonly string[] };
}

/** When a pool stops taking new members. */
export interface PoolEntries {
  /** The pool's first game day (ET). */
  firstDay: string;
  /** When entries close (the day's last first pitch), once MLB has posted the times. */
  closesAt: string | null;
  closed: boolean;
}

/** What a game's worker steps run with. `step` runs one on its own: a failure is logged and the fallback returned. */
export interface GameTick {
  db: HostedDb;
  nowMs: number;
  /** Every active side-game league, of any kind. */
  leagues: any[];
  lookup: PlayerLookup;
  lineups: LineupLookup;
  board: BoardLookup;
  step<T>(name: string, run: () => Promise<T>, fallback: T): Promise<T>;
}
/** How many of each thing a tick did, for its log line and the tests. */
export type TickCounts = Record<string, number | undefined>;

/** A settings save the game refuses. */
export interface SettingsRefusal { status: number; error: string }

export interface AddOnGame {
  /** `hosted_leagues.kind`. */
  kind: string;
  /** Every team's total, best first: the season's history, the nightly snapshots and the home cards rank by it. */
  standings(db: HostedDb, league: GameLeague, teams: GameTeam[], lookup: PlayerLookup): Promise<{ franchiseId: string; total: number | null }[]>;
  /** The Standings tab's payload past the kind and the teams. */
  standingsPage(db: HostedDb, m: GameMembership, query: Record<string, unknown>): Promise<object>;
  /** The team's share card for a day. */
  shareCard(db: HostedDb, m: GameMembership, date: string): Promise<Omit<CardData, "leagueName" | "dateLabel">>;

  /** What the league page counts down to before the game opens. */
  gate?(db: HostedDb, league: GameLeague): Promise<object | null>;
  /** When the pool stops taking new members; null when it takes them as any league does. */
  entries?(db: HostedDb, league: GameLeague, nowMs: number): Promise<PoolEntries | null>;
  /** The caller's own fields on the league page: the pick window, auto-pick days used, and today's missing picks. */
  myPage?(db: HostedDb, m: Pick<GameMembership, "league" | "mine">): Promise<{ pickWindow: object | null; autoPickDays: object | null; nudge: object | null }>;
  /** When and in which round a postseason league's picks start, for the Picks Open notice. */
  opening?(db: HostedDb, league: GameLeague): Promise<{ opensOn: string; firstPitchAt: string | null; round: string } | null>;
  /** False when Start Season has no picks to announce yet. */
  picksOpenOnStart?(league: { settings?: unknown }): boolean;

  /** Its own Players tab, in place of the league's. `rosteredIds`: everyone on a team here. */
  playersPage?(db: HostedDb, m: GameMembership, query: Record<string, unknown>, rosteredIds: string[]): Promise<object>;
  /** The players the league's own Players tab lists for one slot, where they are not all of MLB. */
  playersBoard?(db: HostedDb, league: GameLeague, slot: "H" | "P", range: string, today: string): Promise<PlayersBoard>;

  /** Who may be on a roster, for the commissioner's player search. */
  rosterable?(db: HostedDb, league: GameLeague): Promise<(p: { team: string; positions: string[] }) => boolean>;
  /** Why a player at these positions can never be on a roster, or null. */
  rosterProblem?(positions: string[] | null): string | null;

  /** The players its draft starts from, best first, off the season board; `fromField`: only the clubs on the October field. */
  draftPool?(db: HostedDb, league: GameLeague, board: BoardPlayer[]): Promise<{ playerIds: string[]; fromField: boolean } | { problem: string }>;
  /** Rebuilds a scheduled draft's pool right before it starts. */
  refreshDraftPool?(db: HostedDb, draftId: string, board: BoardLookup): Promise<unknown>;
  /** The draft's frozen pool as it stands today. */
  narrowPool?(db: HostedDb, pool: DraftPool, league: { id: string; seasonYear: number; settings: any }): Promise<DraftPool>;
  /** The order an autopick takes the pool in, best first. */
  autopickOrder?(db: HostedDb, league: { id: string; settings: any }, ids: string[]): Promise<string[]>;
  /** What the draft room shows beside each player, by player id. */
  draftRoomColumns?(db: HostedDb, league: { seasonYear: number; settings: any }, ids: string[]): Promise<Map<string, object>>;
  /** The draft room's stats table, on its own request after the pool loads. */
  draftRoomStats?(db: HostedDb, league: { id: string; seasonYear: number; settings: any }, ids: string[], tags: Map<string, { onIl?: boolean }>): Promise<DraftRoomStats>;
  /** The draft room opens without the minor leaguers (MLB Only), which most of its pool are. */
  hidesMinorsInDraft?: boolean;

  /** Checks a settings patch (`game`) against the settings there now (`cur`), and rewrites it in place where the game derives a setting. */
  patchSettings?(db: HostedDb, league: { id: string; state: string }, cur: any, game: any): Promise<SettingsRefusal | null>;
  /** Runs with the settings save, once the patch is checked and before it is written. */
  beforeSettingsSave?(db: HostedDb, league: { id: string }, was: any, game: any): Promise<SettingsRefusal | null>;

  /** The five-minute worker's steps before finished seasons close. */
  beforeClose?(tick: GameTick): Promise<TickCounts>;
  /** The five-minute worker's steps after finished seasons close and before drafted rosters fill. */
  afterClose?(tick: GameTick): Promise<TickCounts>;
  /** Each minute: what has to happen at first pitch. */
  everyMinute?(tick: Pick<GameTick, "db" | "nowMs" | "lookup" | "lineups">): Promise<void>;
  /** Every half hour, whether or not a league is being played. */
  halfHourly?(db: HostedDb, nowMs: number): Promise<void>;
  /** The stat feed corrected these dates; returns a line for its log, or null when nothing here changed. */
  statsCorrected?(db: HostedDb, dates: string[]): Promise<string | null>;
}

const plugged = new Map<string, AddOnGame>();

/** Plugs a game in. The order games are plugged in is the order their worker steps run. */
export const plugInGame = (game: AddOnGame): void => { plugged.set(game.kind, game); };

/** The game this kind of league plays; undefined for a season league, football, or a game this site does not play. */
export const addOnGame = (kind: string | null | undefined): AddOnGame | undefined => (kind ? plugged.get(kind) : undefined);

export const addOnGames = (): AddOnGame[] => Array.from(plugged.values());

/** When a pool stops taking new members (a game's `entries`); null for a league that takes them as usual. */
export const poolEntries = async (db: HostedDb, league: GameLeague, nowMs = clockNow()): Promise<PoolEntries | null> =>
  await addOnGame(league.kind)?.entries?.(db, league, nowMs) ?? null;
