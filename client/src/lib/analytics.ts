import type { Sport } from "@shared/constants/sports";
import { generatePlayerSlug } from "./player-utils";
import { trackingOff } from "./appView";
import { rememberGoProPlacement } from "./goProHandoff";
import { trackAdConversion, trackAdStep, trackFirstLeague } from "./sitePixels";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

// Thin wrapper over GA4 (gtag). Every helper here maps to one named event so
// the surfaces stay clean and the event taxonomy lives in one place. The GA4
// property is configured in client/index.html.
//
// Recommended GA4 "Key events" (mark these in Admin → Events): vote_cast,
// trade_evaluated, league_connected, full_rankings_click, player_search,
// go_pro_click, pool_join.

/**
 * Second GA4 property for /football/* pages. Configured lazily into its own gtag GROUP: a tag outside the
 * default group never receives default-routed events, so baseball-page events
 * cannot leak into the football property once it is configured — it only
 * receives hits sent with an explicit send_to. usePageTracking (App.tsx)
 * uses the same tag for its football page_view dual-send. No-op until
 * VITE_GA_FOOTBALL_ID is set (it is a Railway env var, absent in local dev
 * and in tests, where import.meta.env itself may be undefined).
 */
const FOOTBALL_GA_ID = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GA_FOOTBALL_ID;
let footballGaReady = false;
export function footballGa(): string | null {
  if (typeof window === "undefined" || !FOOTBALL_GA_ID || !window.gtag) return null;
  if (!footballGaReady) {
    window.gtag("config", FOOTBALL_GA_ID, { send_page_view: false, groups: "football" });
    footballGaReady = true;
  }
  return FOOTBALL_GA_ID;
}

/**
 * The sport an event belongs to: the caller's `sport` when given, else the
 * page's (/football/* is football). Football events that fire off a football
 * path (a claim link, an invite, a league page under /leagues) pass
 * `{ sport: "football" }` so they still reach the football property.
 */
export function eventSport(pathname: string, sport?: Sport): Sport {
  return sport ?? (pathname.startsWith("/football") ? "football" : "baseball");
}

declare global {
  interface Window {
    minilytics?: {
      (cmd: "goal", name: string, props?: Record<string, string | number | boolean>): void;
      (cmd: "ignore"): void;
      (cmd: "identify", identity: MinilyticsIdentity): void;
      /** Calls made before the tracker loaded; it replays them on load. */
      q?: unknown[][];
    };
  }
}

/**Only these, so its database on Cloudflare's free plan
 * holds pageviews plus a few key moments instead of every player touch.
 */
export const MINILYTICS_GOALS: ReadonlySet<string> = new Set([
  "sign_up",
  "league_connected",
  "league_created",
  "pool_join",
  "seat_claimed",
  "sync_page_cta",
  "connect_start",
  "connect_site",
  "connect_error",
  "host_page_cta",
  "trade_page_cta",
  "league_setup_start",
  "go_pro_click",
  "begin_checkout",
  "trial_start",
  "purchase",
]);

/** No email, by design. */
export interface MinilyticsIdentity {
  user_id: string;
  name?: string;
  plan: "pro" | "trial" | "free";
  /** The member in FanRanked admin; */
  url: string;
}

/**Without the
 * queue, goals fired early in a page load were lost: sign_up right after the
 * OAuth redirect, purchase / trial_start on the Stripe return page.
 */
export function minilytics(): NonNullable<Window["minilytics"]> {
  if (!window.minilytics) {
    const q: unknown[][] = [];
    window.minilytics = Object.assign((...args: unknown[]) => void q.push(args), { q }) as NonNullable<Window["minilytics"]>;
  }
  return window.minilytics;
}

let eventSink: ((name: string) => void) | null = null;
let eventsWaiting: string[] = [];

/** Hand every event's name to `sink` (lib/visitTracker.ts), the ones sent before it loaded first. Returns the uninstall. */
export function setEventSink(sink: (name: string) => void): () => void {
  eventSink = sink;
  eventsWaiting.forEach(sink);
  eventsWaiting = [];
  return () => { if (eventSink === sink) eventSink = null; };
}

export function trackEvent(eventName: string, params?: Record<string, string | number | boolean>, opts?: { sport?: Sport }) {
  // The iPhone app's in-app browser and the places we track nobody send no analytics (lib/appView.ts).
  if (typeof window === "undefined" || trackingOff()) return;
  if (MINILYTICS_GOALS.has(eventName)) minilytics()("goal", eventName, params);
  trackAdStep(eventName);
  if (eventSink) eventSink(eventName);
  else if (eventsWaiting.length < 20) eventsWaiting.push(eventName);
  if (!window.gtag) return;
  // Default routing reaches the main property (and any other default-group
  // tag). The football property gets the SAME event, explicitly, whenever it
  // is a football event — so both properties carry the full key-event
  // taxonomy (sign_up, go_pro_click, begin_checkout, purchase, trades, …),
  // each scoped to its own sport's surfaces.
  window.gtag("event", eventName, params);
  if (eventSport(window.location.pathname, opts?.sport) === "football") {
    const id = footballGa();
    if (id) window.gtag("event", eventName, { ...params, send_to: id });
  }
}

// ─── Player touchpoints ──────────────────────────────────────────────────────
//
// One event, player_touch, for every way someone interacts with a specific
// player, so a player's attention can be counted in one place (Admin › Audience
// › Player Touchpoints, and GA4 Explore on event player_touch). Parameters:
//   player_name  the player's name, or his profile slug for a bare link
//   player_id    when the surface knows it
//   touch        what happened (PlayerTouch below)
//   surface      where: a board name or the page area (surfaceFromPath)
// GA4 reports them because player_name, player_id, touch and surface are
// registered as event-scoped custom dimensions (Oct 2026). Profile page
// views are counted from page_view, not here.

export type PlayerTouch =
  | "profile_link" // followed a link to the player's profile
  | "open_row" // expanded his row on a staff board (Dynasty, Prospects, Keeper)
  | "league_card" // opened his card inside a league
  | "search_pick" // picked him from a search result
  | "trade_add" // added him to a trade calculator
  | "vote"; // voted for him

/** The page area a touch happened on: "/rankings/prospects" → "rankings_prospects",
 *  "/leagues/fun/2600010" → "leagues_fun", "/" → "home". Ids and slugs are dropped. */
export function surfaceFromPath(pathname: string): string {
  const parts = pathname.split("?")[0].split("/").filter(Boolean);
  if (parts.length === 0) return "home";
  if (parts[0] === "player") return "player_page";
  if (parts[0] === "football" && parts[1] === "players") return "football_player_page";
  if (parts[0] === "blog") return "blog";
  const kept: string[] = [];
  for (const part of parts.slice(0, 2)) {
    if (/\d/.test(part) || part.length > 24) break;
    kept.push(part);
  }
  return (kept.length ? kept : [parts[0]]).join("_").replace(/[^a-z0-9_]/gi, "_").toLowerCase();
}

// The same touch from two listeners (a tracked link also caught by the
// site-wide link listener) counts once.
const recentTouches = new Map<string, number>();

export function trackPlayerTouch(
  player: { name?: string; id?: string },
  touch: PlayerTouch,
  surface: string = typeof window !== "undefined" ? surfaceFromPath(window.location.pathname) : "unknown",
) {
  const name = player.name?.trim();
  if (!name && !player.id) return;
  // Keyed by slug: a tracked link sends the name, the site-wide listener the
  // profile slug, and the same click must still count once.
  const key = `${name ? generatePlayerSlug(name) : player.id}|${touch}`;
  const now = Date.now();
  if (now - (recentTouches.get(key) ?? 0) < 1500) return;
  recentTouches.set(key, now);
  if (recentTouches.size > 200) recentTouches.clear();
  // The admin splits touches by sport on this prefix; a fixed surface name
  // ("header" search) on a football page must still read as football.
  const onFootball = typeof window !== "undefined" && window.location.pathname.startsWith("/football");
  const where = onFootball && !surface.startsWith("football") ? `football_${surface}` : surface;
  trackEvent("player_touch", {
    touch,
    surface: where,
    ...(name ? { player_name: name.slice(0, 100) } : {}),
    ...(player.id ? { player_id: player.id } : {}),
  });
}

/**
 * A new FanRanked account loaded for the first time on this device (use-auth decides "new" and dedupes).
 * GA4 `sign_up` plus the ad pixels' sign-up (Meta CompleteRegistration, Reddit SignUp, TikTok
 * CompleteRegistration), keyed by the user id so each platform counts it once.
 */
export function trackSignUp(method: string, userId: string) {
  trackEvent("sign_up", { method });
  trackAdConversion({ kind: "signup", key: userId });
}

/** A click or close on one of the site's ads. */
export interface PromoUse { kind: "go_pro" | "league" | "sync" | "account"; placement: string; event: "click" | "close" }
let promoSink: ((use: PromoUse) => void) | null = null;
let promoWaiting: PromoUse[] = [];

/** Count a click or close on an ad (lib/promoCounts.ts). One from before the counter has loaded waits for it. */
export function countPromo(kind: PromoUse["kind"], placement: string, event: PromoUse["event"]): void {
  const use: PromoUse = { kind, placement, event };
  if (promoSink) promoSink(use);
  else if (promoWaiting.length < 20) promoWaiting.push(use);
}

/** Hand every ad click and close to `sink`. A sink, not an import: the counter loads after the page, and this file is
 *  also a league site's, which has no ads. Returns the uninstall. */
export function setPromoSink(sink: (use: PromoUse) => void): () => void {
  promoSink = sink;
  promoWaiting.forEach(sink);
  promoWaiting = [];
  return () => { if (promoSink === sink) promoSink = null; };
}

/** How many explicit Go Pro clicks have been sent: the site-wide link listener skips a click that one already counted. */
let explicitGoProClicks = 0;
export const explicitGoProClickCount = () => explicitGoProClicks;

/**
 * A "go ad-free / Go Pro" CTA was clicked. `placement` identifies the surface
 * (e.g. player_sidebar, home_sidebar, rankings_sidebar), `variant` the format
 * (card/banner), and `plan` the chosen plan (yearly/monthly) so you can compare
 * conversion by location and plan. Mark `go_pro_click` as a Key Event in GA4.
 */
export function trackGoProClick(placement: string, variant?: string, plan?: string) {
  explicitGoProClicks++;
  sendGoProClick(placement, variant, plan, typeof window !== "undefined" ? window.location.pathname : undefined);
}

/** Hears every counted Go Pro click (see setGoProClickSink). */
export type GoProClickSink = (placement: string, pagePath: string | undefined) => void;
let goProClickSink: GoProClickSink | null = null;

/**
 * Hand every counted Go Pro click to `sink` as well: the activity beacon records a signed-in member's clicks for the
 * admin Members list (activityBeacon.ts installGoProClickBeacon). A sink, not an import, because the beacon loads the
 * API client, which imports this file. Called once per click, after the explicit-or-listener dedupe above, so one click
 * is one report. Returns the uninstall.
 */
export function setGoProClickSink(sink: GoProClickSink): () => void {
  goProClickSink = sink;
  return () => {
    if (goProClickSink === sink) goProClickSink = null;
  };
}

export function sendGoProClick(placement: string, variant: string | undefined, plan: string | undefined, pagePath: string | undefined) {
  // A Go Pro click off a Go Pro page usually opens /pro or /supporter: the checkout started there is credited to this
  // placement (goProHandoff.ts).
  rememberGoProPlacement(placement, pagePath);
  countPromo("go_pro", placement, "click");
  try {
    goProClickSink?.(placement, pagePath);
  } catch {
    // telemetry must never break the click
  }
  trackEvent("go_pro_click", {
    placement,
    ...(variant ? { variant } : {}),
    ...(plan ? { plan } : {}),
    // The actual page the click happened on, so "which pages drive Go-Pro
    // clicks" is answerable directly (register `page_path` as an event-scoped
    // custom dimension in GA4).
    ...(pagePath !== undefined ? { page_path: pagePath } : {}),
  });
}

/**
 * A hosted fun-league join that created a new membership (the invite page,
 * /leagues/join/:code, and the One and Done countdown that wraps it). re-joins ("already in") do
 * not fire, so one event is one new entrant.
 */
export function trackPoolJoin(opts: { leagueId: string; leagueKind: string; mode: string; leagueName?: string; source?: string }) {
  trackEvent("pool_join", {
    league_id: opts.leagueId,
    league_kind: opts.leagueKind,
    league_mode: opts.mode,
    league_name: opts.leagueName ?? "",
    source: opts.source ?? "invite_link",
  });
}

// ── League onboarding funnel ─────────────────────────────
// The goal is a league that opens the season with every seat claimed. These
// count the visitors at each stage; /api/admin/leagues/funnel counts the leagues.

/** How the visitor got here: on the site already, from search, straight in, or holding an invite. */
export function arrivalClass(): "onsite" | "search" | "direct" | "invite" {
  try {
    if (/\/leagues\/(join|claim)\//.test(window.location.pathname)) return "invite";
    const ref = document.referrer;
    if (!ref) return "direct";
    const host = new URL(ref).hostname;
    if (/google|bing|duckduckgo|yahoo\.com|ecosia|brave/i.test(host)) return "search";
    if (host === window.location.hostname) return "onsite";
    return "direct";
  } catch { return "direct"; }
}
/** A click on the Host Your League page: hero, bottom, sample, shot, or door-<key>. */
export function trackHostCta(cta: string) { trackEvent("host_page_cta", { cta, arrival: arrivalClass() }); }
export function trackSampleOpen(slug: string) { trackEvent("sample_open", { slug, arrival: arrivalClass() }); }
export function trackSampleNudge(url: string) { trackEvent("sample_nudge", { path: url.slice(0, 80) }); }
export function trackLeagueDoorOpen(door: string) { trackEvent("league_door_open", { door }); }
/** A way to start a league was opened on /leagues/new, from a door there or a link straight to it. Once per visit to the page. */
export function trackLeagueSetupStart(door: string) { trackEvent("league_setup_start", { door }); }
export function trackLeagueWizardStep(step: string, index: number) { trackEvent("league_wizard_step", { step, index }); }
export function trackLeagueCreated(opts: { leagueId: string; source: string; leagueType?: string; scoring?: string; teamCount?: number }) {
  trackEvent("league_created", { league_id: opts.leagueId, source: opts.source, league_type: opts.leagueType ?? "", scoring: opts.scoring ?? "", team_count: opts.teamCount ?? 0 });
  // A member's first league, hosted or connected, is the ad pixels' Lead (Meta Lead, Reddit Lead, TikTok
  // SubmitForm), keyed by the member.
  trackFirstLeague("hosted");
}
export function trackInviteSent(channel: "email" | "link" | "claim" | "card" | "facebook", count = 1) { trackEvent("invite_sent", { channel, count }); }
export function trackInviteOpen(kind: "join" | "claim", leagueId: string) { trackEvent("invite_open", { kind, league_id: leagueId, arrival: arrivalClass() }); }
export function trackSeatClaimed(kind: "join" | "claim", leagueId: string) { trackEvent("seat_claimed", { kind, league_id: leagueId }); }
export function trackWelcomeDone(leagueId: string) { trackEvent("welcome_done", { league_id: leagueId }); }
export function trackDraftScheduled(leagueId: string, mode: string) { trackEvent("draft_scheduled", { league_id: leagueId, mode }); }
export function trackSeasonOpened(leagueId: string, how: "manual" | "draft") { trackEvent("season_opened", { league_id: leagueId, how }); }
export function trackLeagueRolledOver(leagueId: string) { trackEvent("league_rolled_over", { league_id: leagueId }); }
