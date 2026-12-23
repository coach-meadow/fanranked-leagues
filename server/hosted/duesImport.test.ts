import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import {
  openDuesSeason, markDuesPaid, duesSummary, createDuesCheckout, createLeagueFromSource,
} from "./duesImport";
import { DraftEngineError } from "./core/errors";
import { eq } from "drizzle-orm";

const SEASON = 2027;
let uniq = 1300;

async function seed(db: any, teams = 3) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Dues League", commissionerUserId: "commish", teamCount: teams,
    seasonYear: SEASON, inviteCode: `dues-${uniq++}`, state: "in_season", settings: {},
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `D${i + 1}`, userId: `u${i + 1}`,
      claimToken: `dues-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

test("dues: open season creates one pending row per franchise, idempotent; mark-paid + summary", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const opened = await openDuesSeason(db, league.id, SEASON, 50);
  assert.deepEqual(opened, { opened: 3, total: 3 });
  const again = await openDuesSeason(db, league.id, SEASON, 50);
  assert.deepEqual(again, { opened: 0, total: 3 });

  const r1 = await markDuesPaid(db, league.id, franchises[0].id, SEASON, "manual", "commish");
  assert.equal(r1.alreadyPaid, false);
  const r2 = await markDuesPaid(db, league.id, franchises[0].id, SEASON, "manual", "commish");
  assert.equal(r2.alreadyPaid, true);

  const summary = await duesSummary(db, league.id, SEASON);
  assert.equal(summary.total, 3);
  assert.equal(summary.paid, 1);
  assert.equal(summary.pending, 2);
  assert.equal(summary.collected, 50);
});

test("dues: stripe checkout fails loudly until Connect is configured", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    await assert.rejects(createDuesCheckout(), (e: DraftEngineError) => e.code === "dues_stripe_unconfigured");
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
});

test("dues: checkout with a key but no league payout account names the real blocker", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  try {
    const { db } = await createTestDb();
    const { league, franchises } = await seed(db);
    await openDuesSeason(db, league.id, SEASON, 50);
    await assert.rejects(
      createDuesCheckout(db, {
        leagueId: league.id, franchiseId: franchises[0].id, season: SEASON,
        successUrl: "https://x/s", cancelUrl: "https://x/c",
      }),
      (e: DraftEngineError) => e.code === "dues_no_payout_account",
    );
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
    else delete process.env.STRIPE_SECRET_KEY;
  }
});

test("import: source league becomes a hosted league with franchises + rosters + provenance", async () => {
  const { db } = await createTestDb();
  const result = await createLeagueFromSource(db, {
    name: "SCB College Dynasty",
    leagueType: "dynasty",
    scoringFormat: "h2h_categories",
    provider: "yahoo",
    sourceConnectionId: "conn-123",
    teams: [
      { name: "The PerdHomos", userId: "jd", playerIds: ["p-1", "p-2", "p-3"] },
      { name: "Top Heavy", playerIds: ["p-4", "p-5"] },
      { name: "Bottom Feeders", playerIds: [] },
    ],
  }, "jd", SEASON);

  assert.equal(result.importedPlayers, 5);
  assert.equal(result.franchises.length, 3);
  const [league] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, result.league.id));
  assert.equal(league.sourceConnectionId, "conn-123");
  assert.equal((league.settings as any).scoring.format, "h2h_categories");
  assert.equal((league.settings as any).importedFrom.provider, "yahoo");
  // A league brought over saves Keep the Best Players by Value for a team that misses the keeper deadline.
  assert.equal((league.settings as any).keepers.late, "keep_top");

  // Owner mapping.
  const franchises = await db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const jdTeam = franchises.find((f: any) => f.name === "The PerdHomos");
  assert.equal(jdTeam!.userId, "jd");
  const unclaimed = franchises.filter((f: any) => !f.userId);
  assert.equal(unclaimed.length, 2);
  assert.ok(unclaimed.every((f: any) => f.claimToken.length > 0));

  const rosters = await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rosters.length, 5);
  assert.ok(rosters.every((r: any) => r.acquiredVia === "commissioner"));
});

test("import: rejects sources with fewer than 2 teams", async () => {
  const { db } = await createTestDb();
  await assert.rejects(
    createLeagueFromSource(db, {
      name: "Solo", leagueType: "redraft", scoringFormat: "points", provider: "csv",
      teams: [{ name: "Only", playerIds: [] }],
    }, "jd", SEASON),
    (e: DraftEngineError) => e.code === "too_small",
  );
});
