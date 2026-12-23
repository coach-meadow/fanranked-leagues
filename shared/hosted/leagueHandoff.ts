import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Handing a league to the person who will run it. FanRanked sets a league up for someone (the rules,
 * the teams, the rosters) and sends one link. Whoever opens it signs in, says which team is theirs and becomes the
 * commissioner; the person who set the league up leaves it, with no team and no commissioner role.
 *
 * Pure: where the link is kept, which teams the new commissioner may take, and every word the two screens show. The
 * reads and writes are server/hosted/leagueHandoff.ts.
 *
 * The link is settings.handoff on the league row (jsonb, no migration): one link at a time, used once.
 */

/** The link a league is waiting to be taken over by: its token, who made it and when. */
export interface LeagueHandoff { token: string; by: string; at: string }

/** The league's open hand-off link, or null. */
export function handoffOf(settings: any): LeagueHandoff | null {
  const h = settings?.handoff;
  return h && typeof h.token === "string" && h.token ? { token: h.token, by: String(h.by ?? ""), at: String(h.at ?? "") } : null;
}

/**
 * The league's link while it still stands, or null: the person who made it is still
 * the league's commissioner. Once the role moves by any other path, the old link would take the league from someone
 * who never made it, so it stops working. Pure.
 */
export function liveHandoffOf(league: { commissionerUserId?: string | null; settings: any }): LeagueHandoff | null {
  const h = handoffOf(league.settings);
  return h && !!league.commissionerUserId && h.by === league.commissionerUserId ? h : null;
}

/** Settings without the link, for any payload a person reads: whoever holds the token can take the league. */
export function withoutHandoff(settings: any): any {
  if (!settings || typeof settings !== "object" || !("handoff" in settings)) return settings;
  const { handoff: _link, ...rest } = settings;
  return rest;
}

/** The page a hand-off link opens. */
export const handoffPath = (token: string): string => `/leagues/handoff/${token}`;

/**
 * The teams the new commissioner may take: one nobody manages, or one the person handing the league over holds (they
 * leave the league, so their team is free the moment the link is used).
 */
export function takeoverTeams<F extends { id: string; userId: string | null }>(franchises: readonly F[], senderUserId: string): F[] {
  return franchises.filter((f) => !f.userId || f.userId === senderUserId);
}

/** What the hand-off page reads (GET /api/hosted/handoff/:token). */
export interface HandoffPreview {
  league: { id: string; number: number | null; name: string; teamCount: number; seasonYear: number; path: string };
  /** The teams to pick from, in the league's order, with how many players each holds. */
  teams: { id: string; name: string; players: number }[];
  /** The reader already runs a team here: they keep it and pick nothing. */
  yours: { id: string; name: string } | null;
  /** The reader is the one handing the league over. */
  sender: boolean;
}

/** What using the link answers (POST /api/hosted/handoff/:token). */
export interface HandoffTaken { ok: true; leagueId: string; leagueNumber: number | null; franchiseId: string; teamName: string }

/** The words of League Settings > Members > Hand Off League. */
export const HANDOFF_SETTINGS_COPY = {
  title: "Hand Off League",
  hint: "Send the league to the person who will run it. They pick their team and become the commissioner; you leave the league.",
  make: "Make a hand-off link",
  cancel: "Cancel the link",
  copy: "Copy link",
  waiting: "Send this link to the league's commissioner. It works once. Until they use it, the league stays yours.",
  after: "When they use it they become the commissioner and take the team they pick. You are removed from the league, and any team you hold opens up.",
} as const;

/** The words of the hand-off page. */
export let HANDOFF_PAGE_COPY = {
  eyebrow: "Your League Is Ready",
  lead: `${siteName()} set this league up for you. Take it over and it is yours to run: you become the commissioner and invite the other managers.`,
  pick: "Your Team",
  pickHint: "Pick the team you run. The others stay open for the managers you invite.",
  name: "Team Name",
  nameHint: "Optional. Leave it blank to keep the team's name.",
  take: "Take over this league",
  signIn: "Sign in to take over",
  sender: "This is your own hand-off link. Send it to the person who will run the league.",
  gone: "That link was already used or cancelled.",
  keep: (team: string) => `You already run ${team} here. You keep it and become the commissioner.`,
} as const; onNameChange(() => { HANDOFF_PAGE_COPY = {
  eyebrow: "Your League Is Ready",
  lead: `${siteName()} set this league up for you. Take it over and it is yours to run: you become the commissioner and invite the other managers.`,
  pick: "Your Team",
  pickHint: "Pick the team you run. The others stay open for the managers you invite.",
  name: "Team Name",
  nameHint: "Optional. Leave it blank to keep the team's name.",
  take: "Take over this league",
  signIn: "Sign in to take over",
  sender: "This is your own hand-off link. Send it to the person who will run the league.",
  gone: "That link was already used or cancelled.",
  keep: (team: string) => `You already run ${team} here. You keep it and become the commissioner.`,
} as const; });

/** Refusals the hand-off answers with. */
export let HANDOFF_REFUSALS = {
  adminOnly: `Only ${siteName()} can hand a league off`,
  ownerOnly: "Only the league's commissioner can hand it off",
  sample: "A sample or demo league cannot be handed off",
  gone: HANDOFF_PAGE_COPY.gone,
  sender: "You already run this league. Send the link to the person taking it over.",
  pick: "Pick the team you run",
  taken: "That team already has a manager. Pick another.",
  race: "That team was just taken. Pick another.",
} as const; onNameChange(() => { HANDOFF_REFUSALS = {
  adminOnly: `Only ${siteName()} can hand a league off`,
  ownerOnly: "Only the league's commissioner can hand it off",
  sample: "A sample or demo league cannot be handed off",
  gone: HANDOFF_PAGE_COPY.gone,
  sender: "You already run this league. Send the link to the person taking it over.",
  pick: "Pick the team you run",
  taken: "That team already has a manager. Pick another.",
  race: "That team was just taken. Pick another.",
} as const; });
