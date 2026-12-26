import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Public Best Ball 40 rooms: leagues FanRanked runs that anyone can join, which
 * draft once twelve members fill them. This module holds the room's rules as plain data, the create body a room is
 * built from, its draft clock and start, and where a room stands (D3). Pure module shared by server and client;
 * server/hosted/publicRooms.ts fills and schedules the rooms.
 */
import { FANTRAX_POINTS_WEIGHTS } from "./scoringFormats";
import { draftableCount } from "./rosterSlots";
import { ET_ZONE, etDate, shiftIsoDay, zonedLocalToIso, fmtDraftStartEt, fmtClock, hhmmToMinutes, fmtIsoDay, fmtIsoMonthDay } from "./etTime";
import { resolveCalendar } from "./calendar";
import { clockText } from "./funDraftClock";
import { memberDues } from "./duesCollection";
import { BEST_BALL_DRAFT_CAPS, BEST_BALL_NO_MOVES, bestBallCapsText, bestBallInviteLines, bestBallPeriodOf, type DraftCaps } from "./bestBallLeague";
import { BEST_BALL_SLOTS, SCORING_LABEL } from "./setup";
import { scoredWeightKeys } from "./scoringFormats";
import { rosterLine } from "./rulesSummary";
import { draftOptionsOf, type RoundClock } from "./draftMath";

/** Teams per room. */
export const ROOM_TEAMS = 12;

/** A room's roster: the best ball standard (setup.ts BEST_BALL_SLOTS), 24 starters and a 16-player bench. No IL or minors. */
export const ROOM_ROSTER_SLOTS: Readonly<Record<string, number>> = BEST_BALL_SLOTS;

/** A room's draft caps (F7): the best ball standard's (BEST_BALL_DRAFT_CAPS). */
export const ROOM_DRAFT_CAPS: Readonly<DraftCaps> = BEST_BALL_DRAFT_CAPS;

/** A room's scoring: season points on Fantrax's table. */
export const ROOM_SCORING = Object.freeze({ format: "points" as const, weights: FANTRAX_POINTS_WEIGHTS });

/**
 * Whether a league is a public room: settings.room, which only the room create writes (room is not a settings
 * section, so no settings write or wizard body reaches it).
 */
export const isPublicRoom = (settings: any): boolean => typeof settings?.room?.template === "string";

import { ROOM_TEMPLATES, ROOM_WHEN_FULL, type RoomTemplate } from "./roomTemplates";
import { capFirst } from "../words";
export { ROOM_TEMPLATES, ROOM_WHEN_FULL, type RoomTemplate };
export const isRoomTemplate = (v: unknown): v is RoomTemplate => typeof v === "string" && Object.hasOwn(ROOM_TEMPLATES, v);
/** The template a room was made from, or null for a league that is not a room. */
export const roomTemplateOf = (settings: any): RoomTemplate | null => isRoomTemplate(settings?.room?.template) ? settings.room.template : null;

/** A room drafts every roster spot: 40 rounds. */
export const ROOM_DRAFT_ROUNDS = draftableCount({ ...ROOM_ROSTER_SLOTS });
/** A slow room's draft clock sleeps from midnight to 9 AM Eastern; picks are still allowed then. */
const ROOM_PAUSE = { start: 0, end: 9 * 60 };
/** A team that misses two picks in a row goes on autopilot (D1). */
export const ROOM_AUTOPILOT_MISSES = 2;

/** A room's pick clock: the clock after any early rounds, and the longer clock through them (none in an Express room). */
export interface RoomClock { pickClockSeconds: number; roundClocks: RoundClock[] }
const SLOW_CLOCK: RoomClock = { pickClockSeconds: 3600, roundClocks: [{ throughRound: 20, seconds: 7200 }] };
const LATE_CLOCK: RoomClock = { pickClockSeconds: 1800, roundClocks: [{ throughRound: 20, seconds: 3600 }] };
const EXPRESS_CLOCK: RoomClock = { pickClockSeconds: 60, roundClocks: [] };

/**
/**
 * The pick clock for a room's draft that starts at `startMs`. A slow room: 2 hours a pick through round 20, then 1
 * hour; a slow room that starts from March 1 of its season, with Opening Day close, runs on half that: 1 hour, then
 * 30 minutes. A start months before its season (a 2028 room filling in September 2027) keeps the slow clock. An
 * Express room: a minute a pick all draft. Pure.
 */
export function roomClockFor(template: RoomTemplate, startMs: number, seasonYear: number): RoomClock {
  const clock = ROOM_TEMPLATES[template].express ? EXPRESS_CLOCK : etDate(startMs) >= `${seasonYear}-03-01` ? LATE_CLOCK : SLOW_CLOCK;
  return { pickClockSeconds: clock.pickClockSeconds, roundClocks: clock.roundClocks.map((rc) => ({ ...rc })) };
}

/**
 * When a room that filled at `filledAtMs` starts its draft: the day after it fills at the template's Eastern start (1 PM,
 * or 8 PM for Express), right through daylight-time changes. Pure.
 */
export function roomDraftStart(template: RoomTemplate, filledAtMs: number): string {
  return zonedLocalToIso(`${shiftIsoDay(etDate(filledAtMs), 1)}T${ROOM_TEMPLATES[template].startsAt}`, ET_ZONE)!;
}

/** A room's clock in words: "2 hours a pick through round 20, then 1 hour", or "60 seconds a pick". Pure. */
export function roomPaceText(clock: RoomClock): string {
  const early = clock.roundClocks[0];
  return early ? `${clockText(early.seconds)} a pick through round ${early.throughRound}, then ${clockText(clock.pickClockSeconds)}` : `${clockText(clock.pickClockSeconds)} a pick`;
}

/** The league chat line when a room fills: its start and its clock. Pure. */
export function roomFilledLine(startIso: string, clock: RoomClock): string {
  return `All ${ROOM_TEAMS} teams are in. The draft order is drawn, and the draft starts ${fmtDraftStartEt(startIso)}: ${roomPaceText(clock)}.`;
}

/** A room in one line for the lobby (E1): both templates play the same game. */
export const ROOM_PITCH = `${ROOM_TEAMS} teams draft ${ROOM_DRAFT_ROUNDS} rounds and hold. Points scoring, and your best lineup is set for you every week.`;

/** "1 PM", "9 AM": a whole hour on the clock without its minutes. */
const hourText = (minutes: number) => fmtClock(minutes).replace(":00 ", " ");

/**
 * The clock of a room's draft that starts at `startMs` for its `seasonYear`, in words: "2 hours a pick through round
 * 20, then 1 hour", or "60 seconds a pick, everyone at once" for Express. Pure.
 */
export function roomPaceLine(template: RoomTemplate, startMs: number, seasonYear: number): string {
  const pace = roomPaceText(roomClockFor(template, startMs, seasonYear));
  return ROOM_TEMPLATES[template].express ? `${pace}, everyone at once` : pace;
}

/**
 * How a room that is still filling will draft (E1), for a room of `seasonYear` filling at `nowMs`: "The draft order is
 * drawn when the last seat fills, and the draft starts at 1 PM ET the next day. 2 hours a pick through round 20, then
 * 1 hour, and the clock sleeps from midnight to 9 AM ET." Pure.
 */
export function roomDraftPlan(template: RoomTemplate, nowMs: number, seasonYear: number): string {
  const t = ROOM_TEMPLATES[template];
  return `The draft order is drawn when the last seat fills, and the draft starts at ${hourText(hhmmToMinutes(t.startsAt)!)} ET the next day. ${roomClockLine(template, Date.parse(roomDraftStart(template, nowMs)), seasonYear)}.`;
}

/**
 * A room's draft clock for a start at `startMs`, with the hours a slow room's clock sleeps: "2 hours a pick through
 * round 20, then 1 hour, and the clock sleeps from midnight to 9 AM ET". Pure.
 */
export function roomClockLine(template: RoomTemplate, startMs: number, seasonYear: number): string {
  const sleeps = ROOM_TEMPLATES[template].express ? "" : `, and the clock sleeps from ${ROOM_PAUSE.start === 0 ? "midnight" : hourText(ROOM_PAUSE.start)} to ${hourText(ROOM_PAUSE.end)} ET`;
  return `${roomPaceLine(template, startMs, seasonYear)}${sleeps}`;
}

/** One line of a room's rules on its page: a bold lead, then the rest. */
export interface RoomRuleLine { lead: string; text: string }
/** A room's rules on its page, as two cards: how it scores and the draft. */
export interface RoomRuleCards { scoring: RoomRuleLine[]; draft: RoomRuleLine[] }

/**
 * A room's rules in short lines, from its settings: the scoring, the weekly best lineup and draft and hold; then the
 * draft (its clock for a start at `startMs`), the roster and the draft caps. Pure.
 */
export function roomRuleCards(settings: any, at: { template: RoomTemplate; seasonYear: number; rounds: number; startMs: number }): RoomRuleCards {
  const s = settings ?? {};
  const format = String(s.scoring?.format ?? ROOM_SCORING.format);
  const label = String((SCORING_LABEL as Record<string, string>)[format] ?? format);
  const stats = s.scoring?.weights && typeof s.scoring.weights === "object" ? scoredWeightKeys(s.scoring.weights).length : 0;
  const scoring: RoomRuleLine[] = [
    { lead: capFirst(label.toLowerCase()), text: stats ? `across ${stats} scored stat${stats === 1 ? "" : "s"}.` : "" },
    { lead: "Best lineup, set for you.", text: bestBallInviteLines(bestBallPeriodOf(s)).lineup },
    { lead: "Draft and hold.", text: `${capFirst(BEST_BALL_NO_MOVES)}.` },
  ];
  const slots = s.roster?.slots ?? ROOM_ROSTER_SLOTS;
  const caps = bestBallCapsText(s);
  const draft: RoomRuleLine[] = [
    { lead: `${ROOM_TEMPLATES[at.template].express ? "Live" : "Slow"} snake, ${at.rounds} rounds.`, text: `${capFirst(roomClockLine(at.template, at.startMs, at.seasonYear))}.` },
    { lead: `${draftableCount({ ...slots })}-man roster:`, text: `${rosterLine(slots)}.` },
    ...(caps ? [{ lead: "Draft caps:", text: `${caps.short}.` }] : []),
  ];
  return { scoring, draft };
}

/**
 * The create body a room is built from (D3): every setting comes from here, none from the request. createHostedLeague
 * builds it like a wizard create (a best ball league FanRanked hosts, public, twelve open teams and its draft), then
 * adds roomSettings, which no settings section holds. Pure.
 */
export function roomCreateBody(template: RoomTemplate, at: { name: string; seasonYear?: number }) {
  return {
    kind: "dynasty", leagueType: "best_ball", name: at.name, seasonYear: at.seasonYear, teamCount: ROOM_TEAMS, visibility: "public", siteHosted: true,
    setup: {
      scoring: { format: ROOM_SCORING.format, weights: { ...ROOM_SCORING.weights } },
      roster: { slots: { ...ROOM_ROSTER_SLOTS } },
      // Ohtani as two players and One Position per Player (F6).
      rules: { roster: { twoWay: "two" }, eligibility: { primaryOnly: true } },
    },
    // The order is drawn and the start set when the room fills (server/hosted/publicRooms.ts), with the clock for that start.
    draft: ROOM_TEMPLATES[template].express
      // Express: live, a minute a pick, and a clock that never sleeps.
      ? { type: "startup", format: "snake", mode: "live", rounds: ROOM_DRAFT_ROUNDS, timezone: ET_ZONE, pickClockSeconds: EXPRESS_CLOCK.pickClockSeconds, options: { autopilotAfterMisses: ROOM_AUTOPILOT_MISSES } }
      : {
        type: "startup", format: "snake", mode: "slow", rounds: ROOM_DRAFT_ROUNDS, timezone: ET_ZONE,
        pickClockSeconds: SLOW_CLOCK.pickClockSeconds, pauseStartMinutes: ROOM_PAUSE.start, pauseEndMinutes: ROOM_PAUSE.end,
        options: { roundClocks: SLOW_CLOCK.roundClocks.map((rc) => ({ ...rc })), autopilotAfterMisses: ROOM_AUTOPILOT_MISSES },
      },
  };
}

/** A room's settings that no settings section holds: the weekly best lineup (F8), the draft caps (F7) and the template that makes it a room. */
export function roomSettings(template: RoomTemplate) {
  return { bestBallLeague: { period: "week" as const, draftCaps: { ...ROOM_DRAFT_CAPS } }, room: { template } };
}

/** When the room's last seat was taken, or null while it fills. */
export const roomFilledAt = (settings: any): string | null => typeof settings?.room?.filledAt === "string" ? settings.room.filledAt : null;
/** The settings with the room marked full at `atIso`. Pure. */
export const withRoomFilled = (settings: any, atIso: string) => ({ ...(settings ?? {}), room: { ...(settings?.room ?? {}), filledAt: atIso } });

/** When FanRanked closed the room before its draft (E2), or null. */
export const roomClosedAt = (settings: any): string | null => typeof settings?.room?.closedAt === "string" ? settings.room.closedAt : null;
/** The settings with the room closed at `atIso`. Pure. */
export const withRoomClosed = (settings: any, atIso: string) => ({ ...(settings ?? {}), room: { ...(settings?.room ?? {}), closedAt: atIso } });

/**
 * Where a room stands: open while it fills, full once its last seat is taken, scheduled once its draft has a start,
 * drafting once the draft starts, drafted once it ends; closed when FanRanked closed it before its draft. A room's
 * draft has no start until its fill gives it one, so the draft row decides scheduled: a settings write from a stale
 * read can drop room.filledAt, but not the draft's start.
 */
export type RoomState = "open" | "full" | "scheduled" | "drafting" | "drafted" | "closed";
export function roomStateOf(settings: any, draft: { scheduledAt?: Date | string | null; status?: string | null } | null | undefined): RoomState {
  if (roomClosedAt(settings)) return "closed";
  if (draft?.status === "complete") return "drafted";
  if (draft?.status === "active" || draft?.status === "paused") return "drafting";
  if (draft?.scheduledAt) return "scheduled";
  return roomFilledAt(settings) ? "full" : "open";
}

/** What the listings say about a room (E1): its template, where it stands and when it drafts. */
export interface RoomFacts { template: RoomTemplate; name: string; express: boolean; state: RoomState; draftAt: string | null }

/** A league's room facts from its settings and its startup draft, or null for a league that is not a room. Pure. */
export function roomFactsOf(settings: any, draft: { scheduledAt?: Date | string | null; status?: string | null } | null | undefined): RoomFacts | null {
  const template = roomTemplateOf(settings);
  if (!template) return null;
  const { name, express } = ROOM_TEMPLATES[template];
  return { template, name, express, state: roomStateOf(settings, draft), draftAt: draft?.scheduledAt ? new Date(draft.scheduledAt).toISOString() : null };
}

/**
 * The draft box on a room member's Welcome sheet: where the draft stands, the seats still open, and
 * how it runs. `alerts`: the draft is still ahead or under way, so its notices are worth choosing. `slowDraft`: the
 * room's clock runs for hours, so an "on the clock" email is worth having.
 */
export interface RoomWelcome { status: string; seatsText: string; filled: number; seats: number; line: string; alerts: boolean; slowDraft: boolean }

/** A room's Welcome sheet draft box, or null for a league that is not a room. `filled` counts managers and house teams. Pure. */
export function roomWelcomeOf(settings: any, draft: { scheduledAt?: Date | string | null; status?: string | null } | null | undefined, seats: { filled: number; total: number }, seasonYear: number, nowMs: number): RoomWelcome | null {
  const template = roomTemplateOf(settings);
  if (!template) return null;
  const state = roomStateOf(settings, draft);
  const at = draft?.scheduledAt ? new Date(draft.scheduledAt).getTime() : null;
  const filled = Math.min(seats.filled, seats.total);
  const open = seats.total - filled;
  const base = { filled, seats: seats.total, alerts: state !== "drafted" && state !== "closed", slowDraft: !ROOM_TEMPLATES[template].express };
  const seatsText = open > 0 ? `${open} Seat${open === 1 ? "" : "s"} Open` : "Full";
  if (state === "closed") return { ...base, status: "Closed", seatsText: "Closed", line: ROOM_CLOSED_LINE };
  if (state === "drafted") return { ...base, status: "Draft complete", seatsText, line: "Your best lineup is set for you every week, all season." };
  if (state === "drafting") return { ...base, status: "Drafting now", seatsText, line: `${roomClockLine(template, at ?? nowMs, seasonYear)}.` };
  if (state === "scheduled" && at != null) return { ...base, status: `Drafts ${fmtDraftStartEt(at)}`, seatsText, line: `The draft order is drawn. ${roomClockLine(template, at, seasonYear)}.` };
  return { ...base, status: state === "full" ? "Room full" : ROOM_WHEN_FULL, seatsText, line: roomDraftPlan(template, nowMs, seasonYear) };
}

/**
 * Why someone can't join a room, or null: a closed room takes nobody, and neither does a room whose empty seats are
 * house teams (E7): it is full, and a house team never takes a manager. `drafts`: the room's startup drafts, whose
 * copy of the house teams a stale settings write can't drop (houseTeamsOf).
 */
export function roomJoinProblem(settings: any, drafts: readonly RoomDraftOptions[] = []): string | null {
  if (!isPublicRoom(settings)) return null;
  if (roomClosedAt(settings)) return "This room is closed. Join another room from Public Leagues.";
  return houseTeamsOf(settings, drafts).length ? "This room is full. Join another room from Public Leagues." : null;
}

/** Why a member can't leave a room, or null: once it is full the draft is set, so its teams are too. A closed room lets everyone go. */
export function roomLeaveProblem(settings: any, draft?: { scheduledAt?: Date | string | null; status?: string | null } | null): string | null {
  const state = isPublicRoom(settings) ? roomStateOf(settings, draft) : "open";
  return state !== "open" && state !== "closed" ? "This room is full and its draft is set, so its teams can't change." : null;
}

/** The league chat line when FanRanked closes a room. */
export let ROOM_CLOSED_LINE = `${siteName()} closed this room before its draft. Nothing was drafted. Join another room from Public Leagues.`; onNameChange(() => { ROOM_CLOSED_LINE = `${siteName()} closed this room before its draft. Nothing was drafted. Join another room from Public Leagues.`; });

/** A room's name with its number: "Best Ball 40 #3", "Best Ball 40 Express #1". Pure. */
export const roomName = (template: RoomTemplate, n: number): string => `${ROOM_TEMPLATES[template].name} #${n}`;

/** The number a room's name ends with ("Best Ball 40 #3" is 3), or null for a name without one. Pure. */
export function roomNumberIn(name: string | null | undefined): number | null {
  const m = /#(\d+)\s*$/.exec(String(name ?? ""));
  return m ? Number(m[1]) : null;
}

/**
 * The number the next room takes, from the names of its template's rooms that season: one past the highest any of
 * them uses, closed rooms included, so a name never comes back. Pure.
 */
export const nextRoomNumber = (names: (string | null | undefined)[]): number => Math.max(0, ...names.map((n) => roomNumberIn(n) ?? 0)) + 1;

/**
 * The fill deadline of a season's rooms: March 13 on the Eastern date. From that day no new room
 * opens (E3) and every room still filling closes (E5), so a room that fills drafts before Opening Day. Pure.
 */
export const roomFillDeadline = (seasonYear: number): string => `${seasonYear}-03-13`;
/** Whether the Eastern date at `nowMs` is on or past the season's fill deadline. Pure. */
export const roomFillDeadlinePassed = (seasonYear: number, nowMs: number): boolean => etDate(nowMs) >= roomFillDeadline(seasonYear);

/**
 * How many more rooms of a template to open (E3) while `openNow` of its rooms of `seasonYear` are filling: enough to
 * keep its keepOpen filling, and none from the season's fill deadline on. Pure.
 */
export function roomsToOpen(template: RoomTemplate, openNow: number, seasonYear: number, nowMs: number): number {
  return roomFillDeadlinePassed(seasonYear, nowMs) ? 0 : Math.max(0, ROOM_TEMPLATES[template].keepOpen - openNow);
}

/** How many days before Opening Day the members of a room still to finish its draft hear about the backstop (D4). */
export const ROOM_BACKSTOP_WARN_DAYS = 5;

/**
 * A room's Opening Day backstop (Best Ball 40 plan D4): Opening Day from the room's calendar, the Eastern day its
 * members are warned (five days before), and the moment every team still drafting goes on auto-draft (noon Eastern the
 * day before Opening Day, right through daylight time). Pure.
 */
export interface RoomBackstop { openingDay: string; warnOn: string; at: string }
export function roomBackstopOf(settings: any, seasonYear: number): RoomBackstop {
  const openingDay = resolveCalendar(settings?.calendar, seasonYear).openingDay;
  return { openingDay, warnOn: shiftIsoDay(openingDay, -ROOM_BACKSTOP_WARN_DAYS), at: zonedLocalToIso(`${shiftIsoDay(openingDay, -1)}T12:00`, ET_ZONE)! };
}

/**
 * What the backstop does for a room where it stands at `nowMs`: from its moment, a room still drafting puts every team
 * on auto-draft; before then, from the warning day, a room scheduled or drafting is warned; otherwise nothing. Pure.
 */
export function roomBackstopStep(state: RoomState, b: RoomBackstop, nowMs: number): "warn" | "autodraft" | null {
  const due = nowMs >= Date.parse(b.at);
  if (due) return state === "drafting" ? "autodraft" : null;
  return (state === "scheduled" || state === "drafting") && etDate(nowMs) >= b.warnOn ? "warn" : null;
}

/**
 * Where each auto-draft pick comes from (D4): the clock worker's autopick reads the team's queue first, whatever the old
 * "Auto-pick from my queue" switch says, then takes the best player left.
 */
const BACKSTOP_PICKS = "each team's queue first, then the best player left";

/** The league chat line five days before Opening Day (D4). Pure. */
export const roomBackstopWarningLine = (b: RoomBackstop): string =>
  `Opening Day is ${fmtIsoDay(b.openingDay)}. If this draft is still going at noon ET on ${fmtIsoDay(shiftIsoDay(b.openingDay, -1))}, every team goes on auto-draft and the rest of the picks go in a few seconds apart: ${BACKSTOP_PICKS}. Set your queue before then.`;

/**
 * The league chat line when every team goes on auto-draft (D4). A paused draft makes no picks, so its line says the
 * picks speed up once it resumes. Pure.
 */
export const roomBackstopLine = (b: RoomBackstop, paused: boolean): string =>
  `Opening Day is ${fmtIsoDay(b.openingDay)}, so every team is on auto-draft now. ${paused ? "Once the draft resumes, the" : "The"} rest of the picks go in a few seconds apart: ${BACKSTOP_PICKS}.`;

/** The league chat line when a room closes at its season's fill deadline (E5). Pure. */
export const roomUnfilledLine = (seasonYear: number): string =>
  `This room did not fill by its ${fmtIsoMonthDay(roomFillDeadline(seasonYear))} deadline, so ${siteName()} closed it. Nothing was drafted.`;

/** The email and push each member of a room closed at the fill deadline gets: the room's name and the chat line's facts. */
export const roomUnfilledNotice = (roomName: string, seasonYear: number): { subject: string; line: string } => ({
  subject: `${roomName} closed before its draft`,
  line: `${roomName} did not fill by its ${fmtIsoMonthDay(roomFillDeadline(seasonYear))} deadline, so ${siteName()} closed it. Nothing was drafted, and you can leave it from the League tab.`,
});

// ── House teams by vote ─────────────────────────────────
// Off by default. While a free room fills, any member can ask to fill its empty seats with house teams that Frank
// drafts; it passes once every seated member says yes, and a join or leave ends the vote. The vote and the house teams
// live in settings.room; server/hosted/publicRooms.ts runs the vote under the room's locks.

/**
 * A vote to fill a room's empty seats with house teams: who asked and when, and when each member who said yes said it,
 * by user id. There is no "no": a member against it just doesn't say yes, and that alone stops it.
 */
export interface HouseVote { askedBy: string; askedAt: string; yes: Record<string, string> }

/** A room's vote on house teams while one is open, or null. */
export function houseVoteOf(settings: any): HouseVote | null {
  const v = settings?.room?.houseVote;
  if (!v || typeof v.askedBy !== "string" || typeof v.askedAt !== "string" || !v.yes || typeof v.yes !== "object") return null;
  return { askedBy: v.askedBy, askedAt: v.askedAt, yes: { ...v.yes } };
}
/** The settings with the room's vote set, or ended when `vote` is null. Pure. */
export function withHouseVote(settings: any, vote: HouseVote | null) {
  const { houseVote: _ended, ...room } = settings?.room ?? {};
  return { ...(settings ?? {}), room: vote ? { ...room, houseVote: vote } : room };
}

/** A room's startup draft as the house team readers take it: its options keep a copy of the house teams. */
export type RoomDraftOptions = { poolFilter?: unknown } | null | undefined;

const idList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id: unknown): id is string => typeof id === "string") : []);

/**
 * A room's house teams by franchise id: the empty seats a passed vote filled. A house team never takes a manager,
 * Frank drafts for it (an open team drafts itself, D2, with the need-aware autopick, E6), and it can't win: every
 * result reads houseTeamsLast, and the Overall Leaderboard (E8) leaves out every team isHouseTeam names.
 *
 * The vote records them twice: in settings.room.houseTeams, which every reader has, and in the options of the room's
 * startup draft, where a write of the whole settings object from a read taken before the vote can't drop them. A reader
 * that passes the room's `drafts` gets both lists, each team once; the seat write, the join link, the final order and
 * the draft's start line always do. Pure.
 */
export const houseTeamsOf = (settings: any, drafts: readonly RoomDraftOptions[] = []): string[] =>
  Array.from(new Set([...idList(settings?.room?.houseTeams), ...drafts.flatMap((d) => idList(draftOptionsOf(d).houseTeams))]));
export const isHouseTeam = (settings: any, franchiseId: string, drafts: readonly RoomDraftOptions[] = []): boolean => houseTeamsOf(settings, drafts).includes(franchiseId);
/** The settings with `ids` as the room's house teams. Pure. */
export const withHouseTeams = (settings: any, ids: string[]) => ({ ...(settings ?? {}), room: { ...(settings?.room ?? {}), houseTeams: [...ids] } });
/** A house team's name, which labels it wherever team names show: "House Team 3". */
export const houseTeamName = (n: number): string => `House Team ${n}`;

/**
 * House teams can't win: a league's finish order with its house teams after every member's team, each group in the
 * order given. rankFromStandings applies it, so the champion, the places, the prizes and the season archive all read
 * it, by both records of them (houseTeamsOf, with the room's `drafts`). A league with no house teams gets its order back
 * unchanged. Pure.
 */
export function houseTeamsLast(settings: any, ranked: string[], drafts: readonly RoomDraftOptions[] = []): string[] {
  const house = new Set(houseTeamsOf(settings, drafts));
  if (!house.size) return ranked;
  return [...ranked.filter((id) => !house.has(id)), ...ranked.filter((id) => house.has(id))];
}

/** A paid room charges an entry (its dues); house teams are for free rooms only. No room charges one yet. */
export const roomIsPaid = (settings: any): boolean => memberDues(settings) !== null;

/** The members seated in a room, each once. */
export const seatedMembersOf = (teams: { userId: string | null }[]): string[] =>
  Array.from(new Set(teams.map((t) => t.userId).filter((u): u is string => !!u)));

/** A room's seats as the vote reads them: who sits in it, and how many seats a joiner could still take. */
export interface RoomSeats { seated: string[]; open: number }

/** Members a room must seat before it can vote on house teams, so house teams fill at most a third of a 12-team room. */
export const HOUSE_VOTE_MIN_MEMBERS = 8;

/** Why a room can't vote on house teams now, or null: only a free room still filling, with enough members and an empty seat. Pure. */
export function houseVoteProblem(settings: any, draft: { scheduledAt?: Date | string | null; status?: string | null } | null | undefined, seats: RoomSeats): string | null {
  if (!isPublicRoom(settings)) return "Only a public room can fill its empty seats with house teams.";
  if (roomIsPaid(settings)) return "House teams are for free rooms only.";
  if (roomStateOf(settings, draft) !== "open") return "This room is no longer filling, so its seats are set.";
  if (seats.seated.length < HOUSE_VOTE_MIN_MEMBERS) return `A room needs at least ${HOUSE_VOTE_MIN_MEMBERS} members before it can vote on house teams.`;
  if (seats.open < 1) return "Every seat in this room is taken.";
  return null;
}

/** Whether every member seated now has said yes. Pure. */
export const houseVotePassed = (vote: HouseVote | null, seated: string[]): boolean =>
  !!vote && seated.length > 0 && seated.every((u) => !!vote.yes[u]);

/** The yes votes against the members seated now. Pure. */
export const houseVoteTally = (vote: HouseVote | null, seated: string[]): { yes: number; of: number } =>
  ({ yes: vote ? seated.filter((u) => !!vote.yes[u]).length : 0, of: seated.length });

export type HouseVoteAction = "ask" | "yes" | "withdraw";
/** A step's outcome: refused with why, or the vote after it, whether it changed, started or passed. */
export type HouseVoteStep = { ok: false; problem: string } | { ok: true; vote: HouseVote | null; changed: boolean; started: boolean; passed: boolean };

/** Why someone not seated in a room can't vote on its house teams. */
export const HOUSE_VOTE_MEMBERS_ONLY = "Only a member of this room can vote on house teams.";

/**
 * A member's step in the vote at `atIso`. Ask starts a vote with the asker's yes (asking while one is open is a yes);
 * yes adds the member's yes to the open vote; withdraw takes it back, and the vote ends when no yes is left. Ask and yes
 * need a room that can vote (houseVoteProblem) and a member seated in it. Passed once every seated member said yes. Pure.
 */
export function houseVoteStep(settings: any, draft: { scheduledAt?: Date | string | null; status?: string | null } | null | undefined, seats: RoomSeats, userId: string, action: HouseVoteAction, atIso: string): HouseVoteStep {
  const vote = houseVoteOf(settings);
  if (action === "withdraw") {
    if (!vote?.yes[userId]) return { ok: true, vote, changed: false, started: false, passed: false };
    const { [userId]: _back, ...yes } = vote.yes;
    return { ok: true, vote: Object.keys(yes).length ? { ...vote, yes } : null, changed: true, started: false, passed: false };
  }
  const problem = houseVoteProblem(settings, draft, seats);
  if (problem) return { ok: false, problem };
  if (!seats.seated.includes(userId)) return { ok: false, problem: HOUSE_VOTE_MEMBERS_ONLY };
  if (action === "yes" && !vote) return { ok: false, problem: "No vote is open. Ask to fill the empty seats first." };
  const next: HouseVote = vote ? { ...vote, yes: { ...vote.yes, [userId]: vote.yes[userId] ?? atIso } } : { askedBy: userId, askedAt: atIso, yes: { [userId]: atIso } };
  return { ok: true, vote: next, changed: !vote?.yes[userId], started: !vote, passed: houseVotePassed(next, seats.seated) };
}

/** What a room member sees of the vote: why none can start, the empty seats, the open vote's count, and the house teams. */
export interface HouseVoteView {
  problem: string | null;
  openSeats: number;
  vote: { askedBy: string | null; askedAt: string; yes: number; of: number; mine: boolean } | null;
  houseTeams: { id: string; name: string }[];
}

/** The vote as `userId` sees it, from the room's settings, its draft, its teams and its seats. Pure. */
export function houseVoteView(settings: any, draft: { scheduledAt?: Date | string | null; status?: string | null; poolFilter?: unknown } | null | undefined, teams: { id: string; name: string; userId: string | null }[], seats: RoomSeats, userId: string): HouseVoteView {
  const vote = houseVoteOf(settings);
  const house = new Set(houseTeamsOf(settings, [draft]));
  return {
    problem: houseVoteProblem(settings, draft, seats),
    openSeats: seats.open,
    vote: vote ? { askedBy: teams.find((t) => t.userId === vote.askedBy)?.name ?? null, askedAt: vote.askedAt, ...houseVoteTally(vote, seats.seated), mine: !!vote.yes[userId] } : null,
    houseTeams: teams.filter((t) => house.has(t.id)).map((t) => ({ id: t.id, name: t.name })),
  };
}

/** A room's empty seats as the vote names them, in its chat line and on its card: "the empty seat", "the 9 empty seats". Pure. */
export const houseVoteSeatsText = (n: number): string => (n === 1 ? "the empty seat" : `the ${n} empty seats`);

/** The league chat line when a member asks to fill the empty seats with house teams. Pure. */
export const houseVoteStartedLine = (team: string, open: number, seated: number): string =>
  `${team} asked to fill ${houseVoteSeatsText(open)} with house teams that the computer drafts. It passes once ${seated === 2 ? "both" : `all ${seated}`} members say yes, and a join or leave ends the vote.`;

/** The league chat line when a join or leave ends an open vote. Pure. */
export const houseVoteEndedLine = (change: "joined" | "left"): string =>
  `${change === "joined" ? "A new member joined" : "A member left"}, so the vote on house teams is off. Any member can ask again.`;

/** The league chat line when the last yes fills the room: its house teams by name, then its draft's start and clock. Pure. */
export function houseTeamsLine(names: string[], startIso: string, clock: RoomClock): string {
  const seats = names.length === 1 ? `The empty seat is now a house team, ${names[0]},` : `The empty seats are now house teams, ${names[0]} to ${names[names.length - 1]},`;
  return `Every member said yes. ${seats} and the draft is set for ${fmtDraftStartEt(startIso)}: ${roomPaceText(clock)}. The draft order is drawn. The computer drafts for the house teams, and they can't win the room.`;
}
