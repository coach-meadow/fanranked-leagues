/**
 * Keeper cuts: in a keeper league without
 * contracts, the players a team does not keep leave at the keeper deadline or
 * when the startup draft starts, not at the November rollover. Managers
 * declare keepers for the coming season after rollover; this is the step that turns those declarations into rosters.
 * Runs once per season; the startup draft calls it on its own.
 *
 * Keeper customization: the
 * cut is also the lock. Teams that declared nobody get the league's late
 * policy (keep none, the top players by value, or last season's keepers), teams
 * under the minimum are filled by value, every kept player's cost round is
 * frozen in the keeper ledger for the coming draft, seasons kept tick up, and
 * the salary raise comes from the percent or the inflation table plus the flat
 * dollar raise. Auction leagues priced by last price (priceBasis last_price)
 * freeze each keeper's price (last price plus raise) in the ledger here.
 * The production escalator rides on both: the finish tier and
 * market correction join the raise (keeperCost.keeperRaiseParts).
 */
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { etDate, shiftIsoDay } from "../../shared/hosted/etTime";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { carryOverStepOf } from "../../shared/hosted/setup";
import { notifyKeepersLocked, notifyKeeperReminder, notifyKeeperCutFailed, notifyKeepersUnsaved, KEEPER_REMINDER_DAYS, type KeeperCutTeam } from "./notifyEvents";
import { hostedLeagues, hostedLeagueAudit, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedCapConfig, keeperCapRoom } from "../../shared/hosted/contracts";
import { loadContracts, loadLedger } from "./contracts";
import { resolveEnforcement } from "../../shared/hosted/capEnforcement";
import { keptSalaryTotal, resolveSalaryCap, overCapMessage } from "../../shared/hosted/keeperSalaryCap";
import { draftedBeforeKeepers, resolveCalendar, type LeagueCalendar } from "../../shared/hosted/calendar";
import { fieldAt, spreadOf } from "../../shared/hosted/jsonRead";
import { resolveKeeperSettings, keeperCostFor, projectKeeperPrices, hasKeeperRaise, hasEscalator, lateKeepers, keeperSetProblem, isPitcherOnly, keeperCutKind, keepersSaved, teamsLockingEmpty, draftHeldForKeepersMessage, keeperDeadlineText, KEEPER_CUT_DRAFTED, type KeeperLockTeam, type KeeperCutKind, type LateCandidate, type KeeperSettings, type KeeperCost, type KeeperFacts } from "../../shared/hosted/keeperCost";
import { isTestLeague } from "../../shared/hosted/testDraft";
import { isMinorsSlot } from "../../shared/hosted/rosterSlots";
import { type HostedDb } from "./core/db";
import { err, messageOf } from "./core/errors";
import { recordRelease } from "./rosterHistory";
import { recordTransaction, playerNamesFor } from "./transactions";
import { postSystemMessage } from "./fun/onboarding";
import { keeperFactsFor, keeperPricesFor, keeperCostsFor, lockLedger, comingDraftRounds, positionsFor, finishesFor, ledgerSnapshot, restoreLedger, type Ledger } from "./keeperLedger";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { tableExists } from "./schemaProbe";
import { fixKeeperRecord } from "./keeperRecords";
import { valuesFor, type PlayerValue } from "./playerValues";
import { prospectFlags } from "./rollover";
import { keeperReminderValuesFor, deskTeamsFor } from "./keeperOutlook";
import { lateKeepOrder } from "../../shared/hosted/keeperOutlook";
import { notDemo, isDemoLeague } from "./demoLeagues";
import { draftById, leagueById, leagueSettingsOf, requireLockedLeague, rosterRowsOf, teamNamesOf } from "./rows";

type LeagueRow = typeof hostedLeagues.$inferSelect;
type RosterRow = typeof hostedRosters.$inferSelect;
type ContractRow = typeof hostedContracts.$inferSelect;
type DraftRow = typeof hostedDrafts.$inferSelect;
type TeamName = Pick<typeof hostedFranchises.$inferSelect, "id" | "name">;

/** The league fields the cut's state is read from; a hosted_leagues row is one. A league handed in without its season is passed on as it is. */
export interface CutStateLeague { seasonYear?: number | null; settings?: unknown; mode?: string | null; kind?: string | null; leagueType?: string | null }
/** The league fields the cut and its reads use; a hosted_leagues row is one. */
export interface CutLeague extends CutStateLeague { id: string; state?: string | null; visibility?: string | null }

export interface KeeperCutState {
  /** A cut applies this season: a keeper count, or a dynasty salary league's release deadline after a rollover. */
  applies: boolean;
  /** Which cut (keeperCost.keeperCutKind): declare who stays, or release who goes (dynasty salaries). */
  kind: KeeperCutKind | null;
  count: number;
  deadline: string;
  /** The season's Opening Day (the league calendar), for telling a deadline of a season already under way. */
  openingDay: string;
  /** The season the last cut was applied for. */
  cutSeason: number | null;
  cutAt: string | null;
  /** The backup the last cut took before it ran (Undo Keeper Cut reads it back); null when backups were off. */
  cutBackupId: string | null;
  /** Players on rosters right now and how many are flagged. */
  rostered: number;
  kept: number;
}

export function keeperCutState(league: CutStateLeague, rosters: { keeper: boolean | null }[]): KeeperCutState {
  const k = fieldAt(league.settings, "keepers");
  const count = Number(fieldAt(k, "count") ?? 0);
  const cal = resolveCalendar(fieldAt(league.settings, "calendar") as LeagueCalendar | null | undefined, league.seasonYear as number, league.mode === "postseason" ? "postseason" : "season");
  const kind = keeperCutKind(league);
  // A dynasty salary league's release deadline opens at a rollover (keepers.releaseSeason), so its first
  // season, priced by the startup draft, never takes a raise.
  const releaseOpen = kind === "releases" && Number(fieldAt(k, "releaseSeason")) === Number(league.seasonYear);
  return {
    applies: kind === "keepers" || releaseOpen, kind, count, deadline: cal.keeperDeadline, openingDay: cal.openingDay,
    cutSeason: Number.isInteger(fieldAt(k, "cutSeason")) ? Number(fieldAt(k, "cutSeason")) : null, cutAt: (fieldAt(k, "cutAt") ?? null) as string | null,
    cutBackupId: typeof fieldAt(k, "cutBackupId") === "string" ? (fieldAt(k, "cutBackupId") as string) : null,
    rostered: rosters.length, kept: rosters.filter((r) => r.keeper).length,
  };
}

/** The league drafted before its keeper deadline (keeperCost.draftedBeforeKeepers), so this season has no keepers to lock. */
export const keeperCutDrafted = (league: CutStateLeague & { state?: string | null }, nowMs = clockNow()): boolean => {
  const st = keeperCutState(league, []);
  return st.kind === "keepers" && draftedBeforeKeepers(league, { keeperDeadline: st.deadline, openingDay: st.openingDay }, etDate(nowMs));
};

/**
 * A dynasty salary league's release cut decides only for the players a team carried into the release
 * window, which opens at the rollover (keepers.releaseOpenedAt). A rookie drafted or a player added after it is this
 * season's signing: kept at the salary he signed for, never released or raised by the cut. Shared with keepersState,
 * which shows such a player as kept.
 */
export function carriedIntoRelease(settings: unknown, row: { acquiredAt?: Date | string | null }): boolean {
  const opened = Date.parse(String(fieldAt(settings, "keepers", "releaseOpenedAt") ?? ""));
  if (!Number.isFinite(opened) || !row.acquiredAt) return true;
  return new Date(row.acquiredAt).getTime() <= opened;
}

export interface KeeperCutResult {
  released: number; kept: number; keptRaised: number; already: boolean; season: number;
  /** Teams whose keepers the late policy or the minimum filled in. */
  lateFilled: string[];
  /** WP7: each team's outcome, for the keepers_locked notice. Empty when nothing ran. */
  teams: KeeperCutTeam[];
}

/**
 * The late rule "keep the top players" picks a late team's keepers the way the desk's Suggested Keepers does: next season's value against his cost (keeperOutlook.lateKeepOrder), so a team that misses the deadline is never
 * kept into salaries under water. Read before the cut's transaction, from the rosters as they stand; null for a team
 * Frank prices no one on (and for every team when the values cannot be read), which falls back to this season's value.
 */
async function lateKeepOrders(db: HostedDb, league: CutLeague): Promise<Map<string, { suggested: string[]; order: string[] }> | null> {
  const rules = resolveKeeperSettings(league.settings);
  if (keeperCutKind(league) !== "keepers" || (rules.late !== "keep_top" && !(rules.min > 0))) return null;
  if (Number(fieldAt(league.settings, "keepers", "cutSeason")) === Number(league.seasonYear)) return null;
  try {
    const rows: RosterRow[] = await rosterRowsOf(db, league.id);
    if (!rows.length) return null;
    const prospects = rules.prospectSpots > 0 ? await prospectFlags(db, league, rows.map((r) => ({ playerId: r.playerId, slot: r.slot ?? null }))) : undefined;
    const desk = await deskTeamsFor(db, league, rows, { prospects });
    if (!desk) return null;
    const out = new Map<string, { suggested: string[]; order: string[] }>();
    for (const fid of Array.from(new Set(rows.map((r) => String(r.franchiseId))))) {
      const o = lateKeepOrder(desk.rules, desk.teamOf(fid));
      if (o) out.set(fid, o);
    }
    return out;
  } catch (e: unknown) {
    console.warn(`[keeper-cuts] ${league.id}: keeper values unavailable, the late rule uses this season's values:`, messageOf(e));
    return null;
  }
}

/**
 * Before the cut releases anyone, a "Before Keeper Cut" backup, the kind the rollover takes, wherever
 * backups are on: Undo Keeper Cut reads it back, and Settings > Tools > Backups can restore the whole league to it. It
 * carries the keeper ledger as the cut found it. Null when the cut will not run (nothing to cut, already cut) or
 * backups are off. A backup that fails stops the cut before anything changes.
 */
async function backupBeforeCut(db: HostedDb, leagueId: string, actorUserId: string, nowMs: number): Promise<string | null> {
  const fresh = await leagueById(db, leagueId);
  if (!fresh) return null;
  const held: Pick<RosterRow, "keeper">[] = await db.select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));
  const st = keeperCutState(fresh, held);
  if (!st.applies || st.cutSeason === Number(fresh.seasonYear) || held.length === 0) return null;
  // Loaded here, as the rollover loads it: leagueBackup's error class extends DraftEngineError at load.
  const { backupsOn, snapshotLeague } = await import("./leagueBackup");
  if (!(await backupsOn(db))) return null;
  try {
    const b = await snapshotLeague(db, leagueId, { kind: "pre_keepers", actor: actorUserId, nowMs, extra: { keeperCut: { season: Number(fresh.seasonYear), ledger: await ledgerSnapshot(db, fresh) } } });
    return b.id;
  } catch (e: unknown) {
    throw err("backup_failed", `The backup before the keeper cut did not finish, so nothing changed. Try again. (${messageOf(e)})`);
  }
}

/**
 * Each team whose flagged keepers break the league's rules at the lock (keeperCost.keeperSetProblem: the count, prospect
 * spots, position caps, a player who cannot be kept) keeps the best of them that fit, by the desk's order where the late
 * rule read one, else this season's value; the rest lose the flag. Returns the names of the teams trimmed.
 */
async function trimDeclaredSets(tx: HostedDb, league: LeagueRow, rosters: RosterRow[], rules: KeeperSettings, costOf: (pid: string) => KeeperCost, facts: Map<string, KeeperFacts>, orders: Map<string, { suggested: string[]; order: string[] }> | null): Promise<string[]> {
  const flagged = rosters.filter((r) => r.keeper);
  if (!flagged.length) return [];
  const ids = flagged.map((r) => String(r.playerId));
  const [pros, pos] = await Promise.all([
    rules.prospectSpots > 0 ? prospectFlags(tx, league, flagged.map((r) => ({ playerId: r.playerId, slot: r.slot ?? null }))) : Promise.resolve(new Map<string, boolean>()),
    rules.caps.pitchers != null || rules.caps.hitters != null ? positionsFor(tx, ids) : Promise.resolve(new Map<string, string[]>()),
  ]);
  const cand = (r: RosterRow, values: Record<string, PlayerValue> = {}): LateCandidate => ({ playerId: String(r.playerId), slot: r.slot ?? null, minors: isMinorsSlot(r.slot), prospect: pros.get(r.playerId) === true, positions: pos.get(r.playerId) ?? [], cost: costOf(r.playerId), value: values[r.playerId] ? Number(values[r.playerId].dollars) : null, keptLastSeason: (facts.get(r.playerId)?.kept ?? 0) > 0 });
  const teams = Array.from(new Set(flagged.map((r) => String(r.franchiseId))));
  const over = teams.filter((fid) => keeperSetProblem(flagged.filter((r) => String(r.franchiseId) === fid).map((r) => cand(r)), rules));
  if (!over.length) return [];
  const values: Record<string, PlayerValue> = await valuesFor(league, flagged.filter((r) => over.includes(String(r.franchiseId))).map((r) => String(r.playerId))).catch(() => ({}));
  const teamRows: TeamName[] = await teamNamesOf(tx, league.id);
  const names = new Map<string, string>(teamRows.map((f) => [String(f.id), String(f.name)]));
  const out: string[] = [];
  for (const fid of over) {
    const team = flagged.filter((r) => String(r.franchiseId) === fid).map((r) => cand(r, values));
    const order = orders?.get(fid)?.order;
    const keep = new Set(lateKeepers("keep_top", [], team, rules, rules.count, order ? { order } : {}));
    const drop = team.filter((p) => !keep.has(p.playerId)).map((p) => p.playerId);
    if (!drop.length) continue;
    await tx.update(hostedRosters).set({ keeper: false }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, fid), inArray(hostedRosters.playerId, drop)));
    out.push(names.get(fid) ?? fid);
  }
  return out;
}

// ── The hold before an automatic lock (KE1, Dec 4 2026) ──────────────────────

/**
 * The teams a keeper lock run now would leave with no player although nobody ever saved a keeper list for them
 * (keeperCost.teamsLockingEmpty): an open team nobody declared for, or a manager who never pressed Save Keepers, under
 * a late rule that fills nothing in. Empty for a league with no keeper count, one already cut this season, and a
 * dynasty release cut (every player stays unless released). The automatic locks wait while there is one; the
 * commissioner's own Lock Keepers reads it for its confirm and locks anyway.
 */
export async function teamsLockingEmptyFor(db: HostedDb, league: CutLeague): Promise<KeeperLockTeam[]> {
  if (keeperCutKind(league) !== "keepers") return [];
  const rules = resolveKeeperSettings(league.settings);
  const season = Number(league.seasonYear);
  if (rules.count <= 0 || rules.min > 0 || rules.late === "keep_top" || Number(fieldAt(league.settings, "keepers", "cutSeason")) === season) return [];
  const [franchises, rosters]: [Pick<typeof hostedFranchises.$inferSelect, "id" | "name" | "userId">[], RosterRow[]] = await Promise.all([
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)),
    db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)),
  ]);
  if (!rosters.length) return [];
  // Only "keep last season's keepers" reads who was kept before; the other rules never open the ledger here.
  const facts = rules.late === "keep_last" ? await keeperFactsFor(db, league, rosters) : null;
  const teams: KeeperLockTeam[] = franchises.map((f) => {
    const mine = rosters.filter((r) => r.franchiseId === f.id);
    return {
      franchiseId: String(f.id), name: String(f.name ?? "A team"), hasManager: !!f.userId, players: mine.length, kept: mine.filter((r) => r.keeper).length,
      saved: keepersSaved(league.settings, String(f.id), season),
      keptLastSeason: facts ? mine.filter((r) => (facts.get(r.playerId)?.kept ?? 0) > 0).length : 0,
    };
  });
  return teamsLockingEmpty(teams, rules).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Leagues whose automatic locks wait for unsaved teams: every real league. A sample's and a demo league's clocks are
 * staged and a test draft's league is thrown away, so their drafts start as they always have.
 */
const autoLockWaits = (league: { visibility?: string | null; settings?: unknown }): boolean => league.visibility !== "sample" && !isDemoLeague(league) && !isTestLeague(league.settings);

/** Release every player not flagged as a keeper, reset the flags, and remember the season. Idempotent per season. */
export async function applyKeeperCuts(db: HostedDb, league: CutLeague, actorUserId: string, nowMs = clockNow(), opts: { reason?: string } = {}): Promise<KeeperCutResult> {
  const lateOrders = await lateKeepOrders(db, league);
  const backupId = await backupBeforeCut(db, league.id, actorUserId, nowMs);
  return db.transaction(async (tx: HostedDb): Promise<KeeperCutResult> => {
    const fresh = await requireLockedLeague(tx, league.id);
    let rosters: RosterRow[] = await rosterRowsOf(tx, league.id);
    const st = keeperCutState(fresh, rosters);
    if (!st.applies) throw err("no_keepers", "This league does not keep players");
    const season = Number(fresh.seasonYear);
    if (st.cutSeason === season) return { released: 0, kept: st.kept, keptRaised: 0, already: true, season, lateFilled: [], teams: [] };
    // The season has been drafted and has not begun: a lock now would release the draft, and no undo runs in season.
    if (keeperCutDrafted(fresh, nowMs)) throw err("already_drafted", KEEPER_CUT_DRAFTED);
    if (rosters.length === 0) return { released: 0, kept: 0, keptRaised: 0, already: false, season, lateFilled: [], teams: [] };

    const rules = resolveKeeperSettings(fresh.settings);
    const rounds = await comingDraftRounds(tx, fresh);
    const facts = await keeperFactsFor(tx, fresh, rosters);
    const costOf = (pid: string) => keeperCostFor(facts.get(pid)!, rules, { rounds });

    // Late declarations and the minimum (keeper customization): fill in by the league's policy before anyone leaves.
    const lateFilled: string[] = [];
    // A dynasty salary league's release cut: every player was marked kept at rollover and stays unless his
    // team unmarked him, so there is no late rule or minimum to fill.
    const releases = st.kind === "releases";
    const needsFill = !releases && (rules.late !== "keep_none" || rules.min > 0);
    if (needsFill) {
      const franchises: { id: string; name: string }[] = await teamNamesOf(tx, league.id);
      const ids = rosters.map((r) => String(r.playerId));
      const [values, pros, pos] = await Promise.all([
        valuesFor(fresh, ids).catch((): Record<string, PlayerValue> => ({})),
        rules.prospectSpots > 0 ? prospectFlags(tx, fresh, rosters.map((r) => ({ playerId: r.playerId, slot: r.slot ?? null }))) : Promise.resolve(new Map<string, boolean>()),
        rules.caps.pitchers != null || rules.caps.hitters != null ? positionsFor(tx, ids) : Promise.resolve(new Map<string, string[]>()),
      ]);
      const cand = (r: RosterRow): LateCandidate => ({ playerId: String(r.playerId), slot: r.slot ?? null, minors: isMinorsSlot(r.slot), prospect: pros.get(r.playerId) === true, positions: pos.get(r.playerId) ?? [], cost: costOf(r.playerId), value: values[r.playerId] ? Number(values[r.playerId].dollars) : null, keptLastSeason: (facts.get(r.playerId)?.kept ?? 0) > 0 });
      for (const f of franchises) {
        const team = rosters.filter((r) => r.franchiseId === f.id);
        const flagged = team.filter((r) => r.keeper).map(cand);
        const all = team.map(cand);
        const countOf = (ids: string[]) => all.filter((p) => ids.includes(p.playerId) && !(rules.minorsFree && p.minors)).length;
        let want = flagged.map((p) => p.playerId);
        // Nobody declared: the league's late rule fills the count; "keep the top players" takes Suggested Keepers' set
        // (lateKeepOrders). Still under the minimum after that: the best keeps fill the gap, in the desk's order.
        const late = lateOrders?.get(f.id) ?? null;
        if (countOf(want) === 0 && rules.late !== "keep_none") want = lateKeepers(rules.late, flagged, all, rules, rules.count, late ? { order: late.suggested, only: true } : {});
        if (countOf(want) < rules.min) want = lateKeepers("keep_top", all.filter((p) => want.includes(p.playerId)), all, rules, rules.min, late ? { order: late.order } : {});
        const add = want.filter((pid) => !flagged.some((p) => p.playerId === pid));
        if (!add.length) continue;
        await tx.update(hostedRosters).set({ keeper: true }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, f.id), inArray(hostedRosters.playerId, add)));
        lateFilled.push(f.name);
      }
      if (lateFilled.length) rosters = await rosterRowsOf(tx, league.id);
    }

    // The lock re-checks every declared set: a team over the count or a cap (the count lowered
    // after it declared, a flag that rode over in a trade, a player who can no longer be kept) keeps the best players
    // that fit, in the desk's order, and the rest are released with everyone else.
    const trimmed = releases ? [] : await trimDeclaredSets(tx, fresh, rosters, rules, costOf, facts, lateOrders);
    if (trimmed.length) rosters = await rosterRowsOf(tx, league.id);

    // The release cut decides only for players the team carried into the release window (carriedIntoRelease): a rookie
    // drafted or a player added since the rollover stays at the salary he signed for, never released or raised here.
    const carried = (r: RosterRow) => !releases || carriedIntoRelease(fresh.settings, r);
    const going = rosters.filter((r) => !r.keeper && carried(r));
    const staying = rosters.filter((r) => !going.includes(r));
    const priced = staying.filter(carried);
    const names = await playerNamesFor(tx, rosters.map((r) => r.playerId));
    for (const r of going) {
      // Copies of each player: only this team's copy goes; another team may keep him.
      await tx.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, r.franchiseId), eq(hostedRosters.playerId, r.playerId)));
      await tx.delete(hostedContracts).where(and(eq(hostedContracts.leagueId, league.id), eq(hostedContracts.franchiseId, r.franchiseId), eq(hostedContracts.playerId, r.playerId)));
      await recordRelease(tx, { leagueId: league.id, playerId: r.playerId, nowMs });
      await recordTransaction(tx, { leagueId: league.id, kind: "drop", franchiseId: r.franchiseId, payload: { franchiseId: r.franchiseId, drop: r.playerId, slot: r.slot ?? "bench", names: { [r.playerId]: names[r.playerId] } }, ref: { keeperCut: fresh.seasonYear }, nowMs });
    }
    // The keeper raise: a kept salary rises the moment it is kept (percent or the inflation table by seasons kept, plus the flat dollars),
    // plus the production escalator for where he finished.
    let keptRaised = 0;
    const keptIds = priced.map((r) => r.playerId);
    if (rules.priceBasis === "contract" && (hasKeeperRaise(rules) || hasEscalator(rules)) && keptIds.length) {
      const kc: ContractRow[] = await tx.select().from(hostedContracts).where(and(eq(hostedContracts.leagueId, league.id), inArray(hostedContracts.playerId, keptIds)));
      const finishes = await finishesFor(tx, fresh, rules);
      for (const c of kc) {
        // The one raise point: the same projection the Keeper Preview shows, one season ahead.
        const f = facts.get(c.playerId) ?? { via: "unknown" as const, round: null, kept: 0, keptTotal: 0, lockedRound: null };
        const next = projectKeeperPrices({ ...rules, costType: "salary", years: { maxConsecutive: null, maxTotal: null } }, { via: f.via, round: f.round, kept: f.kept, keptTotal: f.keptTotal, minors: f.minors, salary: Number(c.salary), finish: finishes.get(String(c.playerId)) }, [season])[0].price ?? Number(c.salary);
        // The row is the player's salary for this season: the kept price and the season it is for.
        if (next <= Number(c.salary) && Number(c.startSeason) === season) continue;
        await tx.update(hostedContracts).set({ salary: String(Math.max(next, Number(c.salary))), startSeason: season }).where(eq(hostedContracts.id, c.id));
        if (next > Number(c.salary)) keptRaised++;
      }
    }
    // Auction keepers priced by last price: last price plus the raise, frozen for the coming auction.
    const prices = rules.priceBasis === "last_price" && priced.length ? await keeperPricesFor(tx, fresh, priced) : null;
    if (prices) keptRaised += Array.from(prices.values()).filter((p) => p.price > p.base).length;
    // The ledger: seasons kept tick up and the cost round (and price) freezes for the coming draft.
    await lockLedger(tx, fresh, priced.map((r) => ({ playerId: String(r.playerId), facts: facts.get(r.playerId)!, cost: costOf(r.playerId), price: prices?.get(String(r.playerId)) ?? null })), keptIds.map(String), nowMs);
    await tx.update(hostedRosters).set({ keeper: false }).where(eq(hostedRosters.leagueId, league.id));
    const again = await leagueSettingsOf(tx, league.id);
    const settings = { ...spreadOf(again?.settings ?? fresh.settings) };
    const { cutBackupId: _old, ...keepersNow } = spreadOf(settings.keepers);
    settings.keepers = { ...keepersNow, cutSeason: season, cutAt: new Date(nowMs).toISOString(), ...(backupId ? { cutBackupId: backupId } : {}) };
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "keepers_cut", payload: { season: fresh.seasonYear, released: going.length, kept: staying.length, reason: opts.reason ?? "commissioner", lateFilled, ...(trimmed.length ? { trimmed } : {}), costModel: rules.cost.model, kind: st.kind, backupId } });
    const lateLine = (lateFilled.length ? ` ${lateFilled.join(", ")} had keepers filled in by the league's late rule.` : "")
      + (trimmed.length ? ` ${trimmed.join(", ")} declared more keepers than the rules allow, so only the best that fit were kept.` : "");
    await postSystemMessage(tx, league.id, releases
      ? `Salaries are set for ${fresh.seasonYear}: ${staying.length} players kept at their new salaries, ${going.length} released to free agency.`
      : `Keepers are locked for ${fresh.seasonYear}: ${staying.length} kept, ${going.length} released to free agency.${lateLine}`).catch(() => {});
    // Per team, for the notice: how many left and who stayed (names when the players table has them).
    const teams: KeeperCutTeam[] = Array.from(new Set(rosters.map((r) => String(r.franchiseId)))).map((franchiseId) => ({
      franchiseId,
      released: going.filter((r) => r.franchiseId === franchiseId).length,
      keptNames: staying.filter((r) => r.franchiseId === franchiseId).map((r) => names[r.playerId] ?? String(r.playerId)),
    }));
    return { released: going.length, kept: staying.length, keptRaised, already: false, season, lateFilled, teams };
  });
}

// ── Undo Keeper Cut ────────────────────────────────────────────

/** The tables the undo puts back from the cut's backup: rosters and keeper flags, salaries, and the release records. */
export const KEEPER_CUT_UNDO_TABLES = ["hosted_rosters", "hosted_contracts", "hosted_roster_history", "hosted_transactions", "hosted_keeper_ledger"] as const;
/** League states in which a keeper cut can still be undone: every state a cut runs in before a draft or the season. */
const UNDO_STATES = ["setup", "offseason", "predraft"];
/** League log actions that change rosters or salaries: one since the cut means the undo would wipe it, so it refuses. */
const SINCE_CUT_ACTIONS = ["salary_set", "salaries_generated", "salaries_converted", "roster_import", "keeper_cost_set"];

export interface KeeperCutUndo {
  /** The commissioner may undo the cut now. */
  allowed: boolean;
  /** Why not, in plain words; null when allowed or when no cut ran this season. */
  reason: string | null;
  /** The season the cut being undone was for; null when no cut ran this season. */
  season: number | null;
}

/**
 * Whether this season's keeper cut can be undone: a cut ran this season with its backup, no draft has started since
 * it, and no roster move or salary change has happened since (the undo puts rosters and salaries back wholesale, so it
 * would wipe them; a full restore from Settings > Tools > Backups is the way back then).
 */
export async function keeperCutUndoState(db: HostedDb, league: CutLeague): Promise<KeeperCutUndo> {
  const held: Pick<RosterRow, "keeper">[] = await db.select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const st = keeperCutState(league, held);
  const season = Number(league.seasonYear);
  if (st.cutSeason !== season) return { allowed: false, reason: null, season: null };
  const no = (reason: string): KeeperCutUndo => ({ allowed: false, reason, season });
  if (!st.cutBackupId) return no("This cut took no backup (backups were off when it ran), so it cannot be undone here. Settings > Tools > Backups can restore a nightly backup.");
  const cutAt = new Date(st.cutAt ?? 0);
  const started: { id: string }[] = await db.select({ id: hostedDrafts.id }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, league.id), gt(hostedDrafts.startedAt, cutAt))).limit(1);
  if (started.length || league.state === "drafting") return no("The draft has started, so the keeper cut stays.");
  // A league still in setup is cut too (setupLeagueCuts, F3), so its cut can be undone until its draft starts (KE2).
  if (!UNDO_STATES.includes(String(league.state))) return no("The season is under way, so the keeper cut stays.");
  if (await tableExists(db, "hosted_transactions")) {
    const moves: { id: string }[] = await db.select({ id: hostedTransactions.id }).from(hostedTransactions)
      .where(and(eq(hostedTransactions.leagueId, league.id), gt(hostedTransactions.createdAt, cutAt), sql`${hostedTransactions.ref}->>'keeperCut' is null`)).limit(1);
    if (moves.length) return no("Rosters have changed since the keeper cut, and undoing it would wipe those moves. Settings > Tools > Backups can restore the league to the Before Keeper Cut backup.");
  }
  const changed: { id: string }[] = await db.select({ id: hostedLeagueAudit.id }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), gt(hostedLeagueAudit.createdAt, cutAt), inArray(hostedLeagueAudit.action, SINCE_CUT_ACTIONS))).limit(1);
  if (changed.length) return no("Salaries or keeper costs have changed since the keeper cut, and undoing it would wipe those changes. Settings > Tools > Backups can restore the league to the Before Keeper Cut backup.");
  return { allowed: true, reason: null, season };
}

export interface KeeperCutUndone { season: number; restored: Record<string, number>; note: string }

/** What the commissioner reads after an undo, and the league chat line. */
export const keeperCutUndoneNote = (season: number) =>
  `The keeper cut for ${season} is undone: rosters, keeper flags, salaries and keeper costs are back as they were before it. Keepers can be changed again. The cut runs again on its own the night after the keeper deadline, so move the deadline in Key Dates for more time, or lock keepers by hand.`;

/**
 * Undo Keeper Cut (commissioner, Nov 16 2026): put rosters, keeper flags, salaries, the release records and the keeper
 * ledger back as the cut's "Before Keeper Cut" backup holds them, and forget the cut, so declarations reopen and the cut
 * can run again. Allowed until the draft starts (keeperCutUndoState). Logged as keepers_cut_undone, with a chat line.
 */
export async function undoKeeperCut(db: HostedDb, league: { id: string }, actorUserId: string, nowMs = clockNow()): Promise<KeeperCutUndone> {
  const { backupFor, restoreTablesFrom, backupHasTable } = await import("./leagueBackup");
  const result = await db.transaction(async (tx: HostedDb): Promise<KeeperCutUndone> => {
    const fresh = await requireLockedLeague(tx, league.id);
    const can = await keeperCutUndoState(tx, fresh);
    if (can.season == null) throw err("nothing_to_undo", "No keeper cut has run this season.");
    if (!can.allowed) throw err("undo_not_allowed", can.reason ?? "The keeper cut cannot be undone now.");
    const backupId = String(fieldAt(fresh.settings, "keepers", "cutBackupId"));
    const b = await backupFor(tx, league.id, backupId);
    const saved: unknown = b?.extra?.keeperCut;
    if (!b || !saved || Number(fieldAt(saved, "season")) !== can.season) throw err("no_backup", "The backup this cut took is gone, so it cannot be undone here. Settings > Tools > Backups can restore a nightly backup.");
    const restored = await restoreTablesFrom(tx, league.id, backupId, KEEPER_CUT_UNDO_TABLES);
    // The keeper ledger as the cut found it: seasons kept and frozen rounds or prices go back (keeperLedger's own write).
    // With the ledger table (0134), its rows came back with the tables above when the backup held them; a backup taken
    // before 0134 holds only the saved entries, which restoreLedger writes back.
    const rowsRestored = await backupHasTable(tx, backupId, "hosted_keeper_ledger");
    await restoreLedger(tx, fresh, (fieldAt(saved, "ledger") ?? {}) as Ledger, { rowsRestored }, nowMs);
    // Forget the cut: the season's cut marks go back to what the backup held (a past season's, or none).
    const again = await leagueSettingsOf(tx, league.id);
    const settings = { ...spreadOf(again?.settings) };
    const before = spreadOf(fieldAt(b.settings, "keepers"));
    const { cutSeason: _s, cutAt: _a, cutBackupId: _b, ...rest } = spreadOf(settings.keepers);
    settings.keepers = { ...rest, ...(before.cutSeason != null ? { cutSeason: before.cutSeason } : {}), ...(before.cutAt != null ? { cutAt: before.cutAt } : {}) };
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "keepers_cut_undone", payload: { season: can.season, backupId, restored } });
    return { season: can.season, restored, note: keeperCutUndoneNote(can.season) };
  });
  await postSystemMessage(db, league.id, `The commissioner undid the keeper cut for ${result.season}. Rosters, keeper flags and salaries are back as they were before it, and keepers can be changed again.`).catch(() => {});
  return result;
}

/**
 * The keeper deadline belongs to a season already under way or over: it falls before that
 * season's Opening Day, and Opening Day has come. A league that turns keepers on after its season, before the rollover,
 * still reads the finished season's deadline; its managers are declaring for next season, so the nightly cut waits for
 * the rollover to move the deadline on. The startup draft and the commissioner's Lock Keepers still cut.
 */
export const pastSeasonDeadline = (st: Pick<KeeperCutState, "deadline" | "openingDay">, today: string): boolean =>
  !!st.deadline && !!st.openingDay && st.deadline < st.openingDay && today >= st.openingDay;

/** League states in which a keeper deadline can pass with declarations still open. */
const CUT_STATES = ["predraft", "offseason"];

/**
 * A keeper league still in setup that came over from a host with its rosters (F3, Dec 3 2026: setup.ts
 * carryOverStepOf "keepers_then_draft") declares keepers before its draft is scheduled, so its deadline reminder and
 * cut run too, once it keeps a set number of players. Any other league in setup is left alone: an empty new league has
 * nothing to cut, and a hand-entered one has no keepers to declare yet.
 */
export function setupLeagueCuts(league: { state: string; leagueType?: string | null; settings?: unknown }, st: Pick<KeeperCutState, "rostered" | "count">): boolean {
  return league.state === "setup" && st.count > 0 && carryOverStepOf(league, st.rostered > 0) === "keepers_then_draft";
}

/**
 * NOTIF-14, with Phase 4 of Keeper and Dynasty Values (surface 12): the deadline reminder is due from KEEPER_REMINDER_DAYS
 * before the deadline through the day itself, in a league whose cut applies this season: a keeper count, or a dynasty
 * league's release window (open from the rollover). `today` is the Eastern ISO day. Once a season per team is
 * notifyKeeperReminder's guard.
 */
export function keeperReminderDue(st: Pick<KeeperCutState, "applies" | "deadline">, today: string): boolean {
  return st.applies && !!st.deadline && today <= st.deadline && today >= shiftIsoDay(st.deadline, -KEEPER_REMINDER_DAYS);
}

/**
 * The keeper deadline path (WP7 7.4): nightly, every dynasty or keeper league in predraft or the offseason whose
 * keeper deadline (league calendar, Eastern) has passed and whose cut has not run this season gets the cut, and
 * every seated manager hears what his team kept and released. The commissioner's button and the startup draft
 * stay as the other two ways in; the once-per-season guard in applyKeeperCuts keeps them from colliding.
 */
/**
 * Whether starting this draft now would run the keeper cut, with the rows the cut reads: a scheduled startup draft of a
 * full-season league whose cut applies, that holds players, and has not been cut this season. The one test of it, for
 * the cut itself (cutKeepersForDraftStart) and for the ask before a start (draftStartGuard.ts).
 */
export async function draftStartCutDue(db: HostedDb, draftId: string): Promise<{ draft: DraftRow; league: LeagueRow; state: KeeperCutState } | null> {
  const draft = await draftById(db, draftId);
  if (!draft || draft.type !== "startup" || draft.status !== "scheduled") return null;
  const league = await leagueById(db, draft.leagueId);
  if (!league || !isSeasonKind(league.kind)) return null;
  const held: Pick<RosterRow, "keeper">[] = await db.select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const state = keeperCutState(league, held);
  if (!state.applies || !held.length || state.cutSeason === Number(league.seasonYear)) return null;
  return { draft, league, state };
}

/**
 * KE1: the start is the one lock nothing can undo, so it waits while a team that holds players has no
 * saved keepers. The refusal names the teams; a scheduled start reports it as any failed start (draft_start_failed).
 * Called by the cut itself (cutKeepersForDraftStart) and first by the keeper confirm before a start
 * (draftStartGuard.holdForKeeperCut), so a start held here is never asked to confirm a cut.
 */
export async function holdDraftStartForUnsavedKeepers(db: HostedDb, league: CutLeague): Promise<void> {
  if (!autoLockWaits(league)) return;
  const empty = await teamsLockingEmptyFor(db, league);
  if (empty.length) throw err("keepers_not_saved", draftHeldForKeepersMessage(empty));
}

/**
 * The startup draft's keeper cut (WP4 4.7): runs when the draft starts, not when it is scheduled, so a cancelled
 * draft never releases anyone. Nothing for fun kinds, non-startup drafts, leagues without a keeper cut, or a season
 * already cut (applyKeeperCuts keeps the once-per-season guard). Posts the chat line about the board: how many kept
 * and released, and for a snake draft with a cost model, how the keepers fill their rounds.
 */
export async function cutKeepersForDraftStart(db: HostedDb, draftId: string, actorUserId: string, nowMs = clockNow(), opts: { auction?: boolean } = {}): Promise<{ released: number; kept: number } | null> {
  const due = await draftStartCutDue(db, draftId);
  if (!due) return null;
  const { draft, league } = due;
  await holdDraftStartForUnsavedKeepers(db, league);
  const r = await applyKeeperCuts(db, league, actorUserId, nowMs, { reason: "startup draft started" });
  if (r.already) return null;
  // Keeper customization: say how the kept players sit on the board, and warn when a cost round is past the draft's last round.
  let slotLine = "";
  if (!opts.auction && resolveKeeperSettings(league.settings).cost.model !== "none") {
    try {
      const lg = (await leagueById(db, league.id))!;
      const held: RosterRow[] = await rosterRowsOf(db, league.id);
      const costs = await keeperCostsFor(db, lg, held, { rounds: draft.rounds });
      const frozen = Array.from(costs.values()).map((c) => c.facts.lockedRound).filter((x): x is number => x != null);
      const past = frozen.filter((x) => x > draft.rounds).length;
      slotLine = ` ${frozen.length} keeper${frozen.length === 1 ? "" : "s"} fill their rounds.${past ? ` ${past} cost a round past round ${draft.rounds}; they move to the last free round.` : ""}`;
    } catch { /* the message is a courtesy */ }
  }
  await postSystemMessage(db, league.id, `Rostered players are off the draft board: ${r.kept} kept, ${r.released} released.${slotLine}`).catch(() => {});
  return { released: r.released, kept: r.kept };
}

/** Days before the keeper deadline the commissioners hear which teams have no saved keepers (KE1, NO2). */
export const UNSAVED_WARNING_DAYS: readonly number[] = [7, 3, 1];
export const unsavedWarningDue = (deadline: string, today: string): boolean => !!deadline && UNSAVED_WARNING_DAYS.some((n) => today === shiftIsoDay(deadline, -n));

/**
 * Which extra reminder a keeper league's short teams are due beside the main one (NO2, Dec 4 2026): "early" a week
 * out, "last" on the day before the deadline and the day itself. The main reminder (keeperReminderDue) still goes to
 * every team once, three days out. Null on any other day, and where no cut applies.
 */
export function keeperNudgeStage(st: Pick<KeeperCutState, "applies" | "deadline">, today: string): "early" | "last" | null {
  if (!st.applies || !st.deadline || today > st.deadline) return null;
  if (today >= shiftIsoDay(st.deadline, -1)) return "last";
  if (today >= shiftIsoDay(st.deadline, -KEEPER_REMINDER_DAYS)) return null;
  return today >= shiftIsoDay(st.deadline, -7) ? "early" : null;
}

export async function runKeeperDeadlineCuts(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; cut: number; released: number; notified: number; failed: number; held: number }> {
  const leagues: LeagueRow[] = await db.select().from(hostedLeagues).where(and(inArray(hostedLeagues.state, [...CUT_STATES, "setup"]), ne(hostedLeagues.visibility, "sample"), notDemo()));
  const today = etDate(nowMs);
  let seen = 0, cut = 0, released = 0, notified = 0, failed = 0, held = 0;
  for (const league of leagues) {
    if (!isSeasonKind(league.kind)) continue;
    // Setup leagues are read only for their keeper leagues (the rosters read waits for that), see setupLeagueCuts.
    if (league.state === "setup" && league.leagueType !== "keeper") continue;
    const rosters: Pick<RosterRow, "keeper">[] = await db.select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
    const st = keeperCutState(league, rosters);
    if (!st.applies || st.rostered === 0 || st.cutSeason === Number(league.seasonYear)) continue;
    if (league.state === "setup" && !setupLeagueCuts(league, st)) continue;
    seen++;
    // keepersState reads the deadline as open through 23:59 Eastern on the day itself; "passed" is the day after.
    if (today <= st.deadline) {
      // NOTIF-14: from three days out, each manager hears how many keepers are declared, or (a dynasty release) that every
      // player stays unless released, with his best keeps and the player under water (once a season per team).
      const releases = st.kind === "releases";
      const reminder = {
        season: Number(league.seasonYear), deadline: st.deadline, deadlineText: keeperDeadlineText(st.deadline), count: st.count, mode: releases ? "releases" as const : "keepers" as const,
        // The release cut decides only for the players carried into the window; a signing since then is not on the line.
        values: () => keeperReminderValuesFor(db, league, releases ? { decides: (r: { acquiredAt?: Date | string | null }) => carriedIntoRelease(league.settings, r) } : {}),
      };
      if (keeperReminderDue(st, today)) await notifyKeeperReminder(db, league.id, reminder, nowMs);
      // NO2: a team still short of its keepers hears again a week out and on the last two days.
      const nudge = releases ? null : keeperNudgeStage(st, today);
      if (nudge) await notifyKeeperReminder(db, league.id, { ...reminder, stage: nudge }, nowMs);
      // KE1: the commissioners hear which teams the lock would empty (no manager, or nothing saved) while there is time.
      if (!releases && autoLockWaits(league) && unsavedWarningDue(st.deadline, today)) {
        const empty = await teamsLockingEmptyFor(db, league);
        if (empty.length) await notifyKeepersUnsaved(db, league.id, { season: Number(league.seasonYear), phase: "before", deadlineText: keeperDeadlineText(st.deadline), teams: empty }, nowMs);
      }
      continue;
    }
    if (pastSeasonDeadline(st, today)) continue;
    try {
      // KE1: the nightly lock waits while it would empty a team nobody saved keepers for, and the
      // commissioners hear who, once a day, until each has a saved list or they lock keepers by hand. A read that
      // fails here is a failed cut (nothing is released on a guess).
      const empty = autoLockWaits(league) ? await teamsLockingEmptyFor(db, league) : [];
      if (empty.length) {
        await notifyKeepersUnsaved(db, league.id, { season: Number(league.seasonYear), phase: "held", deadlineText: keeperDeadlineText(st.deadline), teams: empty }, nowMs);
        held++;
        continue;
      }
      const r = await applyKeeperCuts(db, league, "system", nowMs, { reason: "keeper deadline" });
      if (r.already) continue;
      cut++; released += r.released;
      notified += (await notifyKeepersLocked(db, league.id, { season: r.season, teams: r.teams }, nowMs)) ?? 0;
    } catch (e: unknown) {
      // The commissioners hear it once a day, as a failed rollover tells them; the league stays due, so tomorrow retries.
      const message = String(messageOf(e));
      console.warn(`[keeper-cuts] ${league.id}:`, message);
      await notifyKeeperCutFailed(db, league.id, { season: Number(league.seasonYear), message }, nowMs);
      failed++;
    }
  }
  return { leagues: seen, cut, released, notified, failed, held };
}

/** Why a team's flagged keepers break the league's rules today (caps, cost, years), for the board and the declare step. */
export async function keeperSetProblemFor(db: HostedDb, league: CutLeague, franchiseId: string, playerIds: string[]): Promise<string | null> {
  const rules = resolveKeeperSettings(league.settings);
  const rows: RosterRow[] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const picked = rows.filter((r) => playerIds.includes(String(r.playerId)));
  const facts = await keeperFactsFor(db, league, picked);
  const rounds = await comingDraftRounds(db, league);
  const pros = rules.prospectSpots > 0 ? await prospectFlags(db, league, picked.map((r) => ({ playerId: r.playerId, slot: r.slot ?? null }))) : new Map<string, boolean>();
  const pos = rules.caps.pitchers != null || rules.caps.hitters != null ? await positionsFor(db, picked.map((r) => String(r.playerId))) : new Map<string, string[]>();
  const problem = keeperSetProblem(picked.map((r) => ({ playerId: String(r.playerId), slot: r.slot ?? null, minors: isMinorsSlot(r.slot), prospect: pros.get(r.playerId) === true, positions: pos.get(r.playerId) ?? [], cost: keeperCostFor(facts.get(r.playerId)!, rules, { rounds }) })), rules);
  if (problem) return problem;
  // The keeper engine's team cap: with Over the Cap "Blocked", a team's kept salaries must fit under its cap.
  const cap = rules.costType === "salary" && fieldAt(league.settings, "keepers", "salaryCap", "enabled") === true ? hostedCapConfig(league.settings, league.seasonYear) : null;
  if (cap && picked.length && resolveEnforcement(league.settings).mode === "hard") {
    const prices = await keeperPricesFor(db, league, picked);
    const total = keptSalaryTotal(picked.map((r) => ({ price: prices.get(String(r.playerId))?.price ?? 0, minors: isMinorsSlot(r.slot) })), resolveSalaryCap(league.settings));
    const [contracts, ledger] = await Promise.all([loadContracts(db, league.id), loadLedger(db, league.id)]);
    const room = keeperCapRoom(franchiseId, contracts, ledger, cap, Number(league.seasonYear));
    if (total > room) return overCapMessage(total - room);
  }
  return null;
}

/** Commissioner: set a rostered player's keeper cost basis by hand (round at the last draft, seasons kept). Fix Keeper Records owns it (keeperRecords.ts). */
export function setKeeperLedgerOverride(db: HostedDb, league: CutLeague, playerId: string, patch: { round: number | null; kept: number; keptTotal?: number | null }, actorUserId: string, nowMs = clockNow()) {
  return fixKeeperRecord(db, league, { playerId, ...patch }, actorUserId, nowMs);
}

export { isPitcherOnly };
