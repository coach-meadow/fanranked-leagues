import { siteName } from "../../league-site/identity";
/**
 * Who runs a hosted league: the commissioner on the league row plus the co-commissioners the
 * commissioner named (settings.commissioners.co). One home for the rule; the fun engines, Discord
 * roles and the commissioner notices all read it here.
 */
/** The most co-commissioners a league can name. */
export const CO_COMMISSIONER_MAX = 3;

export type CommissionedLeague = { commissionerUserId?: string | null; settings: any };

export const isCoCommissioner = (league: { settings: any }, userId: string): boolean =>
  Array.isArray(league.settings?.commissioners?.co) && league.settings.commissioners.co.includes(userId);

/** The commissioner first, then each co-commissioner, no repeats. */
export function commissionerUserIds(league: CommissionedLeague): string[] {
  const out: string[] = [];
  if (league.commissionerUserId) out.push(String(league.commissionerUserId));
  const co = Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co : [];
  for (const id of co) if (typeof id === "string" && id && !out.includes(id)) out.push(id);
  return out;
}

/**
 * Who made a commissioner's change, as a notice names them (League Settings Changes and Team Permissions, Dec 12 2026):
 * "The commissioner (Sluggers)", "A co-commissioner (Aces)", "The commissioners" when more than one person changed
 * things, and "FanRanked support" for a FanRanked admin acting as the commissioner. `teamOf` names a person's team.
 */
export function changedByWords(league: CommissionedLeague, actorUserIds: readonly string[], teamOf: (userId: string) => string | null = () => null): string {
  const actors = Array.from(new Set(actorUserIds.filter(Boolean)));
  if (actors.length > 1) return "The commissioners";
  const who = actors[0];
  if (!who) return "The commissioner";
  const team = teamOf(who);
  const named = (role: string) => (team ? `${role} (${team})` : role);
  if (league.commissionerUserId === who) return named("The commissioner");
  if (isCoCommissioner(league, who)) return named("A co-commissioner");
  return `${siteName()} support`;
}

// ── A co-commissioner steps down on their own (onboarding gap 6) ─────────────────────────────────────────────────────
// The website's Members screen (MembersPanel.tsx, the Step Down item on the co-commissioner's own row), its route and
// the app's Step Down read these.

/** The question the website asks before a co-commissioner steps down. */
export const STEP_DOWN_CONFIRM = "Step down as co-commissioner? You keep your team and lose the commissioner tools.";
/** The line once done (the website's toast). */
export const STEPPED_DOWN_LINE = "You stepped down";

export type StepDownRefusalCode = "commissioner_hands_over" | "not_co_commissioner";
export interface StepDownRefusal { code: StepDownRefusalCode; message: string }

/**
 * Why this person can't step down, in the website's words, or null: the commissioner hands the league to someone else
 * first (so a league is never left with nobody running it), and only a co-commissioner has a seat to step down from.
 */
export function stepDownRefusal(league: CommissionedLeague, userId: string): StepDownRefusal | null {
  if (league.commissionerUserId === userId) return { code: "commissioner_hands_over", message: "The commissioner hands the league to someone else first, from Members" };
  if (!isCoCommissioner(league, userId)) return { code: "not_co_commissioner", message: "You are not a co-commissioner" };
  return null;
}

/** The league's settings with this co-commissioner taken off the list. */
export function withoutCoCommissioner(settings: any, userId: string): any {
  const co: string[] = Array.isArray(settings?.commissioners?.co) ? settings.commissioners.co : [];
  return { ...settings, commissioners: { co: co.filter((u) => u !== userId) } };
}

// ── Co-commissioners with no team of their own ──────────────────────────────────────────────
// Leaving, Remove and Open Team now take a co-commissioner off the list with their last team, but a league can still
// hold one from before, or one who only co-manages a team. No seat row carries them, so the Members screen (website
// and app) lists them apart, each with a Remove Co-Commissioner action for the commissioner.

/** Members' heading over them, and the line under it. */
export const TEAMLESS_CO_COPY = {
  heading: "Co-Commissioners Without Their Own Team",
  note: "They keep every commissioner tool until the commissioner removes them.",
  remove: "Remove Co-Commissioner",
  removed: "Co-commissioner removed",
} as const;

/** The co-commissioners who own none of the league's teams, in list order. */
export function teamlessCoCommissioners(league: { settings: any }, franchises: readonly { userId: string | null }[]): string[] {
  const owners = new Set(franchises.map((f) => f.userId).filter(Boolean));
  const co: unknown[] = Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co : [];
  return co.filter((u): u is string => typeof u === "string" && !!u && !owners.has(u));
}
