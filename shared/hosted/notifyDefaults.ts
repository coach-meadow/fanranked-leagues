/**
 * Notification preference shapes and defaults, shared by the server
 * (server/hosted/fun/notifyPrefs.ts) and the settings UI so both read the
 * same defaults for a member who has saved nothing.
 *
 * Email: every league email is off by default except the
 * draft reminder an hour before a scheduled draft (`draftReminder`). A full-season
 * league also emails trades, the draft and keepers by default.
 */

import { isFootballKind, isPickKind, isSeasonKind } from "./funRules";

/**
 * Push preferences (hardening plan 4.2): one switch per event group and quiet hours on the league's clock. `elim` is
 * the Football Playoff Draft's elimination alerts (football playoff spec N1), on by default.
 */
export type PushPrefs = { trades: boolean; claims: boolean; il: boolean; locks: boolean; gaps: boolean; chat: boolean; recap: boolean; elim: boolean; quietFrom: string; quietTo: string };
export const DEFAULT_PUSH: PushPrefs = { trades: true, claims: true, il: true, locks: true, gaps: true, chat: true, recap: false, elim: true, quietFrom: "", quietTo: "" };

/**
 * Email switches per group. The league groups are off by default; the draft reminder has its own switch on NotifyPrefs.
 * `commish` (the commissioner's messages and dues reminders) and `commishNotes` (a commissioner's reminders about their
 * own league) start on (My Team A, Dec 11 2026): both emailed with no switch before, so on keeps today's mail.
 */
export type EmailPrefs = {
  draft: boolean; trades: boolean; claims: boolean; lineup: boolean; league: boolean; recap: boolean; commish: boolean; commishNotes: boolean;
  /**The notices that had no switch (once
   * the Always On list) get four, each on by default because each always emailed: payments and prizes, league changes
   * (ownership, seats, a room closed), season results, and a commissioner's league problems.
   */
  payments: boolean; leagueChanges: boolean; seasonResults: boolean; leagueProblems: boolean;
  /** The commissioner changed the league's settings (League Settings Changes), on by default. */
  settingsChanges: boolean;
};
export const DEFAULT_EMAIL: EmailPrefs = {
  draft: false, trades: false, claims: false, lineup: false, league: false, recap: false, commish: true, commishNotes: true,
  payments: true, leagueChanges: true, seasonResults: true, leagueProblems: true, settingsChanges: true,
};

/**
 * A full-season league's email defaults: Trades, Draft and
 * Keepers emails are on for a member who has saved nothing. The keeper deadline reminder rides the Draft Room switch, and
 * the keeper lock emails under it too (notifyPrefs.ts emailWanted). Waivers, lineup alerts, league news and recaps stay
 * off, and so do per-pick emails (notifyPrefs.ts PER_PICK_EMAIL). A member's saved switch always wins: these fill in
 * only what the member never saved (prefsOf).
 */
export const FULL_SEASON_EMAIL: EmailPrefs = { ...DEFAULT_EMAIL, draft: true, trades: true };

/** A full-season league (kind "dynasty", any league type). An unknown or missing kind is not one, so no read guesses. */
const fullSeasonKind = (kind: string | null | undefined): boolean => !!kind && isSeasonKind(kind);

/**
 * Whether "Draft scheduled" emails a member who has saved nothing. Off today: the notice reaches the inbox
 * and push, and emails only a member who turned the Draft Room email switch on. The send rule (notifyPrefs.ts emailWanted, where on means it rides
 * the hour-before reminder's switch) and every sentence that says whether the email comes (the join page and invite
 * email's steps, the switch hints below) read it, and none of them can promise an email that is not sent.
 */
export const DRAFT_SCHEDULED_EMAIL_BY_DEFAULT: boolean = false;

/**
 * `slowClockEmail` (football playoff spec SC3): the "You're on the clock" email in a slow football draft. Unset means
 * the default: on for a member with no push subscription, off for one who gets pushes.
 *
 * `draft` (NOTIF-11, Nov 1 2026): the Draft Room switch for the draft starting, pausing, resuming, finishing and
 * reopening, on by default and apart from League News, so silencing league news never hides "the draft started".
 */
export type NotifyPrefs = {
  pickReminders: boolean; bombAlerts: boolean; leagueEmail: boolean; ilAlerts: boolean; lineupAlerts: boolean; dailyRecap: boolean; draftReminder: boolean; draft: boolean;
  /**
   * My Team A: a switch for every kind of notice that reached the inbox with none. Each starts on, the way those notices
   * always came, so nobody's notices change until they flip one (notifyPrefs.ts GROUP lists what each covers).
   */
  draftClock: boolean; trades: boolean; claims: boolean; roster: boolean; scores: boolean; mentions: boolean;
  commishMessages: boolean; commishReminders: boolean; eliminations: boolean;
  /** The old Always On notices, on by default (notifyPrefs.ts PAYMENTS, LEAGUE_CHANGES, SEASON_RESULTS, LEAGUE_PROBLEMS). */
  payments: boolean; leagueChanges: boolean; seasonResults: boolean; leagueProblems: boolean;
  /** League Settings Changes, the inbox copy of the email (notifyPrefs.ts GROUP), on by default. */
  settingsChanges: boolean;
  slowClockEmail?: boolean; push: PushPrefs; email: EmailPrefs;
};
export const DEFAULT_PREFS: NotifyPrefs = {
  pickReminders: true, bombAlerts: true, leagueEmail: true, ilAlerts: true, lineupAlerts: true, dailyRecap: false, draftReminder: true, draft: true,
  draftClock: true, trades: true, claims: true, roster: true, scores: true, mentions: true, commishMessages: true, commishReminders: true, eliminations: true,
  payments: true, leagueChanges: true, seasonResults: true, leagueProblems: true, settingsChanges: true,
  push: DEFAULT_PUSH, email: DEFAULT_EMAIL,
};

/** The top list's on/off switches (every NotifyPrefs boolean but slowClockEmail, which no list shows): what a save takes. */
export const NOTIFY_TOP_KEYS = [
  "pickReminders", "bombAlerts", "leagueEmail", "ilAlerts", "lineupAlerts", "dailyRecap", "draftReminder", "draft",
  "draftClock", "trades", "claims", "roster", "scores", "mentions", "commishMessages", "commishReminders", "eliminations",
  "payments", "leagueChanges", "seasonResults", "leagueProblems", "settingsChanges",
] as const;

/**
 * A league kind's defaults: football playoff leagues push the round recap by default (spec 10.6); baseball's stays off.
 * A full-season league emails trades, the draft and keepers by default (FULL_SEASON_EMAIL).
 */
export function defaultPrefsFor(kind: string | null | undefined): NotifyPrefs {
  if (isFootballKind(kind)) return { ...DEFAULT_PREFS, push: { ...DEFAULT_PUSH, recap: true } };
  return fullSeasonKind(kind) ? { ...DEFAULT_PREFS, email: FULL_SEASON_EMAIL } : DEFAULT_PREFS;
}

// ── The switches a league's notification settings show (Team Settings, Push Settings, the iPhone app's Alerts) ──────

/** One switch: its key in NotifyPrefs (or under `push` or `email`), a Title Case label and a sentence-case hint. */
export interface NotifyRow { key: string; label: string; hint: string }

/**
 * Who reads the rows: a commissioner (or co-commissioner) also sees the switches for the notes about their own league.
 * `email: false`: a site that sends no email, which shows no email switches and promises none.
 */
export interface NotifyRowsFor { commissioner?: boolean; email?: boolean }

/** A kind whose teams trade and claim players: not a pick league, not Long Ball (rosters set at the draft, L-P10). */
const movesKind = (kind: string | null | undefined): boolean => !isPickKind(kind) && kind !== "long_ball";

/**
 * The Notifications list for a league kind: what reaches the inbox and push at all (wantsNotification). A pick league
 * has no draft room, One and Done has pick reminders, Long Ball has bomb alerts and no lineups. My Team A
 * adds a switch for every notice that had none: the draft clock, trades, claims, roster notices, scores, chat mentions,
 * the commissioner's messages, and for the commissioner their own league's reminders. The old Always On notices too, as Payments and Prizes, League Changes,
 * Season Results and, for the commissioner, League Problems.
 */
export function alertRowsFor(kind: string | null | undefined, draftScheduledEmail: boolean = DRAFT_SCHEDULED_EMAIL_BY_DEFAULT, opts: NotifyRowsFor = {}): NotifyRow[] {
  const football = isFootballKind(kind);
  const season = isSeasonKind(kind);
  return [
    { key: "draftReminder", label: "Draft Starts in 1 Hour", hint: `${opts.email === false ? "A push" : "An email, push"} and inbox note one hour before a scheduled draft, with a link to the draft room${draftScheduledEmail ? "; and an email when the draft is scheduled" : ""}` },
    ...(isPickKind(kind) ? [] : [
      { key: "draft", label: "Draft Room", hint: "When the draft starts, pauses, resumes, finishes or reopens" },
      { key: "draftClock", label: "Draft Clock", hint: football ? "Draft night: the field set, last call, an open seat, the room starting, and your turn on the clock" : "When you are on the clock, the clock warning, a draft seat swap and your auction results" },
    ]),
    ...(movesKind(kind) ? [
      { key: "trades", label: "Trades", hint: "Offers, counters, votes, reviews and executed deals" },
      { key: "claims", label: "Waivers and Claims", hint: "Won, lost and skipped claims, and FAAB changes" },
    ] : []),
    ...(kind === "one_and_done" ? [{ key: "pickReminders", label: "Pick Reminders", hint: "Two hours before first pitch when a slot is empty" }] : []),
    ...(kind === "long_ball" ? [{ key: "bombAlerts", label: "Bomb Alerts", hint: "When one of your hitters goes deep" }] : []),
    { key: "ilAlerts", label: "Injured List Alerts", hint: "When one of your active players lands on the IL" },
    // Long Ball has no lineups (L-P10): rosters are set at the draft and every hitter scores.
    ...(kind === "long_ball" ? [] : [{ key: "lineupAlerts", label: "Lineup Check Before Lock", hint: "Two hours before first pitch when a starter is hurt, idle, or a spot is open; and when a parked prospect gets the call" }]),
    ...(isPickKind(kind) ? [] : [{ key: "roster", label: "Roster Notices", hint: `A roster that breaks a league rule, a weekly lineup not set, your team locked or unlocked, a can't-drop player${season ? ", your keepers locked in" : ""}` }]),
    ...(isPickKind(kind) ? [{ key: "scores", label: "Daily Results", hint: "Your points for the day, and a pick swapped to its backup at lock" }] : []),
    ...(football ? [{ key: "scores", label: "Round Recap", hint: "After each round: how your team did and where you sit" }] : []),
    { key: "dailyRecap", label: "Daily Recap", hint: "Each morning: what your team did yesterday and where you sit" },
    { key: "leagueEmail", label: "League News", hint: season ? "New members, draft scheduled, keeper deadline" : "New members, picks opening, draft scheduled, keeper deadline" },
    { key: "mentions", label: "Chat Mentions", hint: "When someone @mentions you in league chat" },
    { key: "commishMessages", label: "Commissioner Messages", hint: "Messages and dues reminders the commissioner sends the league" },
    SETTINGS_CHANGES_ROW,
    ...(opts.commissioner ? [{ key: "commishReminders", label: "Commissioner Reminders", hint: "Your league's to-dos: no draft on the calendar, open seats before the draft, a long pause, unsaved keepers, a finished import" }] : []),
    ...(football ? [{ key: "eliminations", label: "Eliminations", hint: "When an NFL team on your roster is knocked out" }] : []),
    ...alwaysOnRows(opts),
  ];
}

/**
 * League Settings Changes: one email when the commissioner changes the league's settings, sent once the
 * changes stop for a while (settingsChangeNotice.ts). The same key in the top list (its inbox note) and in Email, both on.
 */
const SETTINGS_CHANGES_ROW: NotifyRow = { key: "settingsChanges", label: "League Settings Changes", hint: "When the commissioner changes the league's settings: what changed, from what to what" };

/**
 * The four switches for the notices that once had none, the same rows in the top list and in Email.
 * League Problems reaches only commissioners, so only they see it.
 */
function alwaysOnRows(opts: NotifyRowsFor): NotifyRow[] {
  return [
    { key: "payments", label: "Payments and Prizes", hint: "Dues paid or recorded, and prizes won or paid out" },
    { key: "leagueChanges", label: "League Changes", hint: "A league made or renewed, a new commissioner or co-commissioner, Pro for your seat, a seat opened, a room closed" },
    { key: "seasonResults", label: "Season Results", hint: "The champion, the season's close, and your team cut in a guillotine league" },
    ...(opts.commissioner ? [{ key: "leagueProblems", label: "League Problems", hint: "A trade waiting on your review, and a failed draft start, rollover, keeper cut, waiver run, scoring week or import" }] : []),
  ];
}

/**
 * The email switches for a league kind, one per group (emailGroupOf). Off until the member turns one on, except a
 * full-season league's Draft Room and Trades (FULL_SEASON_EMAIL). Each hint
 * names only what that switch emails in this kind of league: the draft clock notices never email (notifySender.ts
 * NO_EMAIL_TYPES), a pick league has no draft, and picks opening, bombs and eliminations belong to their own kinds.
 */
export function emailRowsFor(kind: string | null | undefined, opts: NotifyRowsFor = {}): NotifyRow[] {
  if (opts.email === false) return [];
  const season = isSeasonKind(kind);
  const picks = !season && kind !== "long_ball" && !isFootballKind(kind);
  const leagueNews = ["New members", ...(picks ? ["picks opening"] : []), ...(season ? ["keepers locked", "season rollover"] : []), "chat mentions", ...(kind === "long_ball" ? ["bombs"] : []), ...(isFootballKind(kind) ? ["eliminations"] : [])];
  return [
    ...(isPickKind(kind) ? [] : [{ key: "draft", label: "Draft Room", hint: `Draft scheduled, started, paused and finished${season ? ", keeper deadline, keepers locked" : ""}` }]),
    { key: "trades", label: "Trades", hint: "Offers, counters, reviews and executed deals" },
    { key: "claims", label: "Waivers and Claims", hint: "Won, lost and skipped claims, FAAB changes, watched players dropped" },
    { key: "lineup", label: "Lineup and Roster Alerts", hint: "Lineup locks, pick reminders, the IL, call-ups, roster fixes" },
    { key: "league", label: "League News", hint: leagueNews.join(", ") },
    { key: "recap", label: "Recaps", hint: "The daily and weekly recaps" },
    { key: "commish", label: "Commissioner Messages", hint: "Messages and dues reminders the commissioner sends the league" },
    SETTINGS_CHANGES_ROW,
    ...(opts.commissioner ? [{ key: "commishNotes", label: "Commissioner Reminders", hint: "No draft on the calendar, open seats before the draft, a long pause, unsaved keepers, a finished import" }] : []),
    // A prize won emails under League News, as it always has; only the payout email rides Payments and Prizes.
    ...alwaysOnRows(opts).map((r) => (r.key === "payments" ? { ...r, hint: "Dues paid or recorded, and prizes paid out" } : r)),
  ];
}

/** The push switches, one per event group (pushWanted); a Football Playoff Draft league (isFootballKind) adds eliminations (NOTIF-9). */
export function pushRows(football: boolean): NotifyRow[] {
  return [
    { key: "trades", label: "Trades", hint: "Offers, counters and executed deals" },
    { key: "claims", label: "Waiver Claims", hint: "Won and lost claims" },
    { key: "il", label: "IL on My Players", hint: "When one of your players lands on the IL" },
    { key: "locks", label: "Lock Warnings", hint: "The draft clock, the draft starting, pausing or finishing, pick reminders and the lineup lock" },
    { key: "gaps", label: "Lineup Gaps", hint: "An open spot, an ineligible player or a team lock" },
    { key: "chat", label: "League Messages", hint: "Commissioner messages, new members, league news, payments, season results and league changes" },
    { key: "recap", label: "Daily Recap", hint: "Each morning's recap" },
    ...(football ? [{ key: "elim", label: "Eliminations", hint: "When an NFL team on your roster is knocked out" }] : []),
  ];
}

/** The line under each group of switches. `email` is the line for a league whose emails all start off (emailNoteFor). */
export const NOTIFY_NOTES = {
  alerts: "This list decides if you get a notice at all. Turn one off and it skips your inbox and push.",
  email: "League emails are off unless you turn them on here. The draft reminder above has its own switch.",
  push: "During quiet hours push stays silent. Email is not affected.",
} as const;

/** The line under the email switches for a league kind: a full-season league starts with Draft Room and Trades on (FULL_SEASON_EMAIL). */
export function emailNoteFor(kind: string | null | undefined): string {
  return fullSeasonKind(kind)
    ? "Draft Room and Trades emails start on, and the rest start off. Change any of them here. The draft reminder above has its own switch."
    : NOTIFY_NOTES.email;
}

/**
 * My Team A's (i) taps over each list. `alerts` is the top list's note everywhere; the email
 * and push taps are A's own, beside the longer notes the phone page and the app print under their lists.
 */
export const NOTIFY_TIPS = {
  alerts: NOTIFY_NOTES.alerts,
  email: "Email has its own switches. Draft Starts in 1 Hour emails from its switch in the first list.",
  push: "These cover push to your browsers. Push on This Device turns push on for this browser only.",
  all: "Turns every switch below on, or every one off. Push on This Device and Quiet Hours stay as they are.",
} as const;

// ── All Notifications (My Team A): one switch over every list's switches ────────────────────────────────────────────

/** One switch a league's lists show: which list, and its key there. */
export interface NotifySwitch { list: "alerts" | "email" | "push"; key: string }

/** Every switch the three lists show for this kind and reader, top list first; Push on This Device and quiet hours are not switches here. */
export function notifySwitchesFor(kind: string | null | undefined, opts: NotifyRowsFor = {}): NotifySwitch[] {
  return [
    ...alertRowsFor(kind, DRAFT_SCHEDULED_EMAIL_BY_DEFAULT, opts).map((r) => ({ list: "alerts" as const, key: r.key })),
    ...emailRowsFor(kind, opts).map((r) => ({ list: "email" as const, key: r.key })),
    ...pushRows(isFootballKind(kind)).map((r) => ({ list: "push" as const, key: r.key })),
  ];
}

/**
 * A member's prefs as the senders read them: the kind's defaults under whatever they saved. The one merge: the server's
 * prefsOf reads saved settings through it, and My Team reads the same prefs the senders do.
 */
export function resolvedPrefs(kind: string | null | undefined, saved: Partial<NotifyPrefs> | null | undefined): NotifyPrefs {
  const base = defaultPrefsFor(kind);
  const s: any = saved ?? {};
  // The draft reminder used to sit under the League Email switch: a member who turned that off keeps it off.
  const draftReminder = typeof s.draftReminder === "boolean" ? s.draftReminder : s.leagueEmail !== false;
  return { ...base, ...s, draftReminder, push: { ...base.push, ...(s.push ?? {}) }, email: { ...base.email, ...(s.email ?? {}) } };
}

/** Is this switch on, the way its sender reads it: the top list and push unless saved false, email only when true. */
export function switchOn(prefs: NotifyPrefs, s: NotifySwitch): boolean {
  if (s.list === "email") return (prefs.email as any)[s.key] === true;
  if (s.list === "push") return (prefs.push as any)[s.key] !== false;
  return (prefs as any)[s.key] !== false;
}

/** One list's count, as its card head says it: "8 of 13 On". */
export interface NotifyCount { on: number; total: number; label: string }
const countOf = (switches: NotifySwitch[], prefs: NotifyPrefs): NotifyCount => {
  const on = switches.filter((s) => switchOn(prefs, s)).length;
  return { on, total: switches.length, label: `${on} of ${switches.length} On` };
};

/**
 * The All Notifications switch: how many of the lists' switches are on, and whether every one is (only then is it on),
 * with each list's own count for its card.
 */
export function allNotificationsState(kind: string | null | undefined, prefs: NotifyPrefs, opts: NotifyRowsFor = {}): NotifyCount & { allOn: boolean; lists: Record<NotifySwitch["list"], NotifyCount> } {
  const all = notifySwitchesFor(kind, opts);
  const total = countOf(all, prefs);
  const list = (l: NotifySwitch["list"]) => countOf(all.filter((s) => s.list === l), prefs);
  return { ...total, allOn: total.on === total.total, lists: { alerts: list("alerts"), email: list("email"), push: list("push") } };
}

/**
 * The one save the All Notifications switch makes: every switch the lists show, on or off together. Flipped while
 * any is off it turns them all on; flipped with all on it turns them all off. Quiet hours stay as they are.
 */
export function allNotificationsPatch(kind: string | null | undefined, turnOn: boolean, opts: NotifyRowsFor = {}): { push: Record<string, boolean>; email: Record<string, boolean> } & Record<string, unknown> {
  const patch: { push: Record<string, boolean>; email: Record<string, boolean> } & Record<string, unknown> = { push: {}, email: {} };
  for (const s of notifySwitchesFor(kind, opts)) {
    if (s.list === "alerts") patch[s.key] = turnOn;
    else patch[s.list][s.key] = turnOn;
  }
  return patch;
}
