/**
 * Live Activity rules: what a draft's Lock Screen card says, when it changes, and how Apple is asked to
 * deliver it. Pure. The I/O: server/hosted/liveActivity.ts (tokens), liveActivityPush.ts (the worker),
 * liveActivitySender.ts (APNs).
 *
 * Privacy is built in rather than filtered out. liveActivityState builds the card from named facts, never from an
 * event's payload, and the card has no field for money, a queue, a bid or an offer. An open auction's prices stay in
 * the room with the rest, and a sealed auction also drops who won the last lot: nothing about a bid leaves.
 *
 * Apple's budget: every update here is priority 5 and at most one per LIVE_UPDATE_GAP_MS per card. Priority 10 is
 * spent on this member's own team coming on the clock, and on the one push that starts a card, which is no use late.
 */
import type { AppLiveActivityAttributes, AppLiveActivityState } from "../mobile/appApiLiveActivity";

// ── Tokens ───────────────────────────────────────────────────────────────────

/** Hex, whole bytes. Apple does not promise a length: 32 bytes for a device today, about 80 for a Live Activity. */
export const APNS_TOKEN = /^(?:[0-9a-f]{2}){32,256}$/i;

// ── Switches ─────────────────────────────────────────────────────────────────

export interface LiveActivityEnv {
  APP_FEATURE_LIVE_ACTIVITY?: boolean;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_PRIVATE_KEY?: string;
  APNS_BUNDLE_ID?: string;
}

/** The master switch and every Apple key. With anything missing nothing is sent and the app hides the feature. */
export const liveActivityOn = (env: LiveActivityEnv): boolean =>
  env.APP_FEATURE_LIVE_ACTIVITY === true && !!env.APNS_KEY_ID && !!env.APNS_TEAM_ID && !!env.APNS_PRIVATE_KEY && !!env.APNS_BUNDLE_ID;

// ── Which events move the card ───────────────────────────────────────────────

/** A team coming up: `clock_started` in a snake, `nomination_open` in an auction, `pick_reassigned` after a pick trade. */
const CLOCK_EVENTS: ReadonlySet<string> = new Set(["clock_started", "nomination_open", "pick_reassigned"]);

/** Events that change what the card shows. Anything else (chat, reactions, bids, the auto-draft switch) sends nothing. */
export const LIVE_ACTIVITY_EVENTS: ReadonlySet<string> = new Set([
  ...Array.from(CLOCK_EVENTS),
  "draft_started", "clock_extended", "clock_set", "pick_made", "pick_passed", "paused", "resumed", "undo", "seat_reassigned", "lot_opened", "draft_completed",
]);

export interface LiveEvent { type: string; payload?: unknown }

export const eventsMoveCard = (news: readonly LiveEvent[]): boolean => news.some((e) => LIVE_ACTIVITY_EVENTS.has(e.type));

/** These events include this team coming up for this pick (or lot), not a pick that has since moved on. */
export function cameOnClock(news: readonly LiveEvent[], franchiseId: string, pickNo: number | null): boolean {
  return news.some((e) => {
    if (!CLOCK_EVENTS.has(e.type)) return false;
    const p = (e.payload ?? {}) as { franchiseId?: unknown; pickNo?: unknown; lotNo?: unknown };
    const at = p.pickNo ?? p.lotNo ?? null;
    return p.franchiseId === franchiseId && (at == null || Number(at) === pickNo);
  });
}

// ── The card ─────────────────────────────────────────────────────────────────

export interface LiveDraftFacts {
  status: AppLiveActivityState["status"];
  format: AppLiveActivityState["format"];
  /** The lot's state in an auction, null in a snake. */
  lot: "nominating" | "bidding" | null;
  /** The overall pick, or the lot number in an auction. */
  pickNo: number | null;
  round: number | null;
  /** The pick's place in its round (1 to teamCount); null in an auction. */
  slotInRound: number | null;
  /** Teams in the draft order; null when the draft has no order yet. */
  teamCount: number | null;
  onClock: { franchiseId: string; name: string } | null;
  deadline: Date | string | null;
  lastPick: { pickNo: number; teamName: string; playerName: string | null } | null;
}

/**
 * The card for one member. A lot out for bids shows no team and no clock: a late bid tops an auction's clock up,
 * and bids send nothing, so a countdown here would run out while the bidding went on.
 */
export function liveActivityState(d: LiveDraftFacts, myTurn: boolean, nowMs: number): AppLiveActivityState {
  const running = d.status === "active" && d.lot !== "bidding";
  return {
    status: d.status,
    format: d.format,
    phase: d.lot === "nominating" ? "nominate" : d.lot === "bidding" ? "bid" : "pick",
    pickNo: d.pickNo,
    round: d.round,
    slotInRound: d.slotInRound,
    teamCount: d.teamCount,
    onClock: d.lot === "bidding" ? null : d.onClock,
    myTurn: running && myTurn,
    deadline: running && d.deadline ? new Date(d.deadline).toISOString() : null,
    lastPick: d.format === "sealed" ? null : d.lastPick,
    serverNow: new Date(nowMs).toISOString(),
  };
}

// ── What to do for one card ──────────────────────────────────────────────────

/** Fewest milliseconds between two ordinary updates on one card. A burst of auto-picks reads as one update. */
export const LIVE_UPDATE_GAP_MS = 10_000;
/** iOS ends an activity after 8 hours and takes it off the Lock Screen by 12, so its token is dead past that. */
export const LIVE_TOKEN_MAX_AGE_MS = 12 * 3_600_000;

export type LivePlan =
  /** Nothing to say: move the cursor. */
  | { do: "skip" }
  /** Too soon: leave the cursor, and the newest state goes out once the gap has passed. */
  | { do: "wait" }
  /** The registration is over: delete it, sending nothing. */
  | { do: "drop" }
  /** `last`: delete the registration after this push. */
  | { do: "send"; event: "start" | "update" | "end"; high: boolean; last: boolean };

export interface LivePlanInput {
  member: boolean;
  status: string;
  hasUpdateToken: boolean;
  hasStartToken: boolean;
  /** The push-to-start already went out. */
  started: boolean;
  /** Since the token last arrived. */
  ageMs: number;
  /** Null before the first push. */
  sinceLastPushMs: number | null;
  /** The events since this card's cursor change what it shows. */
  moved: boolean;
  /** This member's own team just came on the clock. */
  myMoment: boolean;
}

export function liveActivityPlan(a: LivePlanInput): LivePlan {
  if (!a.member) return { do: "drop" };
  if ((a.hasUpdateToken || a.started) && a.ageMs > LIVE_TOKEN_MAX_AGE_MS) return { do: "drop" };
  if (a.status === "complete") return a.hasUpdateToken ? { do: "send", event: "end", high: false, last: true } : { do: "drop" };
  if (!a.moved) return { do: "skip" };
  if (a.hasUpdateToken) {
    if (!a.myMoment && a.sinceLastPushMs != null && a.sinceLastPushMs < LIVE_UPDATE_GAP_MS) return { do: "wait" };
    return { do: "send", event: "update", high: a.myMoment, last: false };
  }
  // A follower with no activity yet: the first time the running draft moves, Apple starts it from here.
  if (a.status === "active" && a.hasStartToken && !a.started) return { do: "send", event: "start", high: true, last: false };
  return { do: "skip" };
}

// ── What Apple gets ──────────────────────────────────────────────────────────

/** The Swift struct's name: iOS matches a push-to-start to the app's ActivityAttributes by it. */
export const LIVE_ACTIVITY_ATTRIBUTES_TYPE = "DraftActivityAttributes";

const UPDATE_KEEP_MS = 5 * 60_000;
/** A short clock can run out before the tick reaches it, and a past expiry would tell Apple to drop the push. */
const HIGH_KEEP_MS = 30_000;
const END_KEEP_MS = 3_600_000;
/** How long a finished draft's card stays on the Lock Screen. */
const END_SHOWS_MS = 15 * 60_000;
/** A clock this long past its deadline with no update reads as stale on the card. */
const STALE_GRACE_MS = 60_000;

export interface LivePush {
  priority: 5 | 10;
  /** Unix seconds: when Apple stops trying. */
  expiration: number;
  body: { aps: Record<string, unknown> };
}

const seconds = (ms: number) => Math.floor(ms / 1000);

export function liveActivityPush(input: {
  event: "start" | "update" | "end";
  high: boolean;
  state: AppLiveActivityState;
  attributes: AppLiveActivityAttributes;
  /** Apple requires one on a start. */
  alert: { title: string; body: string };
  nowMs: number;
}): LivePush {
  const { event, high, state, attributes, alert, nowMs } = input;
  const deadline = state.deadline ? Date.parse(state.deadline) : null;
  const aps: Record<string, unknown> = { timestamp: seconds(nowMs), event, "content-state": state };
  if (event === "end") aps["dismissal-date"] = seconds(nowMs + END_SHOWS_MS);
  else if (deadline != null) aps["stale-date"] = seconds(deadline + STALE_GRACE_MS);
  if (event === "start") Object.assign(aps, { "attributes-type": LIVE_ACTIVITY_ATTRIBUTES_TYPE, attributes, alert });
  // Your own pick is worth delivering until its clock runs out; anything else is replaced by the next update.
  const keepUntil = event === "end" ? nowMs + END_KEEP_MS : high && deadline != null ? Math.max(deadline, nowMs + HIGH_KEEP_MS) : nowMs + UPDATE_KEEP_MS;
  return { priority: high ? 10 : 5, expiration: seconds(keepUntil), body: { aps } };
}
