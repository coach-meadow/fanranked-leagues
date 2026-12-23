/**
 * The seam for a game that runs on the hosted league engine but whose rules live outside the baseball league code. The
 * engine asks here instead of importing the game, so the league code runs without it. One game plugs in today, at boot
 * (server/routes/index.ts), and one is all the seam holds.
 */
import type { HostedDraft } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";

/** The part of a league row the game reads. */
export interface OutsideLeague { id: string; seasonYear: number; settings?: unknown; teamCount?: number | null; kind?: string | null }

export interface OutsideGame {
  /** Start Now for this game's scheduled draft. */
  startDraftNow(db: HostedDb, leagueId: string, actorUserId: string, nowMs: number): Promise<unknown>;
  undoLastPick(db: HostedDb, draft: HostedDraft, actorUserId: string, nowMs: number, target: { pickNo?: number | null }): Promise<unknown>;
  /** Runs once a completed draft hands its league over to the season. */
  draftHandedOff(db: HostedDb, draftId: string, seasonYear: number): Promise<unknown>;
  /** These undrafted players in the order an autopick takes them. */
  autopickOrder(league: OutsideLeague, playerIds: string[]): Promise<string[]>;
  /** Runs in every seat write's transaction, before it; a throw refuses the write. Any league's seat comes through here. */
  beforeSeatChange(db: HostedDb, franchiseId: string, change: "take" | "vacate"): Promise<unknown>;
  /** Runs in the same transaction once any league's seat is taken. */
  afterSeatTaken(db: HostedDb, franchiseId: string): Promise<unknown>;
  /** The draft room's pool, as its route sends it, for the players still undrafted. */
  roomPool(db: HostedDb, league: OutsideLeague, draft: HostedDraft, availableIds: string[], myFranchiseId: string | null): Promise<object>;
}

let plugged: OutsideGame | null = null;

/** Plugs the game in, or takes it out with null. */
export function setOutsideGame(game: OutsideGame | null): void { plugged = game; }

/** The plugged-in game, or null on a site without one. */
export const outsideGameIfAny = (): OutsideGame | null => plugged;

/** The plugged-in game. Asked only for a league of that game's kind, so a missing plug is a wiring mistake and throws. */
export function outsideGame(): OutsideGame {
  if (!plugged) throw new Error("This league's game is not part of this site.");
  return plugged;
}
