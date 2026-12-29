/**
 * Dynasty league settings in the fun format (dynasty build plan 2.7b).
 * Every section the engines read: scoring, roster slots and rules, trades,
 * waivers, schedule, playoffs, divisions, calendar, keepers, picks,
 * rollover, salary cap (with the cap wizard), dues, and the commissioner
 * tools (messages, invites, roster edits, recap, delete). Saves in one
 * PATCH like the old panel did. Same component on phone and desktop.
 *
 * Organization: the page draws in the wizard's frame (SettingsFrame, in the fixed Settings shell since Dec 12 2026), on the
 * wizard's steps and then the commissioner's pages (settingsSteps.ts). Each
 * section is a table with one row per setting: its Title Case name, the
 * league's answer in words (bold when it is off the FanRanked default) and
 * Change, which opens the control in place. A tool that acts at once (build
 * the schedule, roll over, send an email) or a wide editor is one row that
 * opens it, tagged "Acts at Once" where it is one. The League Sheet on the
 * right lists every setting and what is not saved yet. The league type is
 * not asked here: it was set when the league was created.
 * History Tools: Import Past Seasons (from Offseason), the Team
 * Log and Picks Need a Look (both from League History) in one group.
 */
import { isValidElement, useMemo, useRef, useState, type ReactNode } from "react";
import { SchedulePanel } from "./SchedulePanel";
import { CategoryDirections, CategoryPicker, WeightsEditor } from "./ScoringCategoriesEditor";
import { YourStats, yourStatsLine } from "./StatBuilder";
import { ALL_CATEGORIES, LEAGUE_TYPE_FIXED } from "@shared/hosted/setup";
import type { PeriodSettings } from "@shared/hosted/scoringPeriods";
import { afterCustomCatAdded, afterCustomCatsChange, categoriesFull, categorySummary } from "@shared/hosted/statPicker";
import { isPointsFormat, type CustomCat } from "@shared/hosted/scoringFormats";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useHostingStatus } from "@/hooks/use-can-host";
import { apiRequest } from "@/lib/queryClient";
import { GrandPrizeRuleWarning, ruleChangeWarningOf, type RuleChangeWarning } from "@/lib/siteContest";
import { diffSettingsPatch, sameValue } from "@shared/hosted/settingsDiff";
import { PAGE_SLOT_DEFAULTS, PAGE_SLOT_KEYS, PROJECTED_ORDER_LABELS, pageSlotCounts, projectedOrderOf, scoringFormatChoices, type ProjectedOrder } from "@shared/hosted/settingsForm";
import { SmallButton, Segmented } from "./AppShell";
import { DUES_COLLECT_CHOICES, PARTNER_LINK_HINT, PARTNER_URL_MAX, TREASURY_PARTNER_NAME, duesCollection, type DuesCollectMode } from "@shared/hosted/duesCollection";
import { DUES_NOTE_MAX, duesNoteOf, resolvePayouts, payoutRows, payoutChoices, offeredPayouts, placesPay, payoutPlacesNote, payoutsLine, type PayoutRule } from "@shared/hosted/payouts";
import { PayoutsEditor } from "./PayoutsEditor";
import { RolloverPanel, KeeperCutTool } from "./RolloverPanel";
import { KeeperRecordsPanel } from "./KeeperRecordsPanel";
import { SeasonModePanel } from "./SeasonModePanel";
import { WeekScoringPanel } from "./WeekScoringPanel";
import { BracketPanel } from "./PlayoffBracket";
import { Field, Select, Toggle, ToggleChip, Num as SheetNum, inputCls, errMsg, type NumProps } from "./Sheet";
import { errCode } from "@/lib/errMsg";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { LeagueKeepers } from "./KeepersEditor";
import { resolveSalaryCap, salaryCapOn, keeperDraftChanged, waiverBidsFromCapRoom, waiverBidSourceOffered, waiverBidSourceLock, WAIVER_BID_SOURCES, WAIVER_BID_SOURCE_LABELS, type WaiverBidSource } from "@shared/hosted/keeperSalaryCap";
import { keeperDraftSaveProblem } from "@shared/hosted/keeperRules";
import type { KeeperPreviewRoster } from "@shared/hosted/keeperPreview";
import { CalendarEditor } from "./CalendarEditor";
import { SeasonPlanFields, SeasonCalendar, PlayoffWeeksFields, useSeasonPlan, type PlanPlayoffsValue } from "./SeasonPlanEditor";
import { calendarAfterReset, periodInForce, planInForce, planOpenOn, planPeriod, resolveSeasonPlan, resizePlayoffs, samePlanPeriod, type SeasonPlanOptions } from "@shared/hosted/seasonPlan";
import { etToday } from "@shared/hosted/etTime";
import { RulesEditor, type RulesField, type RulesPart } from "./RulesEditor";
import { EligibilityStatusChip } from "./PositionEligibilityEditor";
import { ExcludedGamesEditor } from "./ScoringExtras";
import { resolveExcludeGames, MEDIAN_MODE_LABELS, MIN_GAME_POINTS_HIGHEST, MIN_GAME_POINTS_LOWEST, ZERO_ZERO_LABELS, ZERO_ZERO_MODES, type GameExclusion } from "@shared/hosted/scoringExtras";
import { WaiversEditor } from "./WaiversEditor";
import type { AskModelAnswer } from "@shared/hosted/settingsAsk";
import type { AskDraft } from "./AskBox";

/** What the draft route sends back (server/hosted/settingsAsk.ts LeagueChangeDraft). */
interface LeagueChangeDraftView { settings: Record<string, unknown> | null; changes: AskDraft["changes"]; problem: string | null; focus: SettingsHelpKey | null }
import { HELP_ELSEWHERE, LINEUP_CAPS_HELP, SEASON_PLAN_HELP, settingsIndexEntry, type SettingsGroupKey, type SettingsSectionInfo, type SettingsSectionKey } from "@shared/hosted/settingsCatalog";
import { SETTINGS_EXTRA_SECTIONS, SETTINGS_STEPS, SETTINGS_STEP_SUB, SETTINGS_TOOL_STEPS, STEP_SECTIONS, invitesRowWords, openTeamsRowWords, pageSectionLabel, settingsStepLabel, type SettingsExtraSection, type SettingsPageSection } from "@shared/hosted/settingsSteps";
import { markSheetChanges, settingsSheet, settingsSheetHeadLine, settingsWithEdits, sheetChanges } from "@shared/hosted/settingsSheet";
import { changeLine } from "@shared/hosted/changeLine";
import { AdvancedPart, SubHead, type LeagueScreenLinks, type SettingsGroupDef, type SettingsSectionDef } from "./SettingsGroups";
import { SettingsFrame, type SettingsPart } from "./SettingsFrame";
import { hubLineWords, hubPage } from "@shared/hosted/commishHub";
import { seasonAddLimit } from "@shared/hosted/tradedAdds";
import { moveCounterOptions } from "@shared/hosted/commishOverrides";
import { RowBlock, SettingBlock } from "./settingsRows";
import { VisibilityPanel } from "./VisibilityPanel";
import { GetHelpLink, discordInviteOf } from "./GetHelp";
import { HelpMark } from "./myTeamParts";
import { CommishTools } from "./CommishTools";
import { HubScreenTool } from "./HubScreenTool";
import { WithToolToast, type ToolToast } from "./ToolLine";
import { DraftHub } from "./DraftHub";
import { resolveTiebreakers, resolveDivisions, h2hStandingsApply, matchupTiebreakersApply, matchupTiebreakersOf, playoffTiebreakersOf, playoffTiebreakersToSave, H2H_MODES, H2H_MODE_LABELS, playoffTeamChoices, playoffTeamsLabel, opponentsPerPeriodOf } from "@shared/hosted/standings";
import { playoffsAllowed, bracketPlayed, finalStandingsLine } from "@shared/hosted/playoffEligibility";
import { effectiveSideOptions, sideOptionChanges, playoffsLocked, PLAYOFFS_LOCKED_LINE, TOILET_BOWL_FORMATS, TOILET_BOWL_FORMAT_LABELS, toiletBowlFormatOf } from "@shared/hosted/bracket";
import { DRAFT_ORDER_BASES, DRAFT_ORDER_BASIS_LABELS, draftOrderBasisOf } from "@shared/hosted/draftOrderBasis";
import { MatchupTieBreakerFields, PlayoffSideOptions, TieBreakerFields } from "./SeasonOptions";
import { pickSeasonsOf, pickSeasonList, futurePickSeasons, futurePickRounds, futurePickRoundsField, PICK_SEASONS_MAX, DEFAULT_ASSET_RULES, shopToManyOn } from "@shared/hosted/trades";
import { TRADE_DEFAULTS, TRADE_LIMITS, REVIEW_WINDOW_HOURS_MAX, OFFER_EXPIRY_HOURS, CAP_SPACE_SEASONS_MAX, CAP_SPACE_LIMIT_MAX, capSpaceLimitOf, DEFAULT_REVIEW_POLICY, DEFAULT_OFFER_EXPIRY_HOURS, REVIEW_MODES, REVIEW_MODE_LABELS, STANDARD_REVIEW_HOURS, NEW_LEAGUE_REVIEW, resolveReviewPolicy, reviewPolicySummary, TRADE_FIELD_HINTS, votesToVetoMax, windowHoursOnPick, type ReviewMode } from "@shared/hosted/transactions";
import { DIVISION_WEEKS_MAX, slotCountMax } from "@shared/hosted/settingsValidation";
import { DRAFT_ROUNDS_MAX } from "@shared/hosted/draftMath";
import { CONDITION_LABELS, offeredConditionKinds, resolveConditionKinds, type ConditionKind } from "@shared/hosted/pickConditions";
import { titleCase } from "@shared/hosted/titleCase";

/** Pick condition kinds as the settings chips name them (Title Case labels). */
const CONDITION_CHIPS: Record<ConditionKind, { label: string; hint: string }> = {
  finish: { label: titleCase(CONDITION_LABELS.finish), hint: "The pick moves up or down with the original team's finish." },
  protect: { label: titleCase(CONDITION_LABELS.protect), hint: "The pick stays home if it lands in the top N." },
  usage: { label: titleCase(CONDITION_LABELS.usage), hint: "The pick upgrades when a traded player plays enough games." },
  swap: { label: titleCase(CONDITION_LABELS.swap), hint: "One team may swap its pick for the other's in the same round." },
};
import { capSpaceRange } from "@shared/hosted/capEnforcement";
import { resolveCalendar, type LeagueCalendar } from "@shared/hosted/calendar";
import { keeperCutKind } from "@shared/hosted/keeperCost";
import { resolveRules, windowLockUnit, autoStartOffered, AUTO_START_HINT, type LeagueRules } from "@shared/hosted/rules";
import { shortPeriodMinimumNotes } from "@shared/hosted/rulesHints";
import { resolveFaabByFinish, type FaabByFinish } from "@shared/hosted/faabByFinish";
import { FaabByFinishEditor } from "./FaabByFinishEditor";
import { resolveWaiverSettings, usesFaab, FAAB_BUDGET_DEFAULT, FAAB_BUDGET_MAX, CAP_ROOM_BIDS_TEXT, faabBudgetOf, type WaiverSettings } from "@shared/hosted/waivers";
import type { PanelCtx } from "./TradesPanel";
import { MILB_LEVELS, MILB_WEIGHT_MAX, MILB_WEIGHT_MIN } from "@shared/hosted/milbScoring";
import { siteHasAi } from "@/lib/sitePages";
import { AssistantPanel, type AssistantHandoff } from "./AssistantPanel";
import { DiscordPanel } from "./DiscordPanel";
import { ExportsPanel } from "./ExportsPanel";
import { OrphansPanel } from "./OrphansPanel";
import { SandboxPanel } from "./SandboxPanel";
import { BackupsPanel } from "./BackupsPanel";
import { HistoryImportPanel, RosterRefreshPanel } from "@/lib/siteImports";
import { SELLS_PRO_SEATS } from "@/lib/siteProSeats";
import { HistoryCorrectionsPanel } from "./HistoryCorrectionsPanel";
import { TeamLogPanel } from "./TeamLogPanel";
import { PicksNeedALook } from "./PickFixSheet";
import { TOOLS_NOT_HERE, historyToolsSections, historyToolsShown } from "./historyToolsIndex";
import { providerName } from "@shared/hosted/oldHost";
import { RosterImportPanel } from "./RosterImportSheet";
import { RenewClonePanel } from "./RenewClonePanel";
import { LeagueLifecyclePanel } from "./LeagueLifecyclePanel";
import { OpenJoinToggle, OPEN_JOIN_HINT } from "./OpenJoinField";
import { CantDropPanel, TeamLocksPanel } from "./GuardsPanel";
import { OpenTeamNamesPanel, HandoffPanel } from "./HandoffPanel";
import { HANDOFF_SETTINGS_COPY } from "@shared/hosted/leagueHandoff";
import { PoolPicker } from "./PoolPicker";
import { CustomSlotsEditor, RosterColumnsEditor } from "./RosterShapeEditors";
import { DEFAULT_RESERVE_ROSTER, RESERVE_ROSTER_KINDS, RESERVE_ROSTER_LABELS, RESERVE_ROSTER_RULE, normalizeCustomSlots, reserveRosterOf, type CustomSlot, type ReserveRosterKind } from "@shared/hosted/rosterSlots";
import { normalizeRosterColumns, type RosterColumn } from "@shared/hosted/rosterColumns";
import { resolvePool, resolveCopies, copiesChoicesFor, poolLabel, DEFAULT_POOL, POOL_GRACE_DAYS_MAX, CROSS_LEAGUE_RULES, CROSS_LEAGUE_LABELS, type CrossLeagueRule, type PoolMode } from "@shared/hosted/playerPool";
import { DEFAULT_IP_PER_WEEK, GUILLOTINE_IP_HINT, GUILLOTINE_IP_PER_WEEK_MAX, guillotineOn } from "@shared/hosted/guillotine";
import { bestBallLeagueOn, autoSetLineupOffered, bestBallSlotKeys, BEST_BALL_RULE_PARTS } from "@shared/hosted/bestBallLeague";
import { editorKeyDateUses, leagueTypeLabelOf } from "@shared/hosted/leagueType";

const DEFAULT_CATS = ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"];
const DEFAULT_WEIGHTS: Record<string, number> = { "1B": 1, "2B": 2, "3B": 3, HR: 4, R: 1, RBI: 1, BB: 1, SB: 2, K_B: -0.5, IP: 3, K_P: 1, W: 5, SV: 5, HLD: 2, ER: -2, H_P: -0.5, BB_P: -0.5 };
const DEFAULT_WEIGHT_KEYS = Object.keys(DEFAULT_WEIGHTS);
// Specialized positions: LF, CF, RF and DH start; NA and TAXI hold a player without scoring him.
// IL60 is the 60-day IL spot. The order and the defaults are shared/hosted/settingsForm.ts.
const SLOT_KEYS = PAGE_SLOT_KEYS;
const DEFAULT_SLOTS = PAGE_SLOT_DEFAULTS;

/**
 * The shared number box over this page's string state: "" shows an empty box, and the box commits the
 * number as text when it is left. `rest` carries the id and aria props a Field gives its control (fieldWiring), and a
 * `fallback` where an emptied box should come back as the value Save fills in rather than the minimum.
 */
const Num = ({ value, onChange, ...rest }: Omit<NumProps<boolean>, "value" | "onChange"> & { value: string; onChange: (v: string) => void }) => <SheetNum<boolean> value={value === "" ? null : Number(value)} onChange={(n) => onChange(n == null ? "" : String(n))} {...rest} />;
/** A best ball league sets no lineup (W018): the lineup fields its rules part leaves out. */
const DRAFT_AND_HOLD_OMIT: readonly RulesField[] = ["cadence", "lock", "lockByDay"];
/** A value off the FanRanked default: the changed dot beside its label. */
const off = (value: unknown, dflt: unknown) => !sameValue(value, dflt);
/** How many keys a settings patch changes, for the Save bar. */
function changeCount(patch: Record<string, any>): number {
  let n = 0;
  for (const v of Object.values(patch)) n += v && typeof v === "object" && !Array.isArray(v) ? Math.max(1, Object.keys(v).length) : 1;
  return n;
}
/** The time a save finished, for the Save bar: read in the save handler, never during render. */
const savedTime = () => Date.now();

function LastSaved({ leagueId }: { leagueId: string }) {
  const q = useQuery<{ rows: { at: string; actor: string; action: string; text: string }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/audit`], staleTime: 60_000 });
  const row = (q.data?.rows ?? []).find((r) => r.action === "settings_updated" || r.action === "settings_saved");
  if (!row) return null;
  return <div>Last saved {new Date(row.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} by {row.actor}.</div>;
}

type CommishMeta = React.ComponentProps<typeof CommishTools>["meta"];

interface DynastySettingsProps {
  ctx: PanelCtx; compact?: boolean; legality?: React.ReactNode; commish?: CommishMeta;
  /** A setting to go to and outline when the page opens (the one an Ask box change just moved). */
  focusSetting?: SettingsHelpKey | null;
  /** A change confirmed in the Ask box landed and the league reloaded: the parent renders the page anew from it. */
  onSettingsChanged?: (focus: SettingsHelpKey | null) => void;
  /** The League tab screens an Ask answer can go to (Teams on Members, claim groups on Waivers): the league page's own. */
  leagueScreens?: LeagueScreenLinks;
  /** The My Team / League Settings switch, drawn in the shell's bar (SettingsShell.tsx). */
  seg?: React.ReactNode;
}

/** The page. Undo All (the League Sheet's Unsaved Changes box) draws the form again from the league as it is saved; the step on screen stays, since it lives in the URL. */
export function DynastySettings(props: DynastySettingsProps) {
  const [drawn, setDrawn] = useState(0);
  return <DynastySettingsForm key={drawn} {...props} focusSetting={drawn === 0 ? props.focusSetting : null} onUndoAll={() => setDrawn((n) => n + 1)} />;
}

function DynastySettingsForm({ ctx, compact = false, legality, commish, focusSetting, onSettingsChanged, leagueScreens, seg, onUndoAll }: DynastySettingsProps & { onUndoAll: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const s = ctx.settings ?? {};
  // A note, board post or constitution question the Ask box handed to the Commissioner Assistant, until it asks it.
  const [handoff, setHandoff] = useState<AssistantHandoff | null>(null);
  const [format, setFormat] = useState<string>(s.scoring?.format ?? "h2h_categories");
  const [milbOn, setMilbOn] = useState<boolean>(s.scoring?.milb?.enabled === true);
  const [milbLevels, setMilbLevels] = useState<string[]>(Array.isArray(s.scoring?.milb?.levels) ? s.scoring.milb.levels : ["AAA", "AA"]);
  const [milbWeight, setMilbWeight] = useState(String(s.scoring?.milb?.weight ?? 1));
  const [cats, setCats] = useState<string[]>(s.scoring?.categories ?? DEFAULT_CATS);
  const [weights, setWeights] = useState<Record<string, number>>(s.scoring?.weights ?? DEFAULT_WEIGHTS);
  const [h2hMode, setH2hMode] = useState<string>(s.scoring?.h2hMode ?? "each_category");
  // Scoring extras: the league median game and games or dates that never count.
  const [medianGame, setMedianGame] = useState<boolean>(s.scoring?.medianGame === true);
  const [medianMode, setMedianMode] = useState<string>(s.scoring?.medianMode === "total" || s.scoring?.medianMode === "each" ? s.scoring.medianMode : "");
  const [excludeGames, setExcludeGames] = useState<GameExclusion>(() => resolveExcludeGames(s));
  const [zeroZero, setZeroZero] = useState<string>(s.scoring?.zeroZero === "skip" ? "skip" : "count");
  // Minimum Fantasy Points per Game: blank is no floor, and 0 is a floor.
  const [minGamePoints, setMinGamePoints] = useState(typeof s.scoring?.minGamePoints === "number" ? String(s.scoring.minGamePoints) : "");
  // Custom categories: commissioner formulas and the per-category direction override.
  const [customCats, setCustomCatsRaw] = useState<CustomCat[]>(Array.isArray(s.scoring?.customCats) ? s.scoring.customCats : []);
  const [lowerOverride, setLowerOverride] = useState<string[] | null>(Array.isArray(s.scoring?.lowerIsBetter) ? s.scoring.lowerIsBetter : null);
  // Removing a custom category takes it out of the categories and the weights too.
  const setCustomCats = (next: CustomCat[]) => {
    const after = afterCustomCatsChange(customCats, next, cats, weights);
    if (after.categories.length !== cats.length) setCats(after.categories);
    if (Object.keys(after.weights).length !== Object.keys(weights).length) setWeights(after.weights);
    setCustomCatsRaw(next);
  };
  // A league imported with IR spots stores them under "IR"; the form shows and saves them as IL, so the next save
  // does not drop them.
  const [slots, setSlots] = useState<Record<string, number>>(() => pageSlotCounts(s));
  const [customSlots, setCustomSlots] = useState<CustomSlot[]>(() => normalizeCustomSlots(s.roster?.customSlots));
  const [rosterColumns, setRosterColumns] = useState<RosterColumn[]>(() => normalizeRosterColumns(s.roster?.columns));
  // Counts As Reserve Roster: the spot types off the active roster. A league that never chose keeps no key.
  const [reserveRoster, setReserveRoster] = useState<ReserveRosterKind[]>(() => [...reserveRosterOf(s)]);
  const [faab, setFaab] = useState(String(faabBudgetOf(s)));
  // Extra FAAB by Finish: next season's FAAB by where each team finished. Off unless the league chose it.
  const [byFinish, setByFinish] = useState<FaabByFinish>(() => resolveFaabByFinish(s));
  // Waiver Bids From: a salary-cap league bids from cap room or a separate FAAB budget; set before the season starts.
  const [bidFrom, setBidFrom] = useState<WaiverBidSource>(waiverBidsFromCapRoom(s) ? "cap_room" : "faab");
  // Contract automation's one survivor: the scheduled rollover.
  const [autoRollover, setAutoRollover] = useState(s.rollover?.auto === true);
  // Guillotine is the league type picked at creation: fixed here, only its innings minimum is edited.
  const guillotine = guillotineOn(s);
  const historyTools = historyToolsShown(s, ctx.visibility);
  // Best ball is the league type picked at creation: points only, the best ball rule fixed on, no transactions.
  const draftAndHold = bestBallLeagueOn(s);
  // Move Counts acts on the league's add limits as saved, so it shows once one is on (moveCounterOptions).
  const limitsOn = !draftAndHold && moveCounterOptions(s).length > 0;
  // COMM-1: the owner-only tools (sandbox, clone, renew, season year, delete) are hidden from a
  // co-commissioner, whom the server refuses them. A page without the meta keeps the old behavior.
  const isOwner = commish?.isOwner !== false;
  // Hand Off League: the server says who may (a FanRanked admin's own league, hosted/leagueHandoff.ts).
  const canHandOff = (commish as any)?.canHandOff === true;
  // A best ball roster has no reserve spots (W082): one it was saved with shows until it is cleared, and none is offered.
  const slotKeys = draftAndHold ? bestBallSlotKeys(SLOT_KEYS, s.roster?.slots) : SLOT_KEYS;
  const [ipPerWeek, setIpPerWeek] = useState(String(s.guillotine?.ipPerWeek ?? DEFAULT_IP_PER_WEEK));
  // Keepers: settings.keepers as saved, edited whole by KeepersEditor.
  const [keepersK, setKeepersK] = useState<Record<string, any>>(() => ({ count: 0, ...(s.keepers ?? {}) }));
  const keeperCount = Number(keepersK.count) || 0;
  // The yearly cut the league runs at its deadline, as saved (keeperCost.keeperCutKind): declare keepers, or release
  // players in a dynasty salary league. The Lock tool shows for either.
  const cutKind = keeperCutKind({ kind: ctx.kind ?? "dynasty", leagueType: ctx.leagueType, settings: s });
  const [duesAmount, setDuesAmount] = useState(s.dues?.amount != null ? String(s.dues.amount) : "");
  // Who collects: the commissioner, or the treasury partner at the league's link.
  const [duesCollect, setDuesCollect] = useState<DuesCollectMode>(() => duesCollection(s).mode);
  const [partnerUrl, setPartnerUrl] = useState<string>(typeof s.dues?.partnerUrl === "string" ? s.dues.partnerUrl : "");
  const [duesNote, setDuesNote] = useState<string>(typeof s.dues?.note === "string" ? s.dues.note : "");
  // An older league's free-text payouts note (W002): its field shows while the league as last saved holds one, so it
  // stays while the commissioner clears it and goes after that save. A new league never has one.
  const [hadNote, setHadNote] = useState(() => duesNoteOf(s) !== "");
  // What the league pays (resolvePayouts): its saved rows, or the 60/30/10 an older league that never saved a split still pays.
  const [payouts, setPayouts] = useState<PayoutRule[]>(() => resolvePayouts(s));
  // The review the engine runs for this league: the fields show it, and changes are marked against the
  // new-league standard (NEW_LEAGUE_REVIEW, STANDARD_REVIEW_HOURS).
  const storedReview = resolveReviewPolicy(s);
  const [review, setReview] = useState<ReviewMode>(storedReview.mode);
  const [votesToVeto, setVotesToVeto] = useState(String(storedReview.votesToVeto));
  const [windowHours, setWindowHours] = useState(String(storedReview.windowHours));
  // Hours typed in Review Window are kept when another review is picked (windowHoursOnPick).
  const [windowHoursTyped, setWindowHoursTyped] = useState(false);
  // WP6 6.2: how long the commissioner has to decide; with no decision the trade goes through (D7).
  const [reviewHours, setReviewHours] = useState(String(storedReview.reviewHours));
  // Trade engine plan: the rest of settings.trades.
  const [expiryHours, setExpiryHours] = useState(String(s.trades?.expiryHours ?? 72));
  const [tradeAdds, setTradeAdds] = useState(s.trades?.tradeAdds === true);
  const [nextSeasonFaab, setNextSeasonFaab] = useState(s.trades?.nextSeasonFaab !== false);
  // Shop an Offer to Several Teams is on by default; the trade desk refuses a multi-team offer when it is off (hosted.routes.ts).
  const [shopToMany, setShopToMany] = useState(shopToManyOn(s));
  const [capSpaceLimit, setCapSpaceLimit] = useState(String(capSpaceLimitOf(s)));
  const [capSpaceSeasons, setCapSpaceSeasons] = useState(String(s.trades?.capSpaceSeasons ?? 3));
  const [perSeasonLimit, setPerSeasonLimit] = useState(String(s.trades?.perSeasonLimit ?? TRADE_DEFAULTS.perSeasonLimit));
  const [perPairLimit, setPerPairLimit] = useState(String(s.trades?.perPairLimit ?? TRADE_DEFAULTS.perPairLimit));
  const [reversalDays, setReversalDays] = useState(String(s.trades?.reversalDays ?? TRADE_DEFAULTS.reversalDays));
  // Future picks (X08): a league that redrafts every season trades only its coming draft's picks.
  const pickLeague = { kind: ctx.kind, leagueType: ctx.leagueType, settings: s };
  const futurePicks = futurePickSeasons(pickLeague) > 0;
  const offeredConds = offeredConditionKinds(pickLeague);
  // Pick horizon and pick condition kinds.
  const [pickHorizon, setPickHorizon] = useState(String(pickSeasonsOf(s)));
  const [conditionKinds, setConditionKinds] = useState<ConditionKind[]>(() => resolveConditionKinds(s));
  const [playoffTeams, setPlayoffTeams] = useState(String(s.playoffs?.teams ?? 0));
  const [weeksPerRound, setWeeksPerRound] = useState(String(s.playoffs?.weeksPerRound ?? 1));
  const [roundWeeks, setRoundWeeks] = useState<number[] | undefined>(Array.isArray(s.playoffs?.roundWeeks) && s.playoffs.roundWeeks.length ? s.playoffs.roundWeeks : undefined);
  const [reseed, setReseed] = useState(Boolean(s.playoffs?.reseed));
  // Auto-start: the league default for teams that have not chosen.
  const [autoStartDefault, setAutoStartDefault] = useState(s.autoStart?.default === true);
  const [consolation, setConsolation] = useState(Boolean(s.playoffs?.consolation));
  // Side brackets: a toilet bowl for the teams that miss, and placement games.
  const [toiletBowl, setToiletBowl] = useState(Boolean(s.playoffs?.toiletBowl));
  // Dec 5 2026: a winner-moves-on toilet bowl gives every team that misses a place (bracket.ts toiletBowlFormatOf).
  const [toiletBowlFormat, setToiletBowlFormat] = useState<string>(toiletBowlFormatOf(s.playoffs));
  const [placement, setPlacement] = useState<string>(s.playoffs?.placement === "third" || s.playoffs?.placement === "all" ? s.playoffs.placement : "none");
  const [divisionWinnersFirst, setDivisionWinnersFirst] = useState(Boolean(s.playoffs?.divisionWinnersFirst));
  const [divNames, setDivNames] = useState<string>((s.divisions?.names ?? []).join(", "));
  const [divAssign, setDivAssign] = useState<Record<string, number>>({ ...(s.divisions?.assignments ?? {}) });
  const [tiebreakers, setTiebreakers] = useState<string[]>(resolveTiebreakers(s).slice(0, 3));
  // Matchup and Playoff Tie-Breakers: none saved is today's rule, a tie stands and the higher seed moves on.
  const [matchupTiebreakers, setMatchupTiebreakers] = useState<string[]>(matchupTiebreakersOf(s));
  const [playoffTiebreakers, setPlayoffTiebreakers] = useState<string[]>(() => { const l = playoffTiebreakersOf(s); return l.length ? l : ["highest_seed"]; });
  const [divisionWeeks, setDivisionWeeks] = useState(String(s.schedule?.divisionWeeks ?? 0));
  const [calendar, setCalendar] = useState<LeagueCalendar>(s.calendar ?? {});
  // The League Calendar lists the rows the app's editor lists (GET /commish/key-dates): the shared editorKeyDateUses on the
  // same inputs, so no Keeper Deadline without keepers, no Playoffs Start without a bracket, no Trades Reopen before a
  // first season ends. A date it leaves out keeps its saved value and saves unchanged.
  const calendarUses = editorKeyDateUses({ kind: ctx.kind, state: ctx.state, leagueType: ctx.leagueType, hasPlayedASeason: commish?.hasPlayedASeason, settings: s });
  // The season plan: editable until Opening Day; a league set up before it has none until a choice is made.
  // While it can still change it opens as the league plays it: a trade deadline an import stored after the plan
  // was saved shows as the plan's chosen date, so the page names the day trades really stop and a plan save keeps it.
  const planOpen = planOpenOn(resolveCalendar(s.calendar, ctx.seasonYear), etToday());
  const playedPlan = useMemo(() => planInForce(s, ctx.seasonYear, { teamCount: ctx.franchises.length }), [s, ctx.seasonYear, ctx.franchises.length]);
  const [plan, setPlan] = useState<SeasonPlanOptions | null>(s.schedule?.plan ? (planOpen ? playedPlan : resolveSeasonPlan(s.schedule.plan)) : null);
  /** The plan a league without one starts from: the standard plan, keeping a trade deadline the league already stored. */
  const firstPlan = playedPlan;
  // The scoring period a planned league's weeks are cut into: settings.schedule.period, the key the Schedule
  // tools save for a league without a plan. It is sent only once it differs from what the league stores.
  const [period, setPeriod] = useState<PeriodSettings>(() => planPeriod(s.schedule?.period));
  // Open join (WP10 10.6): the same switch the fun formats have; a dynasty league's seats are its team count.
  const [openJoin, setOpenJoin] = useState<boolean>(s.membership?.openJoin !== false);
  const [rules, setRules] = useState<Partial<LeagueRules> | null>(s.rules ?? null);
  const [waivers, setWaivers] = useState<Partial<WaiverSettings> | null>(s.waivers ?? null);
  // Player pool: which clubs the league draws from and the cross-league rule.
  const [poolChoice, setPoolChoice] = useState<{ mode: PoolMode; teams: string[] }>(() => { const p = resolvePool(s); return { mode: p.mode, teams: p.teams ?? [] }; });
  const [crossLeague, setCrossLeague] = useState<CrossLeagueRule>(() => resolvePool(s).crossLeague);
  const [graceDays, setGraceDays] = useState(String(resolvePool(s).graceDays));
  // Copies of each player: how many teams may roster the same player. Set before the draft or in the offseason.
  const [copies, setCopies] = useState(String(resolveCopies(s)));
  // W031: above 1 only once the server can hold more than one copy (migration 0090 in); unknown counts as not ready.
  const copiesReady = useHostingStatus()?.copiesReady === true;
  // FAAB fields show only when the league's waiver mode is FAAB bidding (the mode as edited, before Save).
  // Nov 17 2026: bids are in play when either system bids, the waiver mode or the free agent system.
  const faabMode = usesFaab(resolveWaiverSettings({ waivers }, "dynasty"));
  // Bids from cap room have no waiver budget (the Nov 17 2026 rules; Dec 1 2026 for a salary-cap league that picks it):
  // no FAAB Budget to set or trade. Read on the choice as edited, before Save.
  const bidSourceOffered = waiverBidSourceOffered(s);
  const bidSourceLock = waiverBidSourceLock(ctx.state);
  const budgetMode = faabMode && !waiverBidsFromCapRoom({ ...s, faab: { ...(s.faab ?? {}), from: bidFrom } });
  const [pickSeasons, setPickSeasons] = useState(pickSeasonList(pickLeague, ctx.seasonYear + 1).join(", "));
  // The same rounds the rollover adds each season (trades.ts futurePickRounds: the full draft's rounds in a keeper league).
  const roundsDefault = futurePickRounds(pickLeague);
  const roundsField = futurePickRoundsField(pickLeague);
  const [pickRounds, setPickRounds] = useState(String(roundsDefault));
  // The projected order defaults to the worst team picking first; a setting flips it.
  const [projectedOrder, setProjectedOrder] = useState<string>(projectedOrderOf(s));
  // Rookie and MiLB Draft Order: reverse standings unless the league orders its drafts from the brackets.
  const [orderBasis, setOrderBasis] = useState<string>(draftOrderBasisOf(s));
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const isPoints = isPointsFormat(format);
  // Week scoring and the bracket controls belong to every head-to-head format; the engine scores points weeks too.
  const weekly = format === "h2h_categories" || format === "h2h_points";
  // The period the league plays on: the stored one, custom periods included, until another is picked. The
  // minimum notes and the per-period add limits' names read it.
  const leaguePeriod = periodInForce(period, s.schedule?.period);
  // An innings, starts or games minimum the league holds beside a period shorter than a week:
  // the settings never change a stored minimum on their own, so the Season Calendar says what each does (rulesHints.ts).
  const periodMinimumNotes = shortPeriodMinimumNotes(resolveRules(rules), { format, guillotine, period: leaguePeriod });
  const divList = useMemo(() => divNames.split(",").map((n) => n.trim()).filter(Boolean), [divNames]);
  // What a tool or an editor written on this page draws inside its open row: the rows' own side padding.
  const pad = "px-3.5";
  // WP9 (D3): roto and points leagues have no bracket; the controls hide and a saved bracket goes out as teams 0.
  const bracketFormat = playoffsAllowed(format);
  // W010: divisions and tie-breakers feed only head-to-head standings. Divisions stay while saved names exist, so a
  // league that switched formats can clear them; tie-breakers show only where they apply (the save writes them back).
  const standingsApply = h2hStandingsApply(format);
  const divisionsShown = standingsApply || resolveDivisions(s) != null;
  const divisionOfTeam = (id: string): number | null => { const i = divAssign[id]; return Number.isInteger(i) && i >= 0 && i < divList.length ? i : null; };
  const unassignedTeams = ctx.franchises.filter((f) => divisionOfTeam(f.id) == null);
  const playoffsOn = bracketPlayed(format, Number(playoffTeams));
  // SP2: a seeded bracket keeps its shape until the season ends (the server refuses the change too).
  const bracketLocked = playoffsLocked(ctx.settings, ctx.state);
  // W005: the side options the bracket plays; one it cannot use shows and saves as standard.
  const sides = effectiveSideOptions({ teams: Number(playoffTeams), reseed, consolation, divisionWinnersFirst, toiletBowl, placement }, { teamCount: ctx.franchises.length, divisions: divList.length });
  // The payout rows the league can pay (W002): a place past the last team (a team count lowered in setup) is left out
  // of both the editor and the save, instead of a save the server refuses. A Regular Season row only where places pay
  // the final finish (a league made from Oct 2026 on); an older league pays its standings.
  const payoutChoicesNow = payoutChoices(ctx.franchises.length, placesPay(s));
  const shownPayouts = offeredPayouts(payouts, payoutChoicesNow);
  const savedPayouts = payoutRows(shownPayouts);
  // The keeper engine's team cap, as edited (cap space trades show only with it on).
  const capOn = salaryCapOn({ keepers: keepersK });
  // An edit to the keeper cost or the team cap that the league's pending startup draft cannot charge is
  // refused on Save. The Keeper Preview's read says what the save is checked against (saveDraft, the server's own
  // answer), asked for once such an edit is made; until it answers, Save stays on and the server decides.
  const keepersNext = useMemo(() => ({ ...s, keepers: keepersK }), [s, keepersK]);
  const keeperEdited = keeperDraftChanged({ settings: s, draft: null }, { settings: keepersNext, draft: null });
  const { data: keeperRead } = useQuery<KeeperPreviewRoster>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/keepers/preview`], enabled: keeperEdited });
  const keeperSaveProblem = keeperEdited && keeperRead ? keeperDraftSaveProblem({ kind: ctx.kind, leagueType: ctx.leagueType, settings: s }, keepersNext, keeperRead.saveDraft ?? null) : null;
  // The Season Calendar edits the same playoff answers as the Playoffs section below.
  const planPlayoffs = useMemo<PlanPlayoffsValue>(() => ({ teams: bracketFormat ? Number(playoffTeams) || 0 : 0, weeksPerRound: Number(weeksPerRound) || 1, ...(roundWeeks ? { roundWeeks } : {}) }), [bracketFormat, playoffTeams, weeksPerRound, roundWeeks]);
  // W021: a guillotine league's calendar shows its own periods (its saved dates, when it has them) over its seats.
  const planView = useSeasonPlan(plan ?? firstPlan, planPlayoffs, ctx.seasonYear, { h2h: weekly, trades: !draftAndHold, guillotine: guillotine ? { teamCount: ctx.franchises.length, settings: s } : undefined, period, teamCount: ctx.franchises.length, toiletBowl: !!toiletBowl });
  /** A new scoring period is a plan choice: a league that has no plan yet gets the standard one with it. */
  const setPlanPeriod = (v: PeriodSettings) => { setPeriod(v); if (!plan) setPlan(firstPlan); };
  /** The Season Calendar and the Playoffs round lengths write the bracket the same way. */
  const setPlanPlayoffs = (v: PlanPlayoffsValue) => { setPlayoffTeams(String(v.teams)); setWeeksPerRound(String(v.weeksPerRound)); setRoundWeeks(v.roundWeeks); };
  const showPlan = planOpen || plan != null;
  const storedPlayoffs = Number(s.playoffs?.teams ?? 0) >= 2;

  // The whole form as a settings patch, built from the current state.
  const buildPatch = () => {
      const slotPatch: Record<string, number> = {};
      for (const [k, n] of Object.entries(slots)) if (n > 0) slotPatch[k] = n;
      const patch: any = {
        scoring: { ...(isPoints ? { format, weights, minGamePoints: minGamePoints === "" ? null : Number(minGamePoints) } : { format, categories: cats, h2hMode }), customCats, lowerIsBetter: lowerOverride, milb: { enabled: milbOn, levels: milbLevels, weight: Number(milbWeight) || 1 }, medianGame: weekly && medianGame, ...(medianMode ? { medianMode } : {}), ...(weekly ? { zeroZero, matchupTiebreakers } : {}), excludeGames },
        // Custom slots go as entered, so an unfinished one is refused on Save with the reason (W014). Columns need a label.
        roster: { slots: slotPatch, customSlots: customSlots.map((c) => ({ ...c, label: c.label.trim() })), columns: rosterColumns.filter((c) => c.label.trim()).map((c) => ({ ...c, label: c.label.trim() })), ...(off(reserveRoster, DEFAULT_RESERVE_ROSTER) || s.roster?.reserveRoster != null ? { reserveRoster } : {}) }, faab: { budget: Number(faab) || 0, ...(bidSourceOffered ? { from: bidFrom } : {}), ...(byFinish.method !== "off" || s.faab?.byFinish != null ? { byFinish } : {}) },
        keepers: { ...keepersK, count: keeperCount, prospectSpots: Math.min(keeperCount, Math.max(0, Number(keepersK.prospectSpots) || 0)), min: Math.min(Number(keepersK.min) || 0, keeperCount) },
        dues: { ...(s.dues ?? {}), amount: duesAmount.trim() === "" ? null : Number(duesAmount), payouts: savedPayouts, collect: duesCollect, partnerUrl: partnerUrl.trim(), note: duesNote.trim().slice(0, DUES_NOTE_MAX) },
        trades: { ...(s.trades ?? {}), review, votesToVeto: Math.max(1, Number(votesToVeto) || DEFAULT_REVIEW_POLICY.votesToVeto), windowHours: Math.max(1, Number(windowHours) || (STANDARD_REVIEW_HOURS[review] ?? DEFAULT_REVIEW_POLICY.windowHours)), reviewHours: Math.min(REVIEW_WINDOW_HOURS_MAX, Math.max(1, Number(reviewHours) || STANDARD_REVIEW_HOURS.commissioner)), expiryHours: Math.min(OFFER_EXPIRY_HOURS.max, Math.max(OFFER_EXPIRY_HOURS.min, Number(expiryHours) || DEFAULT_OFFER_EXPIRY_HOURS)), nextSeasonFaab, tradeAdds, shopToMany, capSpaceSeasons: Math.min(CAP_SPACE_SEASONS_MAX, Math.max(1, Number(capSpaceSeasons) || DEFAULT_ASSET_RULES.capSpaceSeasons)), ...(Number(capSpaceLimit) > 0 || s.trades?.capSpaceLimit != null ? { capSpaceLimit: Math.max(0, Number(capSpaceLimit) || 0) } : {}), perSeasonLimit: Math.max(0, Number(perSeasonLimit) || 0), perPairLimit: Math.max(0, Number(perPairLimit) || 0), reversalDays: Math.max(0, Number(reversalDays) || 0), pickSeasons: Math.min(PICK_SEASONS_MAX, Math.max(1, Number(pickHorizon) || 3)), conditions: conditionKinds },
        rollover: { ...(s.rollover ?? {}), auto: autoRollover },
        ...(guillotine ? { guillotine: { ...(s.guillotine ?? {}), ipPerWeek: Math.min(GUILLOTINE_IP_PER_WEEK_MAX, Math.max(0, Number(ipPerWeek) || 0)) } } : {}),
        calendar, tiebreakers, schedule: { ...(s.schedule ?? {}), divisionWeeks: Math.max(0, Number(divisionWeeks) || 0), ...(plan ? { plan } : {}), ...(plan && weekly && !samePlanPeriod(period, s.schedule?.period) ? { period } : {}) },
        // A league that never chose a Rookie and MiLB Draft Order keeps no key for it.
        draft: { projectedOrder, ...(orderBasis !== "reverse_standings" || s.draft?.orderBasis != null ? { orderBasis } : {}) },
        autoStart: { default: autoStartDefault },
        pool: { mode: poolChoice.mode === "custom" && poolChoice.teams.length === 0 ? "all" : poolChoice.mode, ...(poolChoice.mode === "custom" && poolChoice.teams.length > 0 ? { teams: poolChoice.teams } : {}), crossLeague, graceDays: Math.min(POOL_GRACE_DAYS_MAX, Math.max(1, Number(graceDays) || DEFAULT_POOL.graceDays)), copies: Number(copies) || 1 },
        divisions: divList.length >= 2 ? { names: divList, assignments: Object.fromEntries(Object.entries(divAssign).filter(([, i]) => i < divList.length)) } : { names: [], assignments: {} },
        ...(rules ? { rules } : {}),
        ...(waivers ? { waivers: { ...waivers, lastRunAt: s.waivers?.lastRunAt ?? null } } : {}),
      };
      // Reseed keeps the league's own answer where the toggle is not offered (a bracket under 6): the engine still
      // pairs a toilet bowl's later rounds by it, so saving the standard there would change a stored league.
      if (playoffsOn) patch.playoffs = { teams: Number(playoffTeams), weeksPerRound: Number(weeksPerRound) || 1, roundWeeks: roundWeeks ? roundWeeks.slice(0, 6) : null, reseed, consolation: sides.consolation, divisionWinnersFirst: sides.divisionWinnersFirst, toiletBowl: sides.toiletBowl, ...(toiletBowlFormat !== "losers" || s.playoffs?.toiletBowlFormat != null ? { toiletBowlFormat } : {}), placement: sides.placement, tiebreakers: playoffTiebreakersToSave(playoffTiebreakers) };
      // No Playoffs saves too: a league that had a bracket gets teams 0, so the regular season decides.
      else if (storedPlayoffs) patch.playoffs = { teams: 0 };
      return patch;
  };
  // The form as it loaded (first render), then as last saved. Save sends only what changed since (settingsDiff.ts),
  // so a section another panel saved while this page was open is not written back from a stale copy.
  const baseline = useRef<Record<string, any> | null>(null);
  if (baseline.current == null) baseline.current = buildPatch();
  // What the league holds, for keys it has never stored (the form's defaults still go out on the first save).
  const stored = useRef<Record<string, any>>(s);
  // Edits since the page loaded or last saved, for the Save bar.
  const formNow = buildPatch();
  const pending = changeCount(diffSettingsPatch(baseline.current ?? {}, formNow, baseline.current ?? {}));
  // The League Sheet (settingsSheet.ts): every setting step by step, read from the form as edited, so it moves before
  // Save; a row is marked while it reads differently from the form as last saved.
  const sheetLeague = { kind: ctx.kind, leagueType: ctx.leagueType, state: ctx.state, teamCount: ctx.franchises.length, name: ctx.leagueName ?? "", seasonYear: ctx.seasonYear, visibility: ctx.visibility };
  const sheetSaved = settingsSheet({ ...sheetLeague, settings: settingsWithEdits(s, baseline.current ?? {}) });
  const sheetNow = markSheetChanges(sheetSaved, settingsSheet({ ...sheetLeague, settings: settingsWithEdits(s, formNow) }));
  const sheetWords = new Map(sheetNow.flatMap((g) => g.rows.map((r) => [r.key, r.value] as const)));
  /** A section's answer in words, as the sheet says it; empty when the sheet has no such row. */
  const word = (key: string): string => sheetWords.get(key) ?? "";
  // Read at the moment an Ask box change is confirmed (the page renders anew after it, so unsaved edits would be lost).
  const pendingNow = useRef(0);
  pendingNow.current = pending;
  // The Grand Prize warning: a save the server stopped because it would take the league out of its contest,
  // held with its words until the commissioner keeps the rules or sends it again confirmed.
  const [gpHeld, setGpHeld] = useState<{ warning: RuleChangeWarning; patch: Record<string, any>; next: Record<string, any> } | null>(null);
  // The league's updatedAt as this form loaded it, then as its last save left it. The server refuses a save
  // when someone saved the same sections after this (409), since the form would write them back from its old copy.
  const loadedAt = useRef<string | null>(ctx.updatedAt ?? null);
  const send = async (patch: Record<string, any>, next: Record<string, any>, confirmGrandPrize: boolean) => {
    try {
      const body = { ...patch, ...(confirmGrandPrize ? { confirmGrandPrize: true } : {}), ...(loadedAt.current ? { loadedAt: loadedAt.current } : {}) };
      const res = await apiRequest("PATCH", `/api/hosted/leagues/${ctx.leagueId}/settings`, body);
      const out = typeof res?.json === "function" ? await res.json().catch(() => null) : null;
      if (typeof out?.updatedAt === "string") loadedAt.current = out.updatedAt;
      setGpHeld(null);
      setHadNote(duesNoteOf(next) !== "");
      baseline.current = next; stored.current = next;
      toast({ title: "League settings saved" }); setSavedAt(savedTime());
      invalidateLeague(qc, ctx.leagueId);
    } catch (e) {
      const warning = confirmGrandPrize ? null : ruleChangeWarningOf(e);
      if (warning) { setGpHeld({ warning, patch, next }); return; }
      setGpHeld(null);
      toast({ title: errCode(e) === "stale_settings" ? "Settings changed since this page opened" : "Could not save settings", description: errMsg(e), variant: "destructive" });
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const next = buildPatch();
      const patch = diffSettingsPatch(baseline.current ?? {}, next, stored.current);
      if (Object.keys(patch).length === 0) { toast({ title: "Nothing to save", description: "No settings changed since the page loaded." }); return; }
      await send(patch, next, false);
    } finally { setBusy(false); }
  };
  const saveAnyway = async () => {
    if (!gpHeld) return;
    setBusy(true);
    try { await send(gpHeld.patch, gpHeld.next, true); } finally { setBusy(false); }
  };
  // COMM-13: Open Join acts at once, like League Visibility beside it; it is not part of the Save bar.
  // Open Join and Future Draft Picks save from this page, so each takes the toast of the place it is drawn: the Saved
  // line under its Commissioner Tools row, the site's toast on its step (ToolLine.tsx).
  const saveOpenJoin = async (on: boolean, say: ToolToast = toast) => {
    const was = openJoin;
    setOpenJoin(on);
    try {
      await apiRequest("PATCH", `/api/hosted/leagues/${ctx.leagueId}/settings`, { membership: { ...(s.membership ?? {}), openJoin: on } });
      say({ title: on ? "Open Join is on" : "Open Join is off" });
      invalidateLeague(qc, ctx.leagueId);
    } catch (e) {
      setOpenJoin(was);
      say({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    }
  };
  const generatePicks = async (say: ToolToast = toast) => {
    setBusy(true);
    try {
      const seasons = pickSeasons.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n));
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/picks/generate`, { seasons, rounds: Number(pickRounds) || roundsDefault });
      const j = await r.json();
      say({ title: "Draft picks ready", description: `${j.created} new of ${j.total}` });
      invalidateLeague(qc, ctx.leagueId);
    } catch (e) { say({ title: "Could not generate picks", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const chip = (on: boolean) => `flex h-9 items-center justify-between rounded-md border px-2.5 text-[13px] ${on ? "border-primary bg-primary/10 font-semibold" : "border-border text-muted-foreground"}`;
  const tools = (sections: React.ComponentProps<typeof CommishTools>["sections"]) => (commish ? <CommishTools meta={commish} compact={compact} embedded sections={sections} /> : null);
  // A best ball league sets no lineup and makes no moves (W018): no cadence, lock or lock times by day, and only the
  // rule parts that still apply (position eligibility and the lineup caps), so no IL, minors, rookie or offseason rules.
  const rulesPart = (part: RulesPart) => <RulesEditor part={part} leagueId={ctx.leagueId} leagueState={ctx.state} value={rules} roto={!isPoints} format={format} guillotine={guillotine} bestBall={autoSetLineupOffered(format, draftAndHold)} onChange={setRules} slots={slots} omit={draftAndHold ? DRAFT_AND_HOLD_OMIT : undefined} period={leaguePeriod} />;
  const rulePartShown = (part: RulesPart) => !draftAndHold || (BEST_BALL_RULE_PARTS as readonly RulesPart[]).includes(part);

  // One section of the page, by its key: what it draws (SettingsFrame). A `rows(...)` body is the section's settings,
  // one row each under the section's name; any other body is a tool or a wide editor, one row that opens it in place
  // (`says` is the league's answer on that row, `above` what it also draws open over the step's tables); `top` draws
  // the whole section there with no row. A section whose panel draws its own heading passes no title and takes the
  // catalog's.
  type TableBody = { table: ReactNode };
  type SecOpts = { title?: string; hint?: ReactNode; help?: SettingsHelpKey; right?: ReactNode; acts?: boolean; says?: string; action?: string; above?: ReactNode; top?: boolean };
  type SecDef = { key: SettingsPageSection; part: SettingsPart };
  const rows = (body: ReactNode): TableBody => ({ table: body });
  const isTable = (b: ReactNode | TableBody): b is TableBody => b != null && typeof b === "object" && !Array.isArray(b) && !isValidElement(b) && "table" in b;
  const sec = (key: SettingsPageSection, { top, ...o }: SecOpts, body: ReactNode | TableBody): SecDef => {
    const title = o.title ?? pageSectionLabel(key);
    return { key, part: isTable(body) ? { ...o, title, kind: "table", body: body.table } : { ...o, title, kind: top ? "top" : "panel", body } };
  };
  /** A fact of the league that is not set here, as a row: what it is, and Why says where it is set. */
  const fact = (key: SettingsExtraSection, says: string, why: string) => sec(key, { says, action: "Why" }, <div className={`${pad} text-[13px] text-muted-foreground`}>{why}</div>);
  const seasonCalendar = <SeasonCalendar year={ctx.seasonYear} text={planView.text} months={planView.months} readOnly={!planOpen} dense />;
  const lifecycle = (parts: ("name" | "year" | "delete")[]) => <LeagueLifecyclePanel leagueId={ctx.leagueId} leagueName={ctx.leagueName ?? ""} state={ctx.state ?? "setup"} seasonYear={ctx.seasonYear} renewal={ctx.renewal} hasPlayedASeason={commish?.hasPlayedASeason === true} isOwner={isOwner} compact={compact} parts={parts} />;

  // The defaults a changed dot compares with.
  const dPool = resolvePool({});
  const scoringInUse = { excluded: off(excludeGames, resolveExcludeGames({})) };

  const defs: (SecDef | false | null | undefined | "")[] = [
    // Basics: the name the wizard asks first, then what was fixed when the league was created.
      sec("lifecycle", { title: "League Name", acts: true, says: ctx.leagueName ?? "", action: "Change" }, lifecycle(["name"])),
      fact("leagueType", leagueTypeLabelOf({ leagueType: ctx.leagueType, settings: s }), LEAGUE_TYPE_FIXED),
      fact("teams", `${ctx.franchises.length} teams`, `${SETTINGS_HELP.teamCount.help} It is set on the ${HELP_ELSEWHERE.teamCount?.where ?? "League Tab"}.`),
      sec("seasonYear", { acts: true, says: String(ctx.seasonYear), action: "Change" }, lifecycle(["year"])),
    // Draft
      commish && sec("drafts", { title: "Drafts", hint: "Schedule a draft, change its start time, start it now or cancel it. The draft order, seat swaps and rounds are in each draft's room.", acts: true },
        <DraftHub meta={commish} compact={compact} />),
      sec("draftOrder", { title: "Draft Order", hint: "How each new season's rookie and MiLB drafts are ordered, and how the board and pick values order the teams until the order is set." }, rows(<>
        <Field label="Rookie and MiLB Draft Order" help="draftOrderBasis" changed={orderBasis !== "reverse_standings"}><Select value={orderBasis} onChange={setOrderBasis}>{DRAFT_ORDER_BASES.map((k) => <option key={k} value={k}>{DRAFT_ORDER_BASIS_LABELS[k]}</option>)}</Select></Field>
        {orderBasis !== "brackets" && <Field label="Projected Draft Order" help="projectedOrder" changed={projectedOrder !== "worst_first"}><Select value={projectedOrder} onChange={setProjectedOrder}>{(Object.keys(PROJECTED_ORDER_LABELS) as ProjectedOrder[]).map((k) => <option key={k} value={k}>{PROJECTED_ORDER_LABELS[k]}</option>)}</Select></Field>}
      </>)),
    // Scoring
      sec("format", { title: "Scoring Format and Categories", hint: "How the league is scored. A change counts from the next week to finish; finished weeks keep the rules they were played under." }, rows(<>
        <Field label="Scoring Format" help="scoringFormat" changed={format !== "h2h_categories"} hint="Rotisserie, head-to-head by category or points, or season points."><Select value={format} onChange={setFormat}>{scoringFormatChoices(s).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        {!isPoints ? (
          <>
            <SettingBlock label="Categories" help="categories" changed={off(cats, DEFAULT_CATS)} says={word("sum.scoring")} hint="Pick from the chips, search every stat, or turn on Show All Stats.">
              <CategoryPicker standard={ALL_CATEGORIES} season={ctx.seasonYear} cats={cats} setCats={(next, lower) => { setCats(next); if (lower) setLowerOverride(lower); }} customCats={customCats} lowerOverride={lowerOverride} />
            </SettingBlock>
            {/* Which side wins each category (W111), shown at once when a category already wins the other way. */}
            <AdvancedPart count={1} what="which way each category wins" inUse={categorySummary(cats, customCats, lowerOverride).changed > 0} pad="px-0">
              <SettingBlock label="Which Way Wins" says={categorySummary(cats, customCats, lowerOverride).changed > 0 ? `${categorySummary(cats, customCats, lowerOverride).changed} changed` : "Standard"}><CategoryDirections cats={cats} customCats={customCats} lowerOverride={lowerOverride} setLowerOverride={setLowerOverride} /></SettingBlock>
            </AdvancedPart>
            {format === "h2h_categories" && <Field label="Head-to-Head Record" help="h2hRecord" changed={h2hMode !== "each_category"} hint="One result per category, or one per matchup."><Select value={h2hMode} onChange={setH2hMode}>{H2H_MODES.map((k) => <option key={k} value={k}>{H2H_MODE_LABELS[k]}</option>)}</Select></Field>}
          </>
        ) : (
          <SettingBlock label="Points per Stat" help="pointsPerStat" changed={off(weights, DEFAULT_WEIGHTS)} says={word("sum.scoring")} hint="Use negative numbers for stats that should cost points.">
            <WeightsEditor base={DEFAULT_WEIGHT_KEYS} season={ctx.seasonYear} weights={weights} setWeights={setWeights} customCats={customCats} />
          </SettingBlock>
        )}
      </>)),
      guillotine && sec("guillotine", { title: "Guillotine", hint: "This is a guillotine league, set when it was created. The lowest team in each period is cut and its players go to waivers; the last team standing wins." }, rows(<>
        {isPoints ? <p className="text-xs text-muted-foreground">Season points leagues have no innings minimum.</p>
          : <Field label="Innings Minimum per Week" help="guillotineIpPerWeek" changed={ipPerWeek !== String(DEFAULT_IP_PER_WEEK)} hint={GUILLOTINE_IP_HINT}><Num value={ipPerWeek} onChange={setIpPerWeek} min={0} max={GUILLOTINE_IP_PER_WEEK_MAX} /></Field>}
      </>)),
      // Build a Stat: the league's built stats sit right under the picker, as in the setup wizard.
      sec("customCats", { title: "Your Stats", help: "customCategories", hint: `${yourStatsLine(isPoints)} They count from the next scored week; finished weeks are not re-scored.` }, <div className={`${pad} py-3`}><YourStats heading={false} customCats={customCats} setCustomCats={setCustomCats} season={ctx.seasonYear} full={!isPoints && categoriesFull(cats)} points={isPoints} onAdded={(k) => { const next = afterCustomCatAdded(isPoints, k, cats, weights); if ("weights" in next) setWeights(next.weights); else setCats(next.categories); }} /></div>),
      weekly && sec("median", { title: "League Median Game", help: "medianGame", hint: "Each matchup every team also plays the median score of the league, so a matchup can add a second result to the record. A change counts from the next matchup to finish." }, rows(<>
        <Toggle label="League Median Game" help="medianGame" changed={medianGame} hint="The record against the median joins the standings record and shows in its own vs Median column. Turning it on or off re-scores finished weeks." checked={medianGame} onChange={setMedianGame} />
        {medianGame && format === "h2h_categories" && (
          <Field label="Median Game Counts As" help="medianGameMode" changed={!!medianMode && medianMode !== (h2hMode === "most_categories" ? "total" : "each")} hint="One result for the matchup (more categories won than lost against the median is a win), or one result per category.">
            <Select value={medianMode || (h2hMode === "most_categories" ? "total" : "each")} onChange={setMedianMode}><option value="total">{MEDIAN_MODE_LABELS.total}</option><option value="each">{MEDIAN_MODE_LABELS.each}</option></Select>
          </Field>
        )}
      </>)),
      weekly && sec("zeroZero", { title: "Count 0-0 Results", help: "countZeroZero", hint: "How a 0-0 category or matchup counts. A change applies from the next matchup to finish; finished weeks stay as they were scored." }, rows(
        <Field label="Count 0-0 Results" help="countZeroZero" changed={zeroZero !== "count"} hint="Do not count leaves a 0-0 category or matchup out of the record, so it is neither a win, a loss nor a tie."><Select value={zeroZero} onChange={setZeroZero}>{ZERO_ZERO_MODES.map((k) => <option key={k} value={k}>{ZERO_ZERO_LABELS[k]}</option>)}</Select></Field>
      )),
      isPoints && sec("gameFloor", { title: "Minimum Fantasy Points per Game", help: "minGamePoints", hint: "A floor under one player's single game. It applies from the day you save it; games already played keep their scores." }, rows(
        <Field label="Minimum Fantasy Points per Game" help="minGamePoints" changed={minGamePoints !== ""} hint={`From ${MIN_GAME_POINTS_LOWEST} to ${MIN_GAME_POINTS_HIGHEST}, or blank for no floor. 0 means no game scores below zero.`}><Num nullable value={minGamePoints} onChange={setMinGamePoints} min={MIN_GAME_POINTS_LOWEST} max={MIN_GAME_POINTS_HIGHEST} decimals={1} placeholder="None" /></Field>
      )),
      sec("excluded", { title: "Excluded Games and Dates", help: "excludedGames", hint: "Games or whole days that never count toward any team. Saving re-scores the finished weeks it touches." },
        <AdvancedPart count={1} what="games or dates that never count" inUse={scoringInUse.excluded} pad={pad}><div className={`${pad} py-3`}><ExcludedGamesEditor leagueId={ctx.leagueId} value={excludeGames} onChange={setExcludeGames} /></div></AdvancedPart>),
      sec("milb", { title: "MiLB Scoring", hint: "Whether a player in a minors spot adds his minor-league line to the team's totals." }, rows(<>
        {/* Only roto and season points use season totals; every head-to-head week, points included, uses MLB stats. */}
        <Toggle label={SETTINGS_HELP.milbScoring.label} help="milbScoring" changed={milbOn} hint={format === "roto_5x5" || format === "points" ? "Their minor-league season line at the levels below joins the team's season totals." : "Season totals only: head-to-head weeks use MLB stats."} checked={milbOn} onChange={setMilbOn} />
        {milbOn && <>
          <SettingBlock label="Levels That Count" help="milbLevels" changed={off([...milbLevels].sort(), ["AA", "AAA"])} says={word("scoring.milb.levels")}><div className="flex flex-wrap gap-1.5">{MILB_LEVELS.map((l) => { const on = milbLevels.includes(l); return <ToggleChip key={l} on={on} onClick={() => setMilbLevels(on ? milbLevels.filter((x) => x !== l) : [...milbLevels, l])}>{l}</ToggleChip>; })}</div></SettingBlock>
          <Field label="MiLB Stat Weight" help="milbWeight" changed={Number(milbWeight) !== 1} hint="1 = a minor-league stat counts the same as a big-league one; 0.5 = half."><Num value={milbWeight} onChange={setMilbWeight} min={MILB_WEIGHT_MIN} max={MILB_WEIGHT_MAX} decimals={2} fallback={1} /></Field>
        </>}
      </>)),
    // Rosters
      sec("slots", { title: "Roster Spots", help: "rosterSlots", says: word("sum.roster"), hint: "How many of each spot every team carries. LF, CF and RF take players with games at that spot; DH takes any hitter. BN is the bench; IL, IL60 (the MLB 60-day IL only), NA (see Who Fits an NA Spot), TAXI, MiLB and RES (Reserve, any player) sit outside the active lineup and never score." }, <>
        <div className={`grid grid-cols-4 gap-1.5 ${pad} py-3 sm:grid-cols-7`}>
          {slotKeys.map((k) => <label key={k} className={`flex h-10 items-center justify-between rounded-md border px-2 text-[12px] ${(slots[k] ?? 0) !== (DEFAULT_SLOTS[k] ?? 0) ? "border-primary/60" : "border-border"}`}><span className="font-semibold">{k}</span><SheetNum value={slots[k] ?? 0} max={slotCountMax(k)} onChange={(n) => setSlots({ ...slots, [k]: n })} className="h-7 w-11 rounded border border-border bg-background px-1 text-right text-xs" /></label>)}
        </div>
        {!draftAndHold && <div className={`${pad} pb-3`}><SettingBlock label={SETTINGS_HELP.reserveRoster.label} help="reserveRoster" changed={off(reserveRoster, DEFAULT_RESERVE_ROSTER)} says={reserveRoster.length ? reserveRoster.map((k) => RESERVE_ROSTER_LABELS[k]).join(", ") : "None"}>
          <div className="flex flex-wrap gap-1.5">{RESERVE_ROSTER_KINDS.map((k) => { const on = reserveRoster.includes(k); return <ToggleChip key={k} on={on} onClick={() => setReserveRoster(RESERVE_ROSTER_KINDS.filter((x) => (x === k ? !on : reserveRoster.includes(x))))}>{RESERVE_ROSTER_LABELS[k]}</ToggleChip>; })}</div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">{RESERVE_ROSTER_RULE}</p>
        </SettingBlock></div>}
      </>),
      sec("pool", { title: "Player Pool", help: "playerPool", hint: "Which MLB teams the league draws from, and what happens to a rostered player who moves outside the pool." }, rows(<>
          <SettingBlock label={SETTINGS_HELP.playerPool.label} help="playerPool" changed={poolChoice.mode !== dPool.mode} says={poolLabel({ ...dPool, mode: poolChoice.mode, teams: poolChoice.teams })}><PoolPicker value={poolChoice} onChange={setPoolChoice} cols={compact ? 2 : 4} /></SettingBlock>
          {poolChoice.mode !== "all" && <Field label="Player Moves Outside the Pool" help="poolMoveRule" changed={crossLeague !== dPool.crossLeague} hint="A trade, a signing or a waiver claim by a club outside the pool.">
            <Select value={crossLeague} onChange={(v) => setCrossLeague(v as CrossLeagueRule)}>{CROSS_LEAGUE_RULES.map((r) => <option key={r} value={r}>{CROSS_LEAGUE_LABELS[r]}</option>)}</Select>
          </Field>}
          {poolChoice.mode !== "all" && crossLeague === "grace" && <Field label="Pool Grace Days" help="poolGraceDays" changed={Number(graceDays) !== dPool.graceDays} hint="Days after the move before the roster is illegal."><Num value={graceDays} onChange={setGraceDays} min={1} max={POOL_GRACE_DAYS_MAX} fallback={DEFAULT_POOL.graceDays} /></Field>}
          <Field label="Copies of Each Player" help="copiesOfPlayer" changed={Number(copies) !== 1} hint="How many teams may roster the same player. Change it before the draft or in the offseason.">
            <Select value={copies} onChange={setCopies}>{copiesChoicesFor(copiesReady, resolveCopies(s)).map((c) => <option key={c.value} value={String(c.value)}>{c.label}</option>)}</Select>
          </Field>
      </>)),
      sec("lineups", { title: "Lineups", hint: draftAndHold ? "The caps that stop a spot from scoring. Every lineup is set for the team." : "How often lineups are set, when they lock, and the caps that stop a spot from scoring." }, rows(<>
        {rulesPart("lineups")}
        {/* Only where the morning pass runs (W069): daily lineups, and not when the best lineup is set for every team. It follows the Roster Deadline select before save; a stored default is kept. */}
        {autoStartOffered(resolveRules(rules)) && <Toggle label="Auto-Start Active Players by Default" help="autoStartDefault" changed={autoStartDefault} hint={AUTO_START_HINT} checked={autoStartDefault} onChange={setAutoStartDefault} />}
      </>)),
      sec("eligibility", { title: "Position Eligibility", hint: "What a player must have done to be eligible at a position, and how a two-way player is rostered.", right: <EligibilityStatusChip value={resolveRules(rules).eligibility} /> }, rows(rulesPart("eligibility"))),
      rulePartShown("il") && sec("il", { title: "Injured List", hint: "Who may sit in an IL spot and what happens when he is healthy again." }, rows(rulesPart("il"))),
      rulePartShown("minors") && sec("minors", { title: "Minors Spots", hint: "Who counts as a prospect for the minors spots, and when he graduates." }, rows(rulesPart("minors"))),
      rulePartShown("rookies") && sec("rookies", { title: "Rookies and Starters", hint: "How many rookies a team carries, the taxi spots, and the starters each lineup spot must have at lock." }, rows(rulesPart("rookies"))),
      rulePartShown("offseason") && sec("offseason", { title: "Offseason Rosters", hint: "Roster size between rollover and cut-down day." }, rows(rulesPart("offseason"))),
      sec("customSlots", { title: "Custom Spots", help: "customSlots", hint: "Starting spots you define: a label, the positions that fit and how many each team carries." },
        <AdvancedPart count={1} what="starting spots you define" inUse={customSlots.length > 0} pad={pad}><CustomSlotsEditor value={customSlots} onChange={setCustomSlots} pad={`${pad} py-3`} /></AdvancedPart>),
      sec("columns", { title: "Roster Columns", help: "rosterColumns", hint: "Extra columns on every team roster and in the roster export. Values follow the player across teams. Set them on the team page." },
        <AdvancedPart count={1} what="extra columns on every roster" inUse={rosterColumns.length > 0} pad={pad}><RosterColumnsEditor value={rosterColumns} onChange={setRosterColumns} pad={`${pad} py-3`} /></AdvancedPart>),
      !draftAndHold && sec("cantDrop", { title: "Can't-Drop List", help: "cantDrop", hint: "Players managers cannot drop, for good or through a date. Commissioner moves are not blocked.", acts: true },
        <CantDropPanel leagueId={ctx.leagueId} franchises={ctx.franchises} compact={compact} />),
      legality && sec("legality", { title: "Roster Legality", help: "rosterLegality", hint: "Open problems from the nightly sweep, each with a box to excuse it for a reason, and what happens to a team with each kind of problem.", acts: true }, legality),
      commish && sec("editRoster", { acts: true }, tools(["rosters"])),
    // Transactions
      // Add limits beside the trade limits (W089), as the setup wizard files them.
      sec("limits", { title: "Add Limits", hint: "Caps on adds. 0 = no limit." }, rows(rulesPart("limits"))),
      sec("trades", { title: "Trade Review and Limits", hint: "How trades are reviewed, how long offers live, and how many a team can make." }, rows(<>
        <Field label="Trade Review" help="tradeReview" changed={review !== NEW_LEAGUE_REVIEW.review} hint={reviewPolicySummary(resolveReviewPolicy({ trades: { review, votesToVeto: Number(votesToVeto), windowHours: Number(windowHours), reviewHours: Number(reviewHours) } }), { lockUnit: windowLockUnit(resolveRules(rules), s) })}><Select value={review} onChange={(v) => {
          // A league that never stored its hours starts a newly picked vote or window on its standard hours, as the
          // setup wizard does; hours typed here are kept.
          const m = v as ReviewMode;
          setReview(m);
          setWindowHours(windowHoursOnPick(m, windowHours, s.trades?.windowHours != null || windowHoursTyped));
        }}>{REVIEW_MODES.map((m) => <option key={m} value={m}>{REVIEW_MODE_LABELS[m]}</option>)}</Select></Field>
        {review === "vote" && <Field label={SETTINGS_HELP.vetoesToKill.label} help="vetoesToKill" changed={Number(votesToVeto) !== DEFAULT_REVIEW_POLICY.votesToVeto}><Num value={votesToVeto} onChange={setVotesToVeto} min={1} max={votesToVetoMax(ctx.franchises.length)} fallback={DEFAULT_REVIEW_POLICY.votesToVeto} /></Field>}
        {(review === "vote" || review === "window") && <Field label={SETTINGS_HELP.reviewWindow.label} help="reviewWindow" changed={Number(windowHours) !== STANDARD_REVIEW_HOURS[review]} hint={TRADE_FIELD_HINTS[review]}><Num value={windowHours} onChange={(v) => { setWindowHours(v); setWindowHoursTyped(true); }} min={1} max={REVIEW_WINDOW_HOURS_MAX} fallback={STANDARD_REVIEW_HOURS[review]} /></Field>}
        {review === "commissioner" && <Field label={SETTINGS_HELP.reviewWindow.label} help="reviewWindow" changed={Number(reviewHours) !== STANDARD_REVIEW_HOURS.commissioner} hint={TRADE_FIELD_HINTS.commissioner}><Num value={reviewHours} onChange={setReviewHours} min={1} max={REVIEW_WINDOW_HOURS_MAX} fallback={STANDARD_REVIEW_HOURS.commissioner} /></Field>}
        <Field label={SETTINGS_HELP.offerExpiry.label} help="offerExpiry" changed={Number(expiryHours) !== 72} hint="From 12 to 240 hours."><Num value={expiryHours} onChange={setExpiryHours} min={OFFER_EXPIRY_HOURS.min} max={OFFER_EXPIRY_HOURS.max} fallback={DEFAULT_OFFER_EXPIRY_HOURS} /></Field>
        <Field label={SETTINGS_HELP.reversalWindow.label} help="reversalWindow" changed={Number(reversalDays) !== TRADE_DEFAULTS.reversalDays} hint={TRADE_FIELD_HINTS.reversalDays}><Num value={reversalDays} onChange={setReversalDays} min={0} max={TRADE_LIMITS.reversalDays} /></Field>
        <Field label={SETTINGS_HELP.tradesPerSeason.label} help="tradesPerSeason" changed={Number(perSeasonLimit) !== TRADE_DEFAULTS.perSeasonLimit} hint={TRADE_FIELD_HINTS.tradeCount}><Num value={perSeasonLimit} onChange={setPerSeasonLimit} min={0} max={TRADE_LIMITS.perSeasonLimit} /></Field>
        <Field label={SETTINGS_HELP.tradesPerPair.label} help="tradesPerPair" changed={Number(perPairLimit) !== TRADE_DEFAULTS.perPairLimit} hint={TRADE_FIELD_HINTS.tradeCount}><Num value={perPairLimit} onChange={setPerPairLimit} min={0} max={TRADE_LIMITS.perPairLimit} /></Field>
        {capOn && <Field label={SETTINGS_HELP.capSpaceSeasons.label} help="capSpaceSeasons" changed={Number(capSpaceSeasons) !== 3} hint="How many seasons out, counting this one, cap space can be traded."><Num value={capSpaceSeasons} onChange={setCapSpaceSeasons} min={1} max={CAP_SPACE_SEASONS_MAX} fallback={DEFAULT_ASSET_RULES.capSpaceSeasons} /></Field>}
        {capOn && <Field label={SETTINGS_HELP.capSpaceLimit.label} help="capSpaceLimit" changed={Number(capSpaceLimit) > 0} hint={`${capSpaceRange(Number(capSpaceLimit), resolveSalaryCap({ keepers: keepersK }).amount)}0 = no limit.`}><Num value={capSpaceLimit} onChange={setCapSpaceLimit} min={0} max={CAP_SPACE_LIMIT_MAX} /></Field>}
      </>)),
      sec("pickTrading", { title: "Pick Trading", hint: futurePicks ? "How far ahead picks can be traded and the conditions a traded pick may carry." : "The conditions a traded pick may carry. This league trades only its coming draft's picks, so swap rights are the one condition that applies." }, rows(<>
        {futurePicks && <Field label={SETTINGS_HELP.pickHorizon.label} help="pickHorizon" changed={Number(pickHorizon) !== pickSeasonsOf({})} hint="Rollover adds picks to match."><Select value={pickHorizon} onChange={setPickHorizon}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={String(n)}>{n} season{n === 1 ? "" : "s"}</option>)}</Select></Field>}
        <SettingBlock label={SETTINGS_HELP.pickConditions.label} help="pickConditions" changed={conditionKinds.filter((k) => offeredConds.includes(k)).length !== offeredConds.length} says={word("trades.conditions")} hint="Turn one off to keep it out of new offers.">
          <div className="grid gap-1.5 sm:grid-cols-2">
            {offeredConds.map((k) => { const on = conditionKinds.includes(k); return <button key={k} type="button" title={CONDITION_CHIPS[k].hint} aria-pressed={on} onClick={() => setConditionKinds(on ? conditionKinds.filter((x) => x !== k) : [...conditionKinds, k])} className={chip(on)}><span>{CONDITION_CHIPS[k].label}</span><span className="text-[11px]">{on ? "On" : "Off"}</span></button>; })}
          </div>
        </SettingBlock>
      </>)),
      /* Trade Value Confidence and Verdict Basis are gone until a trade verdict exists; no screen
          shows one (server/hosted/tradeValues.ts), and the app never offered them. Stored values stay and change nothing.
          */
      sec("tradeDesk", { title: "Trade Desk", hint: "The ways managers can offer." }, rows(<>
        {budgetMode && <Toggle label="Trade Next Season's FAAB" help="nextSeasonFaab" changed={!nextSeasonFaab} hint="Teams can include next year's budget in a deal." checked={nextSeasonFaab} onChange={setNextSeasonFaab} />}
        {seasonAddLimit({ rules }) > 0 && <Toggle label={SETTINGS_HELP.tradeAdds.label} help="tradeAdds" changed={tradeAdds} hint="Teams can include some of their season's adds in a deal." checked={tradeAdds} onChange={setTradeAdds} />}
        <Toggle label="Shop an Offer to Several Teams" help="shopToMany" changed={!shopToMany} hint="The same offer can go to up to six teams; the first to accept gets it." checked={shopToMany} onChange={setShopToMany} />
      </>)),
      sec("waivers", { title: "Waivers and Free Agents", hint: `How claims run: the mode, run days and time, and how long a dropped player waits${budgetMode ? ", plus the season FAAB budget" : ""}.` }, rows(<>
        {faabMode && bidSourceOffered && <Field label="Waiver Bids From" help="waiverBidsFrom" changed={bidFrom !== "faab"} hint={bidSourceLock ?? "Cap room uses the same dollars as the team's salaries. Change it before the season starts."}>
          <Select value={bidFrom} onChange={(v) => setBidFrom(v === "cap_room" ? "cap_room" : "faab")} disabled={!!bidSourceLock}>{WAIVER_BID_SOURCES.map((k) => <option key={k} value={k}>{WAIVER_BID_SOURCE_LABELS[k]}</option>)}</Select>
        </Field>}
        {faabMode && !budgetMode && <Field as="div" label="Waiver Bids"><div className="text-[13px] leading-[1.45] text-muted-foreground">{CAP_ROOM_BIDS_TEXT}</div></Field>}
        {budgetMode && <Field label="FAAB Budget" help="faabBudget" changed={Number(faab) !== FAAB_BUDGET_DEFAULT} hint="Each team's free-agent budget for the season."><Num value={faab} onChange={setFaab} min={0} max={FAAB_BUDGET_MAX} /></Field>}
        {budgetMode && <FaabByFinishEditor value={byFinish} budget={Number(faab) || 0} teamCount={ctx.franchises.length} onChange={setByFinish} />}
        <WaiversEditor value={waivers} kind="dynasty" budget={Number(faab)} capRoom={faabMode && !budgetMode} saved={{ leagueId: ctx.leagueId, waivers: s.waivers }} onChange={setWaivers} />
      </>)),
    // Season
      // The Season Calendar sits open at the top of the step, as in the wizard; while the plan can still change, its row
      // opens the choices the calendar is built from. Once the season is under way the calendar is all there is.
      showPlan && (planOpen
        ? sec("seasonCalendar", { title: "Season Calendar", help: "seasonCalendar", says: word("sum.season") || planView.text.summary.regularSpan, action: "Change", above: seasonCalendar, hint: "The schedule is built backward from the day your season ends: the playoffs finish there, and the regular-season weeks fill in front of them. Saving rebuilds a schedule nothing has scored yet." },
          <div className={`${pad} grid min-w-0 content-start gap-3 py-2`}>
            {!plan && <div className="text-[12px] text-muted-foreground">This league's schedule was set before the season plan. Change any choice here and save to build the schedule from it.</div>}
            <SeasonPlanFields year={ctx.seasonYear} plan={plan ?? firstPlan} onPlan={setPlan} playoffs={planPlayoffs} onPlayoffs={setPlanPlayoffs} teamCount={Math.max(2, ctx.franchises.length)} h2h={weekly} customize built={planView.plan} text={planView.text} tips period={period} onPeriod={setPlanPeriod} />
            {/* A stored minimum is never changed by a period pick; where one sits beside a short period, the picker says what it does. */}
            {periodMinimumNotes.map((n) => <div key={n.field} className="text-[12px] text-muted-foreground" data-testid={`period-minimum-note-${n.field}`}>{n.note} Change it under Settings &gt; Lineups.</div>)}
          </div>)
        : sec("seasonCalendar", { top: true, title: "Season Calendar" }, <>{seasonCalendar}<div className="mt-2 text-[12px] text-muted-foreground">The season is under way, so the plan is set. Edit single weeks from the Schedule tools.</div></>)),
      sec("schedule", { title: "Schedule", help: "schedule", hint: s.schedule?.plan ? "Build the matchups any time: teams without a manager are included. The Season Calendar sets the scoring period. Any period that has not been scored can be rewritten." : "Pick the scoring period and build the matchups any time: teams without a manager are included. Any period that has not been scored can be rewritten.", acts: true }, <SchedulePanel ctx={ctx} compact={compact} />),
      weekly && sec("weekScoring", { title: SETTINGS_HELP.weekScoring.label, help: "weekScoring", hint: "Score a period now, re-score one after a stat correction, or re-score every finished period with the current rules.", acts: true }, <WeekScoringPanel ctx={ctx} compact={compact} />),
      !bracketFormat && sec("playoffs", { title: "Playoffs" }, <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{finalStandingsLine(format, guillotine)}</div>),
      bracketFormat && sec("playoffs", { title: "Playoffs", hint: "How many teams make it, how long each round runs, and how the bracket is seeded. No playoffs means the regular-season standings decide." }, rows(<>
        {bracketLocked && <RowBlock><div className="text-[12px] text-muted-foreground">{PLAYOFFS_LOCKED_LINE}</div></RowBlock>}
        {!planOpen && !bracketLocked && <Field label="Playoff Teams" help="playoffTeams" changed={playoffsOn}><Select value={playoffTeams} onChange={(v) => setPlanPlayoffs(resizePlayoffs(planPlayoffs, Number(v)))}><option value="0">No playoffs</option>{playoffTeamChoices(Math.max(2, ctx.franchises.length), Number(playoffTeams)).map((n) => <option key={n} value={String(n)}>{playoffTeamsLabel(n)}</option>)}</Select></Field>}
        {planOpen && <RowBlock><div className="text-[12px] text-muted-foreground">Playoff Teams and the round lengths are set in the Season Calendar above.</div></RowBlock>}
        {playoffsOn && !bracketLocked && <>
          {!planOpen && <PlayoffWeeksFields playoffs={planPlayoffs} onPlayoffs={setPlanPlayoffs} customize tips changedDots />}
          <PlayoffSideOptions value={sides} onChange={(v) => { const d = sideOptionChanges(sides, v); if (d.reseed !== undefined) setReseed(d.reseed); if (d.consolation !== undefined) setConsolation(d.consolation); if (d.divisionWinnersFirst !== undefined) setDivisionWinnersFirst(d.divisionWinnersFirst); if (d.toiletBowl !== undefined) setToiletBowl(d.toiletBowl); if (d.placement !== undefined) setPlacement(d.placement); }}
            teams={Number(playoffTeams)} teamCount={ctx.franchises.length} divisions={divList.length} show={["reseed", "divisionWinnersFirst", "consolation", "toiletBowl", "placement"]} changedDots />
          {sides.toiletBowl && <Field label="Toilet Bowl Format" help="toiletBowlFormat" changed={toiletBowlFormat !== "losers"} hint={orderBasis === "brackets" && toiletBowlFormat !== "winners" ? "Rookie and MiLB Draft Order reads the places of a Winner moves on toilet bowl." : "Winner moves on seeds by record and gives every team a place."}><Select value={toiletBowlFormat} onChange={setToiletBowlFormat}>{TOILET_BOWL_FORMATS.map((k) => <option key={k} value={k}>{TOILET_BOWL_FORMAT_LABELS[k]}</option>)}</Select></Field>}
        </>}
      </>)),
      weekly && playoffsOn && sec("bracket", { title: "Playoff Bracket", help: "playoffBracket", hint: "Start the bracket and advance rounds. The nightly job does both on its own; these buttons are for the commissioner who will not wait.", acts: true },
        <BracketPanel ctx={{ leagueId: ctx.leagueId, isCommissioner: ctx.isCommissioner, seasonYear: ctx.seasonYear }} fname={(id) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team"} frame="settings" controls />),
      divisionsShown && sec("divisions", { title: "Divisions", hint: standingsApply ? "Name the divisions, assign every team, and set the division weeks at the end of the schedule." : "Only head-to-head standings use divisions. Clear the names to remove them." }, rows(<>
        <Field label="Division Names" help="divisionNames" changed={divList.length > 0} hint="Comma separated. Two or more names turn divisions on; leave empty for none."><input value={divNames} onChange={(e) => setDivNames(e.target.value)} placeholder="Example: East, West" className={inputCls} /></Field>
        <Field label="Division Weeks at the End" help="divisionWeeks" changed={Number(divisionWeeks) !== 0} hint={opponentsPerPeriodOf(s) > 1 ? "Division weeks need one opponent per scoring period. Leave this at 0." : "Weeks at the end of the schedule played inside the division."}><Num value={divisionWeeks} onChange={setDivisionWeeks} min={0} max={DIVISION_WEEKS_MAX} /></Field>
        {divList.length >= 2 && (
          <RowBlock>
            {/* A team with no division sits out every Division Week, so the page says which ones have none. */}
            <SubHead hint={unassignedTeams.length > 0
              ? `${unassignedTeams.length === 1 ? `${unassignedTeams[0].name} has` : `${unassignedTeams.length} teams have`} no division and would sit out every Division Week. Saving new assignments builds the schedule again until a week is scored.`
              : "Every team needs a division. Saving new assignments builds the schedule again until a week is scored."}>Division Assignments</SubHead>
            <div className="grid gap-x-6 sm:grid-cols-2">
              {ctx.franchises.map((f) => (
                <label key={f.id} className="flex h-11 items-center justify-between gap-2 border-b border-border/70 text-sm last:border-0 sm:last:border-b sm:[&:nth-last-child(-n+2)]:border-0"><span className="truncate">{f.name}</span><select value={divAssign[f.id] ?? ""} onChange={(e) => setDivAssign((a) => ({ ...a, [f.id]: Number(e.target.value) }))} className={`h-8 rounded-md border bg-background px-2 text-xs ${divisionOfTeam(f.id) == null ? "border-destructive text-destructive" : "border-border"}`}><option value="">None</option>{divList.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></label>
              ))}
            </div>
          </RowBlock>
        )}
      </>)),
      standingsApply && sec("tiebreakers", { title: "Tie-Breakers", help: "tiebreakers", hint: "Applied in order when teams finish level in the standings and the playoff seeding." }, rows(<>
        {/* A tie-breaker already picked in another spot is not offered again. */}
        <TieBreakerFields value={tiebreakers} onChange={setTiebreakers} format={format} divisions={divList.length} changedDots />
      </>)),
      matchupTiebreakersApply({ scoring: { format, h2hMode } }) && sec("matchupTiebreakers", { title: "Matchup Tie-Breakers", help: "matchupTiebreakers", hint: "What decides a tied regular-season matchup, in order. With none, or when no rule separates the teams, the tie stands. A change leaves finished weeks as they were scored." }, rows(<>
        <MatchupTieBreakerFields value={matchupTiebreakers} onChange={setMatchupTiebreakers} format={format} divisions={divList.length} playoff={false} changedDots />
      </>)),
      playoffsOn && sec("playoffTiebreakers", { title: "Playoff Tie-Breakers", help: "playoffTiebreakers", hint: "What decides a tied playoff matchup, in order. The higher seed moves on when no rule separates the teams." }, rows(<>
        <MatchupTieBreakerFields value={playoffTiebreakers} onChange={setPlayoffTiebreakers} format={format} divisions={divList.length} playoff changedDots />
      </>)),
      sec("calendar", { title: "League Calendar", help: "leagueCalendar", hint: plan && planOpen ? "The season's key dates. Managers see them on the League tab. Reset to Defaults leaves the four dates the Season Calendar sets." : "The season's key dates. Managers see them on the League tab.", right: <button type="button" onClick={() => setCalendar(calendarAfterReset(calendar, !!plan && planOpen))} className="rounded-md border border-border px-2.5 py-1 text-[12px] font-semibold text-muted-foreground">Reset to Defaults</button> },
        <div className={`${pad} py-3`}><CalendarEditor value={calendar} seasonYear={ctx.seasonYear} mode="season" onChange={setCalendar} header={false} planned={plan && planOpen ? planView.plan.calendar : undefined} uses={calendarUses} /></div>),
      commish && sec("recap", { acts: true }, tools(["season"])),
      commish && sec("results", { acts: true }, tools(["results"])),
      // Waiver Dates and Move Counts: on Free Agents, beside the rules they act on.
      commish && !draftAndHold && sec("waiverDates", { acts: true }, tools(["waiverDates"])),
      commish && limitsOn && sec("moveCounts", { acts: true }, tools(["moveCounts"])),
    // Offseason
      sec("seasonMode", { title: "Season Status", help: "seasonMode", hint: "Offseason Mode pauses roster rules after the final week; Season Mode checks every roster again from Opening Day.", acts: true },
        <SeasonModePanel leagueId={ctx.leagueId} isCommissioner={ctx.isCommissioner} bestBall={draftAndHold} compact={compact} state={ctx.state} />),
      sec("keepers", { title: "Keepers", says: word("sum.keepers"), hint: "Who stays from one season to the next, and what each one costs. A kept player's price and how it rises is his value." },
        <div className={`${pad} py-3`}><LeagueKeepers leagueId={ctx.leagueId} isCommissioner={ctx.isCommissioner} keepers={keepersK} onChange={setKeepersK} settings={s} teams={ctx.franchises} leagueType={ctx.leagueType} deadline={resolveCalendar(calendar, ctx.seasonYear).keeperDeadline} saveProblem={keeperSaveProblem} /></div>),
      cutKind != null && sec("keeperLock", { acts: true, title: cutKind === "releases" ? "Lock Salaries" : undefined }, <KeeperCutTool ctx={ctx} compact={compact} />),
      cutKind != null && sec("keeperFix", { title: "Fix Keeper Records", hint: "Correct a player's keeper round, seasons kept or price when they came over wrong.", acts: true }, <KeeperRecordsPanel ctx={ctx} compact={compact} />),
      futurePicks && sec("futurePicks", { title: "Future Draft Picks", help: "futurePicks", hint: "Put coming seasons' picks on the board so teams can trade them. Running it again adds only the picks that do not exist yet.", acts: true },
        <div className={`grid gap-3 ${pad} py-3 sm:grid-cols-3`}>
          <Field label="Seasons to Add" hint="Comma separated."><input value={pickSeasons} onChange={(e) => setPickSeasons(e.target.value)} placeholder="2027, 2028" className={inputCls} /></Field>
          <Field label={roundsField.label} hint={roundsField.hint}><Num value={pickRounds} onChange={setPickRounds} min={1} max={DRAFT_ROUNDS_MAX} fallback={roundsDefault} /></Field>
          <div className="flex items-end"><WithToolToast>{(say) => <SmallButton variant="outline" disabled={busy} onClick={() => generatePicks(say)}>Generate Picks</SmallButton>}</WithToolToast></div>
        </div>),
      sec("autoRollover", { title: "Rollover Schedule", hint: "Whether the league moves to next season by itself." }, rows(
        <Toggle label="Roll Over Automatically" help="autoRollover" changed={autoRollover} hint="The league rolls over by itself early on the morning of the Rollover to Next Season date. Off: only you roll it over." checked={autoRollover} onChange={setAutoRollover} />
      )),
      sec("rollover", { title: "Season Rollover", help: "seasonRollover", hint: "Close the season and open the next one: archive the standings, add picks, move the calendar a year. One confirm.", acts: true }, <RolloverPanel ctx={ctx} compact={compact} />),
      isOwner && sec("renewClone", { title: "Renew and Clone", help: "renewClone", hint: "Dynasty leagues renew through the rollover. Clone makes a fresh league with these settings and rules, empty rosters, ready to draft.", acts: true },
        <RenewClonePanel leagueId={ctx.leagueId} leagueName={ctx.leagueName ?? ""} kind={ctx.kind ?? "dynasty"} seasonYear={ctx.seasonYear} renewal={ctx.renewal} compact={compact} />),
      s.importedFrom?.provider && sec("refresh", { title: `Sync With ${providerName(String(s.importedFrom.provider))}`, help: "refreshRosters", hint: "Read the old host again and bring its changes over: players, spots, salaries and draft picks. Preview first; nothing moves until you apply, and changes made here are kept.", acts: true },
        <RosterRefreshPanel ctx={ctx} state={ctx.state ?? "setup"} compact={compact} />),
    // History
      historyTools.importPast && sec("history", { title: "Import Past Seasons", help: "importPastSeasons", hint: "Earlier seasons' standings, matchups and drafts from the old host.", acts: true }, <HistoryImportPanel leagueId={ctx.leagueId} seasonYear={ctx.seasonYear} importedFrom={s.importedFrom?.provider ?? null} compact={compact} />),
      historyTools.seasonFixes && sec("seasonFixes", { title: "Fix Past Seasons", hint: "Set who really managed a team in a past season, or leave out a season the league didn't play. The import stays as it came; these corrections sit on top of it.", acts: true }, <HistoryCorrectionsPanel leagueId={ctx.leagueId} compact={compact} />),
      historyTools.teamLog && sec("teamLog", { title: "Team Log", help: "teamLog", hint: "Every day's real lineups from Yahoo, so a traded player counts only on the days his team started him. It reads one day at a time in the background, a few hours for a long history.", acts: true }, <TeamLogPanel leagueId={ctx.leagueId} compact={compact} />),
      historyTools.pickFixes && sec("pickFixes", { title: "Picks Need a Look", help: "pickFixes", hint: "Traded picks the imported drafts name only by round and original team. Answer each one and every trade it was in counts it at once.", acts: true }, <PicksNeedALook leagueId={ctx.leagueId} compact={compact} />),
    // Money
      sec("dues", { title: "Dues and Payouts", hint: "What each team pays when a season opens or rolls over, and how the pot splits by finish." }, rows(<>
        <Field label="Dues per Team" help="duesPerTeam" changed={duesAmount.trim() !== ""} hint="Used when a season opens and at rollover. Blank for none."><input type="number" min={0} value={duesAmount} onChange={(e) => setDuesAmount(e.target.value)} className={inputCls} /></Field>
        <Field as="div" label="Collect Dues With" changed={duesCollect !== "self"} hint={duesCollect === "partner" ? `${TREASURY_PARTNER_NAME} holds the pot and pays the winners. Mark teams paid here as ${TREASURY_PARTNER_NAME} confirms them.` : "You collect the money and mark each team paid on the Dues box."}>
          <Segmented items={DUES_COLLECT_CHOICES} value={duesCollect} onChange={(k: DuesCollectMode) => setDuesCollect(k)} className="w-full max-w-sm" />
        </Field>
        {duesCollect === "partner" && (
          <Field label={`${TREASURY_PARTNER_NAME} Link`} changed={partnerUrl.trim() !== ""} hint={PARTNER_LINK_HINT}><input type="url" inputMode="url" value={partnerUrl} maxLength={PARTNER_URL_MAX} onChange={(e) => setPartnerUrl(e.target.value)} className={inputCls} placeholder="https://" /></Field>
        )}
        {/* The free-text note is gone for new leagues; an older league keeps its saved note editable until it is cleared and saved. */}
        {hadNote && <Field label="What the Pot Pays" changed={duesNote.trim() !== ""} hint="An older note managers see beside the dues. Payouts (% of the Pot) below is what the league pays. Clear the note to remove it."><input value={duesNote} maxLength={DUES_NOTE_MAX} onChange={(e) => setDuesNote(e.target.value)} className={inputCls} /></Field>}
        <SettingBlock label={SETTINGS_HELP.payouts.label} help="payouts" changed={savedPayouts.length > 0} says={payoutsLine(savedPayouts) || "None"} hint="A share of the pot for each place you add.">
          <div className="max-w-md"><PayoutsEditor value={shownPayouts} choices={payoutChoicesNow} note={payoutPlacesNote(placesPay(s))} onChange={setPayouts} /></div>
        </SettingBlock>
      </>)),
      commish && SELLS_PRO_SEATS && sec("leaguePro", { acts: true }, tools(["pro"])),
    // Members
      ctx.visibility !== "sample" && sec("visibility", { acts: true, says: word("visibility"), action: "Change" }, <VisibilityPanel leagueId={ctx.leagueId} visibility={ctx.visibility} compact={compact} />),
      sec("openJoin", { title: "Open Join", hint: OPEN_JOIN_HINT, acts: true, says: openJoin ? "On" : "Off", action: "Change" }, <div className={`${pad} py-3`}><div className="max-w-[360px]"><WithToolToast>{(say) => <OpenJoinToggle value={openJoin} onChange={(on) => saveOpenJoin(on, say)} />}</WithToolToast></div></div>),
      commish && sec("invites", { acts: true, says: invitesRowWords(ctx.owners ?? []) }, tools(["invites"])),
      !draftAndHold && sec("teamLocks", { title: "Team Locks and Permissions", help: "teamLocks", hint: "Lock a team, or turn off its trades, adds and claims, or drops.", acts: true }, <TeamLocksPanel leagueId={ctx.leagueId} franchises={ctx.franchises} locks={s.teamLocks} permissions={s.teamPermissions} compact={compact} />),
      sec("openTeams", { title: "Open Teams", help: "openTeams", acts: true, says: openTeamsRowWords(ctx.orphans, ctx.marketplace?.listed === true) },<OrphansPanel leagueId={ctx.leagueId} franchises={ctx.owners ?? ctx.franchises} orphans={ctx.orphans} marketplace={ctx.marketplace} visibility={ctx.visibility} commissionerUserId={(commish as any)?.commissionerUserId ?? null} compact={compact} />),
      commish && sec("teamNames", { title: "Team Names", hint: "Name the teams nobody manages yet, so the league shows its real team names before the managers arrive.", acts: true }, <OpenTeamNamesPanel leagueId={ctx.leagueId} franchises={ctx.owners ?? []} compact={compact} />),
      canHandOff && sec("handOff", { title: HANDOFF_SETTINGS_COPY.title, hint: HANDOFF_SETTINGS_COPY.hint, acts: true }, <HandoffPanel leagueId={ctx.leagueId} link={(commish as any)?.handoff ?? null} compact={compact} />),
    // Messages
      commish && sec("noteEmail", { acts: true }, tools(["messages"])),
      sec("discord", { title: "Discord", help: "discord", hint: "Post league news to a Discord server and seat each manager who links their Discord." }, <DiscordPanel leagueId={ctx.leagueId} view={ctx.discord} compact={compact} />),
    // Tools
      sec("importRosters", { title: "Import Rosters", help: "importRosters", hint: "Load every team's roster and salaries from one spreadsheet, for a league moving over from Fantrax or another host.", acts: true }, <RosterImportPanel ctx={ctx} compact={compact} />),
      siteHasAi() && sec("assistant", { title: "Commissioner Assistant", help: "commissionerAssistant", hint: "Ask about your rules and calendar, or have it draft a note, a constitution edit or a settings change." }, <AssistantPanel leagueId={ctx.leagueId} compact={compact} handoff={handoff} onHandoffTaken={() => setHandoff(null)} />),
      sec("exports", { title: "Exports and API", help: "exportsApi", hint: "League data as CSV files, and a read-only API token for your own spreadsheets." }, <ExportsPanel leagueId={ctx.leagueId} leagueName={ctx.leagueName ?? ""} season={ctx.seasonYear} api={ctx.api} isCommissioner compact={compact} />),
      isOwner && sec("sandbox", { title: "Sandbox", help: "sandbox", hint: "A private copy of the league for testing a rollover, trade or rule change.", acts: true }, <SandboxPanel leagueId={ctx.leagueId} sandbox={ctx.sandbox} sandboxes={ctx.sandboxes} compact={compact} />),
      sec("backups", { title: "Backups", help: "backups", hint: "Nightly copies of the whole league, a copy on demand, and restore to any day.", acts: true }, <BackupsPanel leagueId={ctx.leagueId} compact={compact} />),
    // Danger: the owner's alone (COMM-1).
      isOwner && sec("deleteLeague", { acts: true }, lifecycle(["delete"])),
  ];
  const parts = new Map<string, SettingsPart>();
  for (const d of defs) if (d) parts.set(d.key, d.part);

  // The index: the sections this league shows, listed by League Settings group as the catalog files them. What each
  // section is (its name, the help entries the search reads, its search words) lives in shared/hosted/settingsCatalog.ts;
  // this page decides which ones a league shows, and settingsSteps.ts which step each sits on.
  const S = (key: SettingsSectionKey, o: Partial<SettingsSectionInfo> = {}): SettingsSectionDef => settingsIndexEntry(key, o);
  const sectionsOf: Record<SettingsGroupKey, SettingsSectionDef[]> = {
    draft: [
      ...(commish ? [S("drafts")] : []),
      S("draftOrder"),
    ],
    scoring: [
      S("format"),
      ...(guillotine ? [S("guillotine")] : []),
      S("customCats"),
      ...(weekly ? [S("median")] : []),
      ...(weekly ? [S("zeroZero")] : []),
      ...(isPoints ? [S("gameFloor")] : []),
      S("excluded"),
      S("milb"),
    ],
    rosters: [
      S("slots"),
      S("pool"),
      // A best ball league sets no lineup (W018): only the caps.
      S("lineups", draftAndHold ? { help: LINEUP_CAPS_HELP } : {}),
      S("eligibility"),
      ...(rulePartShown("il") ? [S("il")] : []),
      ...(rulePartShown("minors") ? [S("minors")] : []),
      ...(rulePartShown("rookies") ? [S("rookies")] : []),
      ...(rulePartShown("offseason") ? [S("offseason")] : []),
      S("customSlots"),
      S("columns"),
      ...(draftAndHold ? [] : [S("cantDrop")]),
      ...(legality ? [S("legality")] : []),
      ...(commish ? [S("editRoster")] : []),
    ],
    transactions: draftAndHold ? [] : [
      S("limits"),
      S("trades"),
      // Seasons of Picks Tradeable shows only where future picks are on.
      S("pickTrading", futurePicks ? {} : { help: ["pickConditions"] }),
      S("tradeDesk"),
      S("waivers"),
      ...(commish ? [S("waiverDates")] : []),
      ...(commish && limitsOn ? [S("moveCounts")] : []),
    ],
    season: [
      // The scoring period is picked in the Season Calendar by a head-to-head league, while the plan can still change.
      ...(showPlan ? [S("seasonCalendar", weekly && planOpen ? {} : { help: SEASON_PLAN_HELP })] : []),
      S("schedule"),
      ...(weekly ? [S("weekScoring")] : []),
      S("playoffs"),
      ...(weekly && playoffsOn ? [S("bracket")] : []),
      ...(divisionsShown ? [S("divisions")] : []),
      ...(standingsApply ? [S("tiebreakers")] : []),
      ...(matchupTiebreakersApply({ scoring: { format, h2hMode } }) ? [S("matchupTiebreakers")] : []),
      ...(playoffsOn ? [S("playoffTiebreakers")] : []),
      S("calendar"),
      ...(commish ? [S("recap")] : []),
      ...(commish ? [S("results")] : []),
    ],
    offseason: [
      // A best ball league has no offseason adds or trades to set.
      S("seasonMode", draftAndHold ? { help: ["seasonMode"] } : {}),
      S("keepers"),
      ...(cutKind != null ? [S("keeperLock", cutKind === "releases" ? { label: "Lock Salaries" } : {})] : []),
      ...(cutKind != null ? [S("keeperFix")] : []),
      ...(futurePicks ? [S("futurePicks")] : []),
      S("autoRollover"),
      S("rollover"),
      ...(isOwner ? [S("renewClone")] : []),
      ...(s.importedFrom?.provider ? [S("refresh")] : []),
    ],
    history: historyToolsSections(historyTools),
    money: [
      S("dues"),
      ...(commish && SELLS_PRO_SEATS ? [S("leaguePro")] : []),
    ],
    members: [
      S("visibility"),
      S("openJoin"),
      ...(commish ? [S("invites")] : []),
      ...(draftAndHold ? [] : [S("teamLocks")]),
      S("openTeams"),
      ...(commish ? [S("teamNames")] : []),
      ...(canHandOff ? [S("handOff")] : []),
    ],
    messages: [
      ...(commish ? [S("noteEmail")] : []),
      S("discord"),
    ],
    tools: [
      S("importRosters"),
      ...(siteHasAi() ? [S("assistant")] : []),
      S("exports"),
      ...(isOwner ? [S("sandbox")] : []),
      S("backups"),
    ],
    // On the page this section is the league's name, on Basics; its season year and Delete are rows of their own.
    danger: [S("lifecycle", { label: "League Name", terms: "league name rename" })],
  };
  const extra = (key: SettingsExtraSection): SettingsSectionDef => ({ key, ...SETTINGS_EXTRA_SECTIONS[key] });
  const shown = new Map<string, SettingsSectionDef>([...Object.values(sectionsOf).flat(), ...(Object.keys(SETTINGS_EXTRA_SECTIONS) as SettingsExtraSection[]).map(extra)].map((d) => [d.key, d]));
  // The steps: the wizard's, then the commissioner's pages, each with the sections this league draws on it. A step with
  // none is left out (a best ball league has no Free Agents or Trades).
  const league = { leagueType: ctx.leagueType, settings: s };
  const steps: SettingsGroupDef[] = SETTINGS_STEPS
    .map((k) => ({ key: k, label: settingsStepLabel(k, league), sub: SETTINGS_STEP_SUB[k], sections: STEP_SECTIONS[k].flatMap((sk) => { const d = shown.get(sk); return d && parts.has(sk) ? [d] : []; }) }))
    .filter((g) => g.sections.length > 0);
  const firstTool = steps.findIndex((g) => (SETTINGS_TOOL_STEPS as readonly string[]).includes(g.key));
  // Commissioner Tools: every tool this commissioner has here, from the sections the page draws, so a
  // co-commissioner never sees the owner's (the sections' own gates), and the League tab screens this league has.
  const hub = commish ? hubPage({
    sections: new Set(steps.flatMap((g) => (g.sections ?? []).map((x) => x.key))), settings: s, kind: ctx.kind, isOwner,
    hasScreen: (view) => !!leagueScreens?.title(view), hasJump: () => !!leagueScreens?.jump, notHere: TOOLS_NOT_HERE,
    titles: { refresh: parts.get("refresh")?.title, keeperLock: parts.get("keeperLock")?.title },
    says: { invites: invitesRowWords(ctx.owners ?? []) ? `${invitesRowWords(ctx.owners ?? [])}.` : undefined, openJoin: hubLineWords.openJoin(openJoin), visibility: word("visibility") ? hubLineWords.visibility(word("visibility")) : undefined, seasonYear: hubLineWords.seasonYear(ctx.seasonYear) },
  }) : null;
  // What is not saved yet, for the sheet's bottom box: every row that reads differently, or the count when the edit
  // is to something the sheet does not list (an excluded game, a roster column).
  const unsaved = sheetChanges(sheetSaved, sheetNow);
  const sheetLast = unsaved.length ? { you: [], also: unsaved.map((c) => ({ step: c.step, key: c.key, text: changeLine(c) })) } : pending > 0 ? { you: [`${pending} unsaved ${pending === 1 ? "change" : "changes"}`], also: [] } : null;
  // The Ask box's answers: the commissioner's question, answered on the server from the settings index.
  // The page's values as last saved (defaults filled in) go with it, so an answer quotes the number this page shows.
  const askQuestion = (question: string): Promise<AskModelAnswer> => apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/settings-ask`, { question, values: baseline.current }).then((r) => r.json());
  // A change asked for in the box (PR4b): drafted and previewed on the server; Confirm sends it to the Commissioner
  // Assistant's apply route, then the league reloads and the page renders anew on the changed setting.
  const draftChange = async (question: string, settings: SettingsHelpKey[]): Promise<AskDraft> => {
    const d: LeagueChangeDraftView = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/settings-ask/draft`, { question, settings, values: baseline.current }).then((r) => r.json());
    const ok = d.settings != null && !d.problem && d.changes.length > 0;
    return {
      changes: d.changes, problem: d.problem,
      confirm: ok ? async () => {
        if (pendingNow.current > 0) throw new Error("Save or undo your other edits on this page first, then confirm.");
        await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/assistant/settings/apply`, { settings: d.settings });
        await invalidateLeague(qc, ctx.leagueId);
        toast({ title: "Settings changed", description: d.changes.map((c) => `${c.label}: ${c.after}`).join(", ") });
        onSettingsChanged?.(d.focus);
      } : undefined,
    };
  };
  const status = keeperSaveProblem ? <b className="text-destructive" role="alert">Keepers: {keeperSaveProblem}</b>
    : pending > 0 ? <><span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden /><b className="text-foreground">{pending} unsaved {pending === 1 ? "change" : "changes"}</b></>
    : savedAt ? <b className="text-primary">Saved just now.</b> : <span>No unsaved changes.</span>;

  return (
    <div>
      <SettingsFrame seg={seg} hub={hub} hubTool={(row) => <HubScreenTool row={row} ctx={ctx} compact={compact} onMoves={leagueScreens ? () => leagueScreens.open("transactions") : undefined} />} steps={steps} ruleBefore={firstTool > 0 ? firstTool : undefined} compact={compact} part={(k) => parts.get(k) ?? null}
        sheet={{ title: ctx.leagueName ?? "", headLine: settingsSheetHeadLine({ ...sheetLeague, settings: s }), sections: sheetNow.filter((g) => steps.some((x) => x.key === g.step)), last: sheetLast, onUndo: onUndoAll }}
        status={status} onSave={save} saveOff={busy || !!keeperSaveProblem}
        under={<><LastSaved leagueId={ctx.leagueId} /><GetHelpLink leagueName={ctx.leagueName} discordUrl={discordInviteOf({ discord: ctx.discord })} look={{ className: "shf-help", icon: <HelpMark /> }} /></>}
        askQuestion={commish && siteHasAi() ? askQuestion : undefined} draftChange={commish && onSettingsChanged ? draftChange : undefined} askAssistant={commish ? (question) => setHandoff({ question, n: Date.now() }) : undefined} leagueScreens={commish ? leagueScreens : undefined} focusOnMount={focusSetting ?? null} />
      <GrandPrizeRuleWarning warning={gpHeld?.warning ?? null} busy={busy} onKeep={() => setGpHeld(null)} onGo={saveAnyway} />
    </div>
  );
}
