// test-isolation: own-process (the hosted engine tests share module state such as the schema probe; see leagueGuards.test.ts)
/**
 * Team Permissions: the commissioner turns off trades, adds and claims, or
 * drops for one team. Saved in settings.teamPermissions; enforced at the website's gate, the app's gate (the same
 * teamLockRefusal), inside the add/drop engine (Discord /claim), at claim submit and at the waiver run, and at a trade's
 * offer, acceptance and processing. The commissioner's own moves for the team are not held.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims, hostedTrades } from "../../shared/models/hostedTransactions";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { submitWaiverClaim, processWaivers, proposeTrade, acceptTrade, processTradeWindows } from "./transactionEngine";
import { teamLockRefusal } from "./legality";
import { dynastyRosterMove } from "./fun/rosterMove";
import { addPlayer } from "./rosterEngine";
import { DraftEngineError } from "./core/errors";
import { setTeamPermissions } from "./leagueGuards";
import { SETTINGS_KEPT_ON_RESTORE } from "./leagueBackup";
import { SETTINGS_NOT_CLONED } from "./renewClone";
import { runWithClock } from "../lib/clock";
import {
  teamPermissionsOf, teamPermissionsMap, validateTeamMovesOff, normalizeTeamMovesOff, teamMoveOff, teamMoveOffMessage, teamMovesOfWrite,
  teamPermissionsChangeLine, teamPermissionsAuditWords,
} from "@shared/hosted/leagueGuards";
import { tradeEntryBlock } from "@shared/hosted/trades";
import { auditLogText } from "@shared/hosted/auditText";

const SEASON = 2027;
const MIDSEASON = Date.UTC(2027, 6, 15, 16, 0, 0);
const AT = "2027-07-14T00:00:00.000Z";
const MOVE = "/api/hosted/leagues/x/fun/roster/move";
let uniq = 7300;

async function seed(db: any, settings: any = {}, teams = 3) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Permissions League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `perm-${uniq++}`, state: "in_season", settings: { faab: { budget: 100 }, ...settings },
  }).returning();
  const fs: any[] = [];
  // The third team is the commissioner's own.
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: i === 2 ? "commish" : `u${i + 1}`, claimToken: `perm-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  return { league, franchises: fs };
}
const setPerms = (db: any, leagueId: string, perms: Record<string, string[]>, extra: any = {}) =>
  db.update(hostedLeagues).set({ settings: { faab: { budget: 100 }, ...extra, teamPermissions: Object.fromEntries(Object.entries(perms).map(([fid, off]) => [fid, { off, at: AT, by: "commish" }])) } }).where(eq(hostedLeagues.id, leagueId));
const leagueRow = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const moveOff = (re: RegExp) => (e: DraftEngineError) => e.code === "move_off" && re.test(e.message);

test("the rules: what is off, the words, and which writes make which kind of move", () => {
  const s = { teamPermissions: { f1: { off: ["drops", "trades", "nonsense"], at: AT, by: "commish" }, f2: { off: [] }, f3: "x" } };
  assert.deepEqual(teamPermissionsOf(s, "f1"), { off: ["trades", "drops"], at: AT, by: "commish" });
  assert.equal(teamPermissionsOf(s, "f2"), null, "nothing off is no entry");
  assert.equal(teamPermissionsOf(s, "f3"), null);
  assert.deepEqual(teamPermissionsMap(s), { f1: ["trades", "drops"] });
  assert.equal(validateTeamMovesOff(["trades", "adds"]), null);
  assert.match(validateTeamMovesOff(["lineups"])!, /one of trades, adds, drops/);
  assert.equal(validateTeamMovesOff("trades"), "off must be a list");
  assert.deepEqual(normalizeTeamMovesOff(["drops", "adds", "drops"]), ["adds", "drops"]);
  assert.equal(teamMoveOff(s, "f1", ["adds", "drops"]), "drops");
  assert.equal(teamMoveOff(s, "f1", ["adds"]), null);
  assert.equal(teamMoveOffMessage("adds"), "The commissioner turned off adds and claims for your team. Ask the commissioner to turn them back on.");
  assert.equal(teamMoveOffMessage("trades", "T2", false), "The commissioner turned off trades for T2. Ask the commissioner to turn them back on.");
  assert.deepEqual(teamMovesOfWrite("/api/hosted/leagues/x/trades", {}), ["trades"]);
  assert.deepEqual(teamMovesOfWrite("/api/hosted/leagues/x/trades/group/", {}), ["trades"]);
  assert.deepEqual(teamMovesOfWrite("/api/hosted/leagues/x/waivers", { dropPlayerId: "p" }), ["adds", "drops"]);
  assert.deepEqual(teamMovesOfWrite("/api/hosted/leagues/x/roster/drop", {}), ["drops"]);
  assert.deepEqual(teamMovesOfWrite(MOVE, { add: "a" }), ["adds"]);
  assert.deepEqual(teamMovesOfWrite(MOVE, { add: "a", drop: "d" }), ["adds", "drops"]);
  assert.deepEqual(teamMovesOfWrite("/api/hosted/leagues/x/fun/roster/slot", { playerId: "p" }), [], "a lineup move is none of them");
  assert.deepEqual(teamMovesOfWrite("/api/hosted/leagues/x/trade-block", {}), []);
  assert.equal(teamPermissionsChangeLine("T1", [], ["trades", "drops"]), "The commissioner turned off trades and drops for T1.");
  assert.equal(teamPermissionsChangeLine("T1", ["trades", "drops"], ["adds"]), "The commissioner turned off adds and claims and turned trades and drops back on for T1.");
  assert.equal(teamPermissionsChangeLine("T1", ["adds"], ["adds"]), null);
  assert.equal(teamPermissionsAuditWords(["trades", "adds"]), "Trades and Adds and Claims off");
  assert.equal(teamPermissionsAuditWords([]), "All moves on");
  // The trade builder's entry says why first (TRADE-1's one rule).
  assert.equal(tradeEntryBlock({ settings: s, franchiseId: "f1" }), teamMoveOffMessage("trades"));
  assert.equal(tradeEntryBlock({ settings: s, franchiseId: "f2" }), null);
});

test("settings round trip: saved beside teamLocks, logged, posted to chat; a repeat writes nothing; an empty list clears it", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA] = franchises;
  const out = await setTeamPermissions(db, league, franchises, "commish", fA.id, { off: ["drops", "trades"] });
  assert.deepEqual(out, { franchiseId: fA.id, off: ["trades", "drops"], repeat: false });
  let s = (await leagueRow(db, league.id)).settings;
  assert.deepEqual(s.teamPermissions[fA.id].off, ["trades", "drops"]);
  assert.equal(s.teamPermissions[fA.id].by, "commish");
  assert.equal(s.faab.budget, 100, "the rest of the settings stay");
  const again = await setTeamPermissions(db, league, franchises, "commish", fA.id, { off: ["trades", "drops"] });
  assert.equal(again.repeat, true);
  await setTeamPermissions(db, league, franchises, "commish", fA.id, { off: [] });
  s = (await leagueRow(db, league.id)).settings;
  assert.equal(s.teamPermissions[fA.id], undefined);
  const audit = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "team_permissions_changed")));
  assert.equal(audit.length, 2, "one row per change, none for the repeat");
  assert.deepEqual(audit.map((r: any) => r.payload.off), [["trades", "drops"], []]);
  assert.equal(auditLogText("team_permissions_changed", audit[0].payload, { team: (id: unknown) => (id === fA.id ? "T1" : null), player: () => null }), "T1: Trades and Drops off");
  const chat = (await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id))).map((c: any) => c.body);
  assert.deepEqual(chat, ["The commissioner turned off trades and drops for T1.", "The commissioner turned trades and drops back on for T1."]);
  await assert.rejects(setTeamPermissions(db, league, franchises, "commish", fA.id, { off: ["lineups"] }), (e: DraftEngineError) => e.code === "invalid_settings");
  await assert.rejects(setTeamPermissions(db, league, franchises, "commish", "nope", { off: [] }), (e: DraftEngineError) => e.code === "not_found");
  // Kept on a backup restore like the locks, and never copied to a renewed or cloned league.
  assert.ok((SETTINGS_KEPT_ON_RESTORE as readonly string[]).includes("teamPermissions"));
  assert.ok((SETTINGS_NOT_CLONED as readonly string[]).includes("teamPermissions"));
});

test("the gate (website and app): each kind refuses only its own writes; the commissioner passes as with a lock", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB, mine] = franchises;
  const asLeague = (perms: Record<string, { off: string[]; by: string }>) => ({ id: league.id, commissionerUserId: "commish", settings: { commissioners: { co: ["u2"] }, teamPermissions: Object.fromEntries(Object.entries(perms).map(([k, v]) => [k, { ...v, at: AT }])) } });
  const onlyAdds = asLeague({ [fA.id]: { off: ["adds"], by: "commish" } });
  const r = await teamLockRefusal(db, onlyAdds, fA, false, MOVE, { add: "p1" }, "u1");
  assert.deepEqual(r, { error: teamMoveOffMessage("adds"), code: "move_off" });
  assert.equal(await teamLockRefusal(db, onlyAdds, fA, false, MOVE, { drop: "p1" }, "u1"), null, "a drop alone still goes");
  assert.equal(await teamLockRefusal(db, onlyAdds, fA, false, "/api/hosted/leagues/x/fun/roster/slot", { playerId: "p1" }, "u1"), null, "lineups are not a permission");
  assert.equal((await teamLockRefusal(db, onlyAdds, fA, false, "/api/hosted/leagues/x/waivers", { playerId: "p1" }, "u1"))?.code, "move_off");
  assert.equal(await teamLockRefusal(db, onlyAdds, fB, false, MOVE, { add: "p1" }, "u2"), null, "another team is not held");
  const trades = asLeague({ [fA.id]: { off: ["trades"], by: "commish" } });
  assert.match((await teamLockRefusal(db, trades, fA, false, "/api/hosted/leagues/x/trades", {}, "u1"))!.error, /turned off trades for your team/);
  const drops = asLeague({ [fA.id]: { off: ["drops"], by: "commish" } });
  assert.equal((await teamLockRefusal(db, drops, fA, false, "/api/hosted/leagues/x/roster/drop", {}, "u1"))?.code, "move_off");
  // The owner passes on their own team; a co-commissioner (u2 runs T2) the owner held is held like any manager.
  assert.equal(await teamLockRefusal(db, asLeague({ [mine.id]: { off: ["adds"], by: "u2" } }), mine, true, MOVE, { add: "p1" }, "commish"), null);
  assert.equal((await teamLockRefusal(db, asLeague({ [fB.id]: { off: ["adds"], by: "commish" } }), fB, true, MOVE, { add: "p1" }, "u2"))?.code, "move_off");
  // A full lock speaks first.
  const both = { ...trades, settings: { ...trades.settings, teamLocks: { [fA.id]: { at: AT, by: "commish", note: "dues" } } } };
  assert.equal((await teamLockRefusal(db, both, fA, false, "/api/hosted/leagues/x/trades", {}, "u1"))?.code, "team_locked");
});

test("adds and drops inside the engine (Discord /claim) and at claim submit; the commissioner's moves for the team go through", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await setPerms(db, league.id, { [fA.id]: ["adds", "drops"] });
  const fresh = await leagueRow(db, league.id);
  await assert.rejects(dynastyRosterMove(db, fresh, { id: fA.id, name: fA.name }, "u1", { add: "fa-1", drop: null }, { byCommissioner: false }), moveOff(/adds and claims/));
  await assert.rejects(dynastyRosterMove(db, fresh, { id: fA.id, name: fA.name }, "u1", { add: null, drop: "a1" }, { byCommissioner: false }), moveOff(/drops/));
  await assert.rejects(submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-2", bid: 0, processAfterMs: MIDSEASON }), moveOff(/adds and claims/));
  // The commissioner working on the team (Edit a Roster, a claim for it) is not held.
  await dynastyRosterMove(db, fresh, { id: fA.id, name: fA.name }, "commish", { add: null, drop: "a1" }, { byCommissioner: true }).catch((e: DraftEngineError) => assert.notEqual(e.code, "move_off"));
  const byCommish = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-3", bid: 0, processAfterMs: MIDSEASON, byCommissioner: true });
  assert.ok(byCommish.id);
});

test("the waiver run skips a pending claim from a team whose adds and claims were turned off, and says why", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fA.id, playerId: "fa-1", bid: 1, processAfterMs: MIDSEASON });
  const other = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fB.id, playerId: "fa-2", bid: 1, processAfterMs: MIDSEASON });
  await setPerms(db, league.id, { [fA.id]: ["adds"] });
  await processWaivers(db, league.id, [fA.id, fB.id], MIDSEASON + 1000);
  const [after] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, claim.id));
  assert.equal(after.status, "invalid");
  assert.equal(after.note, teamMoveOffMessage("adds"));
  const [won] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, other.id));
  assert.equal(won.status, "won", "another team's claim runs");
});

test("trades: no offer to or from the team, no accepting, and a held trade is refused when it would go through; the commissioner's trade for other teams is not held", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const [fA, fB] = franchises;
  await addPlayer(db, league.id, fA.id, "a1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "b1", { season: SEASON });
  const deal = [{ from: fA.id, to: fB.id, kind: "player" as const, playerId: "a1" }, { from: fB.id, to: fA.id, kind: "player" as const, playerId: "b1" }];
  const offer = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: deal });
  await setPerms(db, league.id, { [fB.id]: ["trades"] });
  await assert.rejects(acceptTrade(db, offer.id, fB.id, MIDSEASON), moveOff(/turned off trades for your team/));
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: MIDSEASON, assets: deal }), moveOff(/turned off trades for T2/));
  await assert.rejects(proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fB.id, nowMs: MIDSEASON, assets: deal }), moveOff(/your team/));
  // The commissioner proposing for two other teams is not held.
  const forOthers = await proposeTrade(db, { leagueId: league.id, proposerFranchiseId: franchises[2].id, byCommissioner: true, nowMs: MIDSEASON, assets: deal } as any);
  assert.equal(forOthers.status, "offered");
});

test("a trade held for its day is refused at processing once a team's trades are turned off, with the reason on the trade", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('pa','Giver A','NYY','{OF}'), ('pb','Giver B','SEA','{OF}') ON CONFLICT DO NOTHING`);
  const { league, franchises } = await seed(d, {}, 2);
  const [fA, fB] = franchises;
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: fA.id, playerId: "pa", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: fB.id, playerId: "pb", slot: "bench", acquiredVia: "draft" },
  ]);
  // 6 pm ET: an accepted trade waits for the day boundary (lockedDayAttribution.test.ts).
  const sixPm = Date.parse("2027-06-09T22:00:00Z");
  const trade = await runWithClock(sixPm, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: fA.id, nowMs: sixPm, assets: [
    { from: fA.id, to: fB.id, kind: "player", playerId: "pa" }, { from: fB.id, to: fA.id, kind: "player", playerId: "pb" },
  ] } as any));
  const res: any = await runWithClock(sixPm, () => acceptTrade(d, trade.id, fB.id, sixPm));
  assert.equal(res.heldFor, "day");
  await setPerms(d, league.id, { [fB.id]: ["trades"] });
  const boundary = Date.parse("2027-06-10T04:05:00Z");
  assert.equal((await runWithClock(boundary, () => processTradeWindows(d, league.id, boundary))).executed, 0);
  const [t] = await d.select().from(hostedTrades).where(eq(hostedTrades.id, trade.id));
  assert.match(String((t.payload as any)?.blocked?.reason ?? ""), /The commissioner turned off trades for T2/);
  const [held] = await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "pa")));
  assert.equal(held.franchiseId, fA.id, "nobody moved");
});
