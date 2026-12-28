/**
 * What the league site does not have, in place of the doors to it in client/src/lib/: demo and sample leagues, imports
 * from other hosts, the season contest, Pro seats, FanRanked's own tool cards, ad pixels and the Mock Draft Machine. Each answers "none", and
 * the league pages leave that feature out.
 */
import { useState, type ReactNode } from "react";
import { draftDayAhead } from "@shared/hosted/draftHub";

/** A part that is not here takes whatever the league pages hand the real one. */
type Given = any;
const Nothing = (_props?: Given) => <></>;

// siteDemo.ts
export const DemoLeagueFrame = ({ children }: { children: ReactNode; [more: string]: unknown }) => <>{children}</>;
export const demoDayOf = (_league?: Given): Given => null;

// siteSamples.ts
export const SAMPLES_PATH = null;
export const SampleStrip = Nothing;
export const SampleClockClear = (_props?: Given) => null;
export const useSampleSeat = (_meta?: Given, _urlId?: string): { franchises: { id: string; name: string }[]; current: string | null; pick: (id: string) => void } => ({ franchises: [], current: null, pick: () => {} });
export const sampleLeagueTitle = (name: string, _kind?: Given) => name;
export const sampleLeagueDesc = (name: string, _kind?: Given) => name;

// siteImports.ts and siteImportParts.ts
export const IMPORT_DOORS: readonly ("fantrax" | "yahoo" | "host")[] = [];
export type FantraxDraftLike = Given;
export const FANTRAX_IMPORT_OPEN = false;
export const FANTRAX_IMPORT_CLOSED_TITLE = "";
export const FANTRAX_IMPORT_CLOSED_LINE = "";
export const YahooImportCreate = Nothing;
export const FantraxImportCreate = Nothing;
export const HostImportCreate = Nothing;
export const HistoryImportPanel = Nothing;
export const RosterRefreshPanel = Nothing;
export const loadImportReview = async () => ({ ImportReview: Nothing });
export const loadFantraxLiveDraftCard = async () => ({ FantraxLiveDraftCard: Nothing });
/** What an import would fill in on the draft form. */
interface ScheduleForm {
  mode?: "live" | "slow"; format?: "snake" | "auction"; order?: "snake" | "linear"; rounds?: string; clockMin?: string; clockHr?: string;
  overnight?: boolean; pauseFrom?: string; pauseTo?: string; tz?: string; trr?: boolean; reversalRound?: number; startsAt?: string; draftDay?: string;
}
/** The draft form still names the league's own Draft key date. */
export function scheduleFormFromFantrax(_draft: unknown, _zones: string[], opts: { draftDate?: string | null; nowMs?: number } = {}): ScheduleForm {
  const draftDay = draftDayAhead(opts.draftDate, opts.nowMs ?? Date.now());
  return draftDay ? { draftDay } : {};
}
export const filledFromFantrax = (_draft?: Given) => false;

// siteContest.ts
export const CONTEST_JOIN = { path: "/", fine: "" };
export const GrandPrizeRuleWarning = Nothing;
export const GrandPrizeReviewNote = Nothing;
export const useGrandPrizeScoring = (..._input: Given[]): Given => null;
export const ruleChangeWarningOf = (_error?: Given): Given => null;
export type RuleChangeWarning = Given;
export const loadContestCard = async () => ({ GrandPrizeLeagueCard: Nothing });
/** Nothing is ever held, but the save still goes through here. */
export function useGrandPrizeHold(onError: (e: unknown) => void) {
  const [busy, setBusy] = useState(false);
  const run = async (send: (confirm: boolean) => Promise<void>) => {
    setBusy(true);
    try { await send(false); } catch (e) { onError(e); } finally { setBusy(false); }
  };
  return { run, busy, dialog: <></> };
}

// siteProSeats.ts and siteRail.ts
export const SELLS_PRO_SEATS = false;
export const LeagueProPanel = Nothing;
export type LeagueProResponse = Given;
export const TradeCalcCard = Nothing;
export const MoreToolsCard = Nothing;

// sitePixels.ts
export const adPixelsAllowed = () => false;
export const setAdMember = (..._given: Given[]) => {};
export const trackAdConversion = (..._given: Given[]) => {};
export const trackAdStep = (..._given: Given[]) => {};
export const trackFirstLeague = (..._given: Given[]) => {};
export const checkoutSessionIdFromUrl = (..._given: Given[]): string | null => null;
export const rememberCheckoutSession = (..._given: Given[]) => {};
export const takeCheckoutSession = (): string | null => null;

// siteMockDraft.ts: a league's own draft opens none of these, so each only has to be here for the room to build.
export const CommandCenterBody = Nothing;
export const CommandCenterPhoneHeader = Nothing;
export const PositionLegend = Nothing;
export const BandRevealButtons = Nothing;
export const PracticeBar = Nothing;
export const PhoneTools = Nothing;
export const PickClockSelect = Nothing;
export const StrategySelect = Nothing;
export const PracticeImpactView = Nothing;
export const PracticeRail = Nothing;
export const PopOutButton = Nothing;
export const TradeModal = Nothing;
export const FollowBar = Nothing;
export type BoardTarget = Given;
export type CommandCenterRoom = Given;
export type FollowPlan = Given;
export type PickFeedNote = Given;
export type PracticeControls = Given;
export type PracticeImpact = Given;
export type PracticeRailTab = Given;
export const usePracticeTools = (..._given: Given[]): Given => null;
export const planTargets = (..._given: Given[]): Given[] => [];
export const draftStartKey = (..._given: Given[]) => "";
export const canOpenTrades = (..._given: Given[]) => false;
export const FREE_TRADE_CAP: number = 0;
export const tradesUsedLabel = (..._given: Given[]) => "";
export const filledBeforeImpactLine = (..._given: Given[]) => "";
export const LIVE_DRAFT_FREE = false;
