import { siteName, siteAddress, onNameChange } from "../../league-site/identity";
/**
 * Notification sender (FR-NTF-1/2/4) — drains the hosted_notifications
 * outbox the draft engine writes. Core loop is transport-agnostic and
 * tested on pglite; the prod transport resolves the user's email and sends
 * via Resend (same FROM/reply-to identity as the campaign system).
 *
 * The engine marks stale clock notifications "superseded" when the pick
 * advances, so this worker only ever sends what is still true.
 */
import { teamSuffix } from "./actingFranchise";
import { copyNoticeForCoManagers, type CoManagerNoticeCache } from "./teamManagers";
import { and, eq, inArray, lte, asc, notInArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { everyMs, workerTick } from "./tick";
import { checkStaleWorkers } from "./workerStatus";
import { NOTICE_WATCH_EVERY_MS, watchNotices } from "./notifyWatch";
import { hostedNotifications } from "../../shared/models/hostedLeagues";
import { SLOW_CLOCK_EMAIL, deliveryFor, type LeagueSettingsCache } from "./fun/notifyPrefs";
import { SETTINGS_CHANGED, settingsChangedCopy } from "../../shared/hosted/settingsChangeNotice";
import { teamPermissionsNotice } from "../../shared/hosted/leagueGuards";
import { draftPresence } from "./draftPresence";
import type { HostedDb } from "./core/db";
import { leagueFromAddress } from "../email/brand";
import { sendEmail, ResendError } from "../email/resend";
import { TEST_LEAGUE_NOTICE_NOTE } from "../../shared/hosted/testDraft";
import { categoryFooterLink } from "../email/unsubscribe";
import { categoryUnsubscribeLabel } from "../../shared/emailCategories";
import { etDate } from "../../shared/hosted/etTime";
import { bidUntouchedLine, claimRefusalLine, priorityDecides, waiverWonWords, waiverLostLead, waiverWonPriceText } from "../../shared/hosted/waivers";
import { tradeNotice } from "../../shared/hosted/tradeNotices";
import { renderTradeEmail } from "../email/tradeEmail";
import { outsideRulesIfAny } from "../../shared/hosted/outsideRules";
import { LONG_BALL_UNIT_WORDS } from "../../shared/hosted/longBallUnit";
import { TREASURY_PARTNER_NAME, cleanPartnerUrl } from "../../shared/hosted/duesCollection";
import { fmtMoney } from "../../shared/hosted/money";
import { isFootballKind, isSeasonKind, kindInfo, leagueNoticePath, noticePath } from "../../shared/hosted/funRules";
import { ADDS_CLOSED_MESSAGE } from "../../shared/hosted/seasonMode";
import { BEST_BALL_MOVES_CLOSED } from "../../shared/hosted/bestBallLeague";
import { openSeatsClaimLine } from "../../shared/hosted/draftMath";
import { keeperReminderCopy } from "@shared/hosted/keeperBoards";
import { keepersUnsavedCopy } from "../../shared/hosted/keeperCost";
import { contractOffseasonNotice } from "../../shared/hosted/contractOffseason";
import { isCarryOverStep, leagueCreatedLead } from "../../shared/hosted/setup";
import { outsideHostsIfAny } from "./outsideHosts";
import { draftHomeTab, draftUnscheduledCopy } from "../../shared/hosted/draftNudges";
import { layout } from "../email/layout";
import { asDemoNotice, DEMO_BUILD_QUIET_NOTE } from "./demoLeagues";
import { ordinal } from "@shared/hosted/ordinal";

/**
 * Kinds that never email. The draft clock notices still
 * reach the inbox, push and Discord DMs, each on the member's own switches; the draft_scheduled and
 * draft_reminder emails still go.
 */
export const NO_EMAIL_TYPES: ReadonlySet<string> = new Set(["on_the_clock", "clock_warning", "fb_room_starting"]);
export const emailsFor = (type: string) => !NO_EMAIL_TYPES.has(type);
/**
 * Email only, never push or Discord: the slow football draft's clock email (SC3) rides beside its on_the_clock row, and
 * League Settings Changes is an email with an inbox note, never a phone buzz for a rules edit.
 */
export const EMAIL_ONLY_TYPES: ReadonlySet<string> = new Set([SLOW_CLOCK_EMAIL, SETTINGS_CHANGED]);

/**
 * The clock notices' fast lane (football playoff spec SC3): drained every 2 seconds on their own, so a busy evening's
 * reminders never queue ahead of a 60-second (or a room's 30-second) pick. Each send gets 3 seconds.
 */
export const CLOCK_FAST_TYPES: readonly string[] = ["on_the_clock", "clock_warning"];
export const FAST_TICK_MS = 2_000;
export const FAST_SEND_TIMEOUT_MS = 3_000;

/** A football manager already in the draft room (stream open or a recent poll) gets the inbox row but no push. Pure. */
export function clockPushSkipped(n: Pick<OutboxNotification, "userId" | "payload">, present: ReadonlySet<string>): boolean {
  return isFootballKind(n.payload?.kind) && present.has(n.userId);
}

/**
 * The fast lane's transport over the outbox's own: no push for a football manager in the room, and a send that takes
 * longer than `timeoutMs` throws (the row is marked failed and logged) instead of holding up the next pick's notice.
 */
export function fastClockTransport(transport: NotifyTransport, presentIn: (draftId: string) => ReadonlySet<string>, timeoutMs = FAST_SEND_TIMEOUT_MS): NotifyTransport {
  return async (n, ctx = {}) => {
    if (n.draftId && clockPushSkipped(n, presentIn(n.draftId))) return;
    await within(transport(n, ctx), timeoutMs, "clock notice send");
  };
}

/** `work`, or a throw once it has taken longer than `timeoutMs`. The work itself is not cancelled; nothing waits on it any more. */
async function within<T>(work: Promise<T>, timeoutMs: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took over ${timeoutMs} ms`)), timeoutMs); });
  try { return await Promise.race([work, timeout]); } finally { clearTimeout(timer); }
}

/** How long the main drain waits on one side channel (phone push, browser push, a Discord DM) for one notice. */
export const SIDE_CHANNEL_TIMEOUT_MS = 10_000;

/**
 * A notice's side channels, one after another, each best effort: a channel that fails or takes longer than
 * `timeoutMs` is logged and left behind, so it never holds up the email or the rows queued after it. The main drain is
 * one loop: without the bound a single push that never answers keeps every later notice waiting, the hour-before
 * draft reminder among them.
 */
export async function sendSideChannels(senders: readonly ((n: OutboxNotification) => Promise<void>)[], n: OutboxNotification, timeoutMs = SIDE_CHANNEL_TIMEOUT_MS): Promise<void> {
  for (const send of senders) {
    await within(send(n), timeoutMs, "side channel").catch((e) => console.warn("[hosted-notify] side channel failed:", e?.message ?? e));
  }
}

/** Minimum starters per slot: the reminder names each slot under the league's floor. */
function minActiveLead(payload: any): string {
  const lines: unknown[] = Array.isArray(payload?.minActive) ? payload.minActive : [];
  if (lines.length === 0) return "";
  return ` As it stands: ${lines.map((l) => String(l).replace(/&/g, "&amp;").replace(/</g, "&lt;")).join(" ")}`;
}

/**
 * The bomb alert's distance sentence. `feet` is the raw distance on the night and `longest` the longest home run;
 * `points` is what the league banked (floor, points per foot and round multiplier applied), in the payload's `unit`
 * (longBallUnit: feet at 1 point per foot, else points; a payload without one says points). A payload without
 * `points` reads as distance only.
 */
function bombAlertDistance(p: any): string {
  const feet = p?.feet, longest = p?.longest, points = p?.points;
  const distance = feet && longest && feet !== longest ? `${feet} feet on the night, longest ${longest}.` : `${longest ?? feet ?? ""} feet`;
  const banked = p?.unit === "ft" ? `${points} ${LONG_BALL_UNIT_WORDS.ft.word}` : `${points} point${points === 1 ? "" : "s"}`;
  if (points != null && points !== feet) return `${distance.endsWith(".") ? distance : `${distance}.`} ${banked} banked to your total.`;
  return distance.endsWith(".") ? distance : `${distance}, banked to your total.`;
}

/** Text into email HTML. Safe to run twice: an entity it already wrote is left as it is. */
const esc = (v: unknown) => String(v ?? "").replace(/&(?!(?:amp|lt|gt|quot|#\d+);)/g, "&amp;").replace(/</g, "&lt;");
/** What esc wrote, back to text, for the subject line and the plain-text copy. */
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&amp;/g, "&");
/**
 * A notice's payload with every top-level text escaped for the email's HTML. Team, league and Discord server names and
 * a flag's reason are typed by members, and the email bodies print them into the HTML lead (a name with "<a href" in it
 * made a link in another manager's email). Nested lists keep their own esc where they are printed.
 */
function payloadForHtml(p: unknown): any {
  if (!p || typeof p !== "object" || Array.isArray(p)) return p;
  return Object.fromEntries(Object.entries(p as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" ? esc(v) : v]));
}
const usd = (v: unknown) => { const n = Math.round(Number(v) * 100) / 100; return `$${Number.isInteger(n) ? n : n.toFixed(2)}`; };
/** "MiLB draft: " on a reserve (MiLB) draft's clock notices, else "". */
const draftLead = (p: any) => (p?.draftType === "reserve" ? "MiLB draft: " : "");
/** WAIV-9: a claim refused because adds are closed (the offseason, a best ball league) gets no "make a new one" line. */
const addsClosed = (reason: unknown) => reason === ADDS_CLOSED_MESSAGE || reason === BEST_BALL_MOVES_CLOSED;
/** A sentence after the one before it, with its space; nothing when there is none. */
const spaced = (line: string | null, wrap: (s: string) => string = (x) => x) => (line ? ` ${wrap(line)}` : "");
const claimVerb = (p: any) => (p?.move === "drop" ? "drop of" : p?.move === "add" ? "add of" : "claim for");

export interface OutboxNotification {
  id: string;
  userId: string;
  leagueId: string | null;
  draftId: string | null;
  type: string;
  payload: any;
}

/**
 * Per-row context for the transport. `skipEmail`: the address is on the
 * email_unsubscribes list, or the member has this kind of league email off
 * (off by default since Sep 27 2026), so side channels still go but no email does.
 * `sideChannelsSent`: an earlier attempt already pushed this row before its
 * email hit a Resend rate limit, so only the email is retried.
 */
export interface TransportContext { skipEmail?: boolean; sideChannelsSent?: boolean }

/**
 * What a send reports back. `emailSkipped: "opted_out"`: sendEmail sent nothing because the address turned League
 * Notifications off (NOTIF-16), so the row says so instead of reading as a delivered email.
 */
export interface TransportResult { emailSkipped?: "opted_out" }

/** Sends one notification; throws to mark it failed. */
export type NotifyTransport = (n: OutboxNotification, ctx?: TransportContext) => Promise<void | TransportResult>;

export interface SendResult { scanned: number; sent: number; failed: number; deferred?: number }

export interface ProcessOptions {
  /** One lookup per batch: the user ids whose email address is unsubscribed. */
  unsubscribedUserIds?: (userIds: string[]) => Promise<Set<string>>;
  /** Pause after each email handed to the transport (Resend allows 2 requests a second). */
  pauseMs?: number;
  /** No RESEND_API_KEY (WP5): every row still goes to the inbox, push and Discord; its email is skipped, never failed. */
  emailDisabled?: boolean;
  /** Put rows stuck in "sending" back to pending this drain. Default true; the worker asks once a minute (STUCK_RESET_EVERY_MS). */
  resetStuck?: boolean;
  /** Only these types (the clock fast lane). */
  types?: readonly string[];
  /** Every type but these (the main drain leaves the clock notices to the fast lane). */
  excludeTypes?: readonly string[];
}

/** Error text on a row put back to pending after a Resend 429; the retry skips side channels already sent. */
export const RATE_LIMITED = "rate limited";
/** Error text on a row waiting for an email retry after a transient send error (WP10 10.3); same retry rule as RATE_LIMITED. */
export const EMAIL_RETRY = "email retry";
/** A transient email error retries this many times (WP10 10.3) before the row is marked failed. */
export const MAX_EMAIL_RETRIES = 3;
/** Backoff before the first, second and third retry. */
export const EMAIL_RETRY_BACKOFF_MS: readonly number[] = [60_000, 5 * 60_000, 15 * 60_000];
/** A row whose email is being retried: its side channels went out on the first attempt. */
const sideChannelsAlreadySent = (error: unknown) => /^(rate limited|email retry)\b/.test(String(error ?? ""));

/**
 * Network and timeout failures, Resend 5xx and 429 are transient (WP10 10.3); a 4xx other than 429, a missing
 * address or any other error is final and fails the row at once.
 */
export function isTransientEmailError(err: unknown): boolean {
  if (err instanceof ResendError) return err.status === 429 || err.status >= 500;
  const e = err as any;
  if (!e || typeof e !== "object") return false;
  if (e.name === "AbortError" || e.name === "TimeoutError") return true;
  const code = String(e.code ?? e.cause?.code ?? "");
  if (/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR)/.test(code)) return true;
  return /fetch failed|network|socket hang up/i.test(String(e.message ?? ""));
}
/** Note on a row that went to the inbox and push but not email, because the member's email switch for it is off. */
export const EMAIL_OFF = "email off";
/** Note on a row whose email sendEmail skipped: the address turned the League Notifications category off. */
export const EMAIL_OPTED_OUT = "email opted out (League Notifications off)";
/** Note on a row whose email was skipped because the server has no RESEND_API_KEY. */
export const EMAIL_SKIPPED_NO_KEY = "email skipped (no RESEND_API_KEY)";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function processPendingNotifications(
  db: HostedDb,
  transport: NotifyTransport,
  nowMs: number,
  batch = 50,
  opts: ProcessOptions = {},
): Promise<SendResult> {
  const due = await db
    .select()
    .from(hostedNotifications)
    .where(and(
      eq(hostedNotifications.status, "pending"),
      lte(hostedNotifications.scheduledAt, new Date(nowMs)),
      opts.types?.length ? inArray(hostedNotifications.type, [...opts.types]) : undefined,
      opts.excludeTypes?.length ? notInArray(hostedNotifications.type, [...opts.excludeTypes]) : undefined,
    ))
    .orderBy(asc(hostedNotifications.scheduledAt))
    .limit(batch);

  const result: SendResult = { scanned: due.length, sent: 0, failed: 0, deferred: 0 };
  const unsubscribed = due.length && opts.unsubscribedUserIds
    ? await opts.unsubscribedUserIds(Array.from(new Set(due.map((n: any) => String(n.userId))))).catch((e) => { console.warn("[hosted-notify] unsubscribe lookup failed:", e?.message ?? e); return new Set<string>(); })
    : new Set<string>();
  // Hardening plan 1.6: rows a dead process left in "sending" go back to pending after ten minutes.
  if (opts.resetStuck !== false) {
    await db.update(hostedNotifications).set({ status: "pending" })
      .where(and(eq(hostedNotifications.status, "sending"), lte(hostedNotifications.scheduledAt, new Date(nowMs - 10 * 60_000)))).catch(() => {});
  }
  const leagueSettings: LeagueSettingsCache = new Map(); // one settings read per league per drain
  const coManagerTeams: CoManagerNoticeCache = new Map(); // one read of a league's teams per drain
  for (const n of due) {
    try {
      // Claim the row first so a second drain running beside this one skips it.
      const claimed = await db.update(hostedNotifications).set({ status: "sending" })
        .where(and(eq(hostedNotifications.id, n.id), eq(hostedNotifications.status, "pending"))).returning({ id: hostedNotifications.id });
      if (claimed.length === 0) continue;
      // Co-managers: a team's alert reaches every manager. Copied once per row, before the owner's own
      // settings decide the owner's copy; the flag keeps a retried or reset row from copying again.
      if (!(n.payload as any)?.coManagersCopied) {
        const copied = await copyNoticeForCoManagers(db, n as any, nowMs, coManagerTeams).catch((e) => { console.warn("[hosted-notify] co-manager copies failed:", e?.message ?? e); return 0; });
        if (copied > 0) {
          n.payload = { ...((n.payload as any) ?? {}), coManagersCopied: true };
          await db.update(hostedNotifications).set({ payload: n.payload }).where(eq(hostedNotifications.id, n.id));
        }
      }
      const route = await deliveryFor(db, n as any, leagueSettings);
      if (!route.deliver) {
        await db.update(hostedNotifications).set({ status: "sent", sentAt: new Date(nowMs), error: route.testLeague ? TEST_LEAGUE_NOTICE_NOTE : route.demoQuiet ? DEMO_BUILD_QUIET_NOTE : "muted by member" }).where(eq(hostedNotifications.id, n.id));
        continue;
      }
      const isUnsubscribed = unsubscribed.has(String(n.userId));
      const wouldEmail = route.email && emailsFor(String(n.type)); // NO_EMAIL_TYPES (#2313) is a floor under the member switches
      const skipEmail = isUnsubscribed || !wouldEmail || Boolean(opts.emailDisabled);
      // A demo league's notice goes out marked as one (renderPush's "Demo · " title).
      const sent = await transport((route.demo ? asDemoNotice(n) : n) as OutboxNotification, { skipEmail, sideChannelsSent: sideChannelsAlreadySent(n.error) });
      const note = isUnsubscribed ? "unsubscribed" : !route.email ? EMAIL_OFF : opts.emailDisabled && wouldEmail ? EMAIL_SKIPPED_NO_KEY
        : sent && sent.emailSkipped === "opted_out" ? EMAIL_OPTED_OUT : null;
      await db
        .update(hostedNotifications)
        .set({ status: "sent", sentAt: new Date(nowMs), error: note })
        .where(and(eq(hostedNotifications.id, n.id), eq(hostedNotifications.status, "sending")));
      result.sent++;
      if (!skipEmail && opts.pauseMs) await pause(opts.pauseMs);
    } catch (err) {
      // WP10 10.3: a transient send error (network, 5xx, 429) retries up to MAX_EMAIL_RETRIES times with backoff. The
      // attempt count and the next attempt time ride on the row's payload (`retry`) and its scheduledAt; no new columns.
      const attempts = Number((n.payload as any)?.retry?.attempts ?? 0) + 1;
      if (isTransientEmailError(err) && attempts <= MAX_EMAIL_RETRIES) {
        const rateLimited = err instanceof ResendError && err.status === 429;
        const detail = err instanceof ResendError ? err.body : String(err instanceof Error ? err.message : err);
        const nextAttemptAt = new Date(nowMs + EMAIL_RETRY_BACKOFF_MS[Math.min(attempts, EMAIL_RETRY_BACKOFF_MS.length) - 1]);
        await db
          .update(hostedNotifications)
          .set({
            status: "pending", scheduledAt: nextAttemptAt,
            payload: { ...(n.payload ?? {}), retry: { attempts, nextAttemptAt: nextAttemptAt.toISOString(), lastError: detail.slice(0, 200) } },
            error: `${rateLimited ? RATE_LIMITED : EMAIL_RETRY} ${attempts}/${MAX_EMAIL_RETRIES}: ${detail}`.slice(0, 500),
          })
          .where(eq(hostedNotifications.id, n.id));
        result.deferred!++;
        // Resend still rate-limited after its own retry: this batch stops too.
        if (rateLimited) break;
        continue;
      }
      await db
        .update(hostedNotifications)
        .set({ status: "failed", error: String(err instanceof Error ? err.message : err).slice(0, 500) })
        .where(eq(hostedNotifications.id, n.id));
      result.failed++;
    }
  }
  return result;
}

/**
 * Closes a league's pending notices without sending them (a demo league's Mid-Season build, at its end): every row
 * still waiting that was due by `throughMs` (real ms) goes to sent with DEMO_BUILD_QUIET_NOTE, out of the inbox.
 * Returns how many.
 */
export async function quietLeagueNotices(db: HostedDb, leagueId: string, throughMs: number): Promise<number> {
  const rows = await db.update(hostedNotifications).set({ status: "sent", sentAt: new Date(throughMs), error: DEMO_BUILD_QUIET_NOTE })
    .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.status, "pending"), lte(hostedNotifications.scheduledAt, new Date(throughMs))))
    .returning({ id: hostedNotifications.id });
  return rows.length;
}

// ── Email rendering ──────────────────────────────────────────────────────────

const ROUND_NAMES: Record<string, string> = { WC: "Wild Card", DS: "Division Series", LCS: "Championship Series", WS: "World Series" };
/** "Wild Card" from a series code or a name; Wild Card when unknown. */
export const roundName = (r: unknown): string => ROUND_NAMES[String(r ?? "")] ?? (r ? String(r) : "Wild Card");
/** "Tuesday, September 29" (or "Tue, Sep 29" short) for a YYYY-MM-DD date. */
export const longDay = (date: string, short = false) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: short ? "short" : "long", month: short ? "short" : "long", day: "numeric" });
/** "2:00 PM ET" for an instant. */
export const etClock = (iso: string) => `${new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })} ET`;

/**
 * Picks-open copy (WS2, Sep 27 2026). A postseason pool opens before the
 * Wild Card round starts: the notice says when the first game is and how the
 * pool works. Once the window has started, the generic line.
 */
export function picksOpenCopy(p: any, nowMs: number): { subject: string; lead: string; text: string; upcoming: boolean } {
  const league = p?.leagueName ?? "your league";
  const opensOn: string | null = typeof p?.opensOn === "string" ? p.opensOn : null;
  const firstPitchAt: string | null = typeof p?.firstPitchAt === "string" ? p.firstPitchAt : null;
  const round = roundName(p?.round);
  const future = opensOn != null && (firstPitchAt ? Date.parse(firstPitchAt) > nowMs : opensOn > etDate(nowMs));
  if (!future) {
    const lead = "Picks are open. Make today's hitter and pitcher picks before first pitch.";
    return { subject: opensOn ? `Picks are open for the ${round} round: ${league}` : `Picks are open in ${league}`, lead, text: lead, upcoming: false };
  }
  const text = `Picks are open. The ${round} round starts ${longDay(opensOn!)}${firstPitchAt ? ` with first pitch at ${etClock(firstPitchAt)}` : ""}.`;
  const lead = `${text} Pick one hitter and one pitcher for each playoff game day; every player can be used once all October. Picks lock at each player's first pitch, and you can set them up to 7 days ahead.`;
  return { subject: `Picks are open for the ${round} round: ${league}`, lead, text, upcoming: true };
}

/** Fun-format and football leagues keep their email switch on the league's Settings tab; dynasty on the draft room settings. */
const isFunNotice = (p: any) => (!!kindInfo(p?.kind) && !isSeasonKind(p?.kind)) || String(p?.url ?? "").startsWith("/leagues/fun/");

const SITE = `${siteAddress()}`;

/** "Mon, Sep 28, 7:00 PM EDT" for an instant, or null. */
const fullWhen = (iso: unknown) => {
  const t = typeof iso === "string" || iso instanceof Date ? new Date(iso as any) : null;
  return t && Number.isFinite(t.getTime())
    ? t.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    : null;
};

/**
 * The draft reminder: one email an hour before a scheduled
 * draft. `minutes` is how far out the draft was when the reminder was queued
 * (the 1-hour path always writes it); a draft scheduled inside the hour says
 * how many minutes are left. A row without `minutes` (queued by the older
 * 24-hour rule) names the start time instead of claiming an hour.
 */
export function draftReminderCopy(p: any): { subject: string; lead: string; text: string } {
  const m = Number(p?.minutes);
  if (!(p?.minutes != null && Number.isFinite(m) && m > 0)) {
    const when = fullWhen(p?.scheduledAt);
    const lead = when ? `The draft starts ${when}. Please get ready to draft.` : "Your draft is coming up. Please get ready to draft.";
    return { subject: when ? `Your Draft Starts ${when}` : "Your Draft Is Coming Up", lead, text: lead };
  }
  const mins = Math.round(m);
  const soon = mins < 50;
  // A 24-hour reminder (the Football Playoff Draft, D5) says hours; under 90 minutes it is the 1-hour reminder.
  const hours = mins >= 90 ? Math.round(mins / 60) : 1;
  const lead = `The draft is in ${soon ? `${mins} minute${mins === 1 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`}. Please get ready to draft.`;
  return { subject: `Your Draft Starts in ${soon ? `${mins} Minute${mins === 1 ? "" : "s"}` : `${hours} Hour${hours === 1 ? "" : "s"}`}`, lead, text: lead };
}

/** Rendering options: `unsubscribeUrl` adds the League Notifications unsubscribe link to the footer (shared/emailCategories.ts). */
export interface RenderEmailOptions { unsubscribeUrl?: string | null }

/** Why a league notice arrives, under every dynasty league email. */
let LEAGUE_EMAIL_WHY = `You're getting this because you manage a team in a league on ${siteName()}. Choose which league emails you get from the league's Settings tab.`; onNameChange(() => { LEAGUE_EMAIL_WHY = `You're getting this because you manage a team in a league on ${siteName()}. Choose which league emails you get from the league's Settings tab.`; });

/**
 * The keeper or release deadline reminder (NOTIF-14; Keeper and Dynasty Values Phase 4, surface 12) in the house frame
 * (email/layout.ts): the date and the count (or the release rule), the manager's three best keeps, the player under
 * water, and the button to My Team. The words are keeperOutlook.keeperReminderCopy's, shared with the inbox and push.
 */
function renderKeeperReminderEmail(n: OutboxNotification, url: string, unsubscribeUrl: string | null): { subject: string; html: string; text: string } {
  const c = keeperReminderCopy(n.payload ?? {});
  const tag = teamSuffix(n.payload);
  const lead = `${tag ? `For ${String(n.payload?.forTeam)}: ` : ""}${c.lead}`;
  const button = "Open My Team";
  const p = (s: string, margin = "0 0 16px") => `<p style="margin:${margin};">${esc(s)}</p>`;
  const unsubLabel = categoryUnsubscribeLabel("league");
  const bodyHtml = [
    p(lead),
    c.best ? `${p(c.best.head, "0 0 6px")}\n  <ul style="margin:0 0 16px;padding-left:22px;">${c.best.items.map((i) => `<li style="margin:0 0 4px;">${esc(i)}</li>`).join("")}</ul>` : null,
    c.underWater ? p(c.underWater) : null,
    p(c.action),
    `<p style="margin:0 0 20px;"><a href="${url.replace(/"/g, "&quot;")}" style="display:inline-block;background:#1e6b3a;color:#ffffff;padding:11px 22px;border-radius:6px;text-decoration:none;font-weight:bold;font-family:Arial,sans-serif;">${button}</a></p>`,
    unsubscribeUrl ? null : `<p style="margin:0;font-size:13px;color:#6b7683;">${LEAGUE_EMAIL_WHY}</p>`,
  ].filter(Boolean).join("\n  ");
  const html = layout({ bodyHtml, preheader: c.body, footer: unsubscribeUrl ? { text: LEAGUE_EMAIL_WHY, unsubscribeUrl, unsubscribeLabel: unsubLabel } : undefined });
  const text = [lead, c.best ? [c.best.head, ...c.best.items.map((i) => `- ${i}`)].join("\n") : null, c.underWater, c.action, `${button}: ${url}`, unsubscribeUrl ? `${unsubLabel}: ${unsubscribeUrl}` : null]
    .filter(Boolean).join("\n\n");
  return { subject: `${c.subject}${tag}`, html, text };
}

export function renderNotificationEmail(raw: OutboxNotification, opts: RenderEmailOptions = {}): { subject: string; html: string; text: string } {
  const draftUrl = `${SITE}${noticePath(raw)}`; // NOTIF-6: one fallback with push
  if (raw.type === "keeper_reminder") return renderKeeperReminderEmail(raw, draftUrl, opts.unsubscribeUrl ?? null);
  if (raw.type === SETTINGS_CHANGED) return renderSettingsChangedEmail(raw, draftUrl, opts.unsubscribeUrl ?? null);
  // Trade flow respec: every trade email in the house frame with the deal table (email/tradeEmail.ts).
  const tradeWords = tradeNotice(raw.type, raw.payload ?? {});
  if (tradeWords) {
    return renderTradeEmail(raw.payload ?? {}, tradeWords, { trade: draftUrl, team: `${SITE}${leagueNoticePath(raw.leagueId ?? "", "team")}` }, { unsubscribeUrl: opts.unsubscribeUrl ?? null, subjectTag: teamSuffix(raw.payload) });
  }
  // Every body below prints payload text into the HTML lead, so the text is escaped once here; the subject line and
  // the plain-text copy turn it back at the end.
  const n = { ...raw, payload: payloadForHtml(raw.payload) };
  const whenStrFrom = (iso: any) => iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : null;
  const whenStr = n.payload?.scheduledAt
    ? new Date(n.payload.scheduledAt).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    : null;
  const deadline = n.payload?.deadline ? new Date(n.payload.deadline) : null;
  const deadlineStr = deadline
    ? deadline.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    : null;

  const bodies: Record<string, { subject: string; lead: string }> = {
    on_the_clock: {
      subject: `${draftLead(n.payload)}You're on the clock (pick ${n.payload?.pickNo ?? ""})`,
      lead: `It's your pick${n.payload?.draftType === "reserve" ? " in the MiLB draft" : ""}.${deadlineStr ? ` Your clock runs out ${deadlineStr}.` : ""}`,
    },
    // SC3: a slow draft's email, sent only to members who want it (by default those with no push).
    slow_clock_email: {
      subject: `You're on the clock (pick ${n.payload?.pickNo ?? ""})`,
      lead: `It's your pick in your ${isFootballKind(n.payload?.kind) ? "playoff draft" : "draft"}.${deadlineStr ? ` Your clock runs out ${deadlineStr}.` : ""} If it runs out, the site picks for you.`,
    },
    clock_warning: {
      subject: `${draftLead(n.payload)}Clock warning: pick ${n.payload?.pickNo ?? ""} expires soon`,
      lead: `Your pick is still open and the clock is most of the way gone.${deadlineStr ? ` Deadline: ${deadlineStr}.` : ""} If it expires, autopick takes over.`,
    },
    draft_paused: { subject: "Your draft is paused", lead: "The commissioner paused the draft. Clocks are stopped." },
    draft_resumed: { subject: "Your draft has resumed", lead: "Clocks are running again." },
    draft_complete: { subject: "Draft complete", lead: "Your draft has finished. Full results are on the board." },
    waiver_won: {
      subject: n.payload?.playerName ? `Waiver claim won: ${n.payload.playerName}` : "Waiver claim won",
      lead: `Your claim went through. ${n.payload?.playerName ? esc(n.payload.playerName) : "The player"} ${waiverWonWords(n.payload?.joinsOn).player}${waiverWonPriceText(n.payload)}.${n.payload?.dropPlayerId ? ` ${n.payload?.dropPlayerName ? esc(n.payload.dropPlayerName) : "Your drop"} ${n.payload?.dropPlayerName ? waiverWonWords(n.payload?.joinsOn).drop : "went through"}${n.payload?.altDropUsed ? ", from your alternate drops because your first drop was no longer on the roster" : ""}.` : ""}`,
    },
    waiver_lost: {
      subject: n.payload?.playerName ? `Waiver claim lost: ${n.payload.playerName}` : "Waiver claim lost",
      lead: `${waiverLostLead(n.payload?.mode, n.payload?.playerName ? esc(n.payload.playerName) : null, n.payload?.winningBid, n.payload?.bid)}${priorityDecides(n.payload?.mode) ? "" : " Your FAAB was not charged."}`,
    },
    waiver_invalid: {
      subject: `Your ${n.payload?.move === "drop" ? "drop" : n.payload?.move === "add" ? "add" : "waiver claim"} did not go through`,
      lead: `Your ${claimVerb(n.payload)} ${n.payload?.playerName ? esc(n.payload.playerName) : "a player"} did not go through.${spaced(claimRefusalLine(n.payload?.reason), esc)}${spaced(bidUntouchedLine(n.payload))}${addsClosed(n.payload?.reason) ? "" : " You can make a new one from the league's Players page."}`,
    },
    waiver_skipped: n.payload?.limit ? {
      subject: n.payload?.move === "add" ? "Add skipped" : "Waiver claim skipped",
      lead: `Your ${claimVerb(n.payload)} ${n.payload?.playerName ? esc(n.payload.playerName) : "a player"} was skipped.${spaced(claimRefusalLine(n.payload?.reason), esc)}${spaced(bidUntouchedLine(n.payload))}`,
    } : {
      subject: "Waiver claim skipped",
      lead: `Your claim for ${n.payload?.playerName ? esc(n.payload.playerName) : "a player"} was skipped because its claim group already got the adds you allowed${n.payload?.reason ? ` (${esc(n.payload.reason)})` : ""}.${spaced(bidUntouchedLine(n.payload))}`,
    },
    faab_adjusted: {
      subject: `FAAB ${Number(n.payload?.amount) > 0 ? "added" : "removed"}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner ${Number(n.payload?.amount) > 0 ? `added ${usd(n.payload?.amount)} to` : `took ${usd(Math.abs(Number(n.payload?.amount)))} from`} your ${n.payload?.season ?? ""} FAAB${n.payload?.reason ? `: ${esc(n.payload.reason)}.` : "."} You have ${usd(n.payload?.remaining)} left.`,
    },
    draft_seat_swapped: {
      subject: "Your draft slot changed",
      lead: `The commissioner swapped your draft seat${n.payload?.withTeam ? ` with ${esc(n.payload.withTeam)}` : ""}. You now pick ${n.payload?.slot ? ordinal(Number(n.payload.slot)) : "from a new slot"} in round 1.`,
    },
    auction_lot_won: {
      subject: `You won ${n.payload?.playerName ?? "the lot"} for ${usd(n.payload?.price)}`,
      lead: `The sealed bids are open. Your bid of ${usd(n.payload?.price)} was the highest, so ${n.payload?.playerName ? esc(n.payload.playerName) : "the player"} is yours at that price.`,
    },
    auction_lot_lost: {
      subject: `${n.payload?.playerName ?? "A player you bid on"} went to ${n.payload?.winnerName ?? "another team"}`,
      lead: `The sealed bids are open. ${n.payload?.winnerName ? esc(n.payload.winnerName) : "Another team"} won ${n.payload?.playerName ? esc(n.payload.playerName) : "the player"} at ${usd(n.payload?.price)}.${n.payload?.myBid ? ` Your bid was ${usd(n.payload.myBid)}.` : ""} Your budget is untouched.`,
    },
    playoff_matchup: {
      subject: n.payload?.opponent ? `Your next game in ${n.payload?.bracketLabel ?? "the playoffs"}: ${n.payload.opponent}` : `A bye in ${n.payload?.bracketLabel ?? "the playoffs"}`,
      lead: n.payload?.opponent
        ? `You play ${esc(n.payload.opponent)} in ${esc(n.payload?.bracketLabel ?? "the playoffs")}${n.payload?.startsOn ? `, ${n.payload.startsOn} to ${n.payload.endsOn}` : ""}. Set your lineup before it starts.`
        : `You have a bye in ${esc(n.payload?.bracketLabel ?? "the playoffs")} this round.`,
    },
    league_pro_granted: {
      subject: `You have ${siteName()} Pro: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner of ${esc(n.payload?.leagueName ?? "your league")} gave you a Pro seat on ${siteName()}. Ads are off and every tool on the site is open through ${esc(n.payload?.until ?? "next year")}, for as long as you hold the seat. There is nothing to set up.`,
    },
    dues_paid: n.payload?.forCommissioner ? {
      subject: `${n.payload?.teamName ?? "A team"} paid dues: ${n.payload?.leagueName ?? "your league"}`,
      lead: `${esc(n.payload?.teamName ?? "A team")} paid ${n.payload?.season ?? "this season's"} dues by card. The Dues box on the League tab shows it.`,
    } : {
      subject: `Dues paid: ${n.payload?.leagueName ?? "your league"}`,
      lead: `Your ${n.payload?.season ?? ""} dues${n.payload?.teamName ? ` for ${esc(n.payload.teamName)}` : ""} are marked paid${n.payload?.method === "stripe" ? " by card" : n.payload?.method === "partner" ? ` on ${TREASURY_PARTNER_NAME}` : ""}. The league's Dues page shows it.`,
    },
    dues_payment: {
      subject: `Dues payment recorded: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner recorded ${usd(n.payload?.paid)} toward your ${n.payload?.season ?? ""} dues. You have paid ${usd(n.payload?.total)} so far and owe ${usd(n.payload?.owed)}.`,
    },
    prize_won: {
      subject: `You won the ${n.payload?.prizeName ?? "league"} prize`,
      lead: `The commissioner named ${esc(n.payload?.teamName ?? "your team")} the winner of ${esc(n.payload?.prizeName ?? "a prize")}${n.payload?.amount ? ` (${usd(n.payload.amount)})` : ""} in ${esc(n.payload?.leagueName ?? "your league")}. The prize board lists it.`,
    },
    prize_paid: {
      subject: `Prize paid: ${n.payload?.prizeName ?? "your prize"}`,
      lead: `The commissioner marked your ${esc(n.payload?.prizeName ?? "prize")} prize${n.payload?.amount ? ` (${usd(n.payload.amount)})` : ""} as paid.`,
    },
    salaries_set: {
      subject: `Salaries set: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner set salaries across the league. Your ${n.payload?.count ?? ""} player${Number(n.payload?.count) === 1 ? "" : "s"} now total ${esc(n.payload?.unit ?? "$")}${n.payload?.total ?? ""}. The cap sheet has each one.`,
    },
    season_rolled_over: {
      subject: `${n.payload?.leagueName ?? "Your league"} rolled over to ${n.payload?.nextSeason ?? "next season"}`,
      lead: `${n.payload?.championName ? `${esc(n.payload.championName)} took the ${n.payload?.season ?? ""} title. ` : ""}The league moved to ${n.payload?.nextSeason ?? "next season"}: ${n.payload?.released ?? 0} player${Number(n.payload?.released) === 1 ? "" : "s"} went back to the pool and the new picks are on the board. The league calendar has the keeper deadline and the draft.`,
    },
    season_closed: {
      subject: n.payload?.championName ? `${n.payload?.leagueName ?? "Your league"}: ${n.payload.championName} wins the ${n.payload?.season ?? ""} title` : `${n.payload?.leagueName ?? "Your league"}: the ${n.payload?.season ?? ""} season is over`,
      lead: `${n.payload?.championName ? `${esc(n.payload.championName)} took the ${n.payload?.season ?? ""} title${n.payload?.runnerUpName ? ` over ${esc(n.payload.runnerUpName)}` : ""}. ` : `The ${n.payload?.season ?? ""} season is over. `}${n.payload?.place ? `You finished ${ordinal(Number(n.payload.place))} of ${n.payload?.teams ?? ""}. ` : ""}The league page has the final standings${n.payload?.source === "playoffs" ? ", and the rollover to next season comes next" : ""}.${n.payload?.payoutNote ? ` ${esc(n.payload.payoutNote)}` : ""}`,
    },
    champion: {
      subject: `You won the ${n.payload?.season ?? ""} title in ${n.payload?.leagueName ?? "your league"}`,
      lead: `${esc(n.payload?.teamName ?? "Your team")} finished first in ${esc(n.payload?.leagueName ?? "your league")}. Congratulations. The title shows on the league's history page and on your leagues page.${n.payload?.payoutNote ? ` ${esc(n.payload.payoutNote)}` : ""}`,
    },
    league_renewed: {
      subject: `${n.payload?.leagueName ?? "Your league"} is back for ${n.payload?.seasonYear ?? "next season"}`,
      lead: `The commissioner renewed ${esc(n.payload?.fromName ?? "the league")} for ${n.payload?.seasonYear ?? "next season"}. ${esc(n.payload?.teamName ?? "Your team")} carried over; rosters start empty until the draft. Open the league for the draft plan.`,
    },
    // WP7
    rollover_failed: {
      subject: `Automatic rollover did not run: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The scheduled rollover of the ${n.payload?.season ?? ""} season stopped: ${esc(n.payload?.message ?? "an error")} Nothing changed. It tries again tonight; you can also roll over by hand from Settings once the problem is fixed.`,
    },
    keeper_cut_failed: {
      subject: `Keepers did not lock: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The keeper deadline passed, but locking the ${n.payload?.season ?? ""} keepers stopped: ${esc(n.payload?.message ?? "an error")} Nothing changed and no player was released. It tries again tonight; you can also lock keepers by hand from Settings, Offseason once the problem is fixed.`,
    },
    // KE1: teams with no saved keepers, before the deadline and while the nightly lock waits.
    keepers_unsaved: { subject: keepersUnsavedCopy(n.payload ?? {}).subject, lead: esc(keepersUnsavedCopy(n.payload ?? {}).lead) },
    // Contract leagues, step 2: the Decision Window opening and closing, and the Roster Deadline.
    contract_offseason: { subject: contractOffseasonNotice(n.payload).subject, lead: esc(contractOffseasonNotice(n.payload).lead) },
    keepers_locked: {
      subject: `Keepers locked for ${n.payload?.season ?? "the season"}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The keeper deadline passed. ${esc(n.payload?.teamName ?? "Your team")} kept ${n.payload?.kept ?? 0} player${Number(n.payload?.kept) === 1 ? "" : "s"} and ${n.payload?.released ?? 0} went back to the pool. Kept: ${esc(n.payload?.text ?? "")}`,
    },
    team_unlocked: {
      subject: `Your team is unlocked: ${n.payload?.leagueName ?? "your league"}`,
      lead: n.payload?.byCommissioner
        ? "The commissioner unlocked your team. Adds, claims, trades and lineup moves are open."
        : "Your roster is legal again, so the lock is lifted. Adds, claims, trades and lineup moves are open.",
    },
    // COMM-9 / WAIV-16
    team_locked: {
      subject: `The commissioner locked your team: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner locked ${esc(n.payload?.teamName ?? "your team")}${n.payload?.note ? ` (${esc(n.payload.note)})` : ""}. Lineup and roster moves are paused until it is unlocked, and pending claims from the team fail when waivers run.`,
    },
    // Team Permissions: one copy with push (leagueGuards.ts teamPermissionsNotice).
    team_permissions_changed: (({ subject, lead }) => ({ subject, lead: esc(lead) }))(teamPermissionsNotice(raw.payload ?? {})),
    cant_drop_added: {
      subject: `${n.payload?.playerName ?? "A player"} is on the can't-drop list: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner put ${esc(n.payload?.playerName ?? "one of your players")} on the league's can't-drop list${n.payload?.until ? ` through ${esc(n.payload.until)}` : ""}. You cannot drop him, and a claim that names him as the drop fails.`,
    },
    // WAIV-1
    guillotine_cut: {
      subject: `Period ${n.payload?.period ?? ""} cut: ${n.payload?.cutTeam ?? "a team"} is out of ${n.payload?.leagueName ?? "your league"}`,
      lead: `Period ${n.payload?.period ?? ""} is final. ${esc(n.payload?.cutTeam ?? "The last-place team")} is cut with ${n.payload?.points ?? 0} ${n.payload?.unit ?? "points"} and its ${n.payload?.released ?? 0} player${Number(n.payload?.released) === 1 ? "" : "s"} are on waivers now.${n.payload?.championName ? ` ${esc(n.payload.championName)} is the last team standing and wins the league.` : n.payload?.remaining ? ` ${n.payload.remaining} teams remain.` : ""}`,
    },
    guillotine_out: {
      subject: `${n.payload?.teamName ?? "Your team"} was cut from ${n.payload?.leagueName ?? "your league"}`,
      lead: `Period ${n.payload?.period ?? ""} is final and ${esc(n.payload?.teamName ?? "your team")} finished last with ${n.payload?.points ?? 0} ${n.payload?.unit ?? "points"}, so it is out. Its ${n.payload?.released ?? 0} player${Number(n.payload?.released) === 1 ? "" : "s"} went to waivers. You can still follow the league to the end.`,
    },
    // COMM-8
    seat_opened: {
      subject: n.payload?.removed ? `You were removed from ${n.payload?.leagueName ?? "a league"}` : `Your seat in ${n.payload?.leagueName ?? "a league"} is open`,
      lead: `The commissioner ${n.payload?.removed ? "removed" : "opened"} ${esc(n.payload?.teamName ?? "your team")} in ${esc(n.payload?.leagueName ?? "the league")}${n.payload?.removed ? "" : ", so it is waiting for a new manager"}.${n.payload?.note ? ` Their note: ${esc(n.payload.note)}` : ""} You are no longer in the league. Your other leagues are on your leagues page.`,
    },
    // COMM-10
    co_commissioner_named: {
      subject: `You are a co-commissioner of ${n.payload?.leagueName ?? "your league"}`,
      lead: `${esc(n.payload?.byName ?? "The commissioner")} named you a co-commissioner of ${esc(n.payload?.leagueName ?? "the league")}. You can now use the league's Settings and commissioner tools.`,
    },
    // WAIV-8
    waiver_run_failed: {
      subject: `Waivers did not run: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The waiver run for ${esc(n.payload?.leagueName ?? "your league")} stopped: ${esc(n.payload?.message ?? "an error")} Pending claims stay as they are and the run tries again on its next tick. This note comes once a day while it keeps failing.`,
    },
    import_failed: {
      subject: `${n.payload?.provider ?? "League"} import stopped: ${n.payload?.leagueName ?? "your league"}`,
      lead: `Bringing ${esc(n.payload?.leagueName ?? "your league")}'s history over from ${esc(n.payload?.provider ?? "the other site")} stopped twice: ${esc(n.payload?.message ?? "an error")} The league, its teams and rosters are fine, and the seasons already read are kept. Run the import again from Settings when you are ready.`,
    },
    // DRAFT-6
    draft_reopened: {
      subject: `Your draft reopened: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner took back pick ${n.payload?.pickNo ?? ""} after the draft finished, so the draft is open again from that pick. Open the room to follow the board; rosters fill again when it completes.`,
    },
    chat_mention: {
      subject: `${n.payload?.by ?? "A manager"} mentioned you in league chat`,
      lead: esc(n.payload?.text ?? "Someone mentioned you in league chat."),
    },
    lock_alert: {
      subject: `Lineup check before first pitch${n.payload?.leagueName ? `: ${n.payload.leagueName}` : ""}`,
      lead: `${n.payload?.count ?? 1} thing${(n.payload?.count ?? 1) === 1 ? "" : "s"} to fix before lock${n.payload?.lockAt ? ` at ${whenStrFrom(n.payload.lockAt)}` : ""}: ${(n.payload?.issues ?? []).join(" ")}`,
    },
    promotion_alert: {
      subject: `${n.payload?.name ?? "Your prospect"} got the call`,
      lead: n.payload?.line ?? `${n.payload?.name ?? "Your prospect"} is on an MLB roster and still parked. Move him up when you are ready.`,
    },
    daily_recap: {
      subject: `Yesterday${n.payload?.leagueName ? ` in ${n.payload.leagueName}` : ""}`,
      lead: n.payload?.line ?? "Your daily recap.",
    },
    il_alert: {
      subject: `${n.payload?.name ?? "A player"} is on the ${n.payload?.words ?? "injured list"}`,
      lead: n.payload?.parked ? `${n.payload?.name ?? "Your player"} landed on the ${n.payload?.words ?? "injured list"} and moved to your IL spot. Fill the open spot when you are ready.` : `${n.payload?.name ?? "Your player"} landed on the ${n.payload?.words ?? "injured list"}. Move him to your IL slot to open a roster spot.`,
    },
    discord_connect: {
      subject: `${n.payload?.leagueName ?? "Your league"} is on Discord`,
      lead: `The commissioner connected ${n.payload?.guildName ?? "a Discord server"} to the league. Connect your Discord under My Team and ${siteName()} seats you there under your team name, with trades, waivers and the draft as DMs and buttons.`,
    },
    legality_issue: {
      subject: `Roster check: ${n.payload?.teamName ?? "your team"} in ${n.payload?.leagueName ?? "your league"}`,
      lead: `Something on your roster needs a fix: ${(n.payload?.issues ?? []).map(esc).join("; ")}.${n.payload?.consequence ? ` ${esc(n.payload.consequence)}` : ""} The notice on My Team lists each fix, and the league's Rules tab says how rosters are enforced.`,
    },
    league_joined: {
      subject: `${n.payload?.teamName ?? "Someone"} joined ${n.payload?.leagueName ?? "your league"}`,
      lead: `${n.payload?.teamName ?? "A new member"} just joined ${n.payload?.leagueName ?? "your league"}. Share the invite link again if you have seats left.`,
    },
    picks_open: (({ subject, lead }) => ({ subject, lead }))(picksOpenCopy(n.payload, clockNow())),
    draft_reminder: draftReminderCopy(n.payload),
    pick_reminder: {
      subject: Array.isArray(n.payload?.missing) && n.payload.missing.length === 1
        ? `One pick left for today in ${n.payload?.leagueName ?? "your league"}`
        : `No picks yet for today in ${n.payload?.leagueName ?? "your league"}`,
      lead: Array.isArray(n.payload?.missing) && n.payload.missing.length === 1
        ? `Your ${n.payload.missing[0] === "P" ? "hitter" : "pitcher"} is set. You still need a ${n.payload.missing[0] === "P" ? "pitcher" : "hitter"}, and first pitch is ${whenStrFrom(n.payload?.lockAt) ?? "soon"}. Picks lock at each player's first pitch.`
        : `First pitch is ${whenStrFrom(n.payload?.lockAt) ?? "soon"} and you still need ${Array.isArray(n.payload?.missing) && n.payload.missing.length === 2 ? "a hitter and a pitcher" : n.payload?.missing?.[0] === "P" ? "a pitcher" : "a hitter"}. Picks lock at each player's first pitch.`,
    },
    // WP10
    pick_tomorrow: {
      subject: `Today is set. Tomorrow's ${Array.isArray(n.payload?.missing) && n.payload.missing.length === 1 ? (n.payload.missing[0] === "P" ? "pitcher" : "hitter") : "picks"} ${Array.isArray(n.payload?.missing) && n.payload.missing.length === 1 ? "is" : "are"} empty in ${n.payload?.leagueName ?? "your league"}`,
      lead: `Your picks for today are in. Tomorrow (${n.payload?.date ? longDay(String(n.payload.date), true) : "the next game day"}) still needs ${Array.isArray(n.payload?.missing) && n.payload.missing.length === 1 ? (n.payload.missing[0] === "P" ? "a pitcher" : "a hitter") : "a hitter and a pitcher"}${n.payload?.lockAt ? `; first pitch is ${whenStrFrom(n.payload.lockAt)}` : ""}. Set it now so the day does not slip by.`,
    },
    pick_locked_swapped: {
      subject: `${n.payload?.altName ?? "Your alternate"} is in for ${n.payload?.primaryName ?? "your pick"}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `${esc(n.payload?.primaryName ?? "Your pick")} was not ${n.payload?.slot === "P" ? "the listed starter" : "in the posted lineup"} at lock${n.payload?.date ? ` on ${longDay(String(n.payload.date), true)}` : ""}, so your alternate ${esc(n.payload?.altName ?? "")} took the ${n.payload?.slot === "P" ? "pitcher" : "hitter"} slot. ${esc(n.payload?.primaryName ?? "The original pick")} was not used.`,
    },
    day_scored: {
      subject: `${n.payload?.points ?? 0} points on ${n.payload?.date ? longDay(String(n.payload.date), true) : "the day"}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `Your ${n.payload?.picks === 1 ? "pick" : "picks"} for ${n.payload?.date ? longDay(String(n.payload.date)) : "the day"} ${n.payload?.picks === 1 ? "is" : "are"} final: ${n.payload?.points ?? 0} point${Number(n.payload?.points) === 1 ? "" : "s"}${n.payload?.text ? ` (${esc(n.payload.text)})` : ""}. The standings have moved.`,
    },
    entry_due: {
      subject: `Your Box Pool entry is due ${whenStrFrom(n.payload?.lockAt) ?? "before the first Wild Card game"}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `You have not made an entry in ${esc(n.payload?.leagueName ?? "your Box Pool")}. Entries lock at the first Wild Card pitch${n.payload?.lockAt ? `, ${whenStrFrom(n.payload.lockAt)}` : ""}. Pick one player from each box before then.`,
    },
    entry_incomplete: {
      subject: `Your Box Pool entry is missing ${n.payload?.missing ?? "some"} box${Number(n.payload?.missing) === 1 ? "" : "es"}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `Your entry in ${esc(n.payload?.leagueName ?? "your Box Pool")} has ${n.payload?.filled ?? ""} of ${n.payload?.boxes ?? ""} boxes filled. Entries lock at the first Wild Card pitch${n.payload?.lockAt ? `, ${whenStrFrom(n.payload.lockAt)}` : ""}; an empty box scores nothing all October.`,
    },
    week_preview: {
      subject: n.payload?.opponent ? `Week ${n.payload?.week ?? ""}: you play ${n.payload.opponent}` : `Week ${n.payload?.week ?? ""}: you have a bye`,
      lead: n.payload?.opponent
        ? `Week ${n.payload?.week ?? ""} in ${esc(n.payload?.leagueName ?? "your league")} opens today. You play ${esc(n.payload.opponent)}${n.payload?.opponentRecord ? ` (${n.payload.opponentRecord})` : ""}${n.payload?.myRecord ? `; you are ${n.payload.myRecord}` : ""}. Set your lineup and check your matchup.`
        : `Week ${n.payload?.week ?? ""} in ${esc(n.payload?.leagueName ?? "your league")} opens today and you have the bye. Use the week to work the waiver wire.`,
    },
    week_unscored: {
      subject: `Week ${n.payload?.week ?? ""} is still unscored: ${n.payload?.leagueName ?? "your league"}`,
      lead: `Week ${n.payload?.week ?? ""} ended ${n.payload?.endsOn ? longDay(String(n.payload.endsOn), true) : "days ago"} and has not been finalized: ${esc(n.payload?.reason ?? "something is blocking it")}. Standings, waiver priority and the playoffs wait on it. ${siteName()} tries again every night; you can also press Finalize what is due under Settings once the cause is clear.`,
    },
    bomb_alert: {
      subject: `${n.payload?.playerName ?? "Your hitter"} went deep: ${n.payload?.longest ?? n.payload?.feet ?? ""} ft`,
      lead: `${n.payload?.playerName ?? "Your hitter"}${n.payload?.team ? ` (${n.payload.team})` : ""} homered. ${bombAlertDistance(n.payload)}`,
    },
    commish_message: {
      subject: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.subject ?? "Message from the commissioner"}`,
      lead: esc(n.payload?.body ?? "").replace(/\n/g, "<br>"),
    },
    watch_drop: {
      subject: `${n.payload?.playerName ?? "A player you watch"} was dropped in ${n.payload?.leagueName ?? "your league"}`,
      lead: esc(n.payload?.text ?? "A player on your watchlist is a free agent."),
    },
    weekly_recap: {
      subject: `Week ${n.payload?.week ?? ""} recap: ${n.payload?.leagueName ?? "your league"}`,
      lead: esc(n.payload?.text ?? "The week is final.").replace(/\n/g, "<br>"),
    },
    lineup_reminder: n.payload?.weekly && n.payload?.byPlayer ? {
      // A weekly league whose players lock one by one never holds the whole lineup at one moment.
      subject: `Week ${n.payload?.week ?? ""} starts ${whenStrFrom(n.payload?.lockAt) ?? "with Monday's first pitch"}${n.payload?.leagueName ? `: ${n.payload.leagueName}` : ""}`,
      lead: `Your league sets lineups once a week. Each player locks at his club's first game of the week and stays put until the next week; adds and drops made after the week starts land the following week.${minActiveLead(n.payload)}`,
    } : n.payload?.weekly ? {
      subject: `Week ${n.payload?.week ?? ""} locks ${whenStrFrom(n.payload?.lockAt) ?? "at Monday's first pitch"}${n.payload?.leagueName ? `: ${n.payload.leagueName}` : ""}`,
      lead: `Your league sets lineups once a week. The lineup you have at ${whenStrFrom(n.payload?.lockAt) ?? "the week's first pitch"} holds all week; adds and drops made after that land the following week.${minActiveLead(n.payload)}`,
    } : {
      subject: `Set your week ${n.payload?.week ?? ""} lineup`,
      lead: `Your lineup for the upcoming week is empty and locks when the week starts.${minActiveLead(n.payload)}`,
    },
    draft_scheduled: {
      subject: `Draft scheduled${whenStr ? ` for ${whenStr}` : ""}: ${n.payload?.leagueName ?? "your league"}`,
      lead: `${n.payload?.leagueName ?? "Your league"} drafts ${whenStr ?? "soon"}${n.payload?.line ? ` (${n.payload.line})` : ""}. A reminder comes 1 hour before${n.payload?.boardNote ? `. ${esc(n.payload.boardNote)}` : "; set your queue any time."}`,
    },
    // WP4
    draft_started: {
      subject: `Your draft has started: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The ${n.payload?.format === "auction" ? "auction" : "draft"} in ${n.payload?.leagueName ?? "your league"} is under way. Open the room to follow the board and make your picks.`,
    },
    draft_start_failed: {
      subject: `Your draft did not start: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The draft in ${n.payload?.leagueName ?? "your league"}${whenStr ? ` set for ${whenStr}` : ""} could not start: ${esc(n.payload?.message ?? "the start failed")} Fix the cause, then pick a new time from the ${draftHomeTab(n.payload?.kind)}; the draft starts on its own at the new time.`,
    },
    // One copy with push (shared/hosted/draftNudges.ts): a keeper league hears after its keeper deadline, and the tab is the league's own.
    draft_unscheduled: (({ subject, lead }) => ({ subject, lead }))(draftUnscheduledCopy(n.payload)),
    seats_open_before_draft: {
      subject: `${n.payload?.open ?? "Some"} open team${Number(n.payload?.open) === 1 ? "" : "s"} before the draft: ${n.payload?.leagueName ?? "your league"}`,
      lead: `${n.payload?.leagueName ?? "Your league"} ${whenStr ? `drafts ${whenStr}` : n.payload?.draftWeek ? "has no draft time yet and draft week is here," : "drafts within a day"} with ${n.payload?.claimed ?? ""} of ${n.payload?.teams ?? ""} teams claimed. Share the invite link again so every team has a manager before the clock starts.${openSeatsClaimLine(n.payload?.kind, n.payload?.open) ? ` ${openSeatsClaimLine(n.payload?.kind, n.payload?.open)}` : ""}`,
    },
    draft_paused_long: {
      subject: `Your draft has been paused ${n.payload?.hours ?? "24"} hours: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The draft in ${n.payload?.leagueName ?? "your league"} has been paused${n.payload?.pickNo ? ` at pick ${n.payload.pickNo}` : ""} since ${whenStrFrom(n.payload?.since) ?? "yesterday"}. Resume it from the draft room when the league is ready. This note comes once a day while it stays paused.`,
    },
    league_created: {
      subject: `${n.payload?.leagueName ?? "Your league"} is set up`,
      // F25: what comes next follows the setup checklist's rule (setup.ts carryOverStepOf, stamped at creation as `next`).
      lead: `${esc(leagueCreatedLead(isCarryOverStep(n.payload?.next) ? n.payload.next : null, { fantrax: n.payload?.provider === "fantrax" }))}${n.payload?.inviteUrl ? ` Invite link: ${n.payload.inviteUrl}` : ""}`,
    },
    dues_reminder: {
      subject: `Dues reminder: ${n.payload?.leagueName ?? "your league"}`,
      lead: `The commissioner sent a reminder: ${n.payload?.teamName ? `${esc(n.payload.teamName)} still owes` : "you still owe"} ${n.payload?.owed != null ? fmtMoney(Number(n.payload.owed)) : "dues"} for ${n.payload?.season ?? "this season"}. ${n.payload?.collect === "partner" ? (n.payload?.payUrl ? `Pay on ${TREASURY_PARTNER_NAME}; it holds the pot until the season ends.` : `This league collects on ${TREASURY_PARTNER_NAME}; the commissioner will share the link.`) : "Pay the commissioner directly; they mark you paid on the league's Dues page."}`,
    },
    room_closed: {
      subject: n.payload?.subject ?? "Your room closed before its draft",
      lead: esc(n.payload?.line ?? `Your room did not fill by its deadline, so ${siteName()} closed it. Nothing was drafted.`),
    },
    commissioner_transferred: {
      subject: `You are now the commissioner of ${n.payload?.leagueName ?? "your league"}`,
      lead: `${n.payload?.byName ?? "The previous commissioner"} handed you ${n.payload?.leagueName ?? "the league"}. Settings, invites and the draft are yours${n.payload?.leaves ? "." : "; they stay on as a co-commissioner."}`,
    },
  };
  const fb = outsideRulesIfAny()?.noticeCopy(n.type, n.payload); // Football Playoff Draft (N1): one copy with push
  const host = outsideHostsIfAny()?.noticeCopy(n.type, n.payload); // a league import's notice: one copy with push
  const b0 = fb ? { subject: fb.subject, lead: esc(fb.lead) } : host ? { subject: host.subject, lead: host.blocks.map((lines) => lines.map(esc).join("<br>")).join("<br><br>") } : bodies[n.type] ?? { subject: "League update", lead: "Something happened in your league." };
  // Multiple teams per manager: a manager with several teams sees which one this is about.
  const tagged = teamSuffix(n.payload);
  const b = tagged ? { subject: `${b0.subject}${tagged}`, lead: `For ${esc(n.payload?.forTeam)}: ${b0.lead}` } : b0;

  // A dues reminder for a league that collects on the treasury partner sends the member straight to pay there.
  const payUrl = n.type === "dues_reminder" ? cleanPartnerUrl(raw.payload?.payUrl) : null;
  const button = payUrl ? `Pay on ${TREASURY_PARTNER_NAME}` : n.type === "draft_reminder" ? "Open the Draft Room" : n.draftId ? "Open the draft room" : n.type === "helper_finished" ? "Open the League tab" : n.type === "team_permissions_changed" ? "Open My Team" : "Open your league";
  const buttonUrl = payUrl ?? draftUrl;
  const unsub = opts.unsubscribeUrl ?? null;
  const unsubLabel = categoryUnsubscribeLabel("league");
  // A lead's line breaks are new lines in the plain text, not a literal <br>.
  const text = `${unesc(b.lead.replace(/<br>/g, "\n"))}\n\n${button}: ${buttonUrl}${unsub ? `\n\n${unsubLabel}: ${unsub}` : ""}`;
  const html = leagueNoticeHtml({ leadHtml: b.lead, button, buttonUrl, payload: n.payload, unsub });
  return { subject: unesc(b.subject), html, text };
}

/**
 * The league notice's frame, every league email but the keeper reminder's: the FanRanked Leagues name, the lead, `bodyHtml`
 * when the notice has more than a lead (a list), the button, and the footer saying why it came with the League
 * Notifications link. `payload` is already escaped for HTML.
 */
function leagueNoticeHtml(p: { leadHtml: string; bodyHtml?: string; button: string; buttonUrl: string; payload: any; unsub: string | null }): string {
  const unsubLabel = categoryUnsubscribeLabel("league");
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f6f7f9;">
<div style="max-width:560px;margin:0 auto;padding:28px 20px;font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a2433;">
  <p style="margin:0 0 16px;"><span style="font-weight:bold;font-size:18px;"><span style="color:#4a9b4e;">Fan</span><span style="color:#1e3a5f;">Ranked</span> <span style="color:#6b7683;font-weight:normal;">Leagues</span></span></p>
  <p style="margin:0 0 18px;">${p.leadHtml}</p>${p.bodyHtml ? `\n  ${p.bodyHtml}` : ""}
  <p style="text-align:center;margin:0 0 22px;"><a href="${p.buttonUrl.replace(/"/g, "&quot;")}" style="display:inline-block;background:#1e6b3a;color:#ffffff;padding:11px 24px;border-radius:6px;text-decoration:none;font-weight:bold;">${p.button}</a></p>
  <p style="font-size:12px;color:#6b7683;">${isFunNotice(p.payload)
    ? `You're getting this because you are in ${esc(p.payload?.leagueName ?? "a league")} on ${siteName()}. Choose which league emails you get from the league's Settings tab.`
    : LEAGUE_EMAIL_WHY}${p.unsub ? ` <a href="${p.unsub}" style="color:#6b7683;">${unsubLabel}</a>` : ""}</p>
</div>
</body></html>`;
}

/**
 * League Settings Changes in the league notice's frame: who changed how many settings, then each step's
 * changes as a list in the League Sheet's words, and View League Settings. The words are settingsChangedCopy's, shared
 * with the inbox.
 */
function renderSettingsChangedEmail(raw: OutboxNotification, url: string, unsub: string | null): { subject: string; html: string; text: string } {
  const c = settingsChangedCopy(raw.payload ?? {});
  const button = "View League Settings";
  const unsubLabel = categoryUnsubscribeLabel("league");
  const bodyHtml = c.groups.map((g) => `<p style="margin:0 0 6px;font-weight:bold;">${esc(g.label)}</p>
  <ul style="margin:0 0 16px;padding-left:22px;">${g.lines.map((l) => `<li style="margin:0 0 4px;">${esc(l)}</li>`).join("")}</ul>`).join("\n  ");
  const html = leagueNoticeHtml({ leadHtml: esc(c.lead), bodyHtml, button, buttonUrl: url, payload: payloadForHtml(raw.payload), unsub });
  const text = [c.lead, ...c.groups.map((g) => [g.label, ...g.lines.map((l) => `- ${l}`)].join("\n")), `${button}: ${url}`, unsub ? `${unsubLabel}: ${unsub}` : null]
    .filter(Boolean).join("\n\n");
  return { subject: c.subject, html, text };
}

// ── Prod transport + worker registration ─────────────────────────────────────

const TICK_MS = 20_000;
/**
 * The stuck-row reset (rows left in "sending" over ten minutes) runs once a minute, not on every 20-second drain
 * (perf, Oct 3 2026): a row that old waits at most a minute more, and the empty-queue tick drops a write.
 */
export const STUCK_RESET_EVERY_MS = 60_000;

/** Whether this drain should run the stuck-row reset; true at most once per STUCK_RESET_EVERY_MS. */
export function stuckResetGate(everyMs = STUCK_RESET_EVERY_MS): (nowMs: number) => boolean {
  let last: number | null = null;
  return (nowMs) => {
    if (last != null && nowMs - last < everyMs) return false;
    last = nowMs;
    return true;
  };
}
/** Resend allows 2 requests a second; the admin blast paces at 600ms, league notices at 500ms. */
const SEND_PAUSE_MS = 500;

/**
 * Wire the sender. Without RESEND_API_KEY the drain still runs (WP5): push, inbox and Discord go out and each
 * row's email is marked skipped. A missing hosted_notifications table (migration 0029 unapplied) backs the tick
 * off 15 minutes instead of switching it off. The tick also runs the stale-worker check for every hosted worker, and
 * a watchdog on its own timer (notifyWatch.ts) reports the sender itself when it is stuck or notices run late.
 */
export function registerHostedNotifySender(db: HostedDb) {
  // Read at each drain: a league site's owner can add or remove the key while it runs.
  const emailDisabled = () => !process.env.RESEND_API_KEY;
  if (emailDisabled()) console.warn("[hosted-notify] RESEND_API_KEY unset: notices still go to the inbox, push and Discord; email is skipped");

  // Best-effort channels beside email: native push, web push, Discord DMs. Each module loads lazily and
  // APPENDS its sender here, so load order cannot drop a channel. Every sender is awaited and never blocks email.
  const extra: ((n: OutboxNotification) => Promise<void>)[] = [];
  import("./pushChannel").then(({ apnsConfigFromEnv, createApnsSender, fcmConfigFromEnv, createFcmSender, pushToUser }) => {
    const cfg = apnsConfigFromEnv();
    const fcm = fcmConfigFromEnv();
    const senders = { ios: cfg ? createApnsSender(cfg) : null, android: fcm ? createFcmSender(fcm) : null };
    if (cfg) console.log("[hosted-notify] APNs push channel active");
    if (fcm) console.log("[hosted-notify] FCM push channel active");
    extra.push(async (n) => { await pushToUser(db, senders, n); });
  }).catch((e) => console.error("[hosted-notify] push channel init failed:", e));
  // Web push (hardening plan 4.2): VAPID keys and migration 0073 turn it on; until then it is silent.
  import("./webPush").then(({ currentWebSender, pushWebToUser }) => {
    const web = currentWebSender();
    extra.push(async (n) => { const send = web(); if (send) await pushWebToUser(db, send, n); });
    if (web()) console.log("[hosted-notify] web push channel active");
  }).catch((e) => console.error("[hosted-notify] web push init failed:", e));
  // Discord DMs (integration phase 1): silent until the DISCORD_* env vars and migration 0084 exist.
  import("./discordDm").then(({ dmToUser }) => {
    extra.push(async (n) => { const r = await dmToUser(db, n); if (r.sent) console.log(`[discord-dm] ${n.type} -> ${n.userId}`); else if (r.reason && r.reason !== "unlinked" && r.reason !== "off") console.log(`[discord-dm] skipped ${n.type}: ${r.reason}`); });
    console.log("[hosted-notify] discord dm channel active");
  }).catch((e) => console.error("[hosted-notify] discord dm init failed:", e));

  const transport: NotifyTransport = async (n, ctx = {}) => {
    if (!ctx.sideChannelsSent && !EMAIL_ONLY_TYPES.has(n.type)) await sendSideChannels(extra, n); // never blocks email, never waits past SIDE_CHANNEL_TIMEOUT_MS on one channel
    if (ctx.skipEmail || !emailsFor(n.type)) return; // unsubscribed or a draft clock notice: push and Discord still go, email does not
    const rows: any = await db.execute(
      sql`select email from users where id = ${n.userId}`,
    );
    const email: string | undefined = rows.rows?.[0]?.email;
    if (!email) throw new Error(`no email for user ${n.userId}`);
    // The League Notifications link (shared/emailCategories.ts) in the footer. sendEmail adds the matching
    // List-Unsubscribe headers and skips an address that turned the category off. Without a signing secret the
    // email still goes, without the link.
    const msg = renderNotificationEmail(n, { unsubscribeUrl: categoryFooterLink(email, "league")?.url ?? null });
    // sendEmail throws ResendError on a non-2xx after one retry; the outbox
    // loop records the failure. Default from/reply-to (admin@ / jd@).
    const sent = await sendEmail({
      from: leagueFromAddress(),
      to: email,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      category: "league",
      // Same shape as campaignTag() in email/resendEvents.ts, inlined.
      // The kind rides as its own tag so opens and bounces read per notice type in Resend.
      tags: [{ name: "campaign", value: "league-notify" }, { name: "kind", value: String(n.type).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) }],
    });
    // NOTIF-16: the address turned League Notifications off; the row records that it was not emailed.
    return sent.skipped === "opted_out" ? { emailSkipped: "opted_out" as const } : undefined;
  };

  // One query per batch: which of these users have an address on email_unsubscribes.
  const unsubscribedUserIds = async (userIds: string[]): Promise<Set<string>> => {
    const rows: any = await db.execute(sql`
      select u.id from users u
      where u.id in (${sql.join(userIds.map((id) => sql`${id}`), sql`, `)})
        and exists (select 1 from email_unsubscribes x where lower(x.email) = lower(u.email))`);
    return new Set((rows.rows ?? rows ?? []).map((r: any) => String(r.id)));
  };

  const resetStuckDue = stuckResetGate();
  const run = workerTick("notifySender", TICK_MS, async () => {
    // Worker health (WP5): this tick runs every 20 seconds, so it is where every worker's staleness is checked.
    // It goes first and on its own, so a failing drain never hides a stale worker.
    await checkStaleWorkers().catch((e) => console.warn("[hosted-notify] stale worker check failed:", e?.message ?? e));
    const now = clockNow();
    const r = await processPendingNotifications(db, transport, now, 50, { unsubscribedUserIds, pauseMs: SEND_PAUSE_MS, emailDisabled: emailDisabled(), resetStuck: resetStuckDue(now), excludeTypes: CLOCK_FAST_TYPES });
    if (r.sent > 0 || r.failed > 0 || r.deferred) {
      console.log(`[hosted-notify] sent=${r.sent} failed=${r.failed}${r.deferred ? ` deferred=${r.deferred} (Resend 429)` : ""}`);
    }
  }, { label: "hosted-notify" });
  const timer = everyMs(TICK_MS, run, "hosted-notify");
  // SC3: the clock notices' own lane, every 2 seconds, never behind the main drain's backlog.
  const fast = fastClockTransport(transport, (draftId) => draftPresence.present(draftId));
  const runFast = workerTick("notifySender:clock", FAST_TICK_MS, async () => {
    const r = await processPendingNotifications(db, fast, clockNow(), 50, { types: CLOCK_FAST_TYPES, emailDisabled: true, resetStuck: false });
    if (r.failed > 0) console.warn(`[hosted-notify] clock lane sent=${r.sent} failed=${r.failed}`);
  }, { label: "hosted-notify" });
  const fastTimer = everyMs(FAST_TICK_MS, runFast, "hosted-notify-clock");
  // The watchdog (notifyWatch.ts) runs on its own timer, outside both ticks and their lock, so a drain that is stuck
  // or never runs is still reported.
  const watchTimer = everyMs(NOTICE_WATCH_EVERY_MS, () => watchNotices(db), "hosted-notify-watch");
  console.log(`[hosted-notify] registered (20s tick, 2s clock lane${emailDisabled() ? ", email skipped" : ""})`);
  return { tick: run, stop: () => { timer.stop(); fastTimer.stop(); watchTimer.stop(); } };
}
