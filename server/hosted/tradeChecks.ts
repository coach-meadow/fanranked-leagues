/**
 * Whether a deal may go through: each asset, roster and rookie limits, the trade window, legality, caps, and the
 * votes a veto needs.
 */
import { and, eq, inArray } from "drizzle-orm";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagues, hostedDraftPicks, hostedFranchises, type HostedLeague } from "../../shared/models/hostedLeagues";
import { capSpaceLimitOf, resolveReviewPolicy, vetoesNeeded } from "@shared/hosted/transactions";
import { waiverBidsFromCapRoom, NO_WAIVER_BUDGET, capLoansOn, retainedOn } from "@shared/hosted/keeperSalaryCap";
import { tradeWindowOpen, tradeClosureKey, pickHorizonProblem, tradeMoneyShort, sharedDealAsset, type TradeBlocker, tradeAddsShort } from "@shared/hosted/trades";
import { tradeClosedMessage, teamLockOf, teamLockMessage, teamMoveOff, teamMoveOffMessage } from "@shared/hosted/leagueGuards";
import { hostedCapConfig, buildCapSheet } from "@shared/hosted/contracts";
import { tradesClosedMessage } from "@shared/hosted/seasonMode";
import { resolveLegalityEnforcement } from "@shared/hosted/legalityEnforcement";
import { rookieRuleOn, rookieCountProblem } from "@shared/hosted/rules";
import { resolveEnforcement, retainProblem, retainedThroughSeason, capLoanProblem, capSpaceLimitProblem, sheetsAfterTrade, tradeCapIssues, type TradeCapIssue, type TradeAssetLike } from "@shared/hosted/capEnforcement";
import { contractYearsLeft } from "@shared/hosted/contractMode";
import { resolveCalendar, phaseOn } from "@shared/hosted/calendar";
import { mlbTeamCountProblem } from "@shared/hosted/mlbTeamMax";
import { allowedConditionKinds } from "@shared/hosted/pickConditions";
import { reserveRosterOf } from "@shared/hosted/rosterSlots";
import { fieldAt } from "@shared/hosted/jsonRead";
import { clockNow } from "../lib/clock";
import { leagueById, requireLeague, teamNamesOf, teamPlayerIdsOf, teamSlotsOf, savedCalendarOf } from "./rows";
import { activeCountOf, ceilingForRows } from "./fun/dynastyMoves";
import { equalRosterTradeProblem } from "./draftEngine";
import { DraftEngineError, err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { playerNamesFor } from "./transactions";
import { etDate } from "./scoring/statSync";
import { loadContracts, loadLedger } from "./contracts";
import { assertLegalForMove, addsLeft } from "./legality";
import { seasonModeFor, rosterRulesPaused } from "./seasonMode";
import { rookieIds } from "./rosterStatus";
import { mlbTeamGateOn, clubsOf } from "./fun/freeAgency";
import { releaseCapEffect } from "./rosterEngine";
import { enforcementToday } from "./capMoves";
import { leagueRules } from "./eligibility";
import { tradeLimitProblem } from "./tradeGovernance";
import { checkCondition } from "./pickConditions";
import { sameOwnerAcross } from "./actingFranchise";
import { attachCoManagers } from "./teamManagers";
import { type PickRow, involvedFranchises, type WindowSettings, type TradeRow, type TeamRow } from "./tradeRows";
import { assertDroppable } from "./moveGates";
import { faabBySeasonOn, faabRemainingTx } from "./faab";
import { teamNames } from "./moveNotices";
import { tradeAddsOn } from "@shared/hosted/tradedAdds";
import { teamManagerIds } from "@shared/hosted/coManagers";

/**
 * Is every player and pick still where the deal expects it (trade engine hardening, Oct 11 2026)? Returns the first
 * one that moved as a sentence that names him and the team, never an id: "Juan Soto is no longer on T1's roster."
 * `code` is asset_not_owned, or pick_used for a pick a draft already spent.
 */
export async function movedAssetProblem(tx: HostedDb, leagueId: string, assets: TradeAsset[]): Promise<{ code: string; message: string } | null> {
  const playerIds = Array.from(new Set(assets.filter((a) => (a.kind === "player" || a.kind === "drop") && a.playerId).map((a) => a.playerId!)));
  const pickIds = Array.from(new Set(assets.flatMap((a) => (a.kind === "pick" ? [a.pickId] : a.kind === "swap" ? [a.pickId, a.otherPickId] : [])).filter((x): x is string => !!x)));
  const rows: { playerId: string; franchiseId: string }[] = playerIds.length ? await tx.select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), inArray(hostedRosters.playerId, playerIds))) : [];
  const picks: PickRow[] = pickIds.length ? await tx.select().from(hostedDraftPicks).where(inArray(hostedDraftPicks.id, pickIds)) : [];
  const pickById = new Map<string, PickRow>(picks.map((p) => [p.id, p]));
  const holds = (fid: string, playerId: string | undefined) => rows.some((r) => r.franchiseId === fid && r.playerId === playerId);
  const team = async (fid: string) => { const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid)); return f?.name ?? "That team"; };
  const pickLabel = (p: PickRow) => `${p.season} round ${p.round}`;
  for (const a of assets) {
    if ((a.kind === "player" || a.kind === "drop") && !holds(a.from, a.playerId)) {
      const name = (await playerNamesFor(tx, [a.playerId]))[a.playerId ?? ""] ?? "A player in this deal";
      return { code: "asset_not_owned", message: `${name} is no longer on ${await team(a.from)}'s roster.` };
    }
    const sides: [string | undefined, string][] = a.kind === "pick" ? [[a.pickId, a.from]] : a.kind === "swap" ? [[a.pickId, a.from], [a.otherPickId, a.to]] : [];
    for (const [pickId, owner] of sides) {
      const p = pickById.get(pickId ?? "");
      if (!p || p.leagueId !== leagueId) return { code: "asset_not_owned", message: "A pick in this deal is not in this league." };
      if (p.currentFranchiseId !== owner) return { code: "asset_not_owned", message: `${await team(owner)} no longer owns the ${pickLabel(p)} pick.` };
      if (p.usedByDraftId) return { code: "pick_used", message: `The ${pickLabel(p)} pick was already used in a draft.` };
    }
  }
  return null;
}

/**
 * `dropsChecked`: the deal's drops were judged needed when they were added, so a roster that changed since does not refuse them now.
 * `dropsJudgedFor` (TR2): only this team's drops are judged (an acceptor naming its own drops); the others' were judged already.
 */
async function franchiseName(tx: HostedDb, fid: string): Promise<string> {
  const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
  return f?.name ?? "A team";
}

/** `settled`: every team already agreed to the deal (it is held or going through), so a shortfall reads "no longer has". */
export async function validateAssets(tx: HostedDb, leagueId: string, assets: TradeAsset[], opts: { byCommissioner?: boolean; dropsChecked?: boolean; dropsJudgedFor?: string; settled?: boolean } = {}) {
  if (!assets.length) throw err("empty_trade", "trade has no assets");
  const lg = await requireLeague(tx, leagueId);
  const current = Number(lg.seasonYear);
  // Trade engine plan 0.8: ownership first, so a manager hears "not owned" before any cap talk.
  const moved = await movedAssetProblem(tx, leagueId, assets);
  if (moved) throw err(moved.code, moved.message);
  // TR7: one giver's money is checked as a total per season (a three-team deal can send FAAB or cap space to two teams).
  const moneyKey = (a: TradeAsset) => `${a.kind}:${a.from}:${a.season != null ? Number(a.season) : current}`;
  const moneyTotal = new Map<string, number>();
  for (const a of assets) if ((a.kind === "faab" || a.kind === "cap_space" || a.kind === "adds") && Number(a.amount) > 0) moneyTotal.set(moneyKey(a), (moneyTotal.get(moneyKey(a)) ?? 0) + Number(a.amount));
  for (const a of assets) {
    if (a.kind === "drop") {
      // Trade engine plan 1.4: a drop leaves the dropping team for the pool inside the same transaction.
      if (assets.some((b) => b !== a && b.kind === "player" && b.playerId === a.playerId)) throw err("bad_asset", "a player cannot be traded and dropped in the same deal");
      if (!opts.byCommissioner) await assertDroppable(tx, lg.settings, [a.playerId], clockNow());
      continue;
    }
    if (a.from === a.to) throw err("bad_asset", "asset moves to its own franchise");
    // Retained salary (step 2b): only a contract league with the switch on lets the sending team keep part of a salary.
    if (Number(a.retainPct ?? 0) > 0 && !retainedOn(lg.settings)) throw err("bad_asset", "salary moves with the player; this league has no retained salary");
    if (a.kind === "player") {
      // Copies of each player: a team never holds one player twice, so a deal that would give it a second copy is refused.
      const [dup] = await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, a.to), eq(hostedRosters.playerId, a.playerId ?? "")));
      if (dup || assets.some((b) => b !== a && b.kind === "player" && b.playerId === a.playerId && b.to === a.to)) {
        const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, a.to));
        const nm = (await playerNamesFor(tx, [a.playerId]))[a.playerId ?? ""] ?? "that player";
        throw err("duplicate_player", `${f?.name ?? "The receiving team"} already has ${nm}. A team cannot hold two copies of one player.`);
      }
    } else if (a.kind === "pick") {
      const [pick] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, a.pickId ?? ""));
      // Pick horizon: only the seasons the league trades (settings.trades.pickSeasons; X08: a league that
      // redrafts every season trades only its coming draft's picks).
      const far = pickHorizonProblem(lg, current, Number(pick.season));
      if (far) throw err("bad_asset", far);
      // Trade engine plan 6.1: a condition on the pick must be one the league allows and well formed.
      if (a.condition) await checkCondition(tx, lg, pick, a.condition);
      // SD5: a team with a player for every round of a running Equal Roster Size draft cannot take another of its picks.
      const full = await equalRosterTradeProblem(tx, leagueId, a.pickId ?? "", a.to);
      if (full) throw err("roster_full", full);
    } else if (a.kind === "swap") {
      // Swap rights (plan 6.1): the receiver may swap the giver's pick for its own pick of the same season and round.
      if (!allowedConditionKinds(lg).includes("swap")) throw err("bad_asset", "this league does not allow swap rights");
      const [mine] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, a.pickId ?? ""));
      const [theirs] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, a.otherPickId ?? ""));
      if (mine.season !== theirs.season || mine.round !== theirs.round) throw err("bad_asset", "swap rights cover two picks of the same season and round");
      // The same horizon as a pick trade (X08).
      const farSwap = pickHorizonProblem(lg, current, Number(mine.season));
      if (farSwap) throw err("bad_asset", farSwap);
    } else if (a.kind === "faab") {
      if (waiverBidsFromCapRoom(lg.settings)) throw err("bad_asset", NO_WAIVER_BUDGET.trade);
      if (!(a.amount! > 0)) throw err("bad_asset", "faab amount must be positive");
      // Trade engine plan 1.1: FAAB for this season or next; next season needs the season column.
      const season = a.season != null ? Number(a.season) : current;
      if (season !== current && !(await faabBySeasonOn(tx))) throw err("faab_season_unavailable", "Next season FAAB needs the ledger update (migration 0077)");
      const remaining = await faabRemainingTx(tx, leagueId, a.from, season);
      const sending = moneyTotal.get(moneyKey(a)) ?? a.amount!;
      // Respec Should Fix 10: a sentence naming the team, never "giver has 3 FAAB and this deal sends 5".
      if (sending > remaining) throw err("insufficient_faab", tradeMoneyShort({ team: await franchiseName(tx, a.from), what: "FAAB", unit: "$", have: remaining, sending, season: season !== current ? season : null, settled: !!opts.settled }));
    } else if (a.kind === "cap_space") {
      if (!(a.amount! > 0)) throw err("bad_asset", "cap amount must be positive");
      // Cap space (plan 2.4, trade engine plan 1.2): the giver needs the room in the season the asset names.
      const cap = hostedCapConfig(lg?.settings, current);
      if (!cap) throw err("cap_disabled", "this league does not use a salary cap");
      if (cap.tradeSpace === false) throw err("bad_asset", "this league does not trade cap space");
      const season = a.season != null ? Number(a.season) : current;
      // Cap loans (contract leagues, step 2b): this season's cap space only, and only while the season is on.
      const loan = capLoanProblem({ loans: capLoansOn(lg.settings), assetSeason: season, season: current, inSeason: capLoansOn(lg.settings) && loanSeasonOn(lg) });
      if (loan) throw err("bad_asset", loan);
      const [contracts, ledger] = await Promise.all([loadContracts(tx, leagueId), loadLedger(tx, leagueId)]);
      const sheet = buildCapSheet(a.from, contracts, ledger, cap, season);
      const sendingCap = moneyTotal.get(moneyKey(a)) ?? a.amount!;
      if (sheet.room < sendingCap) throw err("insufficient_cap", tradeMoneyShort({ team: await franchiseName(tx, a.from), what: "cap room", unit: cap.config.capUnit, have: sheet.room, sending: sendingCap, season: season !== current ? season : null, settled: !!opts.settled }));
    } else if (a.kind === "adds") {
      // Executing the trade is what moves them (tradedAdds.ts), so there is nothing to write when it goes through.
      if (!opts.settled && !tradeAddsOn(lg.settings)) throw err("bad_asset", "This league does not trade adds.");
      const season = Number(a.season);
      if (season < current || (season === current && etDate(clockNow()) > resolveCalendar(savedCalendarOf(lg.settings), current).seasonEnd)) throw err("bad_asset", `The ${season} season is over, so its adds cannot be traded.`);
      const left = await addsLeft(tx, lg, a.from, season) ?? 0;
      const sending = moneyTotal.get(moneyKey(a)) ?? a.amount!;
      if (sending > left) throw err("insufficient_adds", tradeAddsShort({ team: await franchiseName(tx, a.from), have: left, sending, season: season !== current ? season : null, settled: !!opts.settled }));
    } else if (a.kind === "cash") {
      if (!(a.amount! > 0) || a.amount! > 100_000) throw err("bad_asset", "cash amount must be positive");
      // Cash changes hands outside the app; the trade records who owes whom.
    }
  }
  // Cap Space Trade Limit: checked again when the deal goes through, so two held deals cannot pass it together.
  const spaceLimit = capSpaceLimitOf(lg.settings);
  if (spaceLimit && assets.some((a) => a.kind === "cap_space")) {
    const names = new Map<string, string>((await teamNamesOf(tx, leagueId)).map((f: { id: string; name: string }) => [f.id, f.name]));
    const over = capSpaceLimitProblem(spaceLimit, await loadLedger(tx, leagueId), assets, current, (id) => names.get(id) ?? "A team", hostedCapConfig(lg.settings, current)?.config.capUnit);
    if (over) throw err("cap_space_limit", over);
  }
  if (!opts.dropsChecked) await assertDropsNeeded(tx, lg, assets, opts.dropsJudgedFor);
  await capCheckTrade(tx, leagueId, assets);
  await assertRookieRule(tx, lg, assets);
  await assertMlbTeamRule(tx, lg, assets);
}

/** A team's roster ids before a deal and after it. With `applied` the rows already hold the deal, so the roster before it is rebuilt by undoing the moves. */
async function idsAroundDeal(tx: HostedDb, leagueId: string, fid: string, assets: TradeAsset[], applied: boolean): Promise<{ before: string[]; after: string[] }> {
  const rows: { playerId: string }[] = await teamPlayerIdsOf(tx, leagueId, fid);
  const leavingIds = assets.filter((a) => (a.kind === "player" || a.kind === "drop") && a.from === fid && a.playerId).map((a) => a.playerId!);
  const arrivingIds = assets.filter((a) => a.kind === "player" && a.to === fid && a.playerId).map((a) => a.playerId!);
  const ids = rows.map((r) => r.playerId);
  return {
    before: applied ? ids.filter((id) => !arrivingIds.includes(id)).concat(leavingIds.filter((id) => !ids.includes(id))) : ids,
    after: applied ? ids : ids.filter((id) => !leavingIds.includes(id)).concat(arrivingIds.filter((id) => !ids.includes(id))),
  };
}

/**
 * Max Players From One MLB Team: no team may leave a deal past the limit, or further past it. Checked at the
 * proposal, every accept, and once more with `applied` after the rows move, like the rookie rule.
 */
export async function assertMlbTeamRule(tx: HostedDb, league: HostedLeague, assets: TradeAsset[], opts: { applied?: boolean } = {}) {
  const rules = leagueRules(league);
  if (!league?.id || !(await mlbTeamGateOn(tx, league, rules))) return;
  for (const fid of involvedFranchises(assets)) {
    const { before, after } = await idsAroundDeal(tx, league.id, fid, assets, !!opts.applied);
    const clubs = await clubsOf(tx, [...before, ...after]);
    const clubOf = (id: string) => clubs.get(id) ?? null;
    const problem = mlbTeamCountProblem(rules, after.map(clubOf), before.map(clubOf));
    if (problem) {
      const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
      throw err("mlb_team", `${f?.name ?? "A team"}: ${problem}`);
    }
  }
}

/**
 * Rookie roster rule: no team may leave a deal under the
 * league's rookie minimum or over its maximum. Every roster row counts. With
 * `applied` the rows have already moved, so each roster is read as it stands.
 */
export async function assertRookieRule(tx: HostedDb, league: HostedLeague, assets: TradeAsset[], opts: { applied?: boolean } = {}) {
  const rules = leagueRules(league);
  if (!rookieRuleOn(rules) || resolveLegalityEnforcement(league?.settings).allowIllegal) return;
  // Off-Season Mode: roster rules are paused; the rookie count is checked again in season.
  if (league?.id && (await rosterRulesPaused(tx, league))) return;
  for (const fid of involvedFranchises(assets)) {
    const { before, after } = await idsAroundDeal(tx, league.id, fid, assets, !!opts.applied);
    const rookies = await rookieIds(tx, league, Array.from(new Set([...before, ...after])));
    const problem = rookieCountProblem(rules, after.filter((id) => rookies.has(id)).length, before.filter((id) => rookies.has(id)).length);
    if (problem) {
      const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
      throw err("rookies", `${f?.name ?? "A team"}: ${problem}`);
    }
  }
}

/**
 * A team's roster rows before a deal and after it, as executeTradeTx leaves them: the players it sends and drops
 * leave, the players it gets arrive on the bench. Reserve players who leave free no active spot.
 */
async function rowsAroundDeal(tx: HostedDb, leagueId: string, fid: string, assets: TradeAsset[]): Promise<{ before: { playerId: string; slot: string | null }[]; after: { playerId: string; slot: string | null }[] }> {
  const before: { playerId: string; slot: string | null }[] = await teamSlotsOf(tx, leagueId, fid);
  const leaving = new Set(assets.filter((a) => (a.kind === "player" || a.kind === "drop") && a.from === fid && a.playerId).map((a) => a.playerId!));
  const arriving = assets.filter((a) => a.kind === "player" && a.to === fid && a.from !== fid && a.playerId).map((a) => ({ playerId: a.playerId!, slot: "bench" as string | null }));
  return { before, after: [...before.filter((r) => !leaving.has(r.playerId)), ...arriving] };
}

/** Roster counts after a deal, per team (trade engine plan 1.4): active now, active after, and the limit after (the one execution enforces). */
export async function rosterPreview(db: HostedDb, league: HostedLeague, assets: TradeAsset[], nowMs = clockNow()): Promise<{ franchiseId: string; active: number; max: number; after: number; drops: number }[]> {
  const out: { franchiseId: string; active: number; max: number; after: number; drops: number }[] = [];
  for (const fid of involvedFranchises(assets)) {
    const { before, after } = await rowsAroundDeal(db, league.id, fid, assets);
    const drops = assets.filter((a) => a.kind === "drop" && a.from === fid).length;
    out.push({ franchiseId: fid, active: activeCountOf(before, reserveRosterOf(league.settings)), max: ceilingForRows(league, after, nowMs), after: activeCountOf(after, reserveRosterOf(league.settings)), drops });
  }
  return out;
}

/** The roster limit binds unless the league lets rosters run illegal or Off-Season Mode paused roster rules. */
export async function rosterLimitOn(tx: HostedDb, league: HostedLeague, nowMs: number): Promise<boolean> {
  return !!league && !resolveLegalityEnforcement(league.settings).allowIllegal && !(await rosterRulesPaused(tx, league, nowMs));
}

/**
 * A deal must fit: the team sending an offer fits its own roster limit, counting the drops it adds,
 * and on the final accept every team fits, so nothing waits out a review window only to fail. `role` words the
 * refusal for who can fix it: the proposer adds drops to the offer, the accepting team names drops as it accepts.
 */
export async function assertRosterFit(tx: HostedDb, league: HostedLeague, assets: TradeAsset[], teams: string[], nowMs: number, roleOf: (fid: string) => "proposer" | "acceptor" | "other") {
  if (!(await rosterLimitOn(tx, league, nowMs))) return;
  for (const r of await rosterPreview(tx, league, assets, nowMs)) {
    if (!teams.includes(r.franchiseId) || r.after <= r.max) continue;
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, r.franchiseId));
    throw err("full", overLimitMessage(f?.name ?? "A team", r.after, r.max, roleOf(r.franchiseId)));
  }
}

/** How many players a team must drop to take this deal: 0 when it fits or the roster limit is off. Discord and the trade page ask before accepting. */
export async function acceptDropsNeeded(db: HostedDb, league: HostedLeague, assets: TradeAsset[], franchiseId: string, nowMs = clockNow()): Promise<number> {
  if (!(await rosterLimitOn(db, league, nowMs))) return 0;
  const r = (await rosterPreview(db, league, assets, nowMs)).find((x) => x.franchiseId === franchiseId);
  return r ? Math.max(0, r.after - r.max) : 0;
}

/** The refusal for a deal that leaves a team over its roster limit, naming the count and who can fix it. */
export function overLimitMessage(team: string, after: number, max: number, role: "proposer" | "acceptor" | "other"): string {
  const over = after - max;
  const lead = `This deal puts ${team} at ${after} active players, ${over} over the limit of ${max}.`;
  if (role === "proposer") return `${lead} Add ${over === 1 ? "a drop" : `${over} drops`} from your roster to the offer, or drop ${over === 1 ? "a player" : `${over} players`} first.`;
  if (role === "acceptor") return `${lead} Choose ${over === 1 ? "a player" : `${over} players`} to drop when you accept.`;
  return `${lead} ${team} has to make room before the trade can go through.`;
}

/** A drop rides along only when the team would be over the ceiling without it. `only`: judge that team's drops alone. */
async function assertDropsNeeded(tx: HostedDb, league: HostedLeague, assets: TradeAsset[], only?: string) {
  if (!assets.some((a) => a.kind === "drop")) return;
  for (const r of await rosterPreview(tx, league, assets)) {
    if (only && r.franchiseId !== only) continue;
    if (r.drops > 0 && r.after + r.drops <= r.max) {
      const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, r.franchiseId));
      throw err("drop_not_needed", `${f?.name ?? "That team"} has room for this deal without a drop (${r.after + r.drops} of ${r.max}). Drop from the roster instead.`);
    }
  }
}

export async function assertTradeWindow(tx: HostedDb, leagueId: string, nowMs: number, byCommissioner = false) {
  if (byCommissioner) return;
  const closed = await tradeWindowProblem(tx, leagueId, nowMs);
  if (closed) throw err("trade_closed", closed);
}

/** Why trading is closed today (the calendar, or Off-Season Mode), or null when it is open. */
export async function tradeWindowProblem(tx: HostedDb, leagueId: string, nowMs: number): Promise<string | null> {
  return (await tradeClosure(tx, leagueId, nowMs))?.message ?? null;
}

/** Trading's closure today: why, and which closure it is (tradeClosureKey), or null when trades are open. */
export async function tradeClosure(tx: HostedDb, leagueId: string, nowMs: number): Promise<{ message: string; key: string } | null> {
  const league = await leagueById(tx, leagueId);
  const w = tradeWindowOpen(savedCalendarOf(league?.settings), league?.seasonYear ?? new Date(nowMs).getUTCFullYear(), league?.mode === "postseason" ? "postseason" : "season", etDate(nowMs), league?.settings as WindowSettings);
  if (!w.open) return { message: tradeClosedMessage(w, w.reopens), key: tradeClosureKey(w, false)! };
  // Off-Season Mode: trades stay open unless the commissioner closed them.
  if (league) { const season = await seasonModeFor(tx, league, nowMs); if (season && !season.tradesOpen) return { message: tradesClosedMessage(season), key: tradeClosureKey(w, true)! }; }
  return null;
}

/**
 * What stops a deal before the tap (respec Must Fix 6): the same checks the engine refuses with, read without refusing,
 * so the builder's Send and the trade page's Accept and Counter stay off until they clear. `stage` "propose" reads a deal
 * not yet sent for the proposing team `actor` (a commissioner's offer between other teams skips what the commissioner may
 * override, as proposeTrade does); "accept" reads a stored offer for the team about to answer it (`tradeId`), where the
 * accepting team's own roster count is not a blocker: it names its drops in the Accept sheet. Reads only.
 */
export async function tradeBlockers(db: HostedDb, league: { id: string; settings: unknown; seasonYear: number; state?: string | null }, assets: TradeAsset[], o: { stage: "propose" | "accept"; actor: string | null; tradeId?: string | null; byCommissioner?: boolean; nowMs?: number }): Promise<TradeBlocker[]> {
  const nowMs = o.nowMs ?? clockNow();
  const sane = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a.from === "string" && typeof a.to === "string");
  if (!sane.length) return [];
  const involved = involvedFranchises(sane);
  const forOthers = o.stage === "propose" && !!o.byCommissioner && !(o.actor && involved.includes(o.actor));
  const out: TradeBlocker[] = [];
  const add = (b: TradeBlocker) => { if (!out.some((x) => x.message === b.message)) out.push(b); };
  const q = db;
  const lg = await leagueById(q, league.id);
  if (!lg) return [];
  const names = new Map<string, string>((await teamNamesOf(q, league.id)).map((f: { id: string; name: string }) => [String(f.id), String(f.name)]));
  const nameOf = (fid: string) => names.get(fid) ?? "A team";
  // The deadline, a closed offseason, and each team's lock and Team Permissions.
  if (!forOthers) {
    const closed = await tradeWindowProblem(q, league.id, nowMs).catch(() => null);
    if (closed) add({ kind: "deadline", message: closed });
    for (const fid of involved) {
      const lock = teamLockOf(lg.settings, fid);
      if (lock) add({ kind: "locked", message: teamLockMessage(nameOf(fid), lock), franchiseId: fid });
      if (teamMoveOff(lg.settings, fid, ["trades"])) add({ kind: "tradesOff", message: teamMoveOffMessage("trades", nameOf(fid), fid === o.actor), franchiseId: fid });
    }
  }
  // A player or pick that moved, or that another accepted trade already sends.
  const moved = await movedAssetProblem(q, league.id, sane).catch(() => null);
  if (moved) add({ kind: "moved", message: moved.message });
  if (o.stage === "accept") {
    const clash = await inAnotherTradeProblem(q, league.id, o.tradeId ?? null, sane).catch(() => null);
    if (clash) add({ kind: "inAnotherTrade", message: clash.message });
  }
  // Every cap rule the deal breaks, with what clears it.
  try {
    for (const i of (await tradeCapRead(q, league.id, sane)).issues) add({ kind: "cap", message: `${i.text}.`, fix: i.fix, franchiseId: i.franchiseId });
  } catch (e) { if (e instanceof DraftEngineError) add({ kind: "rule", message: e.message }); }
  // The rest of the engine's asset checks (FAAB, cap room sent, rookie and club limits, pick rules): the first that fails.
  if (!moved) {
    try { await validateAssets(q, league.id, sane, o.stage === "accept" ? { dropsChecked: true } : { byCommissioner: forOthers }); }
    catch (e) {
      if (e instanceof DraftEngineError && e.code !== "cap_over" && e.code !== "asset_not_owned" && e.code !== "pick_used") {
        add({ kind: e.code === "insufficient_faab" ? "faab" : e.code === "insufficient_cap" || e.code === "cap_space_limit" ? "cap" : e.code === "full" || e.code === "roster_full" ? "roster" : "rule", message: e.message });
      }
    }
  }
  if (!forOthers) {
    try { await assertTradeLegality(q, league.id, sane, nowMs); } catch (e) { if (e instanceof DraftEngineError) add({ kind: "rule", message: e.message }); }
  }
  // Roster limits: the proposer fits its own roster before Send; on an answer, every team but the one answering fits.
  if (!forOthers && (await rosterLimitOn(q, lg, nowMs).catch(() => false))) {
    for (const r of await rosterPreview(q, lg, sane, nowMs).catch(() => [])) {
      if (r.after <= r.max) continue;
      const proposer = o.stage === "propose" && r.franchiseId === o.actor;
      if (o.stage === "propose" ? !proposer : r.franchiseId === o.actor) continue;
      const over = r.after - r.max;
      add({ kind: "roster", message: overLimitMessage(nameOf(r.franchiseId), r.after, r.max, proposer ? "proposer" : "other"), fix: proposer ? `Add ${over === 1 ? "a drop" : `${over} drops`} from your roster to the offer.` : `${nameOf(r.franchiseId)} drops ${over === 1 ? "a player" : `${over} players`} first.`, franchiseId: r.franchiseId });
    }
  }
  // The league's trade count limits; the commissioner's own offer between other teams is not held to them.
  if (!forOthers) {
    const limit = await tradeLimitProblem(q, lg, sane, nowMs, { countAccepted: true, ...(o.tradeId ? { excludeTradeId: o.tradeId } : {}) }).catch(() => null);
    if (limit) add({ kind: "limit", message: limit });
  }
  return out;
}

/**
 * The trade window as the trades lists send it (the website's and the app's): the calendar's window, closed with a
 * message when Offseason Mode closes it. A best ball league never trades (its season mode closes trades).
 */
export async function tradeWindowView(db: HostedDb, league: { id: string; settings: unknown; seasonYear: number; mode?: string | null }, nowMs: number): Promise<ReturnType<typeof tradeWindowOpen> & { message?: string }> {
  const window: ReturnType<typeof tradeWindowOpen> & { message?: string } = tradeWindowOpen(savedCalendarOf(league.settings), league.seasonYear, league.mode === "postseason" ? "postseason" : "season", etDate(nowMs), league.settings as WindowSettings);
  const season = await seasonModeFor(db, league, nowMs).catch(() => null);
  if (window.open && season && !season.tradesOpen) Object.assign(window, { open: false, message: tradesClosedMessage(season) });
  return window;
}

/**
 * Illegal-roster enforcement, "block_moves": a blocked team cannot join a deal unless the
 * deal sheds players and the roster limit is the only thing blocking it.
 */
export async function assertTradeLegality(tx: HostedDb, leagueId: string, assets: TradeAsset[], nowMs: number) {
  const [league] = await tx.select({ id: hostedLeagues.id, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league) return;
  // Reserve spot rule: checked fresh for every team in the deal, so no stored issue is needed first.
  for (const fid of involvedFranchises(assets)) {
    const inCount = assets.filter((a) => a.kind === "player" && a.to === fid).length;
    const outCount = assets.filter((a) => (a.kind === "player" || a.kind === "drop") && a.from === fid).length;
    try { await assertLegalForMove(tx, league, fid, inCount - outCount, nowMs); }
    catch (e) {
      const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, fid));
      throw err("illegal_roster", `${f?.name ?? "A team"}: ${fieldAt(e, "message") ?? "roster is illegal"}`);
    }
  }
}

/** Cap legality for every team in a deal (plan 3.4): retained limits, then a hard cap refuses any team left over, and in season the floor refuses any team that would trade salary away and land under it. */
/** Cap loans move only while the season is on: Season Start to Season End on the league calendar (step 2b). */
function loanSeasonOn(lg: HostedLeague, nowMs = clockNow()): boolean {
  const cal = resolveCalendar(savedCalendarOf(lg?.settings), Number(lg?.seasonYear), lg?.mode === "postseason" ? "postseason" : "season", { contracts: true });
  return ["in_season", "trade_frozen", "playoffs"].includes(phaseOn(cal, etDate(nowMs)));
}

/**
 * The last season a retained share in this trade runs (step 2b): its seasons, or the rest of his deal, never past his
 * deal in a contract league. Keeper leagues never get here (retained salary is refused there).
 */
export function retainThroughOf(league: { settings?: unknown }, contracts: readonly { playerId: string; franchiseId: string; years: number; startSeason: number }[], season: number): (a: TradeAssetLike) => number {
  const e = resolveEnforcement(league.settings);
  return (a) => {
    const c = contracts.find((x) => x.playerId === a.playerId && x.franchiseId === a.from);
    return retainedThroughSeason(a, season, e, c ? contractYearsLeft(c, season) : null);
  };
}

/** TR11: the dead money each drop in a deal would book, player id -> season -> amount (releaseCapEffect, nothing written). */
export async function tradeDropDeadMoney(tx: HostedDb, league: HostedLeague, assets: TradeAsset[], season: number): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  for (const a of assets) if (a.kind === "drop" && a.playerId) out[a.playerId] = (await releaseCapEffect(tx, league, { playerId: a.playerId, franchiseId: a.from }, season)).schedule;
  return out;
}

export async function capCheckTrade(tx: HostedDb, leagueId: string, assets: TradeAsset[]): Promise<{ after: { franchiseId: string; room: number; used: number }[]; problems: string[] }> {
  const { after, issues } = await tradeCapRead(tx, leagueId, assets);
  if (issues.length) throw err("cap_over", issues.map((i) => i.text).join("; "));
  return { after, problems: [] };
}

/** Each team's cap room after a deal and every cap rule it breaks (tradeCapIssues), read without refusing; capCheckTrade refuses on it. */
async function tradeCapRead(tx: HostedDb, leagueId: string, assets: TradeAsset[]): Promise<{ after: { franchiseId: string; room: number; used: number }[]; issues: TradeCapIssue[] }> {
  const league = (await leagueById(tx, leagueId))!;
  const cap = hostedCapConfig(league?.settings, league?.seasonYear);
  if (!cap) return { after: [], issues: [] };
  const e = resolveEnforcement(league.settings);
  const [contracts, ledger, franchises] = await Promise.all([loadContracts(tx, leagueId), loadLedger(tx, leagueId), teamNamesOf(tx, leagueId)]);
  const season = Number(league.seasonYear);
  // Retained salary (step 2b): never longer than the seasons left on his deal.
  const leftOf = (a: TradeAsset) => { const c = retainedOn(league.settings) ? contracts.find((x) => x.playerId === a.playerId && x.franchiseId === a.from) : null; return c ? contractYearsLeft(c, season) : null; };
  for (const a of assets) { const bad = retainProblem(e, a, leftOf(a)); if (bad) throw err("bad_asset", bad); }
  const names = new Map<string, string>(franchises.map((f: { id: string; name: string }) => [f.id, f.name]));
  const after = sheetsAfterTrade(contracts, ledger, cap, season, assets, retainedOn(league.settings) ? retainThroughOf(league, contracts, season) : undefined, await tradeDropDeadMoney(tx, league, assets, season));
  const before = new Map(Array.from(after.keys()).map((id) => [id, buildCapSheet(id, contracts, ledger, cap, season)]));
  // A contract league's cap is soft until the Free-Agent Auction: before that day a trade may leave a team over a hard cap. The same rule a lineup move meets (CO10).
  const issues = tradeCapIssues(enforcementToday(league), after, (id) => names.get(id) ?? "A team", cap.config.capUnit, { before, inSeason: league.state === "in_season" });
  return { after: Array.from(after.entries()).map(([franchiseId, s]) => ({ franchiseId, room: s.room, used: s.used })), issues };
}

/**
 * A player or pick this deal moves that another accepted trade (in review, or held for its day or week) already moves
 * (respec Must Fix 2): accepting both would leave the midnight sweep to pick a winner. The sentence names the player
 * and the other trade's teams.
 */
export async function inAnotherTradeProblem(tx: HostedDb, leagueId: string, tradeId: string | null, assets: TradeAsset[]): Promise<{ message: string; otherTradeId: string } | null> {
  const others: TradeRow[] = (await tx.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), eq(hostedTrades.status, "accepted")))) as TradeRow[];
  for (const o of others) {
    if (tradeId && o.id === tradeId) continue;
    const hit = sharedDealAsset(assets, o.payload?.assets ?? []);
    if (!hit) continue;
    let label = "A pick in this trade";
    if ("playerId" in hit) label = (await playerNamesFor(tx, [hit.playerId]))[hit.playerId] ?? "A player in this trade";
    else { const [p] = await tx.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.id, hit.pickId)); if (p) label = `The ${p.season} round ${p.round} pick`; }
    const teams = await teamNames(tx, involvedFranchises(o.payload?.assets ?? []));
    return { otherTradeId: String(o.id), message: `${label} is already in an accepted trade between ${teams}. That trade goes through first, so this one cannot be accepted.` };
  }
  return null;
}

/**
 * The electorate for a league vote: the managers who run no team in the deal. A team with no manager is not counted
 *: nobody can cast its vote, and counting it kept a league that was still filling (2 of 12
 * teams claimed, Votes to Veto 6) from ever reaching the vetoes a trade needed, so no trade could be stopped.
 */
export async function eligibleVoterCount(tx: HostedDb, leagueId: string, involved: string[]): Promise<number> {
  const all: TeamRow[] = await attachCoManagers(tx, await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)), [leagueId]);
  // Multiple teams per manager: one vote per person, and nobody who runs a team in the deal votes.
  // Co-managers count as voteOnTrade counts them: someone who helps run a team in the deal casts no vote.
  const inDeal = new Set(all.filter((f) => involved.includes(f.id)).flatMap((f) => teamManagerIds(f)));
  const people = new Set<string>();
  for (const f of all) {
    if (involved.includes(f.id) || !f.userId) continue;
    if (!inDeal.has(f.userId)) people.add(f.userId);
  }
  return people.size;
}

/** Vetoes that block this deal under the league's vote (vetoesNeeded over its eligible voters), or null outside vote mode. */
export async function vetoesNeededFor(db: HostedDb, league: { id: string; settings: unknown }, assets: TradeAsset[]): Promise<number | null> {
  const policy = resolveReviewPolicy(league?.settings);
  if (policy.mode !== "vote") return null;
  return vetoesNeeded(policy, await eligibleVoterCount(db, league.id, involvedFranchises(assets)));
}

/** Multiple teams per manager: a trade between two teams one person runs is refused. */
export async function assertNoSelfTrade(tx: HostedDb, leagueId: string, assets: TradeAsset[]) {
  const ids = involvedFranchises(assets);
  if (ids.length < 2) return;
  // Co-managers count: someone who owns one team and helps run the other is on both sides.
  const rows: TeamRow[] = await attachCoManagers(tx, await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)), [leagueId]);
  if (sameOwnerAcross(rows, ids)) throw err("self_trade", "You run both teams in this deal. A manager cannot trade with their own team.");
}
