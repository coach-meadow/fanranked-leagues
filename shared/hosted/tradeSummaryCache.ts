/**
 * League History's trade summary while it builds and once it is stored. Pure: the
 * server's build slots report a stage, and this says what the page shows while it waits; the server stores
 * the summary payload a build produced, and this says when a stored one may be served.
 *
 * Stored in hosted_season_history as kind "trade_summary": the payload on season 0 and a small meta row on
 * season 1, both written by one build with the same imported_at (the build's start, DB clock). Neither season
 * is a year: every reader of the table filters by kind.
 */
import { TRADE_VALUES_VERSION } from "./tradeHistoryPricing";
import { TRADE_STINTS_VERSION } from "./tradeHistoryStints";
import { TRADE_LEDGER_VERSION } from "./tradeHistoryLedger";
import { TEAM_LOG_VERSION } from "./teamLog";
import { fieldAt, isObj } from "./jsonRead";

/** Where a trade history build is: waiting for a slot, reading the league, pricing seasons, or walking the trades. */
export type BuildStage = "waiting" | "reading" | "pricing" | "walking";
export interface BuildProgress { stage: BuildStage; toPrice: number }
/** The summary route's 202 body. The client appends " This page fills in by itself." */
export interface BuildingAnswer { building: true; message: string }

/** The 202 message while a trade history builds. "About a minute" only while seasons are really being priced. */
export function buildingMessage(p: BuildProgress | null): string {
  if (p?.stage === "pricing" && p.toPrice === 1) return "Pricing a season of the league's history. This takes about a minute.";
  if (p?.stage === "pricing" && p.toPrice > 1) return `Pricing ${p.toPrice} seasons of the league's history. This takes about a minute.`;
  return "Loading the league's trades.";
}

// ── The stored summary ──────────────────────────────────────────────────────

export const TRADE_SUMMARY_KIND = "trade_summary";
/** The payload row { v, startedAt, summary }. Not a year: every reader of hosted_season_history filters by kind. */
export const TRADE_SUMMARY_PAYLOAD_SEASON = 0;
/** The meta row: small, so a cold read and the warm query check it without reading the payload. */
export const TRADE_SUMMARY_META_SEASON = 1;
/** Bump when tradeSummary's output shape or meaning changes. A test pins the payload keys to this number.
 *  2: each asset carries `back`, the part of its dollars that came back when it was traded on, and
 *  `noStats`; each side carries `other`, the FAAB, cash or cap space it got.
 *  3: each trade carries `own`, its nets counting each asset's own time only, and `teams` sums those, so
 *  a lifetime balance counts each dollar once.
 */
export const TRADE_SUMMARY_VERSION = 3;

/** What a stored summary was built from. Any difference makes it unusable (never served). */
export interface TradeSummaryInputs {
  /** summaryCode(): any version change. */
  code: string;
  /** historyFingerprint(db, leagueId).fp: a Yahoo or Fantrax import or re-import. */
  history: string;
  /** The trade_pickfix row's imported_at::text, "" when none: a commissioner's pick answer. */
  pickFix: string;
  /** league.seasonYear: a rollover. */
  season: number;
  /** leaguePricingHash: a scoring or auction budget change. */
  pricing: string;
  /** tradeValuesStamp: a reprice. */
  prices: string;
}
export const TRADE_SUMMARY_INPUT_KEYS: readonly (keyof TradeSummaryInputs)[] = ["code", "history", "pickFix", "season", "pricing", "prices"];
export interface TradeSummaryMeta { v: number; inputs: TradeSummaryInputs; startedAt: string; repriceAt: string | null; trades: number }
export interface StoredTradeSummary<S> { meta: TradeSummaryMeta; summary: S }

/** Why the warm job rebuilds a league's summary, in the order it does them. */
export const WARM_REASONS = ["import", "pick_fix", "rollover", "version", "reprice"] as const;
export type WarmReason = (typeof WARM_REASONS)[number];

/** Every version the stored summary depends on, as one string. */
export function summaryCode(): string {
  return [TRADE_SUMMARY_VERSION, TRADE_VALUES_VERSION, TRADE_STINTS_VERSION, TRADE_LEDGER_VERSION, TEAM_LOG_VERSION].join(".");
}

/** The inputs that differ, in TRADE_SUMMARY_INPUT_KEYS order. Empty means the stored summary may be served. */
export function changedInputs(stored: TradeSummaryInputs, now: TradeSummaryInputs): (keyof TradeSummaryInputs)[] {
  return TRADE_SUMMARY_INPUT_KEYS.filter((k) => stored[k] !== now[k]);
}

/** The meta row's data, or null when it is not this version's well-formed meta. */
export function readMeta(data: unknown): TradeSummaryMeta | null {
  if (!isObj(data) || data.v !== TRADE_SUMMARY_VERSION || !isObj(data.inputs)) return null;
  const inputs = data.inputs;
  for (const k of TRADE_SUMMARY_INPUT_KEYS) if (typeof inputs[k] !== (k === "season" ? "number" : "string")) return null;
  if (typeof data.startedAt !== "string") return null;
  if (data.repriceAt !== null && typeof data.repriceAt !== "string") return null;
  if (typeof data.trades !== "number") return null;
  // Every field of the meta was checked above.
  return data as unknown as TradeSummaryMeta;
}

/** The payload row's summary, or null unless it is this version's and came from the same build as `meta`. */
export function readPayload<S>(meta: TradeSummaryMeta, data: unknown): S | null {
  if (!isObj(data) || data.v !== TRADE_SUMMARY_VERSION || data.startedAt !== meta.startedAt) return null;
  if (!Array.isArray(fieldAt(data.summary, "trades"))) return null;
  return data.summary as S;
}
