import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Co-managers: two or more people run one team in a FanRanked-hosted league. A team has one owner
 * (hosted_franchises.user_id, as before) and up to MAX_CO_MANAGERS co-managers (hosted_team_managers, migration 0133).
 * A co-manager does everything the owner does as a manager; only the owner (or the commissioner) adds or removes
 * co-managers, only the owner hands the team over or gives it up, and a co-manager may leave on their own.
 *
 * The one rule for "does this person manage this team" is isTeamManager: every check reads it, through
 * server/hosted/actingFranchise.ts ownedFranchises for a league's rows and server/hosted/coManagers.ts for a lookup by
 * id. A franchise row carries its co-managers as `coManagerUserIds` once the server attaches them; a row without the
 * field (the table not there yet, or no co-managers) reads exactly as before. Pure.
 */

import { andList } from "../words";

/** The most co-managers a team can have, beside its owner. */
export const MAX_CO_MANAGERS = 2;

/** A team row as the rule reads it: the owner, and the co-managers when the server attached them. */
export interface ManagedTeam { userId?: string | null; coManagerUserIds?: readonly string[] | null }

/** The team's co-managers (never the owner), as attached; empty when none or not attached. */
export const coManagersOf = (f: ManagedTeam | null | undefined): string[] =>
  (f?.coManagerUserIds ?? []).filter((u) => !!u && u !== f?.userId);

/** Everyone who manages the team: the owner first, then each co-manager. Empty for an open team. */
export function teamManagerIds(f: ManagedTeam | null | undefined): string[] {
  if (!f?.userId) return [];
  return [f.userId, ...coManagersOf(f).filter((u, i, all) => all.indexOf(u) === i)];
}

/** Whether `userId` manages the team: its owner or one of its co-managers. */
export function isTeamManager(f: ManagedTeam | null | undefined, userId: string | null | undefined): boolean {
  if (!userId || !f?.userId) return false;
  return f.userId === userId || coManagersOf(f).includes(userId);
}

/** Whether `userId` owns the team (not a co-manager). */
export const isTeamOwner = (f: ManagedTeam | null | undefined, userId: string | null | undefined): boolean =>
  !!userId && !!f?.userId && f.userId === userId;

/** Whether `userId` co-manages the team (and does not own it). */
export const isCoManager = (f: ManagedTeam | null | undefined, userId: string | null | undefined): boolean =>
  !!userId && !isTeamOwner(f, userId) && coManagersOf(f).includes(userId);

/** Who may invite and remove a team's co-managers: its owner or the league's commissioner (co-commissioners too). */
export const mayEditCoManagers = (who: { isOwner: boolean; isCommissioner: boolean }): boolean => who.isOwner || who.isCommissioner;

// ── Joining as a co-manager ──────────────────────────────────────────────────────────────────────────────────────────

export type CoManagerRefusalCode =
  | "invite_not_found" | "team_open" | "already_owner" | "team_full" | "has_team" | "sample_league";

export interface CoManagerRefusal { code: CoManagerRefusalCode; message: string }

export let CO_MANAGER_COPY = {
  heading: "Managers",
  note: `Up to ${MAX_CO_MANAGERS} co-managers can run this team with you. They can set lineups, add and drop players, make trades, pick in the draft and edit the team. Only the owner can add or remove co-managers or hand the team over.`,
  coManagerNote: "You co-manage this team. You can do everything the owner can as a manager. Only the owner can add or remove co-managers or hand the team over.",
  inviteButton: "Invite a Co-Manager",
  newLinkButton: "Make a New Link",
  stopLinkButton: "Turn Off the Link",
  inviteHelp: `Send this link to the person you want. They open it while signed in to ${siteName()}. It works once, and a new link turns the old one off.`,
  fullNote: `This team has ${MAX_CO_MANAGERS} co-managers, the most a team can have.`,
  removeButton: "Remove",
  leaveButton: "Leave This Team",
  leaveConfirm: "Leave this team? You stop managing it. The owner can invite you back with a new link.",
  handOverButton: "Make Owner",
  handOverConfirm: "Make this co-manager the team's owner? You become a co-manager and they decide who else manages the team.",
  ownerRole: "Owner",
  coManagerRole: "Co-Manager",
  acceptTitle: "Co-Manage a Team",
  acceptButton: "Join as Co-Manager",
} as const; onNameChange(() => { CO_MANAGER_COPY = {
  heading: "Managers",
  note: `Up to ${MAX_CO_MANAGERS} co-managers can run this team with you. They can set lineups, add and drop players, make trades, pick in the draft and edit the team. Only the owner can add or remove co-managers or hand the team over.`,
  coManagerNote: "You co-manage this team. You can do everything the owner can as a manager. Only the owner can add or remove co-managers or hand the team over.",
  inviteButton: "Invite a Co-Manager",
  newLinkButton: "Make a New Link",
  stopLinkButton: "Turn Off the Link",
  inviteHelp: `Send this link to the person you want. They open it while signed in to ${siteName()}. It works once, and a new link turns the old one off.`,
  fullNote: `This team has ${MAX_CO_MANAGERS} co-managers, the most a team can have.`,
  removeButton: "Remove",
  leaveButton: "Leave This Team",
  leaveConfirm: "Leave this team? You stop managing it. The owner can invite you back with a new link.",
  handOverButton: "Make Owner",
  handOverConfirm: "Make this co-manager the team's owner? You become a co-manager and they decide who else manages the team.",
  ownerRole: "Owner",
  coManagerRole: "Co-Manager",
  acceptTitle: "Co-Manage a Team",
  acceptButton: "Join as Co-Manager",
} as const; });

export const coManagerRefusalMessage: Record<CoManagerRefusalCode, string> = {
  invite_not_found: "That co-manager link is not active. Ask the team's owner for a new one.",
  team_open: "That team has no manager yet, so it cannot add a co-manager.",
  already_owner: "You already run this team.",
  team_full: `That team already has ${MAX_CO_MANAGERS} co-managers.`,
  has_team: "You already run a team in this league.",
  sample_league: "A sample league cannot change its managers.",
};

const refuse = (code: CoManagerRefusalCode): CoManagerRefusal => ({ code, message: coManagerRefusalMessage[code] });

/**
 * Why `userId` may not join `team` as a co-manager, or null. `already` (they already co-manage it) is not a refusal:
 * the accept answers it as done. `franchises` are the league's teams with their co-managers attached; `multiTeam` is
 * the league's one-person-several-teams setting (shared actingFranchise multiTeamOn), which also lets someone who runs
 * another team here co-manage this one.
 */
export function coManagerJoinRefusal(input: {
  team: ManagedTeam & { id: string };
  franchises: readonly (ManagedTeam & { id: string })[];
  userId: string;
  multiTeam: boolean;
}): CoManagerRefusal | null {
  const { team, userId } = input;
  if (!team.userId) return refuse("team_open");
  if (team.userId === userId) return refuse("already_owner");
  if (coManagersOf(team).includes(userId)) return null;
  if (coManagersOf(team).length >= MAX_CO_MANAGERS) return refuse("team_full");
  const elsewhere = input.franchises.some((f) => f.id !== team.id && isTeamManager(f, userId));
  if (elsewhere && !input.multiTeam) return refuse("has_team");
  return null;
}

// ── Invite codes ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A co-manager invite code: "cm" and 14 letters and digits, from the caller's random bytes. */
export function coManagerInviteCode(randomHex: string): string {
  return `cm${randomHex.toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, 14).padEnd(14, "0")}`;
}

export const CO_MANAGER_CODE_RE = /^cm[0-9a-z]{6,22}$/;

/** The website path that opens an invite. */
export const coManagerInvitePath = (code: string): string => `/leagues/co-manage/${code}`;

// ── Notices ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Alerts that are about the team, so every manager hears them, beside the ones tagged with a team (payload
 * `forFranchiseId`, actingFranchise teamTag). A notice for the commissioner (`forCommissioner`) or about one person
 * (their seat opened, they were named co-commissioner, Pro for them) is never copied.
 */
export const TEAM_NOTICE_TYPES: ReadonlySet<string> = new Set([
  "on_the_clock", "clock_warning", "clock_started", "pick_made", "draft_reminder", "pick_reminder", "draft_started",
  "draft_completed", "draft_complete", "draft_scheduled", "draft_unscheduled", "draft_paused_long", "picks_open",
  "pick_tomorrow", "pick_passed", "legality_issue", "lineup_reminder", "il_alert", "lock_alert", "bomb_alert",
  "promotion_alert", "watch_drop", "weekly_recap", "daily_recap", "season_rolled_over", "season_closed", "champion",
  "league_renewed", "room_closed", "chat_mention", "keepers_loaded", "order_set", "commish_message", "vote",
  "dues_reminder", "trade_vote_open", "week_preview", "day_scored", "playoff_matchup", "keeper_reminder", "contract_offseason",
]);

/** Notices about the co-manager seat itself: never copied (they name one person). */
export const CO_MANAGER_NOTICE_TYPES: ReadonlySet<string> = new Set(["co_manager_added", "co_manager_removed", "team_handed_over"]);

/** Whether an outbox row should also reach the team's co-managers. */
export function noticeReachesCoManagers(type: string, payload: Record<string, unknown> | null | undefined): boolean {
  const p = payload ?? {};
  if (p.coManagerCopyOf || p.forCommissioner) return false;
  if (CO_MANAGER_NOTICE_TYPES.has(type)) return false;
  return typeof p.forFranchiseId === "string" || TEAM_NOTICE_TYPES.has(type);
}

/** The line a team row shows under its manager when it has co-managers, or null: "With Ann and Bo". */
export function coManagersLine(names: readonly string[] | null | undefined): string | null {
  const list = (names ?? []).filter(Boolean);
  return list.length ? `With ${andList(list)}` : null;
}

