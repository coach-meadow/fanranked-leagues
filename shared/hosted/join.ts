import { siteName } from "../../league-site/identity";
/**
 * Which team an invite seats a joiner on. The invite may name a team;
 * the joiner takes it while it is still open, else the first open team. A team
 * that already has a real name keeps it; the joiner's typed name only fills an
 * empty or placeholder one. Renaming later lives in Settings.
 */
import { houseTeamsOf, type RoomDraftOptions } from "./publicRooms";
import { isFootballKind, kindInfo } from "./funRules";
import { fieldAt } from "./jsonRead";

export interface OpenFranchise { id: string; name: string | null; userId: string | null }

export type JoinPick =
  | { ok: true; franchise: OpenFranchise; rename: boolean; fellBack: boolean }
  | { ok: false; code: "taken" | "full"; message: string };

/** "Team 3", "Team", or blank are placeholders; anything else is a name worth keeping. */
export function hasRealName(name: string | null | undefined): boolean {
  const s = String(name ?? "").trim();
  if (s.length < 2) return false;
  return !/^team(\s+\d+)?$/i.test(s);
}

/**
 * How a page anyone can open before joining (the invite and claim pages, their link preview card, the invite email,
 * the iPhone app's invite) names a team's manager on the host the league came from: their handle there, never their
 * real name. Fantrax's `username`; a Yahoo import's `manager`, which is the
 * Yahoo nickname; null for anything else, so a host that gives only a real name names nobody here. Members' own pages
 * inside the league read `manager` as before.
 */
export function importedHandleOf(importedFrom: unknown, franchiseId: string): string | null {
  const from = (importedFrom ?? {}) as { provider?: unknown; teams?: Record<string, { username?: unknown; manager?: unknown } | undefined> };
  const entry = from.teams?.[franchiseId];
  if (!entry) return null;
  const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return clean(entry.username) ?? (from.provider === "yahoo" ? clean(entry.manager) : null);
}

/** A team's manager on the host the league came from: their handle there (importedHandleOf) and the host's name. */
export interface PreviousManager { name: string; host: string }

/**
 * Whose team it was on the old host: the handle importedHandleOf
 * allows and the host's name, which the caller maps from the stored provider (`hostName`). Null for a league made on
 * FanRanked, a host that gave only a real name, or a team the import has no manager for.
 */
export function previousManagerOf(importedFrom: unknown, franchiseId: string, hostName: (provider: string) => string): PreviousManager | null {
  const name = importedHandleOf(importedFrom, franchiseId);
  const provider = (importedFrom as { provider?: unknown } | null | undefined)?.provider;
  return name && typeof provider === "string" && provider ? { name, host: hostName(provider) } : null;
}

/** "Surman on Fantrax": an open team's old manager where the commissioner sends links and a joiner chooses a team. */
export const previousManagerLine = (m: PreviousManager): string => `${m.name} on ${m.host}`;

/**
 * The words a team's claim link is shared with (the Members card's Send Link, the invite sheet's claim link box):
 */
export function claimShareText(leagueName: string | null | undefined, teamName: string): string {
  const league = String(leagueName ?? "").trim();
  return `Your team in ${league || "the league"} on ${siteName()}: ${teamName}`;
}

/**
 * A new imported league's settings with how it fills its teams saved: a league brought over from another host WITH its rosters starts claim link only, its shared invite link off
 * (settings.membership.openJoin false), because each open team already holds a real roster and the first person to
 * open a shared link could take any of them. Each team has its own claim link from the start; the commissioner sends
 * each manager theirs, and can still turn Open Join on under Settings > Members. Called once, as the import writes the
 * league. A league that comes over with no players, or whose settings already say, is returned as it is.
 */
export function withImportedJoinDefaults<T extends Record<string, any>>(settings: T, hasRosters: boolean): T & { membership?: Record<string, any> } {
  if (!hasRosters) return settings;
  const m = settings?.membership;
  if (m && typeof m === "object" && typeof m.openJoin === "boolean") return settings;
  return { ...settings, membership: { ...(m && typeof m === "object" && !Array.isArray(m) ? m : {}), openJoin: false } };
}

/** A team a joiner can take: it has no manager. The one rule pickOpenFranchise seats by and the open-seat counts read. */
export const isOpenFranchise = (f: { userId: string | null }) => !f.userId;

/**
 * The teams a joiner can take in a league: those with no manager, less a public room's house teams (Best Ball 40
 * plan E7), which never take one. The open-seat counts and the invite's open teams read this; a reader that has the
 * room's startup draft passes it in `drafts` for both records of the house teams (houseTeamsOf).
 */
export function joinableTeams<T extends { id: string; userId: string | null }>(settings: unknown, teams: T[], drafts: readonly RoomDraftOptions[] = []): T[] {
  const house = new Set(houseTeamsOf(settings, drafts));
  return teams.filter((t) => isOpenFranchise(t) && !house.has(t.id));
}

export function pickOpenFranchise(franchises: OpenFranchise[], wantedId?: string | null): JoinPick {
  const open = franchises.filter(isOpenFranchise);
  if (open.length === 0) return { ok: false, code: "full", message: "This league is full" };
  if (wantedId) {
    const wanted = franchises.find((f) => f.id === wantedId);
    if (wanted && !wanted.userId) return { ok: true, franchise: wanted, rename: !hasRealName(wanted.name), fellBack: false };
    // Another team is still open here (a full league answered above), and the same link seats the joiner on it.
    if (wanted && wanted.userId) return { ok: false, code: "taken", message: `${hasRealName(wanted.name) ? wanted.name : "That team"} already has a manager. Choose another open team.` };
  }
  const first = open[0];
  return { ok: true, franchise: first, rename: !hasRealName(first.name), fellBack: !!wantedId };
}

/**
 * May a join whose team was taken a moment ago go on to the next open team? Yes when the taken team holds
 * no players and every open team left is blank-named and empty, all alike. That is a fresh league whose invite link went
 * to a group chat: the page offered the first open team, a friend took it first, and the join was refused with "That
 * team already has a manager" while the next blank team sat open (league 2600125, 2 of 6 joiners). The taken team's
 * name is no guide: taking a seat renames a blank team after its new manager. Open teams with a real name or players
 * on them are a choice, and the refusal stands.
 */
export function blankSeatTaken(taken: { rosterCount?: number | null }, openTeams: readonly { name: string | null; rosterCount?: number | null }[]): boolean {
  return !(taken.rosterCount ?? 0) && openTeams.length > 0 && openTeams.every((t) => !hasRealName(t.name) && !(t.rosterCount ?? 0));
}

/**
 * Must a joiner say which open team is theirs? Yes when the invite link offers more than one open team
 * and any of them already holds players: a league brought over from another host, or one whose manager left. Each
 * open team is then somebody's roster, so the link never seats a hasty joiner on the first one. A fresh league's open
 * teams are all empty and all the same: the first is taken for the joiner, as before.
 */
export function mustChooseTeam(openTeams: readonly { rosterCount?: number | null }[]): boolean {
  return openTeams.length > 1 && openTeams.some((t) => (t.rosterCount ?? 0) > 0);
}

/**
 * Do a league's open teams differ, so a joiner is offered the choice? Yes with more than one open
 * team where any has a real name or holds players. A fresh league's blank, empty teams are all alike: the first is
 * taken for the joiner, who only names it.
 */
export function offersTeamChoice(openTeams: readonly { name: string | null; rosterCount?: number | null }[]): boolean {
  return openTeams.length > 1 && openTeams.some((t) => hasRealName(t.name) || (t.rosterCount ?? 0) > 0);
}

/**
 * May the invite page let this reader choose a team from its list? Only by the league's invite link with
 * Open Join on, for someone not yet in, with no team pinned by the link, while the link seats new managers
 * (`refused`: seatAnswer said no) and the open teams differ (offersTeamChoice). A claim-link-only league (#4464), a
 * claim link and a pinned link show the list without a choice: nobody takes a team they hold no link for.
 */
export function canChooseTeam(o: { claim: boolean; openJoin: boolean; mine: boolean; pinned: boolean; refused: boolean; openTeams: readonly { name: string | null; rosterCount?: number | null }[] }): boolean {
  return !o.claim && o.openJoin && !o.mine && !o.pinned && !o.refused && offersTeamChoice(o.openTeams);
}

/** A team as the invite preview lists it (InvitePreview.members). */
export interface InviteListMember { id: string; name: string; claimed: boolean; isMine?: boolean; rosterCount?: number | null; previousManager?: PreviousManager | null }

/** The step of someone who takes a seat with the season on: the invite page's, and the desktop Welcome sheet's. */
export const lineupStep = (cadence: "daily" | "weekly") => ({ title: "Set Your Lineup", detail: cadence === "weekly" ? "The week's lineup locks at its first pitch." : "Tonight's lineup locks at first pitch." });
/** How often a league's lineups are set, for those words. */
export const lineupStepCadence = (settings: unknown): "daily" | "weekly" => { const c = fieldAt(settings, "rules", "lineups", "cadence"); return c === "weekly" || c === "period" ? "weekly" : "daily"; };

export interface InviteTeamRow {
  id: string; name: string;
  /** The team's manager on the old host; null where the import has none. */
  manager: string | null;
  /** Players on the roster; null where the list shows no Players column. */
  players: number | null;
  /** "Surman on Fantrax · 29 players": the row's line under the name on a phone. Null when there is nothing to say. */
  line: string | null;
  status: "open" | "taken" | "yours";
  /** The reader may choose this row. */
  choosable: boolean;
  /** The team the page has chosen for the reader (or the link pins). */
  chosen: boolean;
}

export interface InviteTeamList {
  title: string;
  /** "10 of 12 open". */
  count: string;
  /** The line over the list; null for none. */
  help: string | null;
  /** The manager column's header ("Fantrax Manager"); null when no team has an old manager, so no empty column shows. */
  managerHeader: string | null;
  /** Whether the Players column shows: some team holds players. */
  players: boolean;
  open: number;
  rows: InviteTeamRow[];
}

/**
 * The invite page's list of every team: each team by name A to Z, its manager on the old host, its roster size and Open, Taken or yours.
 * `choosing` (canChooseTeam) makes the open rows choosable; `chosenId` is the team the page has chosen. A league made on
 * FanRanked has no old managers and, before its draft, no players: those columns drop out. Pure.
 */
export function inviteTeamList(members: readonly InviteListMember[], o: { choosing: boolean; chosenId: string | null }): InviteTeamList {
  const host = members.find((m) => m.previousManager)?.previousManager?.host ?? null;
  const players = members.some((m) => (m.rosterCount ?? 0) > 0);
  const sorted = members.slice().sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true }));
  const rows: InviteTeamRow[] = sorted.map((m) => {
    const n = players ? Math.max(0, Number(m.rosterCount) || 0) : null;
    const pm = m.previousManager ?? null;
    const line = [pm ? previousManagerLine(pm) : null, n != null ? `${n} player${n === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
    const status = m.isMine ? "yours" : m.claimed ? "taken" : "open";
    return { id: m.id, name: m.name, manager: pm?.name ?? null, players: n, line: line || null, status, choosable: o.choosing && status === "open", chosen: status === "open" && m.id === o.chosenId };
  });
  const open = rows.filter((r) => r.status === "open").length;
  const came = host && players ? `Every team came over from ${host} with its players.` : null;
  const help = o.choosing ? [came, host ? `Choose the one you managed there.` : "Choose the team you are taking over."].filter(Boolean).join(" ") : came;
  return { title: o.choosing ? "Choose Your Team" : "The Teams", count: `${open} of ${rows.length} open`, help, managerHeader: host ? `${host} Manager` : null, players, open, rows };
}

/**
 * The line under the team the invite page's Your Team card shows: "Managed on Fantrax by Surman · 29
 * players", with keepers already flagged where there are any; an empty team says it fills at the draft.
 */
export function inviteSeatLine(t: { previousManager?: PreviousManager | null; rosterCount?: number | null; keepers?: number | null }): string {
  const n = Math.max(0, Number(t.rosterCount) || 0);
  const k = Math.max(0, Number(t.keepers) || 0);
  const parts = [
    t.previousManager ? `Managed on ${t.previousManager.host} by ${t.previousManager.name}` : null,
    n > 0 ? `${n} player${n === 1 ? "" : "s"}` : null,
    k > 0 ? `${k} flagged as keepers` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "An empty seat; you fill it at the draft.";
}

/**
 * The line under the invite sheet's Team for This Invite. `claimOnly`: the invite link is off and the
 * sheet shows a team's claim link; `team`: the commissioner picked a team for this invite; `mustChoose`: mustChooseTeam
 * for the league's open teams.
 */
export function inviteTeamHint(o: { claimOnly: boolean; team: boolean; mustChoose: boolean }): string {
  if (o.claimOnly) return "The link and QR code below are that team's claim link.";
  if (o.team) return "This link seats them on that team and keeps its name.";
  return o.mustChoose
    ? "They choose their team from the open teams. Pick one here to send a link for that team only."
    : "They take the first open team. Pick one to send a link for that team.";
}

/**
 * What the invite page tells a manager who is already in and may be on the wrong team. Where the invite link still seats people on another
 * open team, they can fix it themselves: leave, then use the link again. Otherwise the commissioner opens the team
 * and sends the right link. `commissioner` is the name the page uses inside a sentence.
 */
export function wrongTeamHint(o: { openJoin: boolean; otherOpenTeams: number; commissioner: string }): string {
  return o.openJoin && o.otherOpenTeams > 0
    ? "Not your team? Leave it under Settings, Leave League, then open this link again and choose yours."
    : `Not your team? Ask ${o.commissioner} to open it and send you the link for yours.`;
}

/** The invite route's refusal for a join that names no team where one must be chosen (mustChooseTeam). */
export const CHOOSE_TEAM_MESSAGE = "Choose which open team is yours. The open teams in this league already have players, so the link cannot pick one for you.";

/**
 * The open team the invite page has chosen: the one the joiner picked while it is still open; otherwise the first open
 * team, or none where the joiner must choose (mustChooseTeam). Empty for none.
 */
export function joinTeamChoice(openTeams: readonly { id: string; rosterCount?: number | null }[], picked: string | null | undefined): string {
  if (picked && openTeams.some((t) => t.id === picked)) return picked;
  return mustChooseTeam(openTeams) ? "" : openTeams[0]?.id ?? "";
}

// ── Who a league seats, by which door (JOIN-10, Nov 1 2026) ──────────────────

/** States a league can still be joined or listed in: not in the offseason, complete or archived. */
export const OPEN_STATES = ["setup", "predraft", "in_season"] as const;

/** WP8 8.3: the 409 line for a join or claim while a draft-format league's draft is running. */
export const DRAFT_UNDER_WAY_MESSAGE = "The draft is under way. Ask the commissioner to pause it before adding a team.";

const isDraftKindOf = (kind: string | null | undefined) => kindInfo(kind)?.draftKind === true;
/** A full-season league: the kind column's default, as server/hosted/fun/dynastyShell isDynasty reads it. */
const isDynastyKind = (kind: string | null | undefined) => !kind || kind === "dynasty";

/**
 * Is a new manager refused because the draft is running (WP8 8.3)? A one-draft league (Playoff Draft, Long Ball) in
 * `drafting` whose draft is active; a paused draft lets the commissioner add a team. A full-season league never is: a manager claims an open team while its draft runs, with no pause, and makes
 * that team's picks from its next turn on (draftEngine.lateClaimTakesClock). Pure.
 */
export function joinBlockedByDraft(league: { kind?: string | null; state: string }, draftStatuses: readonly string[]): boolean {
  // A Football Playoff Draft seats a claimer mid-draft on a seat Frank has been drafting for (spec 2.10's claim matrix).
  if (isFootballKind(league.kind) || isDynastyKind(league.kind) || !isDraftKindOf(league.kind) || league.state !== "drafting") return false;
  return draftStatuses.includes("active");
}

/** The three doors a new manager comes in by: the league's invite link (open join), a team's claim link, the public page's Take Over. */
export type SeatDoor = "join" | "claim" | "takeover";

/** Why a door seats nobody new. The invite page shows each as its button state. */
export type SeatRefusal = "claim_only" | "entries_closed" | "draft_under_way" | "draft_has_run" | "league_closed" | "full";

export interface SeatFacts {
  kind: string | null | undefined;
  state: string;
  /** The invite link's switch (settings.membership.openJoin !== false). The join door only. */
  openJoin?: boolean;
  /** Every draft row's status. */
  draftStatuses?: readonly string[];
  /** A pool whose entries locked (the site pool's first day, a Box Pool's first Wild Card pitch). The join door only. */
  entriesClosed?: boolean;
  /** No open team left. The join door only. */
  full?: boolean;
}

export type SeatAnswer = { ok: true } | { ok: false; reason: SeatRefusal; message: string };

/** Each door's word for a league that seats nobody new in its state (the API's existing lines). */
const CLOSED_LINE: Record<SeatDoor, string> = {
  join: "This league is closed",
  claim: "This league's season is over.",
  takeover: "this league is not taking managers right now",
};

/**
 * Does this door seat a new manager in this state? A dynasty league takes new managers between seasons through every
 * door, so a team the commissioner opens in the offseason can be claimed, joined or taken over before the rollover.
 * Otherwise each door keeps its own window: the invite link closes a one-draft league (Playoff Draft, Long Ball) at its
 * draft, a dynasty one at the season's end and a pick league (One and Done, Box Pool) when its season closes; a claim
 * link closes a one-off league once its season is over; Take Over runs while the league is open (OPEN_STATES). Pure.
 */
export function seatOpenIn(door: SeatDoor, kind: string | null | undefined, state: string): boolean {
  const dynasty = isDynastyKind(kind);
  if (dynasty && state === "offseason") return true;
  if (door === "claim") return state !== "offseason";
  if (door === "join" && isDraftKindOf(kind)) return (dynasty ? ["setup", "predraft", "drafting", "in_season"] : ["setup", "predraft", "drafting"]).includes(state);
  return (OPEN_STATES as readonly string[]).includes(state);
}

/**
 * The one answer to "does this door seat a new manager now?" (JOIN-4, JOIN-10): the join and claim routes, the public
 * Take Over and the invite page's button all read it, so the page never offers a seat the server refuses. In order:
 * the invite link off (claim links only), a pool's entries locked, a one-draft league's draft running (a full-season
 * league seats new managers while its draft runs, DR7), the state outside the door's window, no open team. A taken or unknown team, a public
 * room's own refusal and one-team-per-manager stay with their callers. Pure.
 */
export function seatAnswer(door: SeatDoor, f: SeatFacts): SeatAnswer {
  const no = (reason: SeatRefusal, message: string): SeatAnswer => ({ ok: false, reason, message });
  const statuses = f.draftStatuses ?? [];
  if (door === "join" && f.openJoin === false) return no("claim_only", "This league is invite-by-claim-link only");
  if (door === "join" && f.entriesClosed) {
    return no("entries_closed", f.kind === "october_box"
      ? "Entries are closed. Box Pool entries locked at the first Wild Card pitch."
      : "Entries are closed. The pool stopped taking new members when the last game of its first day started.");
  }
  if (door !== "takeover" && joinBlockedByDraft(f, statuses)) return no("draft_under_way", DRAFT_UNDER_WAY_MESSAGE);
  if (!seatOpenIn(door, f.kind, f.state)) {
    return door === "join" && isDraftKindOf(f.kind) && !isDynastyKind(f.kind)
      ? no("draft_has_run", "The draft has started; ask the commissioner for a claim link")
      : no("league_closed", CLOSED_LINE[door]);
  }
  if (door === "join" && f.full) return no("full", "This league is full");
  return { ok: true };
}

// ── A manager the commissioner removed ─────────────────────────────────────────────
// Ending a seat ends every way back through a shared door: the claim link changes with it (openSeats.ts vacateSeat,
// IJ2), and the invite link and Take Over refuse the person the commissioner took off a team until the commissioner
// lets them back in. The rule reads the league's log, so it needs no new column.

/** One row of the league's log, as the rule below reads it. */
export interface SeatLogRow { action: string; actorUserId: string | null; payload: any; at: Date | string | null }

/** The log rows where the commissioner took a manager off a team (or removed the team), and whom each names. */
const REMOVED_BY: Record<string, (r: SeatLogRow) => unknown> = {
  manager_removed: (r) => r.payload?.userId,
  seat_opened: (r) => r.payload?.userId,
  team_opened: (r) => r.payload?.previousOwner,
  fb_team_removed: (r) => r.payload?.userId,
};

/** The log rows where a person took a seat again: a claim link, the commissioner's assign, Take Over, the invite link. */
const SEATED_BY: Record<string, (r: SeatLogRow) => unknown> = {
  manager_joined: (r) => r.payload?.userId,
  team_claimed: (r) => r.actorUserId,
  team_assigned: (r) => r.payload?.userId,
};

/** Every log action the rule reads: removals, seats taken again, and the commissioner's emailed invites. */
export const SEAT_LOG_ACTIONS: readonly string[] = [...Object.keys(REMOVED_BY), ...Object.keys(SEATED_BY), "invites_sent"];

/** The refusal the invite link and Take Over give that person. */
export const REMOVED_BY_COMMISSIONER_MESSAGE = "The commissioner removed you from this league. Ask them to invite you again.";

const atMs = (r: SeatLogRow): number => (r.at ? new Date(r.at).getTime() : 0);

/**
 * Whether the commissioner's latest removal of `userId` here still stands: a removal row names them, written by someone
 * else (a co-commissioner opening their own team, or a manager leaving, is not a removal), and nothing since let them
 * back in: no seat taken again and no emailed invite to `email` (inviteNudge.ts reads a fresh invite the same way). Pure.
 */
export function removedByCommissioner(rows: readonly SeatLogRow[], userId: string, email: string | null): boolean {
  let removedAt = -1;
  for (const r of rows) {
    const who = REMOVED_BY[r.action]?.(r);
    if (who === userId && r.actorUserId !== userId) removedAt = Math.max(removedAt, atMs(r));
  }
  if (removedAt < 0) return false;
  const mail = email ? email.toLowerCase() : null;
  return !rows.some((r) => atMs(r) > removedAt && (SEATED_BY[r.action]?.(r) === userId
    || (r.action === "invites_sent" && !!mail && Array.isArray(r.payload?.emails) && r.payload.emails.some((e: unknown) => String(e).toLowerCase() === mail))));
}
