/**
 * Rosters and lineups (FR-ROS): a team's roster and lineup, free agents, reserve spots, drops, the can't-drop list,
 * team locks, and turning a finished draft into rosters.
 */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { settingsActiveSpots, isReserveSlot, isIlSlot, isMinorsSlot, scoringStartersChanged } from "@shared/hosted/rosterSlots";
import { reserveCapacity, reserveFamily, reserveRoomProblem } from "@shared/hosted/reserveSpots";
import { lineupPeriodOpen } from "@shared/hosted/lineupVisibility";
import { shiftIsoDay } from "@shared/hosted/etTime";
import { hostedRosters, hostedContracts, players, hostedLineups, hostedLeagueAudit } from "@shared/schema";
import { poolMovesOf, positionOverrideOf, withOverridePositions } from "@shared/hosted/commishOverrides";
import { resolveRules as resolveLeagueRules, rosterLimitFor as rosterLimitForPhase, mustCut as mustCutBy } from "@shared/hosted/rules";
import { resolveCalendar as resolveLeagueCalendar, phaseOn as leaguePhaseOn } from "@shared/hosted/calendar";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { protectedPlayerIds } from "@shared/hosted/leagueGuards";
import { resolvePool, playerInLeaguePool, resolveCopies, unavailableIds } from "@shared/hosted/playerPool";
import { clockNow } from "../lib/clock";
import { starterSeatsOn, refreshTeamDay, dropFromPlans } from "../hosted/dayLineups";
import { lockedPlayerIds, managerRosterMove } from "../hosted/fun/freeAgency";
import { dynastyRosterMove } from "../hosted/fun/rosterMove";
import { parkLockRefusal } from "../hosted/weeklyRoster";
import { contestActor, outsideContest } from "../hosted/outsideContest";
import { activationRoomProblem } from "../hosted/fun/dynastyMoves";
import { rosterMoveCapProblem } from "../hosted/capMoves";
import { settingsViewerOf } from "../hosted/leagueApi";
import { minorsLockProblem } from "../hosted/minorsLock";
import { hidesTeamLineup, seatMask } from "../hosted/lineupVisibility";
import { etDate, etDate as etDateOf } from "../hosted/scoring/statSync";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { getPlayersWithRankings } from "../storage/players.storage";
import { lineupLockMs } from "../hosted/seasonEngine";
import { populateRostersFromDraft, capSummary } from "../hosted/rosterEngine";
import { valuesFor } from "../hosted/playerValues";
import { clearSlotOverrides, setSlotOverride } from "../hosted/slotOverrides";
import { rosterStatusFor } from "../hosted/rosterStatus";
import { searchFreeAgents } from "../hosted/freeAgentSearch";
import { customSlotsFor, isDynasty } from "../hosted/fun/dynastyShell";
import { assertDropAllowed } from "../hosted/dropRules";
import { keeperPicksHidden } from "../hosted/dynastyBoard";
import { faabRemaining } from "../hosted/transactionEngine";
import { cantDropView, saveCantDrop, setTeamLock, setTeamPermissions } from "../hosted/leagueGuards";
import { suggestWaivers } from "../hosted/waiverSuggest";
import { teamSlotsOf } from "../hosted/rows";
import { draftHeldRows, milbHeldIds } from "../hosted/draftHolds";
import { leagueAction, commissionerAction } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/roster", isAuthenticated, leagueAction("member", async (m, req) => {
  const franchiseId = String(req.query.franchiseId ?? m.mine?.id ?? "");
  const roster = await db
    .select({
      id: hostedRosters.id,
      playerId: hostedRosters.playerId,
      slot: hostedRosters.slot,
      keeper: hostedRosters.keeper,
      acquiredVia: hostedRosters.acquiredVia,
      name: players.name,
      team: players.team,
      positions: players.positions,
    })
    .from(hostedRosters)
    .leftJoin(players, eq(players.id, hostedRosters.playerId))
    .where(and(eq(hostedRosters.leagueId, m.league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const contracts = await db
    .select()
    .from(hostedContracts)
    .where(and(eq(hostedContracts.leagueId, m.league.id), eq(hostedContracts.franchiseId, franchiseId)));
  const cap = hostedCapConfig(m.league.settings)
    ? await capSummary(db as any, m.league.id, franchiseId, m.league.seasonYear)
    : null;
  const faab = await faabRemaining(db as any, m.league.id, franchiseId);
  // FanRanked context (B5): staff-board rank + FRV on every roster row.
  const ranked = (await getPlayersWithRankings("dynasty")) as any[];
  const rankById = new Map(ranked.map((p, i) => [p.id, { rank: i + 1, frv: p.dynastyFrv ?? p.frvRating ?? null }]));
  // Hidden keeper picks stay private until the deadline: another team's roster reads without its keeper flags.
  const hideKeepers = franchiseId !== m.mine?.id && keeperPicksHidden(m.league, clockNow(), !!m.isCommissioner);
  // WAIV-13: protected players and players whose game has started carry flags, so a claim or edit sheet's drop list leaves them out.
  const protectedIds = protectedPlayerIds(m.league.settings, etDateOf(clockNow()));
  const gameLocked = await lockedPlayerIds(db as any, roster.map((r) => r.playerId), clockNow(), resolveLeagueRules((m.league.settings as any)?.rules)).catch(() => new Set<string>());
  // Hide Rosters Until the Deadline: the roster stays public; another team's seats wait for their lock.
  const seatOf = await seatMask(db as any, m.league, settingsViewerOf(m), roster.map((r) => ({ franchiseId, playerId: r.playerId })));
  const withRanks = withOverridePositions(roster, m.league.settings, (r) => r.playerId).map((r) => ({ ...r, slot: seatOf(franchiseId, r.playerId, r.slot), ...(hideKeepers ? { keeper: false } : {}), ...(rankById.get(r.playerId) ?? { rank: null, frv: null }), cantDrop: protectedIds.has(r.playerId), locked: gameLocked.has(r.playerId) }));
  // IL and minors rules (plan 2.1): status per player, forced activation once the grace runs out.
  let status: Record<string, any> = {};
  try {
    // Hardening plan 1.3: a read reports; the IL sweep (every 30 minutes) stamps cleared dates and activates.
    const st = await rosterStatusFor(db as any, m.league, roster.map((r) => ({ playerId: r.playerId, slot: r.slot })), { write: false });
    for (const r of withRanks) {
      const s = st.get(r.playerId); if (!s) continue;
      status[r.playerId] = { onIl: s.onIl, ilDesc: s.ilDesc, ilOk: s.ilOk, il60Ok: s.il60Ok, minorsOk: s.minorsOk, inMinors: s.inMinors, graceLeft: s.graceLeft, activationDue: s.activationDue, careerAb: s.careerAb, careerIp: s.careerIp };
    }
  } catch (err) { console.warn("[hosted] roster status:", err); }
  const activeMax = settingsActiveSpots(m.league.settings);
  const rulesNow = resolveLeagueRules((m.league.settings as any)?.rules);
  const cal = resolveLeagueCalendar((m.league.settings as any)?.calendar, m.league.seasonYear, "season");
  const phase = leaguePhaseOn(cal, etDateOf(clockNow()));
  const pastCut = !!cal.cutDown && etDateOf(clockNow()) >= cal.cutDown && phase !== "offseason";
  const max = activeMax > 0 ? rosterLimitForPhase(activeMax, phase, rulesNow, pastCut) : null;
  const activeCount = withRanks.filter((r) => !isIlSlot(r.slot) && r.slot !== "minors").length;
  const limits = max != null ? { active: activeCount, max, phase, mustCut: mustCutBy(activeCount, max, pastCut, rulesNow, phase) } : null;
  // Player Values (plan 3.1): dollars beside every salary.
  const values = await valuesFor(m.league, withRanks.map((r) => r.playerId)).catch(() => ({}));
  return { roster: withRanks, contracts, cap, faabRemaining: faab, status, limits, values };
}));


/** Season free agents: ranked players not on any roster in this league. */
// The blind daily Free-Agent Auction's nomination picker (?auction=blind) leaves out prospect-eligible players (rule 8).
router.get("/api/hosted/leagues/:id/free-agents", isAuthenticated, leagueAction("member", (m, req) =>
  searchFreeAgents(db as any, m.league, { q: String(req.query.q ?? ""), franchiseId: m.mine?.id ?? null, auction: req.query.auction === "blind" ? "blind" : null }),
));

/** FanRanked-native waiver targets: staff board vs YOUR open slots (B5). */
router.get("/api/hosted/leagues/:id/waiver-suggestions", isAuthenticated, leagueAction("team", async (m) => {
  const slots: Record<string, number> = (m.league.settings as any)?.roster?.slots ?? {};
  const rostered = await db
    .select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId, positions: players.positions })
    .from(hostedRosters)
    .leftJoin(players, eq(players.id, hostedRosters.playerId))
    .where(eq(hostedRosters.leagueId, m.league.id));
  // PD1 and PD2: a player picked in a draft still running, or held by the split league's MiLB draft, is no target.
  const taken = new Set(unavailableIds([...rostered, ...(await draftHeldRows(db, m.league.id))], m.mine?.id ?? null, resolveCopies(m.league.settings)));
  for (const id of await milbHeldIds(db, m.league.id)) taken.add(id);
  const myRoster = rostered
    .filter((r) => r.franchiseId === m.mine!.id)
    .map((r) => ({ playerId: r.playerId, positions: positionOverrideOf(m.league.settings, r.playerId) ?? (r.positions as string[]) ?? [] }));
  const all = (await getPlayersWithRankings("dynasty")) as any[];
  const byId = new Map(all.map((p) => [p.id, p]));
  const lp = resolvePool(m.league.settings);
  const moves = poolMovesOf(m.league.settings);
  const pool = [];
  for (let i = 0; i < all.length; i++) {
    const p = all[i];
    if (taken.has(p.id)) continue;
    if (!playerInLeaguePool(p, lp, moves)) continue;
    pool.push({ id: p.id, name: p.name, positions: positionOverrideOf(m.league.settings, p.id) ?? p.positions ?? [], rank: i + 1 });
    if (pool.length >= 300) break;
  }
  const suggestions = suggestWaivers(pool, myRoster, slots, 8).map((s) => ({
    ...s,
    team: (byId.get(s.id) as any)?.team ?? null,
    frv: (byId.get(s.id) as any)?.dynastyFrv ?? (byId.get(s.id) as any)?.frvRating ?? null,
  }));
  return { suggestions, hasSlotConfig: Object.keys(slots).length > 0 };
}));

router.get("/api/hosted/leagues/:id/lineup", isAuthenticated, leagueAction("member", async (m, req) => {
  const periodKey = String(req.query.periodKey ?? "").slice(0, 20);
  const franchiseId = String(req.query.franchiseId ?? m.mine?.id ?? "");
  if (!periodKey) throw new DraftEngineError("bad_request", "periodKey required");
  const [lineup] = await db
    .select()
    .from(hostedLineups)
    .where(and(eq(hostedLineups.leagueId, m.league.id), eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, periodKey)));
  const lockAtMs = await lineupLockMs(db as any, m.league.id, periodKey);
  const locked = lockAtMs != null && clockNow() >= lockAtMs;
  // Hide Rosters Until the Deadline: any stored row, a day's snapshot or a plan as much as a week's lineup.
  const hidden = hidesTeamLineup(m.league, settingsViewerOf(m), franchiseId) && lineupPeriodOpen(periodKey, etDateOf(clockNow()), locked);
  return {
    lineup: hidden ? null : lineup ?? null,
    lockAtMs,
    locked,
    ...(hidden ? { lineupHidden: true } : {}),
  };
}));

/** Park a player on the IL (or the 60-day IL, Oct 6 2026) or in the minors, or activate him (plan 2.1).
 *  Owner or commissioner; the league's IL and minors rules decide eligibility. */
router.put("/api/hosted/leagues/:id/roster/park", isAuthenticated, leagueAction("member", async (m, req) => {
  const playerId = String(req.body?.playerId ?? "");
  const target = String(req.body?.slot ?? "bench");
  if (!["bench", "il", "il60", "minors"].includes(target)) throw new DraftEngineError("bad_request", "slot must be bench, il, il60 or minors");
  // Copies of each player: the caller's own copy first (a commissioner may name the team).
  const held = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, m.league.id), eq(hostedRosters.playerId, playerId)));
  const wantTeam = m.isCommissioner && req.body?.franchiseId ? String(req.body.franchiseId) : m.mine?.id;
  const row = held.find((r) => r.franchiseId === wantTeam) ?? held[0];
  if (!row) throw new DraftEngineError("not_found", "player is not on a roster in this league");
  if (row.franchiseId !== m.mine?.id && !m.isCommissioner) throw new DraftEngineError("not_allowed", "not your roster");
  const rules = resolveLeagueRules((m.league.settings as any)?.rules);
  // Hardening plan 0.8: a player whose game has started stays put; a return from IR or the minors needs an open active spot.
  if (row.slot !== target) {
    // Weekly leagues: a locked week holds the injured list and the minors too. The lock's owner answers (weeklyRoster.parkLockRefusal).
    const lockedWhy = await parkLockRefusal(db as any, m.league, playerId, clockNow());
    if (lockedWhy) throw new DraftEngineError("locked", lockedWhy);
    // Lock Players in Minors Slots: he stays until he graduates. The commissioner acting for another team is exempt.
    if (isMinorsSlot(row.slot) && !isMinorsSlot(target) && !(m.isCommissioner && row.franchiseId !== m.mine?.id)) {
      const heldDown = await minorsLockProblem(db as any, m.league, row.franchiseId, [playerId]);
      if (heldDown) throw new DraftEngineError("minors_locked", heldDown);
    }
    if (target === "bench" && isReserveSlot(row.slot)) {
      const full = await activationRoomProblem(db as any, m.league, row.franchiseId, clockNow(), playerId);
      if (full) throw new DraftEngineError("full", full);
    }
    // A hard cap refuses a move that puts more of his salary on the cap and leaves the team
    // over it (back from the IL or up from the Minors he counts in full). The commissioner acting for another team is exempt.
    if (!(m.isCommissioner && row.franchiseId !== m.mine?.id)) {
      const overCap = await rosterMoveCapProblem(db as any, m.league, row.franchiseId, { [playerId]: target });
      if (overCap) throw new DraftEngineError("cap_over", overCap);
    }
  }
  if (target !== "bench" && !reserveFamily(target).includes(String(row.slot))) {
    // Reserve spot rule: he must qualify now, read from where he sits (a player parked on the IL
    // keeps his grace there; one on the bench does not borrow it), and the team needs an open spot. 0 spots = none.
    const st = await rosterStatusFor(db as any, m.league, [{ playerId, slot: row.slot }], { write: false });
    const s = st.get(playerId);
    if (target === "il60" && !s?.il60Ok) throw new DraftEngineError("invalid", "Only players on the 60-day injured list can go to a 60-day IL spot");
    if (target === "il" && !s?.ilOk) throw new DraftEngineError("invalid", rules.roster.il.qualifies === "any" ? "Only players on the injured list can go to the IL" : "That IL stint does not qualify for this league's IL spot");
    if (target === "minors" && !s?.minorsOk) throw new DraftEngineError("invalid", "Only minors-eligible players can sit in a minor-league spot");
    const team = await teamSlotsOf(db, m.league.id, row.franchiseId);
    const full = reserveRoomProblem(target, reserveCapacity(m.league.settings, target), team, playerId);
    if (full) throw new DraftEngineError("invalid", full);
  }
  // Grand Prize (spec 2.3): a park counts when it changes a starting slot, so read today's starters before the write.
  const actor = row.slot !== target && outsideContest().records(m.league) ? contestActor(req) : null;
  const today = etDate(clockNow());
  const startersBefore = actor ? await starterSeatsOn(db as any, m.league, row.franchiseId, today, today).catch(() => null) : null;
  await db.update(hostedRosters).set({ slot: target }).where(eq(hostedRosters.id, row.id));
  // today's snapshot takes the park now, before his game can lock him in the old seat. Plans saved
  // earlier for the days ahead leave him where the park put him.
  if (row.slot !== target) {
    await dropFromPlans(db as any, row.franchiseId, [playerId], shiftIsoDay(today, 1));
    if (!reserveFamily(target).includes(String(row.slot))) await clearSlotOverrides(db as any, m.league, [playerId]);
    await refreshTeamDay(db as any, m.league, row.franchiseId);
  }
  await db.insert(hostedLeagueAudit).values({ leagueId: m.league.id, actorUserId: req.user.id, action: "roster_park", payload: { franchiseId: row.franchiseId, playerId, from: row.slot, to: target } });
  if (startersBefore) {
    outsideContest().noteMoveIf(async () => scoringStartersChanged(startersBefore.slotOf, (await starterSeatsOn(db as any, m.league, row.franchiseId, today, today)).slotOf, customSlotsFor(m.league as any)),
      { leagueId: m.league.id, franchiseId: row.franchiseId, actorUserId: actor, kind: "lineup", atMs: clockNow() });
  }
  return { ok: true, slot: target };
}));

/** Commissioner Override: a Minors or IL spot for a player the rules refuse. Taking it off is PUT /roster/park to the bench. */
router.put("/api/hosted/leagues/:id/roster/override", isAuthenticated, leagueAction("commissioner", (m, req) => setSlotOverride(db as any, m.league as any, req.user.id, req.body ?? {})));

/** Drop a player (D4). Managers drop from their own roster; the commissioner
 *  can drop for any franchise. Dead cap applies automatically in cap leagues. */
router.post("/api/hosted/leagues/:id/roster/drop", isAuthenticated, leagueAction("member", async (m, req) => {
  const playerId = String(req.body?.playerId ?? "");
  if (!playerId) throw new DraftEngineError("bad_request", "playerId required");
  const franchiseId = m.isCommissioner && req.body?.franchiseId
    ? String(req.body.franchiseId)
    : m.mine?.id;
  if (!franchiseId) throw new DraftEngineError("bad_franchise", "you have no team in this league");
  // The drop gates (server/hosted/dropRules.ts): setup tiers, best ball, the can't-drop list, the reserve spot rule and the
  // drop-alone rule (this route is a drop on its own). The commissioner fixing another team skips them all; any
  // commissioner may drop a player on the can't-drop list.
  const forOther = m.isCommissioner && franchiseId !== m.mine?.id;
  const fr = m.franchises.find((f) => f.id === franchiseId);
  if (!fr) throw new DraftEngineError("bad_franchise", "That team is not in this league");
  // WA9: the drop goes through the normal move path, as the Players list's does, so the lineup lock and a locked week
  // hold it too. A season league's path runs its own drop gates and closes the open offers that named him.
  if (isDynasty(m.league)) return dynastyRosterMove(db as any, m.league, { id: fr.id, name: fr.name }, req.user.id, { add: null, drop: playerId }, { byCommissioner: forOther });
  await assertDropAllowed(db as any, m.league, franchiseId, playerId, {
    reserve: { dropOnly: true, drops: [playerId] },
    skip: { tier: forOther, closed: forOther, cantDrop: m.isCommissioner, reserve: forOther, alone: forOther },
  });
  return managerRosterMove(db as any, m.league as any, { id: fr.id, name: fr.name }, req.user.id, { add: null, drop: playerId }, { isCommissioner: forOther });
}));

/** Can't-drop list: every member can read it; names ride along. */
router.get("/api/hosted/leagues/:id/cant-drop", isAuthenticated, leagueAction("member", (m) => cantDropView(db as any, m.league)));

/** The commissioner replaces the whole list; the change is logged and announced in chat (hosted/leagueGuards.ts). */
router.put("/api/hosted/leagues/:id/cant-drop", isAuthenticated, leagueAction("commissioner", (m, req) => saveCantDrop(db as any, m.league, req.user.id, req.body?.players)));

/** Lock or unlock a team (commissioner). */
router.post("/api/hosted/leagues/:id/franchises/:fid/lock", isAuthenticated, leagueAction("commissioner", (m, req) =>
  setTeamLock(db as any, m.league, m.franchises, req.user.id, String(req.params.fid), { locked: req.body?.locked !== false, note: req.body?.note })));

/** Team Permissions (commissioner, Dec 12 2026): the kinds of move turned off for one team ({ off: ["trades", "adds", "drops"] }). */
router.post("/api/hosted/leagues/:id/franchises/:fid/permissions", isAuthenticated, leagueAction("commissioner", (m, req) =>
  setTeamPermissions(db as any, m.league, m.franchises, req.user.id, String(req.params.fid), { off: req.body?.off })));

/** P1 -> P2 seam: turn a completed draft into rosters (+ contracts in cap leagues). */
router.post("/api/hosted/drafts/:id/populate-rosters", isAuthenticated, commissionerAction(
  (dm) => populateRostersFromDraft(db as any, dm.draft.id),
));

export default router;
