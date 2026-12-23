/**
 * The pure rules of a game that runs on the hosted league code but lives outside it: the shared half of the seam in
 * server/hosted/outsideGame.ts, for rules the browser reads too. The league code asks here instead of importing the
 * game. The server plugs it in at boot (server/hosted/fb/plugIn.ts); a browser page of that game plugs it in when it
 * loads.
 */
import type { PickFacts, PickRule } from "./draftLegality";

/** The part of a draft these rules read. */
export interface OutsideDraft { mode?: string | null; rounds?: number | null; pickClockSeconds?: number | null }

/** The parts of the draft room that are the game's own. */
export interface OutsideRoomView {
  /** The pool table's columns, in place of the league's. */
  columns: { key: string; label: string; title?: string; byId: Record<string, string> }[];
  /** Player id -> why the viewer's team can't draft him. */
  reasons: Record<string, string>;
  /** The viewer's team against its limits, or null without one. */
  limits: { positions: string[]; teams: string[]; points: string | null; pointsLabel: string } | null;
}

export interface OutsideRules {
  /** The rule that refuses a pick in a league of this game. */
  pickRule(kind: string | null | undefined, settings: unknown): PickRule | null;
  /** The positions a team may still draft under these limits. */
  openPositions(roster: readonly PickFacts[], limits: Record<string, number>): Set<string>;
  /** The one position a player counts at, or null. */
  primaryPosition(positions: readonly string[]): string | null;
  /** The draft room's own parts, from its pool body (outsideGame.ts roomPool). */
  roomView(pool: unknown): OutsideRoomView;
  /** The pick clocks Set Clock offers this draft. */
  clockPresets(draft: OutsideDraft, settings: unknown): readonly number[];
  /** Why `seconds` cannot be this draft's pick clock, or null. */
  clockProblem(draft: OutsideDraft, settings: unknown, seconds: unknown): string | null;
  /** One person picks for every team, in person. */
  isPartyDraft(draft: OutsideDraft, settings: unknown): boolean;
  /** The draft order is drawn but not shown yet, or not drawn yet. */
  orderHidden(settings: unknown): boolean;
  /** The only lines this league's draft chat takes, or null where chat is free text. Any league's settings come here. */
  quickChat(settings: unknown): readonly string[] | null;
  /** Why this line cannot be posted in this league's draft chat, or null. Any league's settings come here. */
  chatProblem(settings: unknown, body: string): string | null;
  /** Why this league cannot be deleted now, or null. */
  deleteProblem(league: { state: string; draftStatus: string | null }): string | null;
  /** The rules an invite shows before someone joins. */
  inviteRules(settings: unknown, draft: OutsideDraft): { label: string; value: string; detail: string }[];
  /** The words of one of this game's notices, for push and email, or null for any other notice. Every notice comes here. */
  noticeCopy(type: string, payload: unknown): { title: string; body: string; subject: string; lead: string } | null;
  /** This league frees a deleted person's seat its own way. */
  freesOwnSeats(settings: unknown): boolean;
}

let plugged: OutsideRules | null = null;

/** Plugs the game's rules in, or takes them out with null. */
export function setOutsideRules(rules: OutsideRules | null): void { plugged = rules; }

/** The plugged-in rules, or null on a site without the game. */
export const outsideRulesIfAny = (): OutsideRules | null => plugged;

/** The plugged-in rules. Asked only for a league of that game's kind, so a missing plug is a wiring mistake and throws. */
export function outsideRules(): OutsideRules {
  if (!plugged) throw new Error("This league's game is not part of this site.");
  return plugged;
}
