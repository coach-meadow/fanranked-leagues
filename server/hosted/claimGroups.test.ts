import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedCapLedger } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { submitWaiverClaim, processWaivers, adjustFaab, faabRemaining } from "./transactionEngine";
import { addPlayer } from "./rosterEngine";
import { patchLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";
import { normalizeGroups, pruneClaimSettings } from "@shared/hosted/claimGroups";

const NOW = Date.UTC(2027, 4, 10, 12, 0, 0);
const SEASON = 2027;
let uniq = 900;

async function seed(db: any, settings: any = { faab: { budget: 100 } }, teams = 2) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Group League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `grp-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `G${i + 1}`, userId: `gu${i + 1}`, claimToken: `grp-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

const claim = (db: any, leagueId: string, franchiseId: string, playerId: string, bid = 0, extra: any = {}) =>
  submitWaiverClaim(db, { leagueId, franchiseId, playerId, bid, processAfterMs: NOW, ...extra });

async function statusOf(db: any, id: string) {
  const [row] = await db.select().from(hostedWaiverClaims).where(eq(hostedWaiverClaims.id, id));
  return { status: row.status as string, note: row.note as string | null };
}

async function rosterOf(db: any, leagueId: string, franchiseId: string) {
  const rows = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
  return rows.map((r: any) => r.playerId).sort();
}

test("claim group: A wins, so B in the same group is skipped, not lost", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA, fB] } = await seed(db);
  const a = await claim(db, league.id, fA.id, "p-a", 5);
  const b = await claim(db, league.id, fA.id, "p-b", 5);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [fA.id]: [a.id, b.id] }, claimGroups: { [fA.id]: [{ id: "g1", name: "Closers", claimIds: [a.id, b.id], maxAdds: 1 }] } }));
  const r = await processWaivers(db, league.id, [fA.id, fB.id], NOW + 1);
  assert.deepEqual(await rosterOf(db, league.id, fA.id), ["p-a"]);
  assert.equal(r.skipped, 1);
  const sb = await statusOf(db, b.id);
  assert.equal(sb.status, "skipped");
  assert.match(sb.note ?? "", /group Closers already won 1 add/);
  assert.equal(await faabRemaining(db, league.id, fA.id), 95, "only the won claim is charged");
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual((lg.settings as any).claimGroups, {}, "the run prunes resolved claims from the group map");
});

test("claim group: when A is lost to another team, B still runs", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA, fB] } = await seed(db);
  const a = await claim(db, league.id, fA.id, "p-a", 5);
  const b = await claim(db, league.id, fA.id, "p-b", 5);
  await claim(db, league.id, fB.id, "p-a", 20);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [fA.id]: [a.id, b.id] }, claimGroups: { [fA.id]: [{ id: "g1", claimIds: [a.id, b.id], maxAdds: 1 }] } }));
  await processWaivers(db, league.id, [fA.id, fB.id], NOW + 1);
  assert.equal((await statusOf(db, a.id)).status, "lost");
  assert.equal((await statusOf(db, b.id)).status, "won");
  assert.deepEqual(await rosterOf(db, league.id, fA.id), ["p-b"]);
  assert.deepEqual(await rosterOf(db, league.id, fB.id), ["p-a"]);
});

test("claim group: maxAdds 2 awards two and skips the third", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA, fB] } = await seed(db);
  const a = await claim(db, league.id, fA.id, "p-a", 1);
  const b = await claim(db, league.id, fA.id, "p-b", 1);
  const c = await claim(db, league.id, fA.id, "p-c", 1);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [fA.id]: [a.id, b.id, c.id] }, claimGroups: { [fA.id]: [{ id: "g2", claimIds: [a.id, b.id, c.id], maxAdds: 2 }] } }));
  const r = await processWaivers(db, league.id, [fA.id, fB.id], NOW + 1);
  assert.deepEqual(await rosterOf(db, league.id, fA.id), ["p-a", "p-b"]);
  assert.equal(r.skipped, 1);
  assert.equal((await statusOf(db, c.id)).status, "skipped");
});

test("priority rounds (non-FAAB): everyone's first choice runs before anyone's second", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA, fB] } = await seed(db, { waivers: { mode: "rolling" } });
  // fA holds waiver #1 and wants X then Y; fB's first choice is Y. Round one gives fA X and fB Y.
  const x = await claim(db, league.id, fA.id, "p-x");
  const y1 = await claim(db, league.id, fA.id, "p-y");
  const y2 = await claim(db, league.id, fB.id, "p-y");
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [fA.id]: [x.id, y1.id] } }));
  await processWaivers(db, league.id, [fA.id, fB.id], NOW + 1);
  assert.deepEqual(await rosterOf(db, league.id, fA.id), ["p-x"]);
  assert.deepEqual(await rosterOf(db, league.id, fB.id), ["p-y"]);
  assert.equal((await statusOf(db, y1.id)).status, "lost");
  assert.equal((await statusOf(db, y2.id)).status, "won");
});

test("FAAB: the highest bid wins even when it is that team's second choice", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fX, fY] } = await seed(db);
  // X's first choice is P at $5. Y wants Q first ($10) and P second ($50); Y holds the better waiver number too.
  const xp = await claim(db, league.id, fX.id, "p-p", 5);
  const yq = await claim(db, league.id, fY.id, "p-q", 10);
  const yp = await claim(db, league.id, fY.id, "p-p", 50);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimOrder: { [fY.id]: [yq.id, yp.id] } }));
  const r = await processWaivers(db, league.id, [fX.id, fY.id], NOW + 1);
  assert.equal(r.awarded.length, 2);
  assert.deepEqual(await rosterOf(db, league.id, fY.id), ["p-p", "p-q"], "Y gets both Q and P");
  assert.deepEqual(await rosterOf(db, league.id, fX.id), []);
  assert.equal((await statusOf(db, xp.id)).status, "lost");
  assert.equal(await faabRemaining(db, league.id, fY.id), 40, "both of Y's bids were charged");
});

test("FAAB: budget is re-checked as each claim comes up, after earlier wins in the run", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fX, fY] } = await seed(db, { faab: { budget: 60 } });
  const big = await claim(db, league.id, fY.id, "p-big", 50);
  const small = await claim(db, league.id, fY.id, "p-small", 20);
  const xs = await claim(db, league.id, fX.id, "p-small", 5);
  await processWaivers(db, league.id, [fX.id, fY.id], NOW + 1);
  assert.equal((await statusOf(db, big.id)).status, "won");
  const s = await statusOf(db, small.id);
  assert.equal(s.status, "invalid");
  assert.equal(s.note, "insufficient FAAB");
  assert.equal((await statusOf(db, xs.id)).status, "won", "the next bid on the player gets him");
});

test("alternate drop: used when the first drop is gone, through the release path", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  // A keeper-engine cap: dropping a kept player books half his salary this season.
  const kept = { via: "keeper", round: null, season: SEASON - 1, kept: 1, keptTotal: 1, lockedRound: null, at: "2020-01-01T00:00:00Z", source: "lock" };
  const { league, franchises: [fA, fB] } = await seed(db, { faab: { budget: 100 }, keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 100, dropPct: 50 } }, keeperLedger: { "drop-2": kept } });
  await addPlayer(db, league.id, fA.id, "drop-1", { season: SEASON });
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: fA.id, playerId: "drop-2", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2020-01-01") });
  const { hostedContracts } = await import("../../shared/models/hostedRosters");
  await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId: fA.id, playerId: "drop-2", salary: "10", years: 1, startSeason: SEASON });
  const c = await claim(db, league.id, fA.id, "p-new", 3, { dropPlayerId: "drop-1", altDropPlayerIds: ["drop-2"] });
  // The first drop leaves the roster before the run.
  await db.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, "drop-1")));
  const r = await processWaivers(db, league.id, [fA.id, fB.id], NOW + 1);
  assert.equal(r.awarded.length, 1);
  assert.deepEqual(await rosterOf(db, league.id, fA.id), ["p-new"]);
  const s = await statusOf(db, c.id);
  assert.equal(s.status, "won");
  assert.equal(s.note, "alternate drop used");
  const dead = await db.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.entryType, "dead_cap")));
  assert.ok(dead.some((d: any) => (d.ref as any).playerId === "drop-2"), "the alternate drop booked dead money");
});

test("alternate drop: must be on the claiming team's roster", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA, fB] } = await seed(db);
  await addPlayer(db, league.id, fA.id, "drop-1", { season: SEASON });
  await addPlayer(db, league.id, fB.id, "theirs", { season: SEASON });
  await assert.rejects(claim(db, league.id, fA.id, "p-new", 1, { dropPlayerId: "drop-1", altDropPlayerIds: ["theirs"] }), (e: any) => e.code === "not_found");
});

test("commissioner FAAB adjustment moves faabRemaining and may go negative", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA] } = await seed(db);
  const up = await adjustFaab(db, { leagueId: league.id, franchiseId: fA.id, amount: 15, reason: "trade fix", actorUserId: "commish" });
  assert.equal(up.remaining, 115);
  assert.equal(await faabRemaining(db, league.id, fA.id), 115);
  const down = await adjustFaab(db, { leagueId: league.id, franchiseId: fA.id, amount: -130, actorUserId: "commish" });
  assert.equal(down.remaining, -15);
  const next = await adjustFaab(db, { leagueId: league.id, franchiseId: fA.id, amount: 20, season: SEASON + 1, actorUserId: "commish" });
  assert.equal(next.remaining, 120, "next season has its own balance");
  assert.equal(await faabRemaining(db, league.id, fA.id), -15, "this season is untouched");
  await assert.rejects(adjustFaab(db, { leagueId: league.id, franchiseId: fA.id, amount: 0, actorUserId: "commish" }), (e: any) => e.code === "bad_request");
});

test("normalizeGroups keeps pending ids only, one group per claim, two claims minimum", () => {
  const valid = new Set(["a", "b", "c", "d"]);
  const out = normalizeGroups([
    { id: "g1", name: " Arms ", claimIds: ["a", "b", "zz"], maxAdds: 0 },
    { claimIds: ["b", "c"], maxAdds: 3 },
    { claimIds: ["c", "d"], maxAdds: 99 },
  ], valid, () => "new");
  assert.deepEqual(out, [
    { id: "g1", name: "Arms", claimIds: ["a", "b"], maxAdds: 1 },
    { id: "new", name: null, claimIds: ["c", "d"], maxAdds: 10 },
  ]);
  const pruned = pruneClaimSettings({ claimGroups: { f: out }, claimAltDrops: { a: ["x"], c: ["y"] } }, new Set(["a", "c"]));
  assert.deepEqual(pruned.claimGroups, {});
  assert.deepEqual(pruned.claimAltDrops, {});
});

test("claim group: two teams' groups with the same id count their wins apart", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const { league, franchises: [fA, fB] } = await seed(db);
  const a1 = await claim(db, league.id, fA.id, "p-a1", 9);
  const a2 = await claim(db, league.id, fA.id, "p-a2", 1);
  const b1 = await claim(db, league.id, fB.id, "p-b1", 8);
  const b2 = await claim(db, league.id, fB.id, "p-b2", 2);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, claimGroups: {
    [fA.id]: [{ id: "g1", name: "", claimIds: [a1.id, a2.id], maxAdds: 2 }],
    [fB.id]: [{ id: "g1", name: "", claimIds: [b1.id, b2.id], maxAdds: 2 }],
  } }));
  const r = await processWaivers(db, league.id, [fA.id, fB.id], NOW + 1);
  assert.equal(r.skipped, 0, "each team's group allows two adds of its own");
  assert.deepEqual(await rosterOf(db, league.id, fA.id), ["p-a1", "p-a2"]);
  assert.deepEqual(await rosterOf(db, league.id, fB.id), ["p-b1", "p-b2"]);
});
