/**
 * Per-member notification preferences for a league (item 1). Stored on the
 * league settings JSON (`notifyPrefs[userId]`), so no migration. Every notice has
 * a switch, on by default where it always came.
 *
 * Email: league emails are off by default. The one that
 * stays on is the draft reminder an hour before a scheduled draft
 * (`draftReminder`). A full-season league also emails trades, the draft and
 * keepers by default. `email` holds one switch per group. No
 * notice is beyond a switch: the old Always On ones start on and can be turned off.
 */
import { eq, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import type { HostedDb } from "../core/db";
import { DEFAULT_PUSH, DEFAULT_EMAIL, DEFAULT_PREFS, DRAFT_SCHEDULED_EMAIL_BY_DEFAULT, NOTIFY_TOP_KEYS, defaultPrefsFor, resolvedPrefs, type PushPrefs, type EmailPrefs, type NotifyPrefs } from "../../../shared/hosted/notifyDefaults";
import { isTestLeague } from "../../../shared/hosted/testDraft";
import type { AppAlertKey, AppPreferences } from "../../../shared/account/appPreferences";
import { demoBuildQuiet, isDemoBotId, isDemoLeague } from "../demoLeagues";

export { DEFAULT_PUSH, DEFAULT_EMAIL, DEFAULT_PREFS };
export type { PushPrefs, EmailPrefs, NotifyPrefs };

/**No notice is Always On. The ones that
 * were (payment receipts, ownership changes, the season's result, a commissioner's league problems) ride four switches
 * of their own, in the top list and in Email, each on by default because each always came. League Emails Off and the
 * email_unsubscribes list still stop their email, as before. Account mail that is not a league notice (sign-in links,
 * Stripe's own receipts) never passes through these switches.
 */
/** Dues paid or recorded, and prizes. A prize won emails under League News, as it always has (EMAIL_GROUP). */
export const PAYMENTS: ReadonlySet<string> = new Set(["dues_paid", "dues_payment", "prize_paid", "prize_won"]);
/** The league's make-up: made, renewed, handed over, a co-commissioner named, Pro granted, a seat opened, a room closed. */
export const LEAGUE_CHANGES: ReadonlySet<string> = new Set(["league_created", "league_renewed", "commissioner_transferred", "co_commissioner_named", "league_pro_granted", "seat_opened", "room_closed"]);
/** The season's result: the champion, the season closed, and your own team cut in a guillotine league. */
export const SEASON_RESULTS: ReadonlySet<string> = new Set(["champion", "season_closed", "guillotine_out"]);
/** A commissioner's problems to fix in their own league: a trade to review, and a job that failed. */
export const LEAGUE_PROBLEMS: ReadonlySet<string> = new Set(["trade_review_needed", "draft_start_failed", "rollover_failed", "keeper_cut_failed", "waiver_run_failed", "week_unscored", "import_failed"]);

/** The commissioner's hand-sent notices: Email the League and a dues reminder (Commissioner Messages, My Team A). */
export const COMMISH_MESSAGES: ReadonlySet<string> = new Set(["commish_message", "dues_reminder"]);

/**
 * A commissioner's nudges about their own league (Commissioner Reminders, My Team A): WP4's draft nudges, KE1's teams
 * with no saved keepers, and the Fantrax Helper's finished note. Each is bounded by its sender.
 */
export const COMMISH_NOTES: ReadonlySet<string> = new Set(["draft_unscheduled", "seats_open_before_draft", "draft_paused_long", "keepers_unsaved", "helper_finished"]);

/**
 * Transactional types League Emails Off still lets through (NOTIF-15): the commissioner who pressed Send on Email the
 * League meant it to email, so the switch that silences every other league email does not swallow it.
 */
const EMAIL_OFF_EXEMPT = new Set(["commish_message"]);

/** Each old Always On set and the switch (top list and email key alike) it rides. */
const SWITCHED_SETS: [ReadonlySet<string>, "payments" | "leagueChanges" | "seasonResults" | "leagueProblems"][] = [
  [PAYMENTS, "payments"], [LEAGUE_CHANGES, "leagueChanges"], [SEASON_RESULTS, "seasonResults"], [LEAGUE_PROBLEMS, "leagueProblems"],
];

const EMAIL_GROUP: Record<string, keyof EmailPrefs> = {
  on_the_clock: "draft", clock_warning: "draft", slow_clock_email: "draft", draft_paused: "draft", draft_resumed: "draft", draft_complete: "draft",
  draft_started: "draft", // WP4
  draft_seat_swapped: "draft", auction_lot_won: "draft", auction_lot_lost: "draft", draft_scheduled: "draft", keeper_reminder: "draft",
  draft_reopened: "draft", // DRAFT-6
  waiver_won: "claims", waiver_lost: "claims", waiver_invalid: "claims", waiver_skipped: "claims", faab_adjusted: "claims", watch_drop: "claims",
  lock_alert: "lineup", lineup_reminder: "lineup", pick_reminder: "lineup", il_alert: "lineup", promotion_alert: "lineup", legality_issue: "lineup",
  // WP10
  pick_tomorrow: "lineup", pick_locked_swapped: "lineup", entry_due: "lineup", entry_incomplete: "lineup",
  team_unlocked: "lineup", playoff_matchup: "lineup",
  team_locked: "lineup", cant_drop_added: "lineup", // COMM-9, WAIV-16: the commissioner's roster rules, like the sweep's unlock
  team_permissions_changed: "lineup", // Team Permissions: sent the way a team lock is
  settings_changed: "settingsChanges", // League Settings Changes, on by default
  daily_recap: "recap", weekly_recap: "recap",
  day_scored: "recap", // WP10: the day's points read like a recap; off unless the member turns recap emails on
  week_preview: "lineup", // WP10: the week's pairing is lineup news, like playoff_matchup
  fb_round_recap: "recap", fb_last_call: "draft", fb_field_set: "draft", fb_seat_offer: "draft", fb_room_starting: "draft", fb_night_reminder: "draft", // Football Playoff Draft (N1); eliminations are league news
  ...Object.fromEntries(Array.from(COMMISH_MESSAGES, (t) => [t, "commish"])),
  ...Object.fromEntries(Array.from(COMMISH_NOTES, (t) => [t, "commishNotes"])),
  // The old Always On notices; a prize won keeps its League News email.
  ...Object.fromEntries(SWITCHED_SETS.flatMap(([set, key]) => Array.from(set).filter((t) => t !== "prize_won").map((t) => [t, key]))),
};

/** The slow football draft's "You're on the clock" email (SC3): an email-only notice, unlike on_the_clock. */
export const SLOW_CLOCK_EMAIL = "slow_clock_email";

/** Queue the slow-draft clock email? An explicit switch wins; unset, only for a member with no push channel. Pure. */
export function slowClockEmailWanted(prefs: NotifyPrefs, hasPush: boolean): boolean {
  return typeof prefs.slowClockEmail === "boolean" ? prefs.slowClockEmail : !hasPush;
}

/**
 * Per-pick draft emails: an auction lot's result. They stay off by default, so a full-season league's
 * Draft Room default (FULL_SEASON_EMAIL) never reaches them; only a member who turned Draft Room email on gets them
 * (deliveryFor reads them against the all-off defaults). The clock notices never email at all (notifySender NO_EMAIL_TYPES).
 */
export const PER_PICK_EMAIL: ReadonlySet<string> = new Set(["auction_lot_won", "auction_lot_lost"]);

/** Which email switch a type falls under: its listed group, else trades by prefix, else league news. */
export function emailGroupOf(type: string): keyof EmailPrefs {
  return EMAIL_GROUP[type] ?? (type.startsWith("trade_") ? "trades" : "league");
}

/** The six groups before My Team A, for readers that list them (the app inbox's icon group, the app's account switches). */
export type NoticeGroup = "draft" | "trades" | "claims" | "lineup" | "league" | "recap";
const NOTICE_GROUPS: ReadonlySet<string> = new Set<NoticeGroup>(["draft", "trades", "claims", "lineup", "league", "recap"]);
/** A trade notice reads as a trade, as it did; the commissioner's notices and the old Always On ones read as league news. */
export function noticeGroupOf(type: string): NoticeGroup {
  if (type.startsWith("trade_")) return "trades";
  const g = emailGroupOf(type);
  return NOTICE_GROUPS.has(g) ? (g as NoticeGroup) : "league";
}

/**
 * Should this notice go out as an email? The inbox, push and Discord do not ask this. `draftScheduledByDefault`
 *: on, "Draft scheduled" rides the hour-before
 * reminder's switch, which is on unless the member turned it off; off, it waits for the Draft Room email switch.
 */
export function emailWanted(prefs: NotifyPrefs, type: string, draftScheduledByDefault: boolean = DRAFT_SCHEDULED_EMAIL_BY_DEFAULT): boolean {
  if (type === "draft_scheduled" && draftScheduledByDefault && prefs.draftReminder !== false) return true;
  // A Draft Night seat's check-in reminder (NOTIF-10) is that night's draft reminder: the same switch, on by default.
  if (type === "draft_reminder" || type === "fb_night_reminder") return prefs.draftReminder !== false;
  // SC3: queued only when wanted (slowClockEmailWanted at enqueue), so only an explicit off stops it here.
  if (type === SLOW_CLOCK_EMAIL) return prefs.slowClockEmail !== false;
  // The keeper lock's result: a keeper email, so it comes with the Draft Room switch, where the keeper
  // deadline reminder is, and still with League News, the switch it rode before, so no member who chose it loses it.
  if (type === "keepers_locked") return prefs.email?.draft === true || prefs.email?.league === true;
  return prefs.email?.[emailGroupOf(type)] === true;
}

const PUSH_GROUP: Record<string, keyof PushPrefs> = {
  trade_offered: "trades", trade_accepted: "trades", trade_executed: "trades", trade_vetoed: "trades", trade_declined: "trades", trade_countered: "trades",
  trade_withdrawn: "trades", trade_closed: "trades", trade_taken: "trades", trade_edited: "trades", trade_flagged: "trades", trade_expired: "trades", trade_expiring: "trades", trade_review_closing: "trades", trade_vote_open: "trades", trade_comment: "trades", trade_reversed: "trades", trade_in_review: "trades",
  trade_blocked: "trades", // WP6
  trade_approved: "trades", // trade flow respec: an approved trade tells both teams when it goes through
  // trade_review_needed has no push group: League Problems in the top list holds back its push with the rest, and a
  // member who turned Trades push off before Dec 11 2026 keeps getting it, as they did.
  waiver_won: "claims", waiver_lost: "claims", waiver_invalid: "claims", waiver_skipped: "claims", faab_adjusted: "claims",
  il_alert: "il",
  lock_alert: "locks", lineup_reminder: "locks", clock_warning: "locks", on_the_clock: "locks",
  // WP10: the swap at lock, the day's points and the week's pairing ride the pick-and-lock group, on by default (recap push is off by default).
  pick_locked_swapped: "locks", day_scored: "locks", week_preview: "locks",
  draft_seat_swapped: "locks", auction_lot_won: "locks", auction_lot_lost: "locks", playoff_matchup: "locks",
  promotion_alert: "gaps", legality_issue: "gaps", team_unlocked: "gaps",
  team_locked: "gaps", cant_drop_added: "gaps", // COMM-9, WAIV-16
  team_permissions_changed: "gaps", // Team Permissions, as a team lock
  // NOTIF-11: the draft's start, pause, resume, finish and reopen ride with the draft clock; so do the pick and entry
  // reminders, which warn of a lock like lineup_reminder.
  draft_started: "locks", draft_paused: "locks", draft_resumed: "locks", draft_complete: "locks", draft_reopened: "locks",
  pick_reminder: "locks", pick_tomorrow: "locks", entry_due: "locks", entry_incomplete: "locks",
  // NOTIF-11: a home run and the Discord invitation are league messages.
  bomb_alert: "chat", discord_connect: "chat",
  guillotine_cut: "chat", guillotine_out: "chat", seat_opened: "chat", co_commissioner_named: "chat", waiver_run_failed: "chat", // Nov 1 2026
  import_failed: "chat", helper_finished: "chat", // Dec 3 2026
  commish_message: "chat", league_joined: "chat", chat_mention: "chat", picks_open: "chat", draft_reminder: "chat",
  draft_scheduled: "chat", keeper_reminder: "chat", league_created: "chat", commissioner_transferred: "chat",
  draft_start_failed: "chat", draft_unscheduled: "chat", seats_open_before_draft: "chat", draft_paused_long: "chat", // WP4
  dues_reminder: "chat", dues_paid: "chat", dues_payment: "chat", prize_won: "chat", prize_paid: "chat", league_pro_granted: "chat",
  salaries_set: "chat", season_rolled_over: "chat", season_closed: "chat", champion: "chat", league_renewed: "chat",
  rollover_failed: "chat", keepers_locked: "chat", // WP7
  keeper_cut_failed: "chat", // Nov 16 2026
  keepers_unsaved: "chat", // Dec 4 2026 (KE1)
  contract_offseason: "chat", // Nov 16 2026, contract leagues step 2
  week_unscored: "chat", // WP10
  room_closed: "chat", // Best Ball 40 E5
  daily_recap: "recap", weekly_recap: "recap",
  watch_drop: "claims",
  // Football Playoff Draft (spec N1): eliminations have their own group, on by default.
  fb_field_set: "chat", fb_last_call: "chat", fb_eliminated: "elim", fb_round_recap: "recap", fb_seat_offer: "chat", fb_room_starting: "chat", fb_night_reminder: "chat",
};

/**
 * The app's account switches (shared/account/appPreferences.ts) ride the email groups, the one list that already sorts
 * every type into draft, trades, claims and lineup, so a new type lands under its switch with no second list to keep.
 */
const APP_ALERT_OF_EMAIL_GROUP: Partial<Record<keyof EmailPrefs, AppAlertKey>> = { draft: "draft", trades: "trades", claims: "waivers", lineup: "lineup" };

/**
 * Which account switch holds this type back, or null for none (recaps, league news, receipts, eliminations: only the
 * league's own switches decide those). Two types sit apart from their email group: the hour-before draft reminder has
 * its own email switch but is draft news, and an @mention or a commissioner's message is the league's chat.
 */
export function accountAlertOf(type: string): AppAlertKey | null {
  if (type === "chat_mention" || type === "commish_message") return "chat";
  if (type === "draft_reminder") return "draft";
  return APP_ALERT_OF_EMAIL_GROUP[noticeGroupOf(type)] ?? null;
}

/** Should this event reach the member's phones (APNs, FCM) under their account switches? Read beside pushWanted. */
export function phonePushWanted(account: AppPreferences, type: string): boolean {
  const key = accountAlertOf(type);
  return key ? account.alerts[key] !== false : true;
}

/** "22:05" on the league's clock. */
function etClock(nowMs: number): string {
  const t = new Date(nowMs).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" });
  return t.startsWith("24") ? "00" + t.slice(2) : t;
}

/** Quiet hours run from `quietFrom` to `quietTo` in Eastern and may wrap midnight. */
export function inQuietHours(push: PushPrefs, nowMs: number): boolean {
  const { quietFrom: from, quietTo: to } = push;
  if (!from || !to || from === to) return false;
  const now = etClock(nowMs);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** Should this event push to the member right now? Email is not affected by any of this. */
export function pushWanted(prefs: NotifyPrefs, type: string, nowMs = clockNow()): boolean {
  const g = PUSH_GROUP[type];
  if (g && prefs.push[g] === false) return false;
  return !inQuietHours(prefs.push, nowMs);
}

const GROUP: Record<string, keyof NotifyPrefs> = {
  // My Team A: every notice that reached the inbox with no switch gets one, each on by default.
  on_the_clock: "draftClock", clock_warning: "draftClock", draft_seat_swapped: "draftClock", auction_lot_won: "draftClock", auction_lot_lost: "draftClock",
  fb_field_set: "draftClock", fb_last_call: "draftClock", fb_seat_offer: "draftClock", fb_room_starting: "draftClock",
  // The Draft Night check-in is that night's draft reminder; its email already rode the same switch (emailWanted).
  fb_night_reminder: "draftReminder",
  trade_accepted: "trades", trade_blocked: "trades", trade_closed: "trades", trade_comment: "trades", trade_countered: "trades", trade_declined: "trades",
  trade_edited: "trades", trade_executed: "trades", trade_expired: "trades", trade_expiring: "trades", trade_flagged: "trades", trade_in_review: "trades",
  trade_offered: "trades", trade_reversed: "trades", trade_review_closing: "trades", trade_taken: "trades", trade_vetoed: "trades", trade_vote_open: "trades",
  trade_withdrawn: "trades", trade_approved: "trades",
  waiver_won: "claims", waiver_lost: "claims", waiver_invalid: "claims", waiver_skipped: "claims", faab_adjusted: "claims",
  legality_issue: "roster", lineup_reminder: "roster", team_locked: "roster", team_unlocked: "roster", cant_drop_added: "roster", keepers_locked: "roster",
  team_permissions_changed: "roster", // Team Permissions, as a team lock
  settings_changed: "settingsChanges", // League Settings Changes: the email's inbox note
  day_scored: "scores", pick_locked_swapped: "scores", fb_round_recap: "scores",
  chat_mention: "mentions",
  fb_eliminated: "eliminations",
  ...Object.fromEntries(Array.from(COMMISH_MESSAGES, (t) => [t, "commishMessages"])),
  ...Object.fromEntries(Array.from(COMMISH_NOTES, (t) => [t, "commishReminders"])),
  pick_reminder: "pickReminders",
  // WP10: tomorrow's empty slot and the Box Pool entry reminders are pick reminders too; the week's pairings follow league news.
  pick_tomorrow: "pickReminders", entry_due: "pickReminders", entry_incomplete: "pickReminders",
  week_preview: "leagueEmail",
  draft_reminder: "draftReminder",
  bomb_alert: "bombAlerts",
  il_alert: "ilAlerts",
  lock_alert: "lineupAlerts", promotion_alert: "lineupAlerts",
  daily_recap: "dailyRecap",
  weekly_recap: "leagueEmail", watch_drop: "leagueEmail",
  league_joined: "leagueEmail", picks_open: "leagueEmail",
  draft_scheduled: "leagueEmail", keeper_reminder: "leagueEmail", discord_connect: "leagueEmail",
  // A contract league's Decision Window and Roster Deadline notices follow league news, like the keeper reminder.
  contract_offseason: "leagueEmail",
  // NOTIF-11: the draft's lifecycle has its own Draft Room switch, on by default, so muting League News never hides it.
  draft_started: "draft", draft_paused: "draft", draft_resumed: "draft", draft_complete: "draft", draft_reopened: "draft",
  // Another team's guillotine cut is league news.
  guillotine_cut: "leagueEmail",
  // The old Always On notices: every one has a switch now.
  ...Object.fromEntries(SWITCHED_SETS.flatMap(([set, key]) => Array.from(set, (t) => [t, key]))),
  // Sep 26 2026 events. League news follows the league-email switch; receipts, claim results, draft-room and
  // roster-rule notices always email, like waiver results and legality notices before them.
  salaries_set: "leagueEmail", season_rolled_over: "leagueEmail", playoff_matchup: "leagueEmail",
};

/** A member's saved prefs over the league kind's defaults (football pushes the round recap by default). */
export function prefsOf(settings: any, userId: string, kind?: string | null): NotifyPrefs {
  return resolvedPrefs(kind, (settings?.notifyPrefs ?? {})[userId]);
}

/** False when this member turned the notification's group off. A type with no group (none today) sends. */
export function wantsNotification(type: string, prefs: NotifyPrefs): boolean {
  const g = GROUP[type];
  return g ? prefs[g] !== false : true;
}

/** The switches a save may carry, read off a request body: each top-list boolean, slowClockEmail, and the push and email objects. */
export function prefsPatchOf(b: any): Partial<NotifyPrefs> {
  const body = b && typeof b === "object" ? b : {};
  const out: any = {};
  for (const k of [...NOTIFY_TOP_KEYS, "slowClockEmail"] as const) if (typeof body[k] === "boolean") out[k] = body[k];
  if (body.push && typeof body.push === "object") out.push = body.push;
  if (body.email && typeof body.email === "object") out.email = body.email;
  return out;
}

export async function setPrefs(db: HostedDb, league: { id: string; settings: any; kind?: string | null }, userId: string, patch: Partial<NotifyPrefs>) {
  const cur = prefsOf(league.settings, userId, league.kind);
  const top = Object.fromEntries(NOTIFY_TOP_KEYS.map((k) => [k, typeof patch[k] === "boolean" ? patch[k] : cur[k]])) as Pick<NotifyPrefs, (typeof NOTIFY_TOP_KEYS)[number]>;
  const next: NotifyPrefs = {
    ...top,
    ...(typeof (patch.slowClockEmail ?? cur.slowClockEmail) === "boolean" ? { slowClockEmail: patch.slowClockEmail ?? cur.slowClockEmail } : {}),
    push: cleanPush({ ...cur.push, ...(patch.push ?? {}) }),
    email: cleanEmail({ ...cur.email, ...(patch.email ?? {}) }),
  };
  // One key merged in SQL, not the whole settings blob written back (WS2, Sep 27 2026): the site pool lets
  // thousands of members save prefs, and a read-modify-write of settings would drop a neighbor's save or an admin edit.
  await (db as any).update(hostedLeagues).set({
    settings: sql`jsonb_set(coalesce(${hostedLeagues.settings}, '{}'::jsonb), '{notifyPrefs}', coalesce(${hostedLeagues.settings}->'notifyPrefs', '{}'::jsonb) || jsonb_build_object(${userId}::text, ${JSON.stringify(next)}::jsonb))`,
    updatedAt: new Date(clockNow()),
  }).where(eq(hostedLeagues.id, league.id));
  return next;
}

/** A league's settings and kind by league id, read once per outbox drain. */
export type LeagueSettingsCache = Map<string, Promise<{ settings: any; kind: string | null }>>;

/**
 * Outbox hook: does this pending notification go out at all (`deliver`), and
 * as an email (`email`)? A muted row goes nowhere; a row with email off still
 * reaches the inbox, push and Discord.
 *
 * A row with no league (a Draft Night reminder, NOTIF-10) reads nothing: it follows the account defaults, the same
 * rules a member who saved nothing gets in a league. Every other row reads the league's settings: a transactional type
 * for the commissioner's League Emails Off switch, the rest for the member's saved prefs too. Pass `cache` so a drain
 * reads each league's settings once, not once per row.
 */
export async function deliveryFor(db: HostedDb, n: { type: string; userId: string; leagueId: string | null; scheduledAt?: Date | string | null }, cache?: LeagueSettingsCache): Promise<{ deliver: boolean; email: boolean; testLeague?: true; demo?: true; demoQuiet?: true }> {
  // A demo league's bot managers (server/hosted/demo) get nothing on any channel: no inbox, push, email or Discord.
  if (isDemoBotId(n.userId)) return { deliver: false, email: false };
  if (!n.leagueId) {
    const prefs = prefsOf(null, n.userId);
    const deliver = wantsNotification(n.type, prefs);
    return { deliver, email: deliver && emailWanted(prefs, n.type) };
  }
  const leagueId = n.leagueId;
  let row = cache?.get(leagueId);
  if (!row) {
    row = (db as any).select({ settings: hostedLeagues.settings, kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId))
      .then((rows: any[]) => ({ settings: rows[0]?.settings ?? null, kind: rows[0]?.kind ?? null }));
    cache?.set(leagueId, row!);
  }
  const { settings: s, kind } = await row!;
  // Admin test leagues: nothing a test draft queues goes out on any channel, transactional or not.
  if (isTestLeague(s)) return { deliver: false, email: false, testLeague: true };
  // A demo league's Mid-Season build (server/hosted/demo): the history it plays sends nothing, on any channel.
  if (demoBuildQuiet(s, n.scheduledAt)) return { deliver: false, email: false, demoQuiet: true };
  // A demo league's tester gets every real notice (that is the point); the sender marks its titles "Demo · ".
  const demo = isDemoLeague({ settings: s }) ? { demo: true as const } : {};
  // League Emails Off: the commissioner's switch stops every league email, transactional ones too.
  // The inbox, push and Discord still go.
  // A commissioner's Email the League still emails under League Emails Off (NOTIF-15), now unless the member turned it off.
  const leagueEmailOff = leagueEmailsOff(s) && !EMAIL_OFF_EXEMPT.has(n.type);
  // The league kind's defaults (a full-season league emails trades, the draft and keepers); a per-pick email reads the
  // all-off defaults, so only a member's own switch sends it (PER_PICK_EMAIL).
  const prefs = prefsOf(s, n.userId, PER_PICK_EMAIL.has(n.type) ? null : kind);
  const deliver = wantsNotification(n.type, prefs);
  return { deliver, email: deliver && !leagueEmailOff && emailWanted(prefs, n.type), ...demo };
}

/**
 * Does "Draft scheduled" email a member who has saved nothing? Asked of the send rule itself, so a sentence that says
 * whether the email comes (the join page's steps) can never disagree with what is sent.
 */
export const draftScheduledEmailsByDefault = (kind?: string | null): boolean => emailWanted(defaultPrefsFor(kind), "draft_scheduled");

/** The commissioner turned every league email off (settings.membership.emailOff). */
export function leagueEmailsOff(settings: any): boolean {
  return settings?.membership?.emailOff === true;
}

/** Outbox hook: should this pending notification go out on any channel? */
export async function shouldDeliver(db: HostedDb, n: { type: string; userId: string; leagueId: string | null }): Promise<boolean> {
  if (!n.leagueId || !GROUP[n.type]) return true;
  return (await deliveryFor(db, n)).deliver;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Booleans stay booleans and quiet hours are HH:MM or empty; anything else falls back to the default. */
function cleanPush(p: Partial<PushPrefs>): PushPrefs {
  const out: PushPrefs = { ...DEFAULT_PUSH };
  for (const k of ["trades", "claims", "il", "locks", "gaps", "chat", "recap", "elim"] as const) if (typeof p[k] === "boolean") out[k] = p[k] as boolean;
  for (const k of ["quietFrom", "quietTo"] as const) out[k] = typeof p[k] === "string" && (p[k] === "" || HHMM.test(p[k] as string)) ? (p[k] as string) : "";
  return out;
}

/** Booleans stay booleans; anything else falls back to the default (off). */
function cleanEmail(p: Partial<EmailPrefs>): EmailPrefs {
  const out: EmailPrefs = { ...DEFAULT_EMAIL };
  for (const k of Object.keys(DEFAULT_EMAIL) as (keyof EmailPrefs)[]) if (typeof p[k] === "boolean") out[k] = p[k] as boolean;
  return out;
}
