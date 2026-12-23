/**
 * The seam for a season contest that runs across the site's leagues but lives outside the league code. The league code
 * tells it what a manager did and asks it what to show, instead of importing it. FanRanked's Open plugs in at boot
 * (server/routes/index.ts, grandPrize/plugIn.ts). On a site with no contest nothing is counted or held and nothing shows.
 */
import { isAdminEmail } from "../routes/middleware";
import type { StandardScoringNotes } from "../../shared/hosted/setup";
import type { HostedDb } from "./core/db";
import type { DraftSetupCheck } from "./draftOrder";
import { currentViewAs, VIEW_AS_HEADER } from "./viewAs";

export type ContestMoveKind = "lineup" | "claim" | "add" | "trade";

export interface ContestMove {
  leagueId: string;
  franchiseId: string;
  /** The signed-in person who made the move (contestActor), or null when it must not count. */
  actorUserId: string | null;
  kind: ContestMoveKind;
  /** The player added, for adds and claims. */
  playerId?: string | null;
  atMs?: number;
}

export interface LineupHealth { starterSlots: number; emptySlots: number; ilStarters: number }

interface Viewer { isAdmin: boolean }
interface LeagueViewer extends Viewer { userId: string | null; franchiseIds: readonly string[] }

export interface OutsideContest {
  /** Whether this league's moves are counted, asked before a read that only the count needs. */
  records(league: { kind?: string | null; mode?: string | null; visibility?: string | null; settings?: unknown }): boolean;
  /** Counts one move. Not awaited, and it must not throw. */
  noteMove(move: ContestMove): void;
  /** noteMove once `changed` answers true, for a move whose effect is only known after its write. */
  noteMoveIf(changed: () => Promise<boolean>, move: ContestMove): void;
  /** A team's empty and injured starting spots on a day. Not awaited, and it must not throw. */
  noteLineupHealth(leagueId: string, franchiseId: string, day: string, health: LineupHealth): void;
  /** What a member sees about the contest on the league page, or null. */
  leagueMeta(db: HostedDb, league: any, viewer: LeagueViewer, nowMs: number): Promise<object | null>;
  /** The league page's contest card, or null. */
  leagueCard(db: HostedDb, league: any, viewer: LeagueViewer, nowMs: number): Promise<object | null>;
  /** The contest chip of each league that shows one, by league id. */
  badges(db: HostedDb, leagues: readonly any[], nowMs: number, viewer: Viewer): Promise<Map<string, { on: boolean; line: string }>>;
  /** Which shared build of a public listing this viewer reads, and whether a shared cache may keep it. */
  listing(viewer: Viewer): { variant: string; publicCache: boolean };
  /** The guard on a settings save: throws to hold a save that would take the league out of the contest. */
  settingsGuard(viewer: Viewer): (db: HostedDb, league: any, after: any) => Promise<void>;
  /** The same guard on a startup draft's setup. */
  draftGuard(viewer: Viewer): DraftSetupCheck;
  /** The answer for a save one of the guards held, or null for any other error. */
  heldSaveResponse(e: unknown): { status: number; body: object } | null;
  /** The setup wizard's Review note for a create body, or null. */
  setupNote(body: any, viewer: Viewer): object | null;
  /** The setup wizard's notes on the standard scoring cards, or null. */
  setupScoring(query: { leagueType?: unknown; teamCount?: unknown; seasonYear?: unknown }, viewer: Viewer): StandardScoringNotes | null;
}

const NO_CONTEST: OutsideContest = {
  records: () => false,
  noteMove: () => {},
  noteMoveIf: () => {},
  noteLineupHealth: () => {},
  leagueMeta: async () => null,
  leagueCard: async () => null,
  badges: async () => new Map(),
  listing: () => ({ variant: "plain", publicCache: true }),
  settingsGuard: () => async () => {},
  draftGuard: () => async () => {},
  heldSaveResponse: () => null,
  setupNote: () => null,
  setupScoring: () => null,
};

let plugged = NO_CONTEST;

/** Plugs the contest in, or takes it out with null. */
export function setOutsideContest(contest: OutsideContest | null): void { plugged = contest ?? NO_CONTEST; }

/** The plugged-in contest, or one that counts and shows nothing. */
export const outsideContest = (): OutsideContest => plugged;

/**
 * The person a request's move is credited to, or null when it never counts: signed out, an admin's view-as (either
 * header, or the hosted view-as context), or an admin (the same exclusions as server/activity/leagueActions.ts).
 */
export function contestActor(req: { user?: { id?: string | null; email?: string | null } | null; headers?: Record<string, unknown> }): string | null {
  try {
    const user = req.user;
    if (!user?.id) return null;
    if (req.headers?.["x-admin-view-as"] || req.headers?.[VIEW_AS_HEADER] || currentViewAs()) return null;
    if (isAdminEmail(user.email)) return null;
    return String(user.id);
  } catch {
    return null;
  }
}
