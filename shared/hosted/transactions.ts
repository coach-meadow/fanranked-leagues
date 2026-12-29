/**
 * Transaction pipeline rules (dynasty build plan 1.4, Sep 2 2026). Pure
 * module shared by server and client: the one state machine every roster
 * move runs on, and the review policy a league chooses for trades.
 *
 *   proposed -> review -> approved -> executed -> reversed
 *            \-> rejected / expired
 *
 * Adds, drops, and commissioner edits execute on the spot and land as
 * `executed`. Waiver claims sit `proposed` until the run, then `executed`
 * or `rejected`. Trades go `proposed` while offers are out, `review` once
 * every side accepts, and the review policy decides the rest.
 */
import { etDate, etMidnightMs, hoursText, spanText } from "./etTime";
import { wholeNumberProblem } from "./wholeNumber";
import { fieldAt, spreadOf } from "./jsonRead";
import { andList } from "../words";

export const TX_KINDS = ["add", "drop", "add_drop", "waiver", "trade", "commissioner"] as const;
export type TxKind = typeof TX_KINDS[number];

export const TX_STATUSES = ["proposed", "review", "approved", "executed", "rejected", "reversed", "expired"] as const;
export type TxStatus = typeof TX_STATUSES[number];

export const TX_STATUS_LABELS: Record<TxStatus, string> = {
  proposed: "Proposed", review: "Under review", approved: "Approved", executed: "Done",
  rejected: "Rejected", reversed: "Reversed", expired: "Expired",
};

/** A closed trade's ledger row says how it closed (T14, Oct 10 2026): one `rejected` status covers several endings. */
export function txStatusLabel(kind: string, status: string, reason?: string | null): string {
  if (kind === "trade" && status === "rejected") {
    const r = String(reason ?? "");
    if (r.startsWith("vetoed")) return "Vetoed";
    if (r === "countered") return "Countered";
    if (r === "withdrawn") return "Withdrawn";
    if (r === "declined") return "Declined";
    if (r.startsWith("taken")) return "Taken";
    if (r.startsWith("closed")) return "Closed";
  }
  return TX_STATUS_LABELS[status as TxStatus] ?? status;
}

export const TX_KIND_LABELS: Record<TxKind, string> = {
  add: "Add", drop: "Drop", add_drop: "Add and drop", waiver: "Waiver claim", trade: "Trade", commissioner: "Commissioner edit",
};

/** Legal moves of the state machine. */
const NEXT: Record<TxStatus, TxStatus[]> = {
  proposed: ["review", "approved", "executed", "rejected", "expired"],
  review: ["approved", "executed", "rejected", "expired", "proposed"],
  approved: ["executed", "rejected"],
  executed: ["reversed"],
  rejected: [],
  reversed: [],
  expired: [],
};
export function canTransition(from: TxStatus, to: TxStatus): boolean {
  return (NEXT[from] ?? []).includes(to);
}

// ── Review policy ───────────────────────────────────────────────────────────

export const REVIEW_MODES = ["none", "commissioner", "vote", "window"] as const;
export type ReviewMode = typeof REVIEW_MODES[number];
// "No review" and "Commissioner review" are the setup wizard's names: the old "Instant on acceptance" and
// "Commissioner approves" said a trade moves at once and that the commissioner must approve, and neither is so.
export const REVIEW_MODE_LABELS: Record<ReviewMode, string> = {
  none: "No review",
  commissioner: "Commissioner review",
  vote: "League vote",
  window: "Timed window",
};

/**
 * A review's name with its hours where the hours are part of it: "24-hour window" on the
 * setup card, Review, the rules summary and the Rules tab; the other reviews' names as they are. League Settings'
 * select keeps "Timed window", since its hours field sits beside it.
 */
export function reviewModeName(p: { mode: ReviewMode; windowHours: number }): string {
  return p.mode === "window" ? `${p.windowHours}-hour window` : REVIEW_MODE_LABELS[p.mode];
}

export interface ReviewPolicy {
  mode: ReviewMode;
  /** Vote mode: veto votes from uninvolved teams that kill the trade. */
  votesToVeto: number;
  /** Vote and window modes: hours the trade waits before it goes through. */
  windowHours: number;
  /** Commissioner mode (WP6 6.2, D7): hours the commissioner has to decide; with no decision the trade goes through. */
  reviewHours: number;
}

export const DEFAULT_REVIEW_POLICY: ReviewPolicy = { mode: "none", votesToVeto: 4, windowHours: 48, reviewHours: 72 };

/**
 * The trade review every new league is created with, stored
 * explicitly, and each mode's standard hours. DEFAULT_REVIEW_POLICY stays what a league with nothing stored runs on,
 * so leagues made before this keep their behaviour.
 */
export const STANDARD_REVIEW_HOURS = { none: null, window: 24, vote: DEFAULT_REVIEW_POLICY.windowHours, commissioner: DEFAULT_REVIEW_POLICY.reviewHours } as const satisfies Record<ReviewMode, number | null>;
export const NEW_LEAGUE_REVIEW = { review: "window", windowHours: STANDARD_REVIEW_HOURS.window } as const;

/**
 * The Review Window hours League Settings shows once a review is picked. Only a vote and a timed window
 * run on windowHours: a league that never stored its hours starts either on that review's standard, as the setup wizard
 * does. `keep` is true once the league stored hours or the commissioner typed some, and those stay. Commissioner Review
 * and No Review leave the field alone (the commissioner's window is reviewHours), so a later vote does not inherit
 * another review's standard.
 */
export function windowHoursOnPick(next: ReviewMode, current: string, keep: boolean): string {
  if (keep || (next !== "window" && next !== "vote")) return current;
  return String(STANDARD_REVIEW_HOURS[next]);
}

export function resolveReviewPolicy(settings: unknown): ReviewPolicy {
  const t = spreadOf(fieldAt(settings, "trades"));
  const mode: ReviewMode = (REVIEW_MODES as readonly unknown[]).includes(t.review) ? (t.review as ReviewMode) : "none";
  return {
    mode,
    votesToVeto: Math.max(1, Math.min(VOTES_TO_VETO_MAX, Number(t.votesToVeto ?? DEFAULT_REVIEW_POLICY.votesToVeto) || DEFAULT_REVIEW_POLICY.votesToVeto)),
    windowHours: Math.max(1, Math.min(REVIEW_WINDOW_HOURS_MAX, Number(t.windowHours ?? DEFAULT_REVIEW_POLICY.windowHours) || DEFAULT_REVIEW_POLICY.windowHours)),
    reviewHours: Math.max(1, Math.min(REVIEW_WINDOW_HOURS_MAX, Number(t.reviewHours ?? DEFAULT_REVIEW_POLICY.reviewHours) || DEFAULT_REVIEW_POLICY.reviewHours)),
  };
}

/** Hours a trade under this policy waits: the commissioner's review window, or the vote or timed window. None for instant leagues. */
export function reviewWindowHours(policy: ReviewPolicy): number | null {
  if (policy.mode === "commissioner") return policy.reviewHours;
  if (policy.mode === "vote" || policy.mode === "window") return policy.windowHours;
  return null;
}

/**
 * Trades move at the day boundary: a trade never goes through mid-day. Once every team has
 * accepted and any review has ended, the players move five minutes past the next Eastern midnight, the same
 * boundary a next-day add runs at, so the trade day's stats stay with the teams that had the players. A live
 * draft is the one exception: a pick traded on the clock moves at once.
 */
export const TRADE_DAY_NOTE = "Players move after midnight Eastern, so today's stats stay with their current teams.";
/**
 * The clock time a trade waiting for the day goes through, as the trade page and the Accept sheet say it: the day boundary's run, `dayBoundaryRunAt` in waivers.ts (five past Eastern
 * midnight). acceptNextSteps.test.ts fails if the two ever disagree.
 */
export const TRADE_GOES_THROUGH_AT = "12:05 AM ET";
export function tradeHeldToNextDay(state: string | null | undefined): boolean {
  return state !== "drafting";
}

/**
 * Does a trade skip the league's review because it trades only the running draft's own picks? A pick trade made in the room on draft day goes through at once, with no league vote or
 * commissioner review, so the picks move before they come up; the commissioner can still reverse it. True when the
 * league is drafting, a draft that runs on the season's pick rows is active or paused (`draftSeason`, the league's
 * season), and every asset is a pick of that season with no condition on it. A trade with a player, a future pick,
 * swap rights, FAAB, cap space or a drop keeps the league's review. Pure.
 */
export function liveDraftPickTrade(
  state: string | null | undefined,
  draftSeason: number | null,
  assets: readonly { kind: string; condition?: unknown }[],
  pickSeasonOf: (asset: { kind: string }) => number | null | undefined,
): boolean {
  if (state !== "drafting" || draftSeason == null || assets.length === 0) return false;
  return assets.every((a) => a.kind === "pick" && !a.condition && pickSeasonOf(a) === draftSeason);
}

/** The league chat line for a pick trade that skipped the review (liveDraftPickTrade). */
export const liveDraftPickTradeLine = (teams: string): string =>
  `A trade of draft picks between ${teams} went through at once: picks traded during the draft skip the league's review. The commissioner can reverse it.`;
/** How late after midnight the 15-minute trade sweep may see a review that ended the day before and still move it that day. */
const LATE_SWEEP_GRACE_MS = 60 * 60_000;
/**
 * The day a trade goes through (Eastern, YYYY-MM-DD): the day after the review ended (`finalMs`, the sweep time
 * `nowMs` when the trade is final the moment it is decided). A window that closed just before midnight and is seen by
 * the 15-minute sweep within the first hour of the next day takes effect that day; later than that (the job was down)
 * it waits for the next midnight, so players never move mid-day.
 */
export function tradeEffectiveOn(nowMs: number, finalMs: number = nowMs): string {
  const due = etDate(Math.min(finalMs, nowMs), 1);
  if (due === etDate(nowMs) && nowMs < etMidnightMs(due) + LATE_SWEEP_GRACE_MS) return due;
  return etDate(nowMs, 1);
}

/** WP6 6.1: an accepted trade that keeps failing to go through closes this long after its first failure; its notice names the day. */
export const BLOCKED_TRADE_EXPIRY_MS = 3 * 86_400_000;

const reviewSpan = (p: ReviewPolicy) => spanText(p.mode === "commissioner" ? p.reviewHours : p.windowHours);

/**
 * What happens once a team accepts (trade storyboard T11; trade flow respec, D-Sheets and P-Accept): who still has to
 * accept, the league's review and how long it runs, when it goes through, and the drops that land with it. `steps` is the
 * Accept sheet's What Happens Next list, `line` the phone sheet's one line. `waitingOn` names the other teams yet to
 * accept; `vetoes` is the server's count for this deal (vetoesNeeded over the eligible voters), the setting the fallback.
 */
export function acceptNextSteps(settings: unknown, waitingOn: string[], drops: string[], vetoes?: number | null): { steps: string[]; line: string } {
  const p = resolveReviewPolicy(settings);
  const span = reviewSpan(p);
  const at = TRADE_GOES_THROUGH_AT;
  const n = vetoes ?? p.votesToVeto;
  const dropped = drops.length ? `${andList(drops)} ${drops.length === 1 ? "is" : "are"} dropped when it goes through, not before.` : null;
  const wait = waitingOn.length ? `${andList(waitingOn)} still ${waitingOn.length === 1 ? "has" : "have"} to accept.` : null;
  const review = p.mode === "commissioner" ? [`The commissioner has up to ${span} to review it.`, `Once approved, it goes through at ${at}.`]
    : p.mode === "vote" ? [`The league votes for up to ${span}. ${n} veto${n === 1 ? "" : "es"} stop${n === 1 ? "s" : ""} it.`, `If it passes, it goes through at ${at}.`]
    : p.mode === "window" ? [`The commissioner has ${span} to stop it.`, `Then it goes through at ${at}.`]
    : [`It goes through at ${at}.`];
  const steps = [wait, ...review, dropped].filter((x): x is string => !!x);
  const dropShort = drops.length ? `, and ${andList(drops)} ${drops.length === 1 ? "is" : "are"} dropped then` : "";
  const line = p.mode === "commissioner" ? `The commissioner has up to ${span}. Once approved it goes through at ${at}${dropShort}.`
    : p.mode === "vote" ? `The league votes for up to ${span}. If it passes it goes through at ${at}${dropShort}.`
    : p.mode === "window" ? `The commissioner has ${span} to stop it. Then it goes through at ${at}${dropShort}.`
    : `It goes through at ${at}${dropShort}.`;
  return { steps, line: `${wait ? `${wait} ` : ""}${line} Accepting can't be undone.` };
}

/** The same, as one note under the trade page's Accept button (D-Offer's Your Move). */
export function acceptNote(settings: unknown, waitingOn: string[]): string {
  const p = resolveReviewPolicy(settings);
  const span = reviewSpan(p);
  const at = TRADE_GOES_THROUGH_AT;
  const first = waitingOn.length ? `${andList(waitingOn)} still ${waitingOn.length === 1 ? "has" : "have"} to accept too. ` : "";
  const rest = p.mode === "commissioner" ? `If you accept, the commissioner has up to ${span} to review it. Once it is approved it goes through at ${at}.`
    : p.mode === "vote" ? `If you accept, the league votes for up to ${span}. Unless ${p.votesToVeto} veto${p.votesToVeto === 1 ? "" : "es"} stop it, it goes through at ${at} after the vote.`
    : p.mode === "window" ? `If you accept, the commissioner has ${span} to stop it. Then it goes through at ${at}.`
    : `If you accept, it goes through at ${at}.`;
  return `${first}${rest} Accepting can't be undone.`;
}

/** The same, shortest, above the phone page's answer bar (P-Offer). */
export function acceptBarNote(settings: unknown): string {
  const p = resolveReviewPolicy(settings);
  if (p.mode === "commissioner") return "Accepting sends it to the commissioner. It can't be undone.";
  if (p.mode === "vote") return "Accepting sends it to a league vote. It can't be undone.";
  if (p.mode === "window") return `Accepting starts a ${spanText(p.windowHours)} review. It can't be undone.`;
  return `Accepting means it goes through at ${TRADE_GOES_THROUGH_AT}. It can't be undone.`;
}

/**
 * What a review does with an accepted trade, said on every card and summary that names the review. With No Review a trade accepted Tue 9 pm goes through at once and takes effect Wed; with the 24-hour
 * window it goes through Wed 9 pm and takes effect Thu. Every trade takes effect the next day, never mid-day
 * (tradeEffectiveOn). `lockUnit` is what a weekly or period lineup lock covers (rules.ts windowLockUnit), null for a
 * daily league: a trade whose next day falls inside a locked week waits for the next week to start (the trade sweep's
 * re-park); preseason, with no current week, it takes the next day. A trade during a live draft moves at once
 * (tradeHeldToNextDay); the cards leave that exception out.
 */
export function reviewPolicySummary(p: Pick<ReviewPolicy, "mode" | "votesToVeto" | "windowHours" | "reviewHours">, opts: { lockUnit?: string | null } = {}): string {
  const u = opts.lockUnit;
  const effect = u ? `takes effect the next day, or when the next ${u} starts if lineups are locked for the ${u} by then` : "takes effect the next day";
  const n = p.votesToVeto;
  if (p.mode === "window") return `Everyone gets ${hoursText(p.windowHours)} to see an accepted trade, and the commissioner can stop it. Then it goes through and ${effect}.`;
  if (p.mode === "commissioner") return `The commissioner has ${hoursText(p.reviewHours)} to approve or veto an accepted trade. Once approved, or with no decision by then, it goes through and ${effect}.`;
  if (p.mode === "vote") return `Managers outside the trade vote for ${hoursText(p.windowHours)}, and ${n} veto${n === 1 ? "" : "es"} block${n === 1 ? "s" : ""} it. Otherwise it goes through when the vote closes, or sooner once enough vetoes can no longer come in, and ${effect}.`;
  return `A trade goes through as soon as every team in it accepts and ${effect}.`;
}

/** Hints under the trade fields; the setup wizard and League Settings show the same words. */
export const TRADE_FIELD_HINTS = {
  window: "Hours everyone has to see an accepted trade.",
  vote: "Hours the other managers have to vote.",
  commissioner: "Hours you have to decide. With no decision by then, the trade goes through. You get a reminder a day before.",
  // 0 means no limit only on the trade counts; a 0-day reversal window means every reversal needs a flag.
  reversalDays: "Managers can flag a trade until this ends. After that the commissioner can reverse it only if it was flagged, so at 0 a trade has to be flagged before it goes through.",
  tradeCount: "0 = no limit.",
} as const;

/** The trade page link every trade notice carries (trade engine plan 3.3). */
export const tradeUrl = (leagueId: string, tradeId: string) => `/leagues/fun/${leagueId}?tab=league&trade=${tradeId}`;
/** Where a claim notice lands (WAIV-3): the league's Waivers screen. */
export const waiversUrl = (leagueId: string) => `/leagues/fun/${leagueId}?tab=league&view=waivers`;

/** Hours an unanswered offer stays open (settings.trades.expiryHours, 12-240, default 72). */
export const DEFAULT_OFFER_EXPIRY_HOURS = 72;
export const OFFER_EXPIRY_HOURS = { min: 12, max: 240 } as const;
/** Most hours a review window runs, and most votes a veto can take (settings.trades). */
export const REVIEW_WINDOW_HOURS_MAX = 240;
export const VOTES_TO_VETO_MAX = 30;
/** Most seasons of cap space a trade may move (settings.trades.capSpaceSeasons). */
export const CAP_SPACE_SEASONS_MAX = 5;
/**
 * Cap Space Trade Limit: the most a team's cap may go up or down in one
 * season from cap space trades, all of them added up. 0, the default, is no limit.
 */
export const CAP_SPACE_LIMIT_MAX = 10_000;
export function capSpaceLimitOf(settings: unknown): number {
  const n = Number(fieldAt(settings, "trades", "capSpaceLimit"));
  return Number.isFinite(n) && n > 0 ? Math.min(CAP_SPACE_LIMIT_MAX, Math.floor(n)) : 0;
}
export function offerExpiryHours(settings: unknown): number {
  const h = Number(fieldAt(settings, "trades", "expiryHours"));
  return Number.isFinite(h) && h > 0 ? Math.max(OFFER_EXPIRY_HOURS.min, Math.min(OFFER_EXPIRY_HOURS.max, Math.round(h))) : DEFAULT_OFFER_EXPIRY_HOURS;
}
/** When an offer made at `nowMs` expires under the league's setting. */
export function offerExpiresAtMs(settings: unknown, nowMs: number): number {
  return nowMs + offerExpiryHours(settings) * 3_600_000;
}
/** TR11: an expiry a request asks for, kept inside Offer Expiry's range (12 to 240 hours from now). */
export function clampOfferExpiresAtMs(requestedMs: number, nowMs: number): number {
  return Math.max(nowMs + OFFER_EXPIRY_HOURS.min * 3_600_000, Math.min(nowMs + OFFER_EXPIRY_HOURS.max * 3_600_000, requestedMs));
}

/** The highest each trade limit may be set. Every limit's lowest is 0, which means no limit. */
export const TRADE_LIMITS = { perSeasonLimit: 200, perPairLimit: 50, reversalDays: 365 } as const;
/** A new league's trade limits: none per season or pair, and a 14-day reversal window. */
export const TRADE_DEFAULTS = { perSeasonLimit: 0, perPairLimit: 0, reversalDays: 14 } as const;

/** Trade limits and the reversal window a league sets (settings.trades). */
export interface TradeLimits { perSeasonLimit: number; perPairLimit: number; reversalDays: number }
export function resolveTradeLimits(settings: unknown): TradeLimits {
  const t = spreadOf(fieldAt(settings, "trades"));
  const n = (v: unknown, d: number, max: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? Math.min(max, Math.floor(x)) : d; };
  return {
    perSeasonLimit: n(t.perSeasonLimit, TRADE_DEFAULTS.perSeasonLimit, TRADE_LIMITS.perSeasonLimit),
    perPairLimit: n(t.perPairLimit, TRADE_DEFAULTS.perPairLimit, TRADE_LIMITS.perPairLimit),
    reversalDays: n(t.reversalDays, TRADE_DEFAULTS.reversalDays, TRADE_LIMITS.reversalDays),
  };
}

/**
 * TR13: when a manager may flag a trade for a dispute: while it is open or accepted, and after it goes through for as
 * long as the commissioner can still reverse it (the Reversal Window). A flag filed in time keeps the trade reversible
 * after the window closes (tradeGovernance.reversalProblem); at 0 days a trade has to be flagged before it goes through.
 */
export function tradeFlagOpen(t: { status: string; executedAt?: Date | string | null }, settings: unknown, nowMs: number): boolean {
  if (t.status === "offered" || t.status === "accepted") return true;
  if (t.status !== "executed" || !t.executedAt) return false;
  return nowMs - new Date(t.executedAt).getTime() <= resolveTradeLimits(settings).reversalDays * 86_400_000;
}
/** What a manager hears flagging a trade that went through longer ago than the Reversal Window. */
export const FLAG_WINDOW_CLOSED = "This trade went through longer ago than the league's Reversal Window, so it can no longer be flagged.";

export function validateReviewPolicy(input: unknown): string | null {
  if (input == null) return null;
  const v = input as Record<string, unknown>;
  if (v.review != null && !(REVIEW_MODES as readonly unknown[]).includes(v.review)) return "Trade Review must be no review, commissioner review, league vote or a timed window.";
  // Each number is worded with the setup wizard's label. The vote window and the commissioner's review
  // hours are both "Review Window": a league shows only the one its review mode uses.
  const counts = wholeNumberProblem("Votes to Veto", v.votesToVeto, 1, VOTES_TO_VETO_MAX)
    ?? wholeNumberProblem("Review Window", v.windowHours, 1, REVIEW_WINDOW_HOURS_MAX, "hours")
    ?? wholeNumberProblem("Review Window", v.reviewHours, 1, REVIEW_WINDOW_HOURS_MAX, "hours")
    // Trade engine plan: the rest of settings.trades.
    ?? wholeNumberProblem("Offer Expiry", v.expiryHours, OFFER_EXPIRY_HOURS.min, OFFER_EXPIRY_HOURS.max, "hours");
  if (counts) return counts;
  if (v.confidence != null && !(["conservative", "balanced", "aggressive"] as unknown[]).includes(v.confidence)) return "Trade Value Confidence must be one of the listed choices.";
  if (v.lens != null && !(["staff", "league"] as unknown[]).includes(v.lens)) return "Verdict Basis must be one of the listed choices.";
  for (const [k, label] of [["shopToMany", "Shop an Offer to Several Teams"], ["nextSeasonFaab", "Trade Next Season's FAAB"], ["tradeAdds", "Trade Adds"]]) if (v[k] != null && typeof v[k] !== "boolean") return `${label} must be on or off.`;
  const limits = wholeNumberProblem("Seasons of Cap Space Tradeable", v.capSpaceSeasons, 1, CAP_SPACE_SEASONS_MAX)
    ?? wholeNumberProblem("Cap Space Trade Limit", v.capSpaceLimit, 0, CAP_SPACE_LIMIT_MAX)
    ?? wholeNumberProblem("Trades per Team per Season", v.perSeasonLimit, 0, TRADE_LIMITS.perSeasonLimit)
    ?? wholeNumberProblem("Trades per Pair per Season", v.perPairLimit, 0, TRADE_LIMITS.perPairLimit)
    ?? wholeNumberProblem("Reversal Window", v.reversalDays, 0, TRADE_LIMITS.reversalDays, "days");
  if (limits) return limits;
  if (v.conditions != null && (!Array.isArray(v.conditions) || v.conditions.some((k: unknown) => !(["finish", "protect", "usage", "swap"] as unknown[]).includes(k)))) return "Pick Conditions must be finish upgrades, top-N protection, games played upgrades or swap rights.";
  return null;
}

/** What a trade's review record carries. */
export interface ReviewState {
  mode: ReviewMode;
  /** franchiseId -> vote. Only uninvolved teams vote. */
  votes: Record<string, "approve" | "veto">;
  /** ISO time the window closes (vote and window modes). */
  windowEndsAt: string | null;
  resolvedBy?: string | null;
  reason?: string | null;
}

export function openReviewState(policy: ReviewPolicy, nowMs: number): ReviewState {
  // Commissioner mode carries a window too (WP6 6.2): the reminder and the no-decision approval key off it.
  const hours = reviewWindowHours(policy);
  return { mode: policy.mode, votes: {}, windowEndsAt: hours != null ? new Date(nowMs + hours * 3_600_000).toISOString() : null };
}

/**
 * Decide a trade under review. Vote mode: enough vetoes (vetoesNeeded) kill it at once;
 * once vetoes can no longer reach the threshold it is approved; otherwise
 * it waits for the window. Window mode: the window elapsing approves it.
 * Commissioner mode: a person resolves it inside the window; a window that
 * ends with no decision approves it. A commissioner review
 * opened before windows existed (no windowEndsAt) waits for the person.
 */
export function reviewOutcome(policy: ReviewPolicy, review: ReviewState, eligibleVoters: number, nowMs: number): "approved" | "rejected" | "pending" {
  if (review.mode === "none") return "approved";
  const windowOver = review.windowEndsAt != null && Date.parse(review.windowEndsAt) <= nowMs;
  if (review.mode === "commissioner") return windowOver ? "approved" : "pending";
  if (review.mode === "vote") {
    const { vetoes, approves } = voteCounts(review.votes);
    // Nobody may vote (every other manager runs a team in the deal): nothing can stop it, so it waits out the window.
    if (eligibleVoters <= 0) return windowOver ? "approved" : "pending";
    const need = vetoesNeeded(policy, eligibleVoters);
    if (vetoes >= need) return "rejected";
    const undecided = Math.max(0, eligibleVoters - vetoes - approves);
    if (vetoes + undecided < need) return "approved";
    return windowOver ? "approved" : "pending";
  }
  return windowOver ? "approved" : "pending";
}

/**
 * Vetoes that block a trade under a league vote: the league's Votes to Veto, capped at the managers
 * who may vote. With fewer voters than the setting, the old threshold could never be reached, so the trade was
 * approved the moment it entered review. Now every eligible voter vetoing blocks it, and until they vote it waits.
 */
export function vetoesNeeded(policy: Pick<ReviewPolicy, "votesToVeto">, eligibleVoters: number): number {
  return Math.max(1, Math.min(policy.votesToVeto, Math.floor(eligibleVoters)));
}

/**
 * The most Votes to Veto a league of `teamCount` can use: the managers outside a two-team trade, at least
 * one and never above VOTES_TO_VETO_MAX. More could never be reached; vetoesNeeded caps it the same way at run time.
 */
export function votesToVetoMax(teamCount: number): number {
  return Math.max(1, Math.min(VOTES_TO_VETO_MAX, teamCount - 2));
}

/**
 * TR1: a league vote is over once its window has ended or the trade was approved and waits for its day boundary
 * (payload.effectiveOn). A vote after that would change nothing the league was told, so the engine refuses it.
 */
export function tradeVoteClosed(review: Pick<ReviewState, "windowEndsAt"> | null | undefined, payload: unknown, nowMs: number): boolean {
  if ((payload as { effectiveOn?: unknown } | null)?.effectiveOn) return true;
  return review?.windowEndsAt != null && Date.parse(review.windowEndsAt) <= nowMs;
}
/** What a manager hears when voting has closed. */
export const VOTE_CLOSED_MESSAGE = "Voting on this trade has closed.";

/** An open offer whose deadline has passed: no Accept, Counter or Reject, even before the sweep marks it expired. */
export function offerExpired(trade: { status: string; expiresAt: Date | string | null | undefined }, nowMs: number): boolean {
  return trade.status === "offered" && trade.expiresAt != null && new Date(trade.expiresAt).getTime() <= nowMs;
}

/** Every status a trade row holds (hosted_trades.status). `offered` is open; `accepted` waits on review or a lineup lock. */
export const TRADE_STATUSES = ["offered", "accepted", "executed", "declined", "countered", "withdrawn", "expired", "vetoed", "reversed", "closed", "taken"] as const;
export type TradeStatus = typeof TRADE_STATUSES[number];

/** A trade's status as its chip reads (trade storyboard T15: Title Case, never upper case). */
export const TRADE_STATUS_LABELS: Record<TradeStatus, string> = {
  offered: "Open", accepted: "Under Review", executed: "Executed", declined: "Declined", countered: "Countered", withdrawn: "Withdrawn",
  expired: "Expired", vetoed: "Vetoed", reversed: "Reversed", closed: "Closed", taken: "Taken",
};
/** An accepted trade held only for the day boundary, or for a weekly league's next lineups, is not under review (TRADE-15): its chip says when it goes through. */
export const tradeStatusLabel = (s: string, heldFor?: string | null) => (s === "accepted" && heldFor === "day" ? "Goes Through at Midnight" : s === "accepted" && heldFor === "week" ? "Goes Through Next Week" : (TRADE_STATUS_LABELS as Record<string, string>)[s] ?? s.charAt(0).toUpperCase() + s.slice(1));

/**
 * May the trade sweep try a blocked trade again now (respec Must Fix 10)? A trade that could not go through
 * (`payload.blocked`) is tried again only at the nightly run, five minutes past the Eastern midnight after its last
 * failure, so it never goes through mid-afternoon. A trade that is not blocked is always due.
 */
export function blockedRetryDue(blocked: { at?: string | null } | null | undefined, nowMs: number): boolean {
  const at = blocked?.at ? Date.parse(blocked.at) : NaN;
  if (!Number.isFinite(at)) return true;
  return nowMs >= etMidnightMs(etDate(at, 1)) + 5 * 60_000;
}

/**
 * An accepted trade waiting on a commissioner, a league vote or a review window. Once the review ended (approved, or the
 * window ran out) the trade is final and waits only for its day (`payload.effectiveOn`, holdTrade): it is no longer
 * under review (respec Should Fix 12), so no Approve button and no "review closes soon" reminder.
 */
export const tradeUnderReview = (status: string, review: ReviewState | null | undefined, payload?: unknown): boolean =>
  status === "accepted" && !!review?.mode && review.mode !== "none" && !(payload as { effectiveOn?: unknown } | null)?.effectiveOn;

/** Hours left in a review window, for copy like "closes in 31h". */
export function hoursLeft(review: ReviewState | null | undefined, nowMs: number): number | null {
  if (!review?.windowEndsAt) return null;
  return Math.max(0, Math.ceil((Date.parse(review.windowEndsAt) - nowMs) / 3_600_000));
}

/** A league vote's tally: approves and vetoes cast so far. Who cast them stays with the caller. */
export function voteCounts(votes: Readonly<Record<string, string>> | null | undefined): { approves: number; vetoes: number } {
  const all = Object.values(votes ?? {});
  return { approves: all.filter((v) => v === "approve").length, vetoes: all.filter((v) => v === "veto").length };
}

/** The viewer's vote: the acting team's, else the first of the other teams they run that voted; null without a team. */
export function myVoteOf(votes: Readonly<Record<string, string>> | null | undefined, mine: string | null | undefined, owned: readonly string[]): string | null {
  if (!mine) return null;
  const v = votes ?? {};
  return v[mine] ?? owned.map((id) => v[id]).find(Boolean) ?? null;
}

/**
 * The line under a ledger move, ready to print (moved from the website's TransactionLedger, Nov 13 2026, unchanged):
 * where a trade under review stands, or the reason a decided one carries (a veto's, a reversal's).
 */
export function ledgerFootnote(status: string, review: { mode?: string | null; hoursLeft?: number | null; votes?: Readonly<Record<string, string>> | null; reason?: string | null } | null | undefined): string | null {
  const r = review ?? {};
  if (status === "review") {
    if (r.mode === "vote") {
      const { vetoes, approves } = voteCounts(r.votes);
      return `League vote: ${vetoes} veto${vetoes === 1 ? "" : "es"}, ${approves} approve${approves === 1 ? "" : "s"}${r.hoursLeft != null ? `, closes in ${r.hoursLeft}h` : ""}`;
    }
    if (r.mode === "window") return `Goes through in ${r.hoursLeft ?? 0}h unless the commissioner stops it`;
    return "Waiting on the commissioner";
  }
  return r.reason ? r.reason : null;
}

/** Payload shapes the ledger stores. Names ride along so the list never joins. */
export interface RosterMovePayload {
  franchiseId: string;
  add?: string | null;
  drop?: string | null;
  names?: Record<string, string>;
  /** Slot to restore a dropped player into on reversal. */
  slot?: string;
  /** The season the drop happened in (hardening plan 3.3). */
  season?: number;
  /** The contract the drop ended, so a reversal can put it back (cap leagues). */
  contract?: { salary: string; years: number; startSeason: number; escalatorPct: string; /** A contract league's type other than standard (pickup, unset, rookie...). */ contractType?: string; /** Former teams' retained shares, restored with the contract. */ retained?: unknown[]; /** The escalator it carried, such as the salary terms locked at signing, restored with the contract. */ escalator?: unknown } | null;
}
export interface TradePayload {
  assets: { from: string; to: string; kind: string; playerId?: string; pickId?: string; amount?: number }[];
  names?: Record<string, string>;
}
