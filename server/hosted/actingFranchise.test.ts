import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { resolveActingFranchise, actingFor, draftActingFranchise, withRequestedFranchise, partyFranchise, sameOwnerAcross, requestedFranchiseId, teamSuffix, actingFranchiseContext, currentRequestedFranchiseId } from "./actingFranchise";
import { proposeTrade, acceptTrade, voteOnTrade } from "./transactionEngine";
import { openTeam, claimOrphan } from "./orphans";
import { assignFranchiseToMember } from "./fun/gaps";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
let uniq = 7100;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

const teams = [
  { id: "a", userId: "u1", draftPosition: 3, name: "Alpha" },
  { id: "b", userId: "u2", draftPosition: 1, name: "Beta" },
  { id: "c", userId: "u1", draftPosition: 2, name: "Gamma" },
  { id: "d", userId: null, draftPosition: 4, name: "Open" },
];

test("acting franchise: explicit id, first-team fallback, a team the user does not own is refused", () => {
  const explicit = resolveActingFranchise(teams, "u1", "a");
  assert.ok(explicit.ok); assert.equal(explicit.ok && explicit.mine?.id, "a");
  // No id: the user's first team by draft position (Gamma, pick 2), so single-team managers see no change.
  const fallback = resolveActingFranchise(teams, "u1", null);
  assert.ok(fallback.ok); assert.equal(fallback.ok && fallback.mine?.id, "c");
  assert.deepEqual(fallback.owned.map((f) => f.id), ["c", "a"]);
  const single = resolveActingFranchise(teams, "u2", null);
  assert.equal(single.ok && single.mine?.id, "b");
  // Someone else's team and an open team are both refused.
  assert.equal(resolveActingFranchise(teams, "u1", "b").ok, false);
  assert.equal(resolveActingFranchise(teams, "u1", "d").ok, false);
  assert.equal(resolveActingFranchise(teams, "u9", null).ok && (resolveActingFranchise(teams, "u9", null) as any).mine, null);
});

test("acting franchise: the request context feeds the membership helpers", () => {
  assert.equal(actingFor(teams, "u1").mine?.id, "c");
  assert.equal(withRequestedFranchise("a", () => actingFor(teams, "u1").mine?.id), "a");
  // Off a league URL a foreign id falls back instead of acting as it.
  assert.equal(withRequestedFranchise("b", () => actingFor(teams, "u1").mine?.id), "c");
  assert.equal(requestedFranchiseId({ headers: { "x-franchise-id": "a" }, query: { fid: "c" } }), "a");
  assert.equal(requestedFranchiseId({ headers: {}, query: { fid: "c" } }), "c");
  assert.equal(requestedFranchiseId({ headers: {}, query: {} }), null);
  // A trade URL acts as the owned team that is party to the deal.
  const owned = teams.filter((t) => t.userId === "u1");
  assert.equal(partyFranchise(owned, ["a", "b"], owned[0])?.id, "a");
  assert.equal(sameOwnerAcross(teams, ["a", "c"]), true);
  assert.equal(sameOwnerAcross(teams, ["a", "b"]), false);
  assert.equal(teamSuffix({ multiTeam: true, forTeam: "Alpha" }), " (Alpha)");
  assert.equal(teamSuffix({ forTeam: "Alpha" }), "");
});

async function seedLeague(db: any, settings: any, owners: (string | null)[]) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Multi League", kind: "dynasty", commissionerUserId: "commish", teamCount: owners.length, seasonYear: 2027,
    inviteCode: `multi-${uniq++}`, state: "in_season", visibility: "private", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < owners.length; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: owners[i], claimToken: `multi-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

test("claimOrphan: a second team only when the league allows several per manager", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  for (const multiTeam of [false, true]) {
    const { league, franchises } = await seedLeague(d, { membership: { multiTeam } }, ["u1", "u2", "u3"]);
    await openTeam(d, league.id, franchises[2].id, "commish");
    const got = await code(claimOrphan(d, league.id, franchises[2].id, { id: "u1" }));
    if (!multiTeam) { assert.equal(got, "already_in_league"); continue; }
    assert.equal(got, null);
    const mine = (await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id))).filter((f: any) => f.userId === "u1");
    assert.equal(mine.length, 2);
  }
});

test("commissioner assigns an open team to an existing member only with the setting on", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const off = await seedLeague(d, {}, ["u1", "u2", null]);
  assert.equal(await code(assignFranchiseToMember(d, off.league, off.franchises[2].id, "u1")), "bad_request");
  const on = await seedLeague(d, { membership: { multiTeam: true } }, ["u1", "u2", null]);
  assert.equal(await code(assignFranchiseToMember(d, on.league, on.franchises[2].id, "stranger")), "bad_request");
  assert.equal(await code(assignFranchiseToMember(d, on.league, on.franchises[1].id, "u1")), "bad_request");
  await assignFranchiseToMember(d, on.league, on.franchises[2].id, "u1");
  const [f] = await d.select().from(hostedFranchises).where(eq(hostedFranchises.id, on.franchises[2].id));
  assert.equal(f.userId, "u1");
});

test("a manager cannot trade between two of their own teams", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await seedLeague(d, { membership: { multiTeam: true }, trades: { review: "none" } }, ["u1", "u1", "u2"]);
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: franchises[0].id, playerId: "p-a", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: franchises[1].id, playerId: "p-b", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: franchises[2].id, playerId: "p-c", slot: "bench", acquiredVia: "draft" },
  ]);
  const self = [
    { kind: "player" as const, playerId: "p-a", from: franchises[0].id, to: franchises[1].id },
    { kind: "player" as const, playerId: "p-b", from: franchises[1].id, to: franchises[0].id },
  ];
  assert.equal(await code(proposeTrade(d, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: self })), "self_trade");
  // A deal with someone else still goes out.
  const ok = await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: franchises[0].id, assets: [
    { kind: "player" as const, playerId: "p-a", from: franchises[0].id, to: franchises[2].id },
    { kind: "player" as const, playerId: "p-c", from: franchises[2].id, to: franchises[0].id },
  ] });
  assert.equal(ok.status, "offered");
});

test("trade review votes: one vote per person, none from a manager with a team in the deal", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // u1 runs T1 (in the deal) and T5; u3 runs T3 and T4; T6 is u6.
  const { league, franchises: f } = await seedLeague(d, { membership: { multiTeam: true }, trades: { review: "vote", votesToVeto: 2, windowHours: 48 } }, ["u1", "u2", "u3", "u3", "u1", "u6"]);
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: f[0].id, playerId: "p-a", slot: "bench", acquiredVia: "draft" },
    { leagueId: league.id, franchiseId: f[1].id, playerId: "p-b", slot: "bench", acquiredVia: "draft" },
  ]);
  const t = await proposeTrade(d, { leagueId: league.id, proposerFranchiseId: f[0].id, assets: [
    { kind: "player" as const, playerId: "p-a", from: f[0].id, to: f[1].id },
    { kind: "player" as const, playerId: "p-b", from: f[1].id, to: f[0].id },
  ] });
  assert.equal((await acceptTrade(d, t.id, f[1].id, NOW)).status, "accepted");
  // u1's other team cannot vote on u1's own trade.
  assert.equal(await code(voteOnTrade(d, t.id, f[4].id, "veto", NOW + 1000)), "not_allowed");
  // u3 vetoes from T3, then again from T4: still one veto, so the deal is not killed.
  await voteOnTrade(d, t.id, f[2].id, "veto", NOW + 2000);
  const again = await voteOnTrade(d, t.id, f[3].id, "veto", NOW + 3000, league.id, "u3");
  assert.equal(again.status, "accepted");
  assert.deepEqual(Object.keys(again.votes), [f[3].id]);
  // A second person's veto reaches the threshold.
  const killed = await voteOnTrade(d, t.id, f[5].id, "veto", NOW + 4000);
  assert.equal(killed.status, "vetoed");
  const [tr] = await d.select().from(hostedTrades).where(eq(hostedTrades.id, t.id));
  assert.equal(tr.status, "vetoed");
});

test("acting-team middleware: resolves the caller itself, so a stale team gets a 403 instead of acting as the first team", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, franchises } = await seedLeague(d, { membership: { multiTeam: true } }, ["u1", "u1", "u2"]);
  // No req.user on the request (per-route auth has not run yet): the resolver names the caller from the token.
  const seen: string[] = [];
  const mw = actingFranchiseContext(d, { resolveUser: async (req: any) => { seen.push(req.headers.authorization); return req.headers.authorization === "Bearer u1" ? { id: "u1" } : null; } });
  const run = async (fid: string, auth?: string, path = `/api/hosted/leagues/${league.id}/team`) => {
    let status = 0, body: any = null, acted: string | null | undefined;
    const res = { status(s: number) { status = s; return this; }, json(b: any) { body = b; return this; } };
    const req: any = { originalUrl: path, headers: { "x-franchise-id": fid, ...(auth ? { authorization: auth } : {}) }, query: {} };
    await mw(req, res, () => { acted = currentRequestedFranchiseId(); });
    return { status, body, acted };
  };
  // Own second team: passes, and the id rides in context.
  const own = await run(franchises[1].id, "Bearer u1");
  assert.equal(own.status, 0); assert.equal(own.acted, franchises[1].id);
  // Someone else's team (a seat that was reassigned): 403 with the code the client clears on.
  const stale = await run(franchises[2].id, "Bearer u1");
  assert.equal(stale.status, 403); assert.equal(stale.body.code, "acting_team_not_yours"); assert.equal(stale.acted, undefined);
  // A malformed id no longer throws its way past the check.
  const junk = await run("not-a-uuid", "Bearer u1");
  assert.equal(junk.status, 403); assert.equal(junk.body.code, "acting_team_not_yours");
  // Anonymous callers are never rejected here; the route decides.
  const anon = await run(franchises[2].id);
  assert.equal(anon.status, 0); assert.equal(anon.acted, franchises[2].id);
  // req.user wins when auth already ran.
  let status = 0;
  const req: any = { originalUrl: `/api/hosted/leagues/${league.id}/team`, headers: { "x-franchise-id": franchises[0].id }, query: {}, user: { id: "u2" } };
  await mw(req, { status(s: number) { status = s; return this; }, json() { return this; } }, () => {});
  assert.equal(status, 403);
  // Off league URLs (drafts, trades) the helper stays lenient.
  const draft = await run(franchises[2].id, "Bearer u1", "/api/hosted/drafts/x/state");
  assert.equal(draft.status, 0);
  assert.ok(seen.length >= 3);
});

test("draft rooms: the requested team acts, validated against the league; turn actions go to the team on the clock", () => {
  // Queue edits and bids from a manager with two teams act as the team named in the switcher.
  assert.equal(draftActingFranchise(teams, "u1", "a", null).mine?.id, "a");
  assert.equal(draftActingFranchise(teams, "u1", "a", "c").mine?.id, "a");
  // A team that is not the caller's (someone else's, or not in this league) is ignored, never acted as.
  assert.equal(draftActingFranchise(teams, "u1", "b", null).mine?.id, "c");
  assert.equal(draftActingFranchise(teams, "u1", "zz", "a").mine?.id, "a");
  // No team named: the caller's team on the clock, else the first by draft position.
  assert.equal(draftActingFranchise(teams, "u1", null, "a").mine?.id, "a");
  assert.equal(draftActingFranchise(teams, "u1", null, "b").mine?.id, "c");
  // Pick, pass and nominate go to the caller's team on the clock whatever is requested.
  assert.equal(draftActingFranchise(teams, "u1", "c", "a", true).mine?.id, "a");
  // Another manager on the clock: the requested team still acts (the engine refuses the pick).
  assert.equal(draftActingFranchise(teams, "u1", "a", "b", true).mine?.id, "a");
  // A single-team manager and a user with no team are unchanged.
  assert.equal(draftActingFranchise(teams, "u2", null, "a").mine?.id, "b");
  assert.equal(draftActingFranchise(teams, "u9", "a", "a", true).mine, null);
  assert.deepEqual(draftActingFranchise(teams, "u1", null, null).owned.map((f) => f.id), ["c", "a"]);
});

test("co-managers (Nov 16 2026): the one owner function counts a co-manager as a manager of the team, the acting team included", () => {
  const teams = [
    { id: "a", userId: "sam", draftPosition: 2, coManagerUserIds: ["cal"] },
    { id: "b", userId: "bob", draftPosition: 1 },
  ];
  const r = resolveActingFranchise(teams, "cal", null);
  assert.ok(r.ok);
  assert.deepEqual([r.mine?.id, r.owned.map((f) => f.id)], ["a", ["a"]]);
  assert.equal(resolveActingFranchise(teams, "cal", "b").ok, false, "a team they do not co-manage is refused");
  assert.equal(withRequestedFranchise("a", () => actingFor(teams, "cal").mine?.id), "a");
  assert.equal(draftActingFranchise(teams, "cal", null, "a", true).mine?.id, "a", "a co-manager picks when the team is on the clock");
  assert.equal(sameOwnerAcross([...teams, { id: "c", userId: "cal", draftPosition: 3 }], ["a", "c"]), true, "co-managing one side and owning the other is the same person on both");
  assert.equal(sameOwnerAcross(teams, ["a", "b"]), false);
});
