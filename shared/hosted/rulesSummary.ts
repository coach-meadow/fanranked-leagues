/**
 * The league's rules in a few plain lines: the
 * invite page shows them to someone deciding whether to join, and the import
 * review shows them to the commissioner beside what the host did not share.
 * Built from the settings the wizard or an import wrote. Pure, shared.
 *
 * Invite redesign: each line now
 * carries a bold `value` in Title Case and a plain `detail` under it, so the
 * invite page can show them as tiles. `rosterLine` reads "9 hitters, 7 pitchers, 5 bench, 2 IL,
 * 5 minors" instead of a slot string.
 */
import { resolveRules, minorsCapsText, longRoundLockLine, periodLineupLines, playerWindowLock, firstGameDayLock, dailyLineupChanges, windowLockUnit, pitchingMinimumsApply, CAP_WINDOW_WORD, capWindowOf, TAXI_FITS_LABELS, NA_FITS_LABELS, type LeagueRules } from "./rules";
import { bidLimitOf, claimSystemOf, faabBudgetOf, openPickupsRuleText, resolveWaiverSettings, runScheduleLine, splitSystems, CAP_ROOM_BIDS_SHORT, OPEN_UNTIL_LABELS, WAIVER_MODE_LABELS } from "./waivers";
import { capSpaceLimitOf, resolveReviewPolicy, reviewModeName, reviewPolicySummary } from "./transactions";
import { SCORING_LABEL, slotLine, categoryLabel } from "./setup";
import { roundWeeksLine, periodOf, periodLabel } from "./scoringPeriods";
import { seasonPlanSentences } from "./seasonPlan";
import { titleCase } from "./titleCase";
import { keeperRuleSentences, keeperCountLine } from "./keeperCost";
import { resolvePool, resolveCopies, copiesRuleText, poolLabel, poolTeams, crossLeagueSentence } from "./playerPool";
import { hostedCapConfig } from "./contracts";
import { resolveSalaryCap, resolveSalarySource, contractModeOn, resolveContracts, CONTRACT_MIN_SALARY } from "./keeperSalaryCap";
import { resolvePrizes, type Prize } from "./prizes";
import { resolveLegalityEnforcement, enforcementLines, ENFORCEMENT_LABELS, defaultModeFor } from "./legalityEnforcement";
import { RESERVE_KINDS, isReserveKind, reserveCapacity, reserveSpotsOn, type ReserveKind } from "./reserveSpots";
import { bracketPlayed } from "./playoffEligibility";
import { effectiveSideOptions, toiletBowlFormatOf, TOILET_BOWL_RULE } from "./bracket";
import { usesKeepers } from "./keeperRules";
import { futurePickSeasons, DEFAULT_ASSET_RULES } from "./trades";
import { allowedConditionKinds, conditionInText, offeredConditionKinds } from "./pickConditions";
import { resolveDivisions, h2hModeOf, h2hStandingsApply, matchupTiebreakerOrder, matchupTiebreakersApply, matchupTiebreakersOf } from "./standings";
import { isPointsFormat, scoredWeightKeys, scoringContext, statShort, type ScoringContext } from "./scoringFormats";
import { HITTER_ACTIVE_SLOTS, RESERVE_ROSTER_LABELS, RESERVE_ROSTER_RULE, benchIsReserve, draftableCount, normalizeCustomSlots, reserveRosterOf } from "./rosterSlots";
import { BASEBALL_PITCHER_SLOTS } from "../constants/sports";
import { DAY_NAMES, fmtHhmm, fmtIsoDay } from "./etTime";
import { clockText } from "./funDraftClock";
import { medianGameOn, minGamePointsOf, zeroZeroOf } from "./scoringExtras";
import { guillotineOn, guillotineRateCats, resolveGuillotine } from "./guillotine";
import { bestBallCapsText, bestBallLeagueOn, bestBallRulesLine } from "./bestBallLeague";
import { duesHeldRule } from "./duesCollection";
import { fmtMoney } from "./money";
import { SETTINGS_HELP } from "./settingsHelp";
import { leagueTypeLabelOf } from "./leagueType";
import { reversalRoundOf, reversalText, type DraftOptions, AUTO_DRAFT_MS, autopilotOffStandard, autopilotThresholdOf, picksForAbsent } from "./draftMath";
import { plural, andList } from "../words";
import { ordinal } from "./ordinal";

export interface RuleLine { label: string; value: string; /** A plain second line for the tile. Empty when `value` says it all. */ detail: string }
/** One Rules tab row: a Title Case label and a sentence-case value. */
export interface RuleRow { label: string; value: string }

const n = (slots: Record<string, number> | null | undefined, keys: readonly string[]) => keys.reduce((s, k) => s + Math.max(0, Number(slots?.[k]) || 0), 0);

/** "9 hitters, 7 pitchers, 5 bench, 2 IL, 5 minors". */
export function rosterLine(slots: Record<string, number> | null | undefined, customSlots?: unknown): string {
  const parts: string[] = [];
  // Custom slots start like any other spot: "2 Flex" beside the hitters and pitchers.
  const customs = normalizeCustomSlots(customSlots).filter((c) => c.count > 0);
  const h = n(slots, HITTER_ACTIVE_SLOTS); const p = n(slots, BASEBALL_PITCHER_SLOTS); const bn = n(slots, ["BN"]); const il = n(slots, ["IL"]); const il60 = n(slots, ["IL60"]); const mi = n(slots, ["MiLB"]); const na = n(slots, ["NA"]); const taxi = n(slots, ["TAXI"]);
  if (h) parts.push(plural(h, "hitter"));
  if (p) parts.push(plural(p, "pitcher"));
  for (const c of customs) parts.push(`${c.count} ${c.label}`);
  if (bn) parts.push(`${bn} bench`);
  if (il) parts.push(`${il} IL`);
  if (il60) parts.push(`${il60} 60-day IL`);
  if (mi) parts.push(`${mi} minors`);
  if (na) parts.push(`${na} NA`);
  if (taxi) parts.push(`${taxi} taxi`);
  return parts.join(", ");
}

/** The keeper rule in plain sentences (cost model, pickups, floor, money, years, prospects, minors; keeperCost.ts). */
export function keeperRuleLine(keepers: any): string {
  return keeperRuleSentences({ keepers }).join(" ");
}

/** "Sat, Jul 31" from an ISO day; the ISO day itself when it does not parse. */
export function shortDay(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(iso ?? "");
  return fmtIsoDay(iso);
}

// ── Rules coverage: every hosted-league setting a manager plays under, in words ──────────────
// Each helper returns nothing for a setting that is off or at its default, so a default league reads as before.

const seasons = (n: number) => `${n} season${n === 1 ? "" : "s"}`;

/** A hard cap's refusals in one sentence: every move a manager makes, activations included. */
const CAP_BLOCKED_MOVES = "Any move a manager makes that leaves a team over the cap is refused: an add, a claim, a trade, or bringing a player back from the IL or up from the Minors, where his full salary counts again.";

/** The team salary cap rows (keeper engine, Oct 8 2026). Empty when the cap is off. */
export function capRuleRows(settings: any, teamName: (id: string) => string = (id) => id): RuleRow[] {
  return hostedCapConfig(settings) ? keeperCapRows(settings, teamName) : [];
}

/**
 * The keeper engine's Team Salary Cap in rows: the cap, what happens over it, the
 * drop penalty, the Minors share, the advanced pieces that are on, and where salaries come from.
 */
/** The league's Reserve Roster in words: "IL, 60-Day IL, Minors, NA, Taxi and Reserve" (Counts As Reserve Roster). */
function reserveRosterWords(settings: any): string {
  const names = reserveRosterOf(settings).map((k) => RESERVE_ROSTER_LABELS[k]);
  return names.length ? andList(names) : "none";
}

function keeperCapRows(settings: any, teamName: (id: string) => string): RuleRow[] {
  const sc = resolveSalaryCap(settings);
  const src = resolveSalarySource(settings);
  // A contract league: its cuts, Minors rule and salaries are the contract rules, not
  // the keeper cap's, so the keeper rows give way to the contract versions.
  const contracts = contractModeOn(settings);
  const rows: RuleRow[] = [{ label: "Team Salary Cap", value: `${fmtMoney(sc.amount)} per team. Every rostered player's salary this season counts against it.` }];
  // The Active Roster Cap: a second cap, held at the same time as the team cap.
  if (sc.activeCap != null) rows.push({ label: "Active Roster Cap", value: `${fmtMoney(sc.activeCap)} per team, held at the same time as the team cap. Every player not in a spot that counts as reserve (${reserveRosterWords(settings)}) counts his full salary against it. ${RESERVE_ROSTER_RULE}${sc.overCap === "blocked" ? ` An add, a claim, a trade or a move up from a reserve spot that would leave the active roster over it is refused${benchIsReserve(reserveRosterOf(settings)) ? ", and so is a lineup move, and the automatic lineup never seats a player it has no room for" : ""}.` : " It is reported, never taxed."}` });
  rows.push({ label: "Over the Cap", value: sc.overCap === "luxury_tax" ? `Allowed; the overage is taxed ${sc.luxuryTaxPct}% against next season's cap.` : sc.overCap === "shown" ? "Shown only. No move is refused." : contracts ? `Blocked. ${CAP_BLOCKED_MOVES} A trade that adds nothing to a team's overage goes through. Until the Free-Agent Auction the cap is soft for trades and lineup moves, so either may leave a team over it.` : `Blocked. ${CAP_BLOCKED_MOVES} So is a set of keepers that leaves a team over the cap.` });
  if (contracts) rows.push({ label: "Cutting a Player", value: `${resolveContracts(settings).cutPenaltyPct}% of his salary for each season left on his contract. A 1-year in-season pickup cuts free.` });
  else rows.push({ label: "Dropping a Kept Player", value: sc.dropPct > 0 ? `${sc.dropPct}% of his salary counts this season, until another team picks him up.` : "Free. His salary comes off the books." });
  rows.push({ label: "Minors Salary Counts", value: contracts ? "A rookie deal counts nothing while he is in a Minors spot. Anyone else there counts his full salary." : sc.minorsPct >= 100 ? "His full salary." : sc.minorsPct > 0 ? `${sc.minorsPct}% of his salary.` : "Nothing while he is in a Minors spot." });
  if (sc.floor > 0) rows.push({ label: "Cap Floor", value: `${fmtMoney(sc.floor)}. In season, a team under the floor cannot drop or trade away salary.` });
  const perTeam = Object.entries(sc.perTeam).filter(([, v]) => v !== 0);
  if (perTeam.length) rows.push({ label: "Team Cap Change", value: `${perTeam.map(([id, v]) => `${teamName(id)} ${v > 0 ? "+" : ""}${fmtMoney(v)}`).join(", ")}, every season` });
  if (sc.carryover.enabled) rows.push({ label: "Unused Room Carries Over", value: sc.carryover.max == null ? "All of a team's unused room adds to next season's cap." : `Up to ${fmtMoney(sc.carryover.max)} of unused room adds to next season's cap.` });
  if (sc.ilReliefPct > 0) rows.push({ label: "IL Relief", value: `${sc.ilReliefPct >= 100 ? "A player on the IL does not count." : `A player on the IL counts ${sc.ilReliefPct}% less.`} His full salary counts again once he comes off the IL.` });
  rows.push({ label: "Cap Space in Trades", value: sc.tradeSpace ? `Teams may trade cap space.${capSpaceLimitOf(settings) ? ` Those trades can move a team's cap up or down by ${fmtMoney(capSpaceLimitOf(settings))} a season at most.` : ""}` : "Not allowed." });
  if (contracts) {
    rows.push({ label: "How Salaries Are Set", value: `An auction player's salary is his price, and a rookie draft pick signs a rookie deal. A waiver claim signs for his winning bid, and a free agent who cleared waivers signs for ${fmtMoney(CONTRACT_MIN_SALARY)}. The commissioner may set any salary.` });
    return rows;
  }
  const rt = Object.entries(src.roundTable).map(([r, v]) => `round ${r} ${fmtMoney(v)}`);
  rows.push({ label: "Salary by Draft Round", value: [`An auction player's salary is his price; a snake round signs for its salary${rt.length ? ` (${rt.join(", ")}; other rounds use the standard scale)` : " on the standard scale"}.`, src.pickup === "flat" ? `A pickup signs for ${fmtMoney(src.pickupSalary)}.` : `A pickup signs for his FAAB bid${src.faabRatio !== 1 ? ` times ${src.faabRatio}` : ""}, at least $1.`, "The commissioner may set any salary."].join(" ") });
  return rows;
}

/** Who fits an NA spot under the league's rule, for the Rules tab and the invite page. */
export function naRuleText(rules: LeagueRules): { short: string; full: string } {
  return rules.roster.na.fits === "inactive_list"
    ? { short: NA_FITS_LABELS.inactive_list, full: "For a player on an MLB inactive list that is not the injured list: bereavement, paternity, restricted or suspended. He moves out once he is back on the active roster. An NA spot does not score." }
    : { short: NA_FITS_LABELS.off_active_roster, full: "For a player off an active MLB roster: in the minors, unsigned or a free agent. He moves out once he is called up. An NA spot does not score." };
}

/** Who fits a taxi spot under the league's rule. */
export function taxiRuleText(rules: LeagueRules): { short: string; full: string } {
  const t = rules.roster.taxi;
  const age = t.ageMax > 0 ? `, age ${t.ageMax} or under` : "";
  if (t.fits === "called_up_rookie") return { short: TAXI_FITS_LABELS.called_up_rookie, full: `Called-up rookies on the active MLB roster, under 130 career at-bats and 50 innings${age}. He moves out if he is sent down or passes the limits. A taxi spot does not score.` };
  return { short: TAXI_FITS_LABELS.rookie_status, full: `${TAXI_FITS_LABELS.rookie_status}: ${t.rookiesOnly ? "rookies only" : "any player"}${age}. A taxi spot does not score.` };
}

/** Lock Players in Minors Slots in full, for the Rules tab. */
export const MINORS_LOCK_TEXT = "A player in a minors spot stays there until he passes the league's minors limits, when he is free to move up. He can still be dropped or traded, and the commissioner can still move him. The lock lifts during Offseason Mode, and while an illegal roster has a team's moves stopped.";

/** Max Players From One MLB Team in one sentence, the same on the Rules tab and the league summary. */
export const mlbTeamMaxText = (max: number): string => `At most ${max} player${max === 1 ? "" : "s"} from one MLB team, every roster spot counted`;

/** The roster rules in one sentence each: rookies, minimum starters, minors caps. Empty strings when off. */
export function rosterRuleSentences(settings: any): string[] {
  const r = resolveRules(settings?.rules).roster;
  const rk = r.rookies;
  const out: string[] = [];
  if (rk.min > 0 && rk.max > 0) out.push(`${rk.min} to ${rk.max} rookies`);
  else if (rk.min > 0) out.push(`At least ${plural(rk.min, "rookie")}`);
  else if (rk.max > 0) out.push(`At most ${plural(rk.max, "rookie")}`);
  const minActive = Object.entries(r.minActive).filter(([, v]) => v > 0);
  if (minActive.length) out.push(`Each lineup starts at least ${minActive.map(([k, v]) => `${v} ${k}`).join(", ")}`);
  if (r.mlbTeamMax > 0) out.push(mlbTeamMaxText(r.mlbTeamMax));
  const mr = r.minors;
  const caps = minorsCapsText(mr);
  if (caps.length) out.push(`Minors spots: ${caps.join(", ")}`);
  if (mr.affiliateCounts === false) out.push("Being on a minor-league affiliate alone does not make a player minors-eligible");
  if (mr.locked) out.push("Players in minors spots are locked there until they graduate");
  if (r.lineupVisibility === "own") out.push("Each team sees only its own lineup until it locks");
  if (reserveCapacity(settings, "IL60") > 0) out.push("60-day IL spots take only a player on the MLB 60-day IL");
  return out;
}

/** The reserve spot each reserve problem is about. */
const RESERVE_KIND_SPOT: Record<ReserveKind, "il" | "minors" | "na" | "taxi"> = { il_healthy: "il", minors_graduated: "minors", na_ineligible: "na", taxi_ineligible: "taxi" };
/**
 * Whether a roster problem can happen on this roster: a reserve spot problem needs its kind of spot, every other
 * problem always can. Null slots means the shape is not known, so every problem can.
 */
export const issueCanHappen = (kind: string, slots: Record<string, number> | null | undefined): boolean => !isReserveKind(kind) || reserveSpotsOn(slots)[RESERVE_KIND_SPOT[kind]];
/**
 * The settings as the rules pages read enforcement from them: a reserve spot problem this roster has no spot for is notice-only in the copy, and the
 * pages list no rule for a notice-only problem. Only the words are read from it; the morning check reads the league's
 * own settings.
 */
export function enforcementInPlay(settings: any): any {
  const off = RESERVE_KINDS.filter((k) => !issueCanHappen(k, settings?.roster?.slots ?? null));
  if (!off.length) return settings;
  return { ...settings, legality: { ...(settings?.legality ?? {}), enforcement: { ...(settings?.legality?.enforcement ?? {}), ...Object.fromEntries(off.map((k) => [k, "notify"])) } } };
}

/**
 * The reserve spot rule in words: who gets in, the grace days, and what happens after them.
 * `short` is the compact Rules row. Only the kinds of reserve spot the roster has are named; a roster whose shape is not known names them all.
 */
export function reserveRuleText(settings: any): { full: string; short: string } {
  const r = resolveRules(settings?.rules).roster;
  const modes = resolveLegalityEnforcement(settings).modes;
  const has = reserveSpotsOn(settings?.roster?.slots ?? null);
  // A roster with no reserve spot at all has no row to print; the words then name every kind, as before.
  const on = has.il || has.minors || has.na || has.taxi ? has : { il: true, minors: true, na: true, taxi: true };
  const kinds = Array.from(new Set(RESERVE_KINDS.filter((k) => on[RESERVE_KIND_SPOT[k]]).map((k) => modes[k])));
  const mode = kinds.length === 1 ? kinds[0] : null;
  const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  const others = [on.minors ? "minors" : "", on.na ? "NA" : "", on.taxi ? "taxi" : ""].filter(Boolean);
  const list = (xs: string[], last: string) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${last} ${xs[xs.length - 1]}` : xs.join(""));
  const otherSpot = `${others[0] === "NA" ? "an" : "a"} ${list(others, "or")} spot`;
  const ilClock = on.il && r.il.forceActivation;
  const grace = [
    ilClock && others.length ? `A player who stops qualifying has ${days(r.il.graceDays)} on the IL, or ${days(r.minors.graceDays)} in ${otherSpot}, to be moved out.`
      : ilClock ? `A player who stops qualifying has ${days(r.il.graceDays)} on the IL to be moved out.`
      : others.length ? `A player who stops qualifying has ${days(r.minors.graceDays)} to leave ${otherSpot}.` : "",
    ilClock ? "A healthy player still on the IL then moves to the bench on his own when the roster has room." : on.il ? "A healthy player may stay on the IL until his manager activates him." : "",
  ].filter(Boolean).join(" ");
  const spots = [on.il ? "IL" : "", ...others].filter(Boolean);
  const anySpot = `${spots[0] === "IL" || spots[0] === "NA" ? "an" : "a"} ${list(spots, "or")} spot`;
  const clocks = [ilClock ? `${days(r.il.graceDays)} IL` : "", others.length ? `${days(r.minors.graceDays)} ${list(others, "and")}` : ""].filter(Boolean);
  const after = mode === "block_moves" ? "After that the team cannot add, drop, trade or claim until he is moved, except to drop him or to make room for him. Lineup moves still work."
    : mode === "lock_team" ? "After that the team is locked until he is moved, except to drop him or to make room for him."
    : mode === "notify" ? "After that the manager gets a notice."
    : mode ? `After that the league applies ${ENFORCEMENT_LABELS[mode]}.`
    : `After that the league's enforcement for each problem applies (see ${SETTINGS_HELP.illegalRosterMode.label}).`;
  const shortAfter = mode ? ENFORCEMENT_LABELS[mode] : `see ${SETTINGS_HELP.illegalRosterMode.label}`;
  return {
    full: `A player goes into ${anySpot} only if he qualifies that day and the team has an open spot. ${grace}${clocks.length ? ` ${after}` : ""}`,
    short: `Qualify and an open spot to get in${clocks.length ? `; ${clocks.join(", ")} grace, then ${shortAfter}` : ""}`,
  };
}

/**
 * Illegal-roster enforcement in one line, or null at the defaults (notify, except the reserve spot problems,
 * which block moves; illegal moves refused). The reserve spot rule has its own line on the Rules tab.
 */
export function enforcementSummary(settings: any): RuleLine | null {
  const enf = resolveLegalityEnforcement(settings);
  const on = enforcementLines(enforcementInPlay(settings)).filter((l) => l.mode !== defaultModeFor(l.kind) && l.mode !== "notify");
  if (!on.length && !enf.allowIllegal) return null;
  const modes = Array.from(new Set(on.map((l) => l.modeLabel)));
  return {
    label: SETTINGS_HELP.illegalRosterMode.label,
    value: modes.length ? modes.join(", ") : "Notify only",
    detail: [on.map((l) => `${l.label}: ${l.modeLabel.toLowerCase()}`).join("; "), on.some((l) => l.mode === "points_penalty") ? `The points penalty is ${enf.penaltyPoints} points per day` : "", enf.allowIllegal ? "Moves that break a roster rule go through, and the enforcement applies" : ""].filter(Boolean).join(". "),
  };
}

/** One prize in words: "$300", "$1,250" or "30% of the pot", and who wins it. `sctx` names a category prize's stat as the
 *  league does (K% for KPCT, a custom category's own label), never the key. */
export function prizeText(p: Prize, sctx?: ScoringContext | null): { amount: string; who: string } {
  const amount = p.amount != null ? fmtMoney(p.amount) : `${Number(p.pct ?? 0)}% of the pot`;
  const who = p.kind === "standings" ? `${ordinal(Number(p.place) || 1)} place in the final standings` : p.kind === "champion" ? "The champion" : p.kind === "weekly_high" ? (p.week ? `Top score in week ${p.week}` : "The best single week of the season") : p.kind === "season_stat" ? `The season leader in ${p.stat ? statShort(p.stat, sctx) : "a category"}` : "Picked by the commissioner";
  return { amount, who };
}

/** Per-team dues that differ from the flat amount: [franchiseId, amount]. */
export function perTeamDues(settings: any): [string, number][] {
  const pt = settings?.dues?.perTeam;
  if (!pt || typeof pt !== "object") return [];
  const flat = Number(settings?.dues?.amount ?? 0);
  return Object.entries(pt).map(([k, v]) => [k, Number(v)] as [string, number]).filter(([, v]) => Number.isFinite(v) && v !== flat);
}

/**
 * Pick horizon and pick conditions, only where they differ from the defaults (3 seasons, every condition the league can
 * offer). A league that trades only its coming draft's picks (X08) has no horizon to name.
 */
export function pickRuleSentences(settings: any, league: { kind?: string | null; leagueType?: string | null } = {}): string[] {
  const out: string[] = [];
  const l = { ...league, settings };
  const years = futurePickSeasons(l);
  if (years > 0 && years !== DEFAULT_ASSET_RULES.pickSeasons) out.push(`Picks tradeable ${seasons(years)} ahead`);
  const conds = allowedConditionKinds(l);
  if (conds.length !== offeredConditionKinds(l).length) {
    out.push(conds.length ? `Pick conditions: ${conds.map(conditionInText).join(", ")}` : "No pick conditions");
  }
  return out;
}

export const MULTI_TEAM_TEXT = "One person may run more than one team. Trades between two teams one person runs are refused, and a trade vote counts once per person.";
export const multiTeamOn = (settings: any) => settings?.membership?.multiTeam === true;

/** A draft's options as the Rules tab and the invite read them (the draft row: pool_filter.options, auction jsonb). */
export interface DraftRuleInput {
  type?: string | null;
  format?: string | null;
  rounds?: number | null;
  thirdRoundReversal?: boolean | null;
  pickClockSeconds?: number | null;
  options?: { order?: string; reversalRound?: number; skipOnExpiry?: boolean; equalRosters?: boolean; autopilotAfterMisses?: number; autopilotNever?: boolean; pickForAbsent?: boolean; roundClocks?: { throughRound: number; seconds: number }[]; pauseDays?: number[] } | null;
  bidding?: string | null;
  /** Separate MLB and MiLB drafts: pool_filter.mlbOnly, a startup draft without minors-eligible players. */
  mlbOnly?: boolean | null;
  /**
   * The league's commissioner sets this draft's auto-draft rules: a full-season league that is not a
   * public room. Only then do Auto-Draft After Missed Picks and Pick at Once for Managers Not in the Room get a row; a
   * room's or a football draft's own count is FanRanked's, not a league choice, and prints nothing here, as before.
   */
  commissionerSet?: boolean | null;
}

/** The draft rows that differ from a plain snake draft on one clock; empty for a default draft. */
export function draftRuleRows(d: DraftRuleInput | null | undefined): RuleRow[] {
  if (!d) return [];
  const rows: RuleRow[] = [];
  const o = d.options ?? {};
  const reversal = reversalRoundOf({ thirdRoundReversal: d.thirdRoundReversal, options: d.options as DraftOptions | null });
  if (d.type === "reserve") rows.push({ label: "Draft Type", value: d.format === "auction"
    ? "MiLB auction. The pool is unrostered players who qualify for a minors spot; won players fill minors spots first, on a budget separate from the MLB auction's."
    : "MiLB draft. The pool is unrostered players who qualify for a minors spot; picks fill minors spots first." });
  // PD5: a rookie draft seats its picks like a MiLB draft, in an open minors spot when the player qualifies.
  if (d.type === "rookie") rows.push({ label: "Draft Type", value: "Rookie draft. The pool is this year's first-year players; a pick who qualifies for a minors spot fills an open one first, then a taxi or NA spot he fits, else the bench." });
  if (d.mlbOnly) rows.push({ label: "Draft Type", value: "MLB draft. Players who qualify for a minors spot are left out; they go to the MiLB draft." });
  if (d.format !== "auction") {
    if (o.order === "linear") rows.push({ label: "Draft Order", value: "Linear. Round one's order repeats every round." });
    else if (reversal != null) rows.push({ label: "Draft Order", value: `Snake with a ${reversalText(reversal)}.` });
  }
  const clocks = Array.isArray(o.roundClocks) ? o.roundClocks.filter((c) => c && Number(c.throughRound) > 0 && Number(c.seconds) > 0).sort((a, b) => a.throughRound - b.throughRound) : [];
  if (clocks.length) {
    let from = 1;
    const parts = clocks.map((c) => { const t = `${from === c.throughRound ? `round ${from}` : `rounds ${from} to ${c.throughRound}`}: ${clockText(c.seconds)}`; from = c.throughRound + 1; return t; });
    rows.push({ label: "Clock by Round", value: `${parts.join("; ").replace(/^./, (x) => x.toUpperCase())}${d.pickClockSeconds ? `; later rounds: ${clockText(d.pickClockSeconds)}` : ""}.` });
  }
  if (d.format !== "auction" && o.skipOnExpiry) rows.push({ label: SETTINGS_HELP.skipOnExpiry.label, value: "A team whose clock runs out is skipped and can make that pick any time. Picks still owed after the last pick get one more clock, then an autopick." });
  if (d.format !== "auction" && o.equalRosters) rows.push({ label: SETTINGS_HELP.equalRosters.label, value: "Every team ends the draft with one player per round. A team that has that many cannot trade for another pick and gives its remaining picks to the teams that are short." });
  // Auto-Draft After Missed Picks and Pick at Once for Managers Not in the Room: a row only off the standard.
  if (d.format !== "auction" && d.commissionerSet) {
    const clocked = { pickClockSeconds: d.pickClockSeconds, options: d.options as DraftOptions | null };
    if (autopilotOffStandard(clocked)) rows.push({ label: SETTINGS_HELP.autopilotMisses.label, value: autopilotRuleText(autopilotThresholdOf(clocked)) });
    if (picksForAbsent(clocked)) rows.push({ label: SETTINGS_HELP.pickForAbsent.label, value: "When a team's turn comes and none of its managers is in the draft room, its pick is made right away instead of waiting out the clock. A team with a manager in the room keeps its clock, and so does an open team with no manager." });
  }
  const days = Array.isArray(o.pauseDays) ? Array.from(new Set(o.pauseDays.filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))).sort() : [];
  if (days.length) rows.push({ label: "Days Off", value: `The clock does not run on ${andList(days.map((x) => DAY_NAMES[x]))}.` });
  if (d.format === "auction" && d.bidding === "sealed") rows.push({ label: "Bidding", value: "Sealed bids. Bids are hidden, the clock does not reset, and the highest bid pays its own bid." });
  // Open bidding is the standard, so proxy is the choice the rules spell out.
  if (d.format === "auction" && d.bidding === "proxy") rows.push({ label: "Bidding", value: "Proxy bids. Each bid is a team's hidden most, and the winner pays one step over the next-best bid." });
  return rows;
}

/** Auto-Draft After Missed Picks off the standard, as the Rules tab says it: never, or after this many misses in a row. */
function autopilotRuleText(threshold: number | null): string {
  if (threshold == null) return "A team is never put on auto-draft for missing picks. However many times its clock runs out, its next pick gets the full clock.";
  const misses = threshold === 1 ? "a pick" : `${threshold} of its picks in a row`;
  return `A team whose clock runs out on ${misses} goes on auto-draft: its picks go in ${AUTO_DRAFT_MS / 1000} seconds after it comes up, until its manager makes a pick or turns auto-draft off.`;
}

/** The draft in one summary line, or null for a plain snake draft. */
export function draftRuleLine(d: DraftRuleInput | null | undefined): RuleLine | null {
  const rows = draftRuleRows(d);
  if (!rows.length || !d) return null;
  const o = d.options ?? {};
  const reversal = reversalRoundOf({ thirdRoundReversal: d.thirdRoundReversal, options: d.options as DraftOptions | null });
  const value = d.type === "reserve" ? (d.format === "auction" ? "MiLB auction" : "MiLB draft") : d.mlbOnly ? "MLB only" : d.format === "auction" ? (d.bidding === "sealed" ? "Sealed-bid auction" : d.bidding === "proxy" ? "Proxy-bid auction" : "Auction") : o.order === "linear" ? "Linear order" : reversal != null ? `${reversalText(reversal).charAt(0).toUpperCase()}${reversalText(reversal).slice(1)}` : "Snake";
  return { label: "Draft", value, detail: rows.map((r) => (r.label === "Clock by Round" ? `Clock by round: ${r.value.charAt(0).toLowerCase()}${r.value.slice(1)}` : r.value)).join(" ") };
}

export function rulesSummary(settings: any, opts: { leagueType?: string | null; teamCount?: number | null } = {}): RuleLine[] {
  return rulesSummaryRaw(settings, opts).map((l) => ({ ...l, value: titleCase(l.value) }));
}

function rulesSummaryRaw(settings: any, opts: { leagueType?: string | null; teamCount?: number | null } = {}): RuleLine[] {
  const s = settings ?? {};
  const out: RuleLine[] = [];
  const format = String(s.scoring?.format ?? "roto_5x5");
  const cats: string[] = Array.isArray(s.scoring?.categories) ? s.scoring.categories : [];
  // Only the stats that score: a stat at 0 points is listed but scores nothing (W009b).
  const weights = s.scoring?.weights && typeof s.scoring.weights === "object" ? scoredWeightKeys(s.scoring.weights).length : 0;
  const isPoints = isPointsFormat(format);
  // Custom categories read by their league label, not the stored key.
  const sctx = scoringContext(s.scoring ?? {});
  const catText = cats.map((c) => categoryLabel(c, sctx)).join(", ");
  const mostCats = format === "h2h_categories" && h2hModeOf(s) === "most_categories";
  // The league type by its card name (W087 B1), so a guillotine or best ball league saved as redraft reads as itself.
  if (opts.leagueType || guillotineOn(s) || bestBallLeagueOn(s)) out.push({ label: "League Type", value: leagueTypeLabelOf({ leagueType: opts.leagueType, settings: s }), detail: "" });
  out.push({ label: "Scoring", value: (SCORING_LABEL as any)[format] ?? format, detail: `${!isPoints && cats.length ? `${cats.length === 10 ? "5x5, " : ""}${catText}` : isPoints && weights ? plural(weights, "scored stat") : ""}${mostCats ? `${cats.length ? ". " : ""}Most categories wins the week` : ""}` });
  // Guillotine leagues: the format in one tile.
  if (guillotineOn(s)) {
    const periods = opts.teamCount && opts.teamCount > 1 ? `${plural(opts.teamCount - 1, "period")}, one cut each. ` : "";
    out.push({ label: "Guillotine", value: "Lowest team each period is cut", detail: `${periods}The cut team's players go to waivers, and the last team standing wins` });
  }
  // Best ball leagues: draft and hold, so the tile says it and the waiver and trade tiles go.
  const draftAndHold = bestBallLeagueOn(s);
  if (draftAndHold) out.push({ label: "Best Ball", value: "Draft and hold", detail: bestBallRulesLine(s).replace(/\.$/, "") });
  const caps = bestBallCapsText(s);
  if (caps) out.push({ label: "Draft Caps", value: caps.short, detail: caps.full.replace(/\.$/, "") });
  const customSlots = s.roster?.customSlots ?? s.customSlots;
  if (s.roster?.slots) out.push({ label: "Roster", value: `${draftableCount(s.roster.slots, normalizeCustomSlots(customSlots))} starting and bench spots`, detail: rosterLine(s.roster.slots, customSlots) || slotLine(s.roster.slots) });
  const rosterRules = rosterRuleSentences(s);
  if (rosterRules.length) out.push({ label: "Lineup and Roster Rules", value: rosterRules[0], detail: rosterRules.slice(1).join(". ") });
  // NA and taxi spots: who fits them depends on the league's rule, so a league that has them says which.
  const reserveRules = resolveRules(s.rules);
  if (Number(s.roster?.slots?.NA) > 0) { const t = naRuleText(reserveRules); out.push({ label: "NA Spots", value: t.short, detail: t.full }); }
  if (Number(s.roster?.slots?.TAXI) > 0) { const t = taxiRuleText(reserveRules); out.push({ label: "Taxi Spots", value: t.short, detail: t.full }); }
  // Player pool: a line only when the league is not all of MLB.
  const pool = resolvePool(s);
  if (pool.mode !== "all") out.push({ label: "Player Pool", value: poolLabel(pool), detail: pool.mode === "custom" ? (poolTeams(pool) ?? []).join(", ") : crossLeagueSentence(pool) });
  // Copies of each player: a line only when more than one team may roster the same player.
  const copies = resolveCopies(s);
  if (copies > 1) out.push({ label: "Copies of Each Player", value: String(copies), detail: copiesRuleText(copies) });
  const rules = resolveRules(s.rules);
  const ws = resolveWaiverSettings(s, "dynasty");
  const periodLines = periodLineupLines(rules, s);
  // Best ball (P0, Sep 26 2026) applies to head-to-head and season points only; roto ignores the flag. Its switch is
  // Auto-Set Best Lineup (W023): Best Ball is only a league type.
  if (rules.bestBall && format !== "roto_5x5") out.push({ label: "Lineups", value: "Auto-set best lineup", detail: "The best legal lineup is set for every team; lineups never lock" });
  else if (periodLines?.text) out.push({ label: "Lineups", value: periodLines.short, detail: periodLines.text });
  // Daily Lineup Changes: weekly moves, a lineup set by the day.
  else if (rules.lineups.cadence === "weekly" && dailyLineupChanges(rules)) out.push({ label: "Lineups", value: "Weekly, daily lineup changes", detail: "Adds, drops and trades land the next week; the lineup is set daily from the players on the roster" });
  // First Pitch Locks: the two choices a league did not always have say so; every other league reads as before.
  else if (rules.lineups.cadence === "weekly" && playerWindowLock(rules)) out.push({ label: "Lineups", value: "Weekly", detail: "Each player locks at his club's first game of the week and stays put until the next week; adds, drops and trades land the next week" });
  else if (rules.lineups.cadence === "weekly") out.push({ label: "Lineups", value: "Weekly", detail: "The lineup set before the week's first pitch holds all week" });
  else out.push({ label: "Lineups", value: "Daily", detail: `${firstGameDayLock(rules) ? "Every spot locks when the day's first game starts" : rules.lineups.lock === "first_pitch" ? "Each spot locks at its first pitch" : `Every spot locks at ${fmtHhmm(rules.lineups.lock)} Eastern`}${ws.addEffective === "next_day" ? "; a pickup lands tomorrow" : ""}` });
  // A guillotine league's innings minimum is its Innings per Week (W001); points formats never read a minimum.
  const guillotineIp = guillotineOn(s) && !isPoints ? resolveGuillotine(s).ipPerWeek : 0;
  // SC9: a roto league's minimums are season-long and count only in the final standings.
  const seasonMinimums = capWindowOf(format) === "season";
  if (rules.ipMinimum > 0 && pitchingMinimumsApply(format, guillotineOn(s))) out.push({ label: "Innings Minimum", value: `${rules.ipMinimum} innings`, detail: seasonMinimums ? "Checked at season's end, before pitching rate categories count" : "Before pitching rate categories count" });
  else if (guillotineIp > 0 && guillotineRateCats(cats, sctx).length) out.push({ label: SETTINGS_HELP.guillotineIpPerWeek.label, value: `${guillotineIp} innings`, detail: "Per week of each period, before pitching rate categories count" });
  if (rules.gamesMinimum > 0 && pitchingMinimumsApply(format, guillotineOn(s))) out.push({ label: SETTINGS_HELP.gamesMinimum.label, value: `${rules.gamesMinimum.toLocaleString("en-US")} games`, detail: seasonMinimums ? "Per season, checked at season's end, before hitting rate categories count" : `Per ${CAP_WINDOW_WORD[capWindowOf(format)]}, before hitting rate categories count` });
  { const floor = minGamePointsOf(s); if (floor != null) out.push({ label: SETTINGS_HELP.minGamePoints.label, value: `${floor} points`, detail: "One player's single game counts no lower than this" }); }
  { const list = matchupTiebreakersApply(s) ? matchupTiebreakersOf(s) : []; if (list.length) out.push({ label: SETTINGS_HELP.matchupTiebreakers.label, value: matchupTiebreakerOrder(list.slice(0, 1), format, false), detail: `A tied matchup goes by ${matchupTiebreakerOrder(list, format, false).toLowerCase()}; if none separates the teams it stands as a tie` }); }
  if (zeroZeroOf(s) === "skip") out.push({ label: SETTINGS_HELP.countZeroZero.label, value: "Do not count", detail: "A 0-0 category or matchup adds nothing to the record" });
  // Scoring extras (#2236): the league median game, only when on.
  if (medianGameOn(s) && (format === "h2h_categories" || format === "h2h_points")) out.push({ label: SETTINGS_HELP.medianGame.label, value: "On", detail: "Every matchup, each team also plays the league median" });
  if (rules.gamesCapPerSlot > 0) out.push({ label: SETTINGS_HELP.gamesCapPerSlot.label, value: `${rules.gamesCapPerSlot} games`, detail: "Games per starting hitter spot" });
  // The innings maximum, counted per matchup, cut period or season.
  if (rules.ipMax > 0) out.push({ label: SETTINGS_HELP.ipMax.label, value: `${rules.ipMax.toLocaleString("en-US")} innings`, detail: `Per ${CAP_WINDOW_WORD[capWindowOf(format, guillotineOn(s))]}. The outing that would pass it and every one after it do not count` });
  const faab = ws.mode === "faab" ? `, ${fmtMoney(faabBudgetOf(s))}` : "";
  // A contract league bids against cap room; it has no waiver budget to name (rules v2, Nov 17 2026).
  const byCapRoom = ws.mode === "faab" && bidLimitOf(s) === "cap_room";
  if (!draftAndHold) out.push({ label: "Waiver Mode", value: byCapRoom ? CAP_ROOM_BIDS_SHORT : `${WAIVER_MODE_LABELS[ws.mode]}${faab}`, detail: ws.mode !== "continual" ? runScheduleLine(ws).replace(/\.$/, "") : "First come, first served" });
  // Free agents on their own system and open pickups: a line each, only where the league set one.
  if (!draftAndHold && splitSystems(ws)) { const fa = claimSystemOf(ws, "free_agents"); out.push({ label: SETTINGS_HELP.freeAgentSystem.label, value: `${WAIVER_MODE_LABELS[fa]}${fa === "faab" && bidLimitOf(s) !== "cap_room" ? `, ${fmtMoney(faabBudgetOf(s))}` : ""}`, detail: "Claims on free agents go by this system; players on waivers go by the waiver mode, and are decided first at each run" }); }
  { const open = draftAndHold ? null : openPickupsRuleText(ws); if (open) out.push({ label: SETTINGS_HELP.openPickups.label, value: `Until ${ws.openUntil === "weekday" ? "a set day and time" : OPEN_UNTIL_LABELS.lineup_lock.toLowerCase()}`, detail: open.replace(/\.$/, "") }); }
  const rp = resolveReviewPolicy(s);
  const trade = reviewModeName(rp);
  // What the review does with an accepted trade and that it takes effect the next day; a vote's veto count is in it.
  const tradeDetail = [reviewPolicySummary(rp, { lockUnit: windowLockUnit(rules, s) }).replace(/\.$/, ""), s.calendar?.tradeDeadline ? `Deadline ${shortDay(s.calendar.tradeDeadline)}` : "", ...pickRuleSentences(s, { leagueType: opts.leagueType })].filter(Boolean).join(". ");
  if (!draftAndHold) out.push({ label: "Trade Review", value: trade, detail: tradeDetail });
  if (multiTeamOn(s)) out.push({ label: SETTINGS_HELP.multiTeamManagers.label, value: "On", detail: "Trades between two teams one person runs are refused; a trade vote counts once per person" });
  const pt = Number(s.playoffs?.teams ?? 0);
  const wpr = Number(s.playoffs?.weeksPerRound ?? 1);
  // Off the Monday week: another period, or a week that starts on another day.
  if ((format === "h2h_categories" || format === "h2h_points") && (periodOf(s).kind !== "weekly" || periodOf(s).startDay !== 1)) out.push({ label: "Scoring Period", value: periodLabel(periodOf(s)), detail: "" });
  // Side brackets: a toilet bowl and placement games, only when the bracket plays them (a stored toilet
  // bowl with fewer than 2 teams outside the bracket, say, is not played, so it is not named).
  // WP9 (D3): a bracket saved in a roto or points league never plays, so it is not a rule either.
  const bracket = bracketPlayed(format, pt);
  const played = effectiveSideOptions(s.playoffs, { teamCount: opts.teamCount ?? undefined });
  const side = bracket ? [played.toiletBowl ? TOILET_BOWL_RULE[toiletBowlFormatOf(s.playoffs)].phrase : "", played.placement === "third" ? "a third-place game" : played.placement === "all" ? "placement games for every place" : ""].filter(Boolean) : [];
  // The season plan: the scored days and the special-week choices, from the dates the plan set.
  if (s.schedule?.plan && s.calendar?.openingDay && s.calendar?.seasonEnd) {
    const h2h = format === "h2h_categories" || format === "h2h_points";
    out.push({ label: "Season Calendar", value: `${shortDay(s.calendar.openingDay)} to ${shortDay(s.calendar.seasonEnd)}`, detail: seasonPlanSentences(s.schedule.plan, { h2h, playoffs: bracket, trades: !draftAndHold, period: s.schedule.period }).join(". ") });
  }
  // A round longer than a week locks week by week in a weekly league.
  const longRound = bracket ? longRoundLockLine(rules, s) : null;
  if (bracket) out.push({ label: "Playoffs", value: `${pt} teams`, detail: `${Math.ceil(Math.log2(pt))} round${Math.ceil(Math.log2(pt)) === 1 ? "" : "s"}, ${Array.isArray(s.playoffs?.roundWeeks) && s.playoffs.roundWeeks.length ? roundWeeksLine(s.playoffs) : `${wpr} week${wpr === 1 ? "" : "s"} each`}${s.calendar?.playoffsStart ? `, from ${shortDay(s.calendar.playoffsStart)}` : ""}${side.length ? `. Plus ${side.join(" and ")}` : ""}${longRound ? `. ${longRound.replace(/\.$/, "")}` : ""}` });
  else if (format === "h2h_categories" || format === "h2h_points") out.push({ label: "Playoffs", value: "None", detail: "The regular season decides" });
  // W010: divisions feed only head-to-head standings (a league with no saved format scores as head-to-head).
  const divisions = h2hStandingsApply(s.scoring?.format) ? resolveDivisions(s) : null;
  if (divisions) out.push({ label: "Divisions", value: `${divisions.names.length} divisions`, detail: divisions.names.join(", ") });
  const kc = Number(s.keepers?.count ?? 0);
  if (usesKeepers({ leagueType: opts.leagueType, settings: s })) out.push({ label: "Keepers per Team", value: keeperCountLine(s), detail: kc > 0 ? keeperRuleLine(s.keepers) : "" });
  else if (opts.leagueType === "dynasty") out.push({ label: "Keepers", value: "Whole roster", detail: "The whole roster carries over each year" });
  const cap = hostedCapConfig(s);
  if (cap) {
    const sc = resolveSalaryCap(s);
    // A contract league's cut is the Cut Penalty for each season left, not the keeper drop.
    const cut = contractModeOn(s) ? `Cutting a player under contract costs ${resolveContracts(s).cutPenaltyPct}% of his salary for each season left` : sc.dropPct > 0 ? `Dropping a kept player costs ${sc.dropPct}% of his salary this season` : "";
    out.push({ label: "Team Salary Cap", value: `${fmtMoney(sc.amount)} per team`, detail: [sc.overCap === "luxury_tax" ? `Luxury tax, ${sc.luxuryTaxPct}% of the overage` : sc.overCap === "shown" ? "Shown only; no move is refused" : "Over the cap is blocked", cut, sc.floor > 0 ? `Cap floor ${fmtMoney(sc.floor)}` : ""].filter(Boolean).join(". ") });
  }
  const enf = enforcementSummary(s);
  if (enf) out.push(enf);
  const dues = Number(s.dues?.amount ?? 0);
  const duesPerTeam = perTeamDues(s);
  if (dues > 0) out.push({ label: "Dues", value: `${fmtMoney(dues)} per team`, detail: [s.dues?.note ? String(s.dues.note) : "", duesHeldRule(s), duesPerTeam.length ? `${plural(duesPerTeam.length, "team pays", "teams pay")} a different amount` : ""].filter(Boolean).join(". ") });
  const prizes = resolvePrizes(s);
  if (prizes.length) out.push({ label: "Prizes", value: plural(prizes.length, "prize"), detail: prizes.map((p) => { const t = prizeText(p); return `${p.name} ${t.amount}`; }).join(", ") });
  return out;
}

/** The old one-line form, for anywhere that still prints "Label. value". */
export function ruleText(line: RuleLine): string {
  return line.detail ? `${line.value}. ${line.detail}` : line.value;
}
