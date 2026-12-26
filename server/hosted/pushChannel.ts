import { siteName, siteAddress } from "../../league-site/identity";
/**
 * Push channel (task C8, D15): device token registry + APNs delivery for the
 * iOS shell. Push rides best-effort alongside the email transport — a push
 * failure never marks a notification failed (email is the durable channel;
 * push is the fast one). Stale tokens (APNs 410) are pruned automatically.
 *
 * The APNs sender is env-gated: without APNS_TEAM_ID / APNS_KEY_ID /
 * APNS_PRIVATE_KEY / APNS_BUNDLE_ID it is null and the whole channel is a
 * no-op, so this ships before the Apple account exists.
 *
 * Android tokens (platform "android") go through FCM HTTP v1 instead, gated the same way on
 * FCM_SERVICE_ACCOUNT_JSON: unset, Android tokens are skipped and iOS is untouched. Dead FCM tokens
 * (404 / UNREGISTERED) are pruned like an APNs 410.
 */
import { teamSuffix } from "./actingFranchise";
import http2 from "http2";
import { clockNow } from "../lib/clock";
import crypto from "crypto";
import { and, eq, inArray } from "drizzle-orm";
import { hostedPushTokens } from "../../shared/models/hostedPush";
import type { HostedDb } from "./core/db";
import type { OutboxNotification } from "./notifySender";
import { fetchWithTimeout } from "../lib/http";
import { signEs256Jwt } from "../lib/es256Jwt";
import { bidTied, bidUntouchedLine, claimRefusalLine, priorityDecides, waiverWonWords, waiverLostLead } from "../../shared/hosted/waivers";
import { tradeNoticeCopy } from "../../shared/hosted/tradeNotices";
import { outsideRulesIfAny } from "../../shared/hosted/outsideRules";
import { fmtMoney } from "../../shared/hosted/money";
import { keeperReminderCopy } from "@shared/hosted/keeperBoards";
import { keepersUnsavedCopy } from "../../shared/hosted/keeperCost";
import { teamPermissionsNotice } from "../../shared/hosted/leagueGuards";
import { settingsChangedCopy } from "../../shared/hosted/settingsChangeNotice";
import { contractOffseasonNotice } from "../../shared/hosted/contractOffseason";
import { outsideHostsIfAny } from "./outsideHosts";
import { noticePath } from "../../shared/hosted/funRules";
import { draftHomeTab, draftUnscheduledCopy } from "../../shared/hosted/draftNudges";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { accountAlertOf, phonePushWanted, prefsOf, pushWanted } from "./fun/notifyPrefs";
import { readAppPreferences } from "../storage/appPrefs.storage";
import { DEMO_TITLE_PREFIX } from "./demoLeagues";
import { ordinal } from "@shared/hosted/ordinal";

// ── Token registry ───────────────────────────────────────────────────────────

export async function registerPushToken(db: HostedDb, userId: string, platform: string, token: string) {
  if (!token || token.length > 255) throw new Error("bad token");
  const p = ["ios", "android", "web"].includes(platform) ? platform : "ios";
  await (db as any)
    .insert(hostedPushTokens)
    .values({ userId, platform: p, token })
    .onConflictDoUpdate({
      target: hostedPushTokens.token,
      set: { userId, platform: p, lastSeenAt: new Date(clockNow()) },
    });
  return { ok: true };
}

/**
 * Re-registering a token under a new user moves it (the device changed hands; only the device
 * holds its APNs/FCM token). Removing one is the owner's call: a token another account holds is
 * left alone.
 */
export async function unregisterPushToken(db: HostedDb, userId: string, token: string) {
  await (db as any).delete(hostedPushTokens).where(and(eq(hostedPushTokens.token, token), eq(hostedPushTokens.userId, userId)));
  return { ok: true };
}

export async function tokensForUser(db: HostedDb, userId: string) {
  return (db as any).select().from(hostedPushTokens).where(eq(hostedPushTokens.userId, userId));
}

// ── Rendering ────────────────────────────────────────────────────────────────

const SITE = `${siteAddress()}`;


export function renderPush(n: OutboxNotification): { title: string; body: string; url: string } {
  // Trade engine plan 3.3: a notification that names its screen links there (the trade page, for one).
  const url = `${SITE}${noticePath(n)}`; // NOTIF-6: one fallback with the email
  // Phase 4 of Keeper and Dynasty Values (surface 12): the deadline reminder shares its words with the email.
  const keeper = n.type === "keeper_reminder" ? keeperReminderCopy(n.payload ?? {}) : null;
  const bodies: Record<string, { title: string; body: string }> = {
    on_the_clock: { title: n.payload?.draftType === "reserve" ? "MiLB draft: you're on the clock" : "You're on the clock", body: `Pick ${n.payload?.pickNo ?? ""} is yours. Make it count.` },
    clock_warning: { title: "Clock running out", body: `Pick ${n.payload?.pickNo ?? ""} expires soon. Autopick takes over after that.` },
    draft_paused: { title: "Draft paused", body: "Clocks are stopped." },
    draft_resumed: { title: "Draft resumed", body: "Clocks are running again." },
    draft_complete: { title: "Draft complete", body: "Full results are on the board." },
    waiver_won: { title: "Waiver won", body: `${n.payload?.playerName ?? "Your claim"} ${n.payload?.playerName ? "is yours" : "went through"}${n.payload?.bid ? ` for $${n.payload.bid}` : ""}.${waiverWonWords(n.payload?.joinsOn).push}${n.payload?.altDropUsed ? ` An alternate drop${n.payload?.dropPlayerName ? `, ${n.payload.dropPlayerName},` : ""} went out.` : n.payload?.dropPlayerName ? ` ${n.payload.dropPlayerName} ${waiverWonWords(n.payload?.joinsOn).drop}.` : ""}` },
    waiver_lost: { title: "Waiver lost", body: `${waiverLostLead(n.payload?.mode, n.payload?.playerName, bidTied(n.payload?.bid, n.payload?.winningBid) ? n.payload?.winningBid : null, n.payload?.bid)}${priorityDecides(n.payload?.mode) ? "" : " FAAB untouched."}` },
    waiver_invalid: { title: n.payload?.move === "drop" ? "Drop did not go through" : n.payload?.move === "add" ? "Add did not go through" : "Claim did not go through", body: [claimRefusalLine(n.payload?.reason) ? `${n.payload?.playerName ?? "A player"}: ${claimRefusalLine(n.payload?.reason)}` : `${n.payload?.playerName ?? "A player"}.`, bidUntouchedLine(n.payload, true)].filter(Boolean).join(" ") },
    waiver_skipped: { title: n.payload?.limit && n.payload?.move === "add" ? "Add skipped" : "Claim skipped", body: [`${n.payload?.playerName ?? "A claim"}: ${n.payload?.limit ? claimRefusalLine(n.payload?.reason) ?? "" : "its group already got the adds you allowed."}`, bidUntouchedLine(n.payload, true)].filter(Boolean).join(" ") },
    faab_adjusted: { title: Number(n.payload?.amount) > 0 ? "FAAB added" : "FAAB removed", body: `The commissioner ${Number(n.payload?.amount) > 0 ? "added" : "took"} $${Math.abs(Number(n.payload?.amount ?? 0))}${n.payload?.reason ? ` (${n.payload.reason})` : ""}. $${n.payload?.remaining ?? ""} left.` },
    draft_seat_swapped: { title: "Draft slot changed", body: `You now pick ${n.payload?.slot ? ordinal(Number(n.payload.slot)) : "from a new slot"} in round 1${n.payload?.withTeam ? `, swapped with ${n.payload.withTeam}` : ""}.` },
    auction_lot_won: { title: `You won ${n.payload?.playerName ?? "the lot"}`, body: `Your sealed bid of $${n.payload?.price ?? ""} was the highest.` },
    auction_lot_lost: { title: `${n.payload?.playerName ?? "A player"} went to ${n.payload?.winnerName ?? "another team"}`, body: `Sealed bids opened at $${n.payload?.price ?? ""}.${n.payload?.myBid ? ` You bid $${n.payload.myBid}.` : ""} Budget untouched.` },
    playoff_matchup: { title: n.payload?.opponent ? `Next game: ${n.payload.opponent}` : "Bye this round", body: n.payload?.opponent ? `You play ${n.payload.opponent} in ${n.payload?.bracketLabel ?? "the playoffs"}${n.payload?.startsOn ? ` from ${n.payload.startsOn}` : ""}.` : `You have a bye in ${n.payload?.bracketLabel ?? "the playoffs"}.` },
    dues_reminder: { title: "Dues reminder", body: `${n.payload?.teamName ?? "Your team"} owes ${n.payload?.owed != null ? fmtMoney(Number(n.payload.owed)) : "dues"} for ${n.payload?.season ?? "this season"}.` },
    league_pro_granted: { title: `You have ${siteName()} Pro`, body: `The commissioner of ${n.payload?.leagueName ?? "your league"} gave you a Pro seat, through ${n.payload?.until ?? "next year"}.` },
    dues_paid: n.payload?.forCommissioner ? { title: "Dues paid", body: `${n.payload?.teamName ?? "A team"} paid ${n.payload?.season ?? ""} dues by card.` } : { title: "Dues paid", body: `Your ${n.payload?.season ?? ""} dues are marked paid.` },
    dues_payment: { title: "Dues payment recorded", body: `${fmtMoney(n.payload?.paid)} logged. You owe ${fmtMoney(n.payload?.owed)}.` },
    prize_won: { title: `You won ${n.payload?.prizeName ?? "a prize"}`, body: `The commissioner named ${n.payload?.teamName ?? "your team"} the winner.` },
    prize_paid: { title: "Prize paid", body: `Your ${n.payload?.prizeName ?? "prize"} is marked paid.` },
    salaries_set: { title: "Salaries set", body: `Your ${n.payload?.count ?? ""} players total ${n.payload?.unit ?? "$"}${n.payload?.total ?? ""}. See the cap sheet.` },
    season_rolled_over: { title: `On to ${n.payload?.nextSeason ?? "next season"}`, body: `${n.payload?.leagueName ?? "The league"} rolled over. Check the keeper deadline and the draft.` },
    season_closed: { title: n.payload?.championName ? `${n.payload.championName} wins the title` : "Season over", body: `${n.payload?.leagueName ?? "The league"}: ${n.payload?.place ? `you finished ${n.payload.place} of ${n.payload?.teams ?? ""}. ` : ""}Final standings are up.` },
    champion: { title: `You won the ${n.payload?.season ?? ""} title`, body: `${n.payload?.teamName ?? "Your team"} finished first in ${n.payload?.leagueName ?? "your league"}.` },
    league_renewed: { title: `${n.payload?.leagueName ?? "Your league"} is back`, body: `Renewed for ${n.payload?.seasonYear ?? "next season"}. Your team carried over; the draft comes next.` },
    // WP7
    rollover_failed: { title: "Automatic rollover did not run", body: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.message ?? "an error stopped it."} Nothing changed; it tries again tonight.` },
    import_failed: { title: `${n.payload?.provider ?? "League"} import stopped`, body: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.message ?? "an error stopped it."} The league and its rosters are fine; run the import again from Settings.` },
    keeper_cut_failed: { title: "Keepers did not lock", body: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.message ?? "an error stopped it."} Nothing changed; it tries again tonight.` },
    // KE1: teams with no saved keepers, before the deadline and while the nightly lock waits.
    keepers_unsaved: (({ title, body }) => ({ title, body }))(keepersUnsavedCopy(n.payload ?? {})),
    contract_offseason: { title: contractOffseasonNotice(n.payload).title, body: contractOffseasonNotice(n.payload).body },
    keepers_locked: { title: `Keepers locked for ${n.payload?.season ?? "the season"}`, body: `${n.payload?.kept ?? 0} kept, ${n.payload?.released ?? 0} back to the pool. Kept: ${n.payload?.text ?? ""}` },
    team_unlocked: { title: "Team unlocked", body: n.payload?.byCommissioner ? "The commissioner unlocked your team. Moves are open." : "Your roster is legal again. Moves are open." },
    // COMM-9 / WAIV-16
    team_locked: { title: "Team locked", body: `The commissioner locked ${n.payload?.teamName ?? "your team"}${n.payload?.note ? ` (${n.payload.note})` : ""}. Moves are paused and pending claims fail at the run.` },
    // Team Permissions and League Settings Changes: one copy with the email.
    team_permissions_changed: (({ title, body }) => ({ title, body }))(teamPermissionsNotice(n.payload ?? {})),
    settings_changed: (({ title, body }) => ({ title, body }))(settingsChangedCopy(n.payload ?? {})),
    cant_drop_added: { title: "Can't-drop list", body: `${n.payload?.playerName ?? "One of your players"} is on the can't-drop list${n.payload?.until ? ` through ${n.payload.until}` : ""}. You cannot drop him.` },
    // WAIV-1
    guillotine_cut: { title: `${n.payload?.cutTeam ?? "A team"} is cut`, body: `Period ${n.payload?.period ?? ""} is final. ${n.payload?.cutTeam ?? "The last-place team"} is out and its players are on waivers.${n.payload?.championName ? ` ${n.payload.championName} wins the league.` : n.payload?.remaining ? ` ${n.payload.remaining} teams remain.` : ""}` },
    guillotine_out: { title: "Your team was cut", body: `${n.payload?.teamName ?? "Your team"} finished last in period ${n.payload?.period ?? ""} and is out. Its players went to waivers.` },
    // COMM-8
    seat_opened: { title: n.payload?.removed ? "Removed from the league" : "Your seat is open", body: `The commissioner ${n.payload?.removed ? "removed" : "opened"} ${n.payload?.teamName ?? "your team"} in ${n.payload?.leagueName ?? "the league"}.${n.payload?.note ? ` ${n.payload.note}` : ""}` },
    // COMM-10
    co_commissioner_named: { title: "You are a co-commissioner", body: `${n.payload?.byName ?? "The commissioner"} named you a co-commissioner of ${n.payload?.leagueName ?? "the league"}.` },
    // WAIV-8
    waiver_run_failed: { title: "Waivers did not run", body: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.message ?? "an error stopped the run."} Claims stay pending; it tries again.` },
    // DRAFT-6
    draft_reopened: { title: "Draft reopened", body: `The commissioner took back pick ${n.payload?.pickNo ?? ""}. The draft is open again.` },
    draft_scheduled: { title: "Draft scheduled", body: n.payload?.scheduledAt ? `${n.payload?.leagueName ?? "Your league"} drafts ${new Date(n.payload.scheduledAt).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}.` : "Your league set a draft date." },
    // WP4
    draft_started: { title: "Draft started", body: `${n.payload?.leagueName ?? "Your league"} is drafting now. Open the room.` },
    draft_start_failed: { title: "Draft did not start", body: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.message ?? "the start failed"} Pick a new time from the ${draftHomeTab(n.payload?.kind)}.` },
    draft_unscheduled: (({ pushTitle, pushBody }) => ({ title: pushTitle, body: pushBody }))(draftUnscheduledCopy(n.payload)),
    seats_open_before_draft: { title: "Open teams before the draft", body: `${n.payload?.open ?? ""} of ${n.payload?.teams ?? ""} teams have no manager and ${n.payload?.draftWeek ? "draft week is here" : "the draft is within a day"}. Share the invite link.` },
    draft_paused_long: { title: "Draft still paused", body: `${n.payload?.leagueName ?? "Your league"} has been paused ${n.payload?.hours ?? "24"} hours. Resume it from the room.` },
    // Phase 4 (surface 12): one copy with the email: the date, the count or the release rule, the best keeps, the one under water.
    keeper_reminder: { title: keeper?.title ?? "Keeper deadline", body: keeper?.body ?? "" },
    room_closed: { title: n.payload?.subject ?? "Room closed", body: n.payload?.line ?? `Your room did not fill by its deadline, so ${siteName()} closed it.` },
    league_created: { title: "League set up", body: `${n.payload?.leagueName ?? "Your league"} is ready. Send the invite link next.` },
    commissioner_transferred: { title: "You are the commissioner", body: `${n.payload?.byName ?? "The previous commissioner"} handed you ${n.payload?.leagueName ?? "the league"}.` },
    lineup_reminder: n.payload?.weekly
      ? { title: `Week ${n.payload?.week ?? ""} locks soon`, body: `The lineup you have at lock holds all week.` }
      : { title: `Lineup locks soon`, body: `Week ${n.payload?.week ?? ""} lineup is empty and locks at week start.` },
    il_alert: { title: "Injured list", body: n.payload?.text ?? `${n.payload?.playerName ?? "A player of yours"} went on the IL.` },
    lock_alert: { title: "Lineup check", body: n.payload?.text ?? "A starter is hurt, idle, or a spot is open before lock." },
    promotion_alert: { title: "Called up", body: n.payload?.text ?? `${n.payload?.playerName ?? "A parked prospect"} got the call.` },
    legality_issue: { title: "Roster needs a fix", body: n.payload?.text ?? `${(n.payload?.issues ?? [])[0] ?? "Your roster is not legal. Fix it before lock."}${n.payload?.consequence ? ` ${n.payload.consequence}` : ""}` },
    daily_recap: { title: "Daily recap", body: n.payload?.text ?? "What your team did yesterday and where you sit." },
    watch_drop: { title: `${n.payload?.playerName ?? "A watched player"} was dropped`, body: n.payload?.text ?? "A player on your watchlist is a free agent." },
    weekly_recap: { title: `Week ${n.payload?.week ?? ""} recap`, body: String(n.payload?.text ?? "The week is final. Read the recap in your league.").split("\n")[0].slice(0, 140) },
    commish_message: { title: n.payload?.subject ?? "Message from the commissioner", body: n.payload?.body ?? n.payload?.text ?? "Read it in league chat." },
    // The join notice's payload names the team (fun/onboarding.ts enqueueLeagueJoined: teamName, leagueName).
    league_joined: { title: "New member", body: n.payload?.text ?? `${n.payload?.teamName ?? n.payload?.name ?? "A manager"} joined ${n.payload?.leagueName ?? "the league"}.` },
    picks_open: { title: "Picks are open", body: n.payload?.text ?? "The commissioner opened picks." },
    draft_reminder: { title: n.payload?.title ?? "Draft reminder", body: n.payload?.text ?? "Your draft is coming up." },
    pick_reminder: { title: "Pick reminder", body: n.payload?.text ?? "A slot is empty before first pitch." },
    // WP10
    pick_tomorrow: { title: "Tomorrow's picks are empty", body: `Today is set. Tomorrow still needs ${Array.isArray(n.payload?.missing) && n.payload.missing.length === 1 ? (n.payload.missing[0] === "P" ? "a pitcher" : "a hitter") : "a hitter and a pitcher"}.` },
    pick_locked_swapped: { title: "Alternate swapped in", body: `${n.payload?.altName ?? "Your alternate"} replaced ${n.payload?.primaryName ?? "your pick"} at lock. The original pick was not used.` },
    day_scored: { title: `${n.payload?.points ?? 0} points on ${n.payload?.date ?? "the day"}`, body: `Your ${n.payload?.picks === 1 ? "pick is" : "picks are"} final${n.payload?.text ? `: ${n.payload.text}` : ""}. The standings have moved.` },
    entry_due: { title: "Box Pool entry due", body: `No entry yet in ${n.payload?.leagueName ?? "your pool"}. Entries lock at the first Wild Card pitch.` },
    entry_incomplete: { title: "Box Pool entry incomplete", body: `${n.payload?.filled ?? ""} of ${n.payload?.boxes ?? ""} boxes filled. Entries lock at the first Wild Card pitch.` },
    week_preview: { title: n.payload?.opponent ? `Week ${n.payload?.week ?? ""}: ${n.payload.opponent}` : `Week ${n.payload?.week ?? ""}: bye`, body: n.payload?.opponent ? `You play ${n.payload.opponent}${n.payload?.opponentRecord ? ` (${n.payload.opponentRecord})` : ""} this week. Set your lineup.` : "You have the bye this week." },
    week_unscored: { title: `Week ${n.payload?.week ?? ""} still unscored`, body: `${n.payload?.leagueName ?? "Your league"}: ${n.payload?.reason ?? "something is blocking the week."}` },
    bomb_alert: { title: "Bomb", body: n.payload?.text ?? `${n.payload?.playerName ?? "One of your hitters"} went deep.` },
    chat_mention: { title: "Mentioned in chat", body: n.payload?.text ?? "Someone mentioned you in league chat." },
    discord_connect: { title: "Your league is on Discord", body: "Connect your Discord under My Team to take your seat." },
  };
  // Every trade notice shares one copy with email (shared/hosted/tradeNotices.ts tradeNotice: the trade flow respec's words).
  const trade = tradeNoticeCopy(n.type, n.payload);
  const fb = outsideRulesIfAny()?.noticeCopy(n.type, n.payload); // Football Playoff Draft (N1): one copy with email
  const host = outsideHostsIfAny()?.noticeCopy(n.type, n.payload); // a league import's notice: one copy with email
  const b = trade ? { title: trade.title, body: trade.line } : fb ? { title: fb.title, body: fb.body } : host ? { title: host.pushTitle, body: host.pushBody } : bodies[n.type] ?? { title: "League update", body: "Something happened in your league." };
  // Multiple teams per manager: the title names the team for a manager with several.
  return { ...b, title: `${n.payload?.demoLeague === true ? DEMO_TITLE_PREFIX : ""}${b.title}${teamSuffix(n.payload)}`, url };
}

// ── APNs sender (HTTP/2 + ES256 JWT, no dependencies) ────────────────────────

export interface ApnsConfig {
  teamId: string;
  keyId: string;
  /** PEM-encoded .p8 private key (newlines may be \n-escaped in env). */
  privateKey: string;
  bundleId: string;
  /** api.sandbox.push.apple.com for a build run from Xcode only: TestFlight and App Store builds use production. */
  host?: string;
}

/**
 * One alert for one device. `notificationId` is the inbox notice the push stands for: the outbox row's id, which is the
 * app inbox's `AppNotification.id` (server/mobile/appInbox.ts lists these same rows) and what
 * POST /api/app/v1/notifications/read takes in `ids`, so a tap can mark it read. Left out for a push that is no row's.
 */
export interface PushMessage { title: string; body: string; url: string; notificationId?: string }

export type PushSender = (deviceToken: string, msg: PushMessage) => Promise<void>;

/** APNs refuses an alert payload over 4 KB (413 PayloadTooLarge), and FCM a message's notification and data over the same. */
export const PUSH_PAYLOAD_MAX_BYTES = 4096;
/** The bytes a payload goes out as: its JSON, escapes and all, in UTF-8. */
export const pushBytes = (payload: unknown) => Buffer.byteLength(JSON.stringify(payload), "utf8");

const ELLIPSIS = "…";
const graphemeSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "grapheme" }) : null;
/** The characters a reader sees (grapheme clusters: an emoji with its joiners, a flag, a letter with its accent); code points where the runtime has no segmenter, so a cut never splits a surrogate pair. */
const charsOf = (s: string): string[] => (graphemeSegmenter ? Array.from(graphemeSegmenter.segment(s), (g) => g.segment) : Array.from(s));
/** The first `keep` characters, trailing space dropped, then "…". */
const cutTo = (chars: string[], keep: number) => `${chars.slice(0, keep).join("").trimEnd()}${ELLIPSIS}`;

/** The longest cut of `text` that `fits` takes (fits holds for every shorter cut of a longer one it holds for), or null when even "…" alone does not fit. */
function longestCut(text: string, fits: (cut: string) => boolean): string | null {
  const chars = charsOf(text);
  if (!fits(cutTo(chars, 0))) return null;
  let lo = 0, hi = chars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(cutTo(chars, mid))) lo = mid; else hi = mid - 1;
  }
  return cutTo(chars, lo);
}

/** The message with its body cut to fit, or its title as well when the body alone cannot make the room; null when even "…" for both is over. */
function shortened(m: PushMessage, fits: (m: PushMessage) => boolean): PushMessage | null {
  const body = m.body ? longestCut(m.body, (b) => fits({ ...m, body: b })) : null;
  if (body !== null) return { ...m, body };
  const leastBody = m.body ? ELLIPSIS : "";
  const title = m.title ? longestCut(m.title, (t) => fits({ ...m, title: t, body: leastBody })) : null;
  return title !== null ? { ...m, title, body: leastBody } : null;
}
/** The smallest alert a message can be: "…" for a title and a body it has. */
const leastOf = (m: PushMessage): PushMessage => ({ ...m, title: m.title ? ELLIPSIS : "", body: m.body ? ELLIPSIS : "" });

/**
 * One alert fitted into `maxBytes` as `build` sends it (pushBytes: the JSON in UTF-8, escapes counted). A message that
 * fits goes exactly as built. Past the limit, the body is cut at a character and ended with "…", then the title the same
 * way, only when the body alone cannot make the room. The link and the inbox id stay, so a tap on a long commissioner
 * message still marks it read; the id goes only when even a "…" title and body with the link cannot carry it, which a
 * real link never comes near. A message whose link alone is over the limit goes as small as it gets, and the service
 * decides. Pure: the message, and the inbox row it was rendered from, are untouched; the inbox keeps the whole text.
 */
export function fitPush<T>(msg: PushMessage, build: (m: PushMessage) => T, maxBytes = PUSH_PAYLOAD_MAX_BYTES): T {
  const fits = (m: PushMessage) => pushBytes(build(m)) <= maxBytes;
  if (fits(msg)) return build(msg);
  const kept = shortened(msg, fits);
  if (kept) return build(kept);
  if (!msg.notificationId) return build(leastOf(msg));
  const { notificationId: _id, ...bare } = msg;
  if (fits(bare)) return build(bare);
  return build(shortened(bare, fits) ?? leastOf(bare));
}

const apnsJson = (m: PushMessage): Record<string, unknown> => {
  const base = { aps: { alert: { title: m.title, body: m.body }, sound: "default" }, url: m.url };
  return m.notificationId ? { ...base, notificationId: m.notificationId } : base;
};

/**
 * The APNs JSON for one alert: `aps` (the alert and the default sound) and `url`, the universal link a tap opens, then
 * `notificationId` when the message has one. Fitted to Apple's 4 KB by fitPush: the body is cut (the title only when it
 * must), and the link and the id stay, so a long commissioner message or @mention still reaches the phone and a tap still
 * marks it read. Pure.
 */
export function apnsPayload(msg: PushMessage): Record<string, unknown> {
  return fitPush(msg, apnsJson);
}

/** Error whose `gone` flag tells the caller to prune the token (APNs 410). */
export class PushGoneError extends Error {
  gone = true;
}

/** The APNs host this config sends to. */
export const apnsHost = (cfg: ApnsConfig) => cfg.host ?? "api.push.apple.com";

/** The APNs provider token (ES256 JWT) for this config: signed on first use, then kept until it needs refreshing. */
export function apnsProviderToken(cfg: ApnsConfig): () => string {
  const key = cfg.privateKey.replace(/\\n/g, "\n");
  let cachedJwt: { token: string; at: number } | null = null;
  return () => {
    // APNs provider tokens are valid 20-60 min; refresh at 40.
    if (cachedJwt && Date.now() - cachedJwt.at < 40 * 60_000) return cachedJwt.token;
    cachedJwt = { token: signEs256Jwt(key, { kid: cfg.keyId }, { iss: cfg.teamId, iat: Math.floor(clockNow() / 1000) }), at: Date.now() };
    return cachedJwt.token;
  };
}

export function createApnsSender(cfg: ApnsConfig): PushSender {
  const jwt = apnsProviderToken(cfg);
  const host = apnsHost(cfg);
  return (deviceToken, msg) =>
    new Promise<void>((resolve, reject) => {
      const client = http2.connect(`https://${host}`);
      client.on("error", (e) => { client.close(); reject(e); });
      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${deviceToken}`,
        authorization: `bearer ${jwt()}`,
        "apns-topic": cfg.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "content-type": "application/json",
      });
      req.setTimeout(10_000, () => { req.close(); client.close(); reject(new Error("APNs timeout")); });
      let status = 0;
      req.on("response", (headers) => { status = Number(headers[":status"] ?? 0); });
      req.on("close", () => {
        client.close();
        if (status === 200) resolve();
        else if (status === 410) reject(new PushGoneError(`APNs 410 for token`));
        else reject(new Error(`APNs HTTP ${status}`));
      });
      req.end(JSON.stringify(apnsPayload(msg)));
    });
}

export function apnsConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ApnsConfig | null {
  const { APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY, APNS_BUNDLE_ID, APNS_HOST } = env;
  if (!APNS_TEAM_ID || !APNS_KEY_ID || !APNS_PRIVATE_KEY || !APNS_BUNDLE_ID) return null;
  return {
    teamId: APNS_TEAM_ID, keyId: APNS_KEY_ID, privateKey: APNS_PRIVATE_KEY,
    bundleId: APNS_BUNDLE_ID, host: APNS_HOST,
  };
}

// ── FCM sender for Android (HTTP v1, service-account JWT, no dependencies) ──

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  /** PEM-encoded service-account private key (newlines may be escaped as a literal backslash-n in env). */
  privateKey: string;
  /** Override for tests: both the FCM send host and the token host. */
  host?: string;
}

/** The Android notification channel the app creates for every alert (the app's AlertsChannel). */
export const FCM_ANDROID_CHANNEL = "alerts";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

const fcmJson = (deviceToken: string, m: PushMessage) => {
  const notification = { title: m.title, body: m.body };
  // FCM data values must be strings; a key with no value is left out.
  const data: { url: string; notificationId?: string } = { url: m.url };
  if (m.notificationId) data.notificationId = String(m.notificationId);
  return { message: { token: deviceToken, notification, data, android: { priority: "HIGH" as const, notification: { channel_id: FCM_ANDROID_CHANNEL } } } };
};

/**
 * The FCM v1 message for one device: the notification, then in `data` the same `url` and inbox `notificationId` the
 * APNs payload carries (apnsJson), and the Android block (high priority, the app's "alerts" channel). Fitted by
 * apnsPayload's rule (fitPush), measured on the whole message as it is sent, token and android block included, so the
 * notification and data inside are always within FCM's 4 KB.
 */
export function fcmMessage(deviceToken: string, msg: PushMessage) {
  return fitPush(msg, (m) => fcmJson(deviceToken, m));
}

/**
 * The signed RS256 JWT a service account trades for an access token (Google's OAuth 2.0 server-to-server flow): the
 * account as issuer, the FCM scope, the token endpoint as audience, good for one hour from `nowSec`. Pure.
 */
export function fcmAssertion(cfg: FcmConfig, nowSec: number): string {
  const key = cfg.privateKey.replace(/\\n/g, "\n");
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: cfg.clientEmail, scope: FCM_SCOPE, aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 })}`;
  return `${unsigned}.${crypto.sign("sha256", Buffer.from(unsigned), { key }).toString("base64url")}`;
}

/** The form body of the token exchange for one assertion. */
export const fcmTokenRequestBody = (assertion: string) =>
  `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${encodeURIComponent(assertion)}`;

/** Refresh this long before Google says the access token expires. */
const FCM_TOKEN_MARGIN_MS = 5 * 60_000;

/**
 * An access-token getter for one service account: the first call signs an assertion and exchanges it, later calls reuse
 * the token until five minutes before its `expires_in` runs out. Calls that arrive while an exchange is under way share
 * it. A failed exchange is not kept, so the next call tries again. `reset` drops the token (FCM answered 401).
 */
export function fcmAccessToken(cfg: FcmConfig, fetchImpl: typeof fetch = fetchWithTimeout, nowMs: () => number = () => Date.now()) {
  const tokenUrl = cfg.host ? `${cfg.host}/token` : GOOGLE_TOKEN_URL;
  let cached: { token: string; until: number } | null = null;
  let inFlight: Promise<string> | null = null;
  const mint = async () => {
    const r = await fetchImpl(tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: fcmTokenRequestBody(fcmAssertion(cfg, Math.floor(nowMs() / 1000))) });
    if (!r.ok) throw new Error(`FCM token HTTP ${r.status}`);
    const j: any = await r.json();
    if (!j?.access_token) throw new Error("FCM token answer had no access_token");
    const life = Number(j.expires_in) > 0 ? Number(j.expires_in) * 1000 : 3600_000;
    cached = { token: String(j.access_token), until: nowMs() + life - FCM_TOKEN_MARGIN_MS };
    return cached.token;
  };
  const get = async (): Promise<string> => {
    if (cached && nowMs() < cached.until) return cached.token;
    inFlight ??= mint().finally(() => { inFlight = null; });
    return inFlight;
  };
  return Object.assign(get, { reset: () => { cached = null; } });
}

/**
 * Whether an FCM error answer means the token itself is dead, so it is deleted like an APNs 410: 404 or UNREGISTERED
 * (the app was removed or the token rotated), or a 400 INVALID_ARGUMENT that names the registration token. A 400 about
 * anything else (the payload) is ours to fix and keeps the token.
 */
export function fcmTokenGone(status: number, body: any): boolean {
  const err = body?.error ?? {};
  const codes: string[] = [err.status, ...(Array.isArray(err.details) ? err.details.map((d: any) => d?.errorCode) : [])].filter((c) => typeof c === "string");
  if (status === 404 || codes.includes("UNREGISTERED") || codes.includes("NOT_FOUND")) return true;
  return status === 400 && codes.includes("INVALID_ARGUMENT") && /registration token/i.test(String(err.message ?? ""));
}

export function createFcmSender(cfg: FcmConfig, fetchImpl: typeof fetch = fetchWithTimeout, log: (line: string) => void = console.warn): PushSender {
  const host = cfg.host ?? "https://fcm.googleapis.com";
  const accessToken = fcmAccessToken(cfg, fetchImpl);
  return async (deviceToken, msg) => {
    const token = await accessToken();
    const r = await fetchImpl(`${host}/v1/projects/${cfg.projectId}/messages:send`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(fcmMessage(deviceToken, msg)) });
    if (r.ok) return;
    let body: any = null;
    try { body = await r.json(); } catch { /* no body */ }
    if (fcmTokenGone(r.status, body)) throw new PushGoneError(`FCM ${r.status} for token`);
    if (r.status === 401) accessToken.reset();
    const why = `FCM HTTP ${r.status} ${String(body?.error?.status ?? "")} ${String(body?.error?.message ?? "")}`.trim().slice(0, 200);
    log(`[push] Android send failed: ${why}`); // never the device token
    throw new Error(why);
  };
}

let fcmOffLogged = false;

/**
 * The service account to send as, from FCM_SERVICE_ACCOUNT_JSON (the whole key file Firebase hands out: project_id,
 * client_email, private_key). Unset or unreadable means Android push is off: null, one log line (never the value), and
 * iOS is untouched. The older three variables (FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY) still work when the
 * JSON is not set.
 */
export function fcmConfigFromEnv(env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = console.warn): FcmConfig | null {
  const off = (why: string) => {
    if (!fcmOffLogged) { fcmOffLogged = true; log(`[hosted-notify] Android push off: ${why}`); }
    return null;
  };
  const raw = env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (raw) {
    let j: any;
    try { j = JSON.parse(raw); } catch { return off("FCM_SERVICE_ACCOUNT_JSON is not valid JSON"); }
    const { project_id, client_email, private_key } = j ?? {};
    if (typeof project_id !== "string" || typeof client_email !== "string" || typeof private_key !== "string" || !project_id || !client_email || !private_key) {
      return off("FCM_SERVICE_ACCOUNT_JSON lacks project_id, client_email or private_key");
    }
    return { projectId: project_id, clientEmail: client_email, privateKey: private_key };
  }
  const { FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY } = env;
  if (FCM_PROJECT_ID && FCM_CLIENT_EMAIL && FCM_PRIVATE_KEY) return { projectId: FCM_PROJECT_ID, clientEmail: FCM_CLIENT_EMAIL, privateKey: FCM_PRIVATE_KEY };
  return off("FCM_SERVICE_ACCOUNT_JSON is not set");
}

/** Tests only: let the next missing config log again. */
export const resetFcmOffLogForTests = () => { fcmOffLogged = false; };

/** One sender per platform (plan 8.2); a bare function still means "every platform". */
export type PushSenders = PushSender | { ios?: PushSender | null; android?: PushSender | null; web?: PushSender | null } | null;
export function senderFor(senders: PushSenders, platform: string): PushSender | null {
  if (!senders) return null;
  if (typeof senders === "function") return senders;
  const p = platform === "android" ? "android" : platform === "web" ? "web" : "ios";
  return senders[p] ?? null;
}

// ── Best-effort fan-out ──────────────────────────────────────────────────────

/** Push a notification to every device the user registered, honoring the member's push switches and quiet hours
 *  like web push and Discord DMs (NOTIF-7), and the app's account switches (phonePushWanted), which only phones read.
 *  Never throws; tokens rejected as gone are deleted. Returns delivery counts.
 *  `n` is an outbox row, and the inbox lists that same row, so every push carries its id as `notificationId`. */
export async function pushToUser(
  db: HostedDb,
  senders: PushSenders,
  n: OutboxNotification,
  nowMs = clockNow(),
): Promise<{ attempted: number; delivered: number; pruned: number }> {
  if (!senders) return { attempted: 0, delivered: 0, pruned: 0 };
  if (n.leagueId) {
    const [l] = await (db as any).select({ settings: hostedLeagues.settings, kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, n.leagueId));
    if (!pushWanted(prefsOf(l?.settings, n.userId, l?.kind), n.type, nowMs)) return { attempted: 0, delivered: 0, pruned: 0 };
  }
  const tokens = await tokensForUser(db, n.userId);
  if (tokens.length === 0) return { attempted: 0, delivered: 0, pruned: 0 };
  // The app's account switches (GET and PATCH /api/app/v1/me/preferences) hold a kind back in every league, phones only.
  if (accountAlertOf(n.type) && !phonePushWanted(await readAppPreferences(db, n.userId), n.type)) return { attempted: 0, delivered: 0, pruned: 0 };
  const msg: PushMessage = { ...renderPush(n), notificationId: n.id };
  let delivered = 0;
  const gone: string[] = [];
  for (const t of tokens) {
    const sender = senderFor(senders, String(t.platform ?? "ios"));
    if (!sender) continue;
    try {
      await sender(t.token, msg);
      delivered++;
    } catch (err: any) {
      if (err?.gone) gone.push(t.token);
      // Other errors: swallow — push is best-effort by design.
    }
  }
  if (gone.length > 0) {
    await (db as any).delete(hostedPushTokens).where(inArray(hostedPushTokens.token, gone));
  }
  return { attempted: tokens.length, delivered, pruned: gone.length };
}
