import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { tradeFinder } from "./tradeFinder";
import { resetSchemaProbe } from "./schemaProbe";
import type { HostedDb } from "./core/db";

let uniq = 9900;

test("tradeFinder builds every team from rosters, ranks and the block, then finds near-even deals that fill a need", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Finder League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `fnd-${uniq++}`, state: "in_season", settings: { roster: { slots: { C: 1, "1B": 1, SS: 1, OF: 2, SP: 2, BN: 2 } }, tradeBlock: {} } }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `fnd-a-${uniq}`, draftPosition: 1 }).returning();
  const [B] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `fnd-b-${uniq}`, draftPosition: 2 }).returning();
  await d.update(hostedLeagues).set({ settings: { roster: { slots: { C: 1, "1B": 1, SS: 1, OF: 2, SP: 2, BN: 2 } }, tradeBlock: { [B.id]: { players: ["ss1"], wants: "OF" } } } }).where((await import("drizzle-orm")).eq(hostedLeagues.id, league.id));
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A.id, playerId: "of1", slot: "bench" }, { leagueId: league.id, franchiseId: A.id, playerId: "of2", slot: "bench" }, { leagueId: league.id, franchiseId: A.id, playerId: "of3", slot: "bench" }, { leagueId: league.id, franchiseId: A.id, playerId: "of4", slot: "bench" },
    { leagueId: league.id, franchiseId: B.id, playerId: "ss1", slot: "bench" }, { leagueId: league.id, franchiseId: B.id, playerId: "c1", slot: "bench" }, { leagueId: league.id, franchiseId: B.id, playerId: "il1", slot: "il" },
  ]);
  const facts = new Map([["of1", { name: "Out One", positions: ["OF"] }], ["of2", { name: "Out Two", positions: ["OF"] }], ["of3", { name: "Out Three", positions: ["OF"] }], ["of4", { name: "Out Four", positions: ["OF"] }], ["ss1", { name: "Short Stop", positions: ["SS"] }], ["c1", { name: "Catch", positions: ["C"] }], ["il1", { name: "Hurt", positions: ["SS"] }]]);
  const ranks = { staff: new Map([["of1", 20], ["of2", 40], ["of3", 60], ["of4", 100], ["ss1", 45], ["c1", 150], ["il1", 10]]), dynasty: new Map<string, number>() };
  const lg = (await d.select().from(hostedLeagues))[0];
  const r = await tradeFinder(d, lg, A.id, { ranks, facts });
  assert.ok(r.needs.includes("SS")); assert.ok(r.needs.includes("C"));
  assert.deepEqual(r.extras, ["OF"]);
  assert.equal(r.partners.length, 1); assert.ok(r.partners[0].needs.includes("OF"));
  assert.ok(r.deals.length > 0);
  const best = r.deals[0];
  assert.equal(best.partner, B.id);
  assert.ok(best.get.some((p) => p.playerId === "ss1"), "the shortstop on Beta's block fills Alpha's hole");
  assert.ok(best.get.every((p) => p.playerId !== "il1"), "IL players stay out of the finder");
  assert.ok(best.get.find((p) => p.playerId === "ss1")!.onBlock);
  assert.match(r.basis, /staff dynasty board/);
  const only = await tradeFinder(d, lg, A.id, { ranks, facts, partner: "nobody" });
  assert.equal(only.deals.length, 0);
});

test("tradeFinder suggests only the picks the league can trade (X08: a redraft league trades its coming draft's alone)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  /** The seasons of the picks the finder offers for Alpha's one player when Beta holds a first-round pick of each season given. */
  const seasonsOffered = async (leagueType: string, seasons: number[]) => {
    const [league] = await db.insert(hostedLeagues).values({ name: `Finder ${leagueType}`, commissionerUserId: "c", teamCount: 2, seasonYear: 2027, leagueType, inviteCode: `fnd-${uniq++}`, state: "in_season", settings: { roster: { slots: { OF: 1, SS: 1, BN: 1 } } } }).returning();
    const [A] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `fnd-a-${uniq++}`, draftPosition: 1 }).returning();
    const [B] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `fnd-b-${uniq++}`, draftPosition: 2 }).returning();
    await db.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "of1", slot: "bench" }]);
    await db.insert(hostedDraftPicks).values(seasons.map((season) => ({ leagueId: league.id, season, round: 1, originalFranchiseId: B.id, currentFranchiseId: B.id })));
    const facts = new Map([["of1", { name: "Out One", positions: ["OF"] }]]);
    const ranks = { staff: new Map([["of1", 20]]), dynasty: new Map<string, number>() };
    // A band of 1 takes any player-for-pick deal, so a pick the finder is given shows up in a deal.
    const r = await tradeFinder(db as unknown as HostedDb, league, A.id, { ranks, facts, band: 1 });
    return r.deals.flatMap((x) => (x.getPicks ?? []).map((p) => p.label.slice(0, 4)));
  };
  assert.deepEqual(await seasonsOffered("dynasty", [2028]), ["2028"], "a dynasty league trades next season's pick");
  assert.deepEqual(await seasonsOffered("redraft", [2028]), [], "a redraft league's leftover 2028 pick is not suggested");
  assert.deepEqual(await seasonsOffered("redraft", [2027]), ["2027"], "a redraft league's coming draft pick is");
});

test("tradeFinder sweetens with FAAB only where the league trades FAAB (tradeOffer.ts: waivers run on FAAB bids)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  /** Every FAAB amount in the finder's deals for Alpha's outfielder against Beta's shortstop, two dollars of value apart. */
  const faabOffered = async (waivers: Record<string, unknown>) => {
    const [league] = await db.insert(hostedLeagues).values({ name: "Finder FAAB", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, leagueType: "dynasty", inviteCode: `fnd-${uniq++}`, state: "in_season", settings: { roster: { slots: { OF: 1, SS: 1, BN: 1 } }, waivers } }).returning();
    const [A] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `fnd-a-${uniq++}`, draftPosition: 1 }).returning();
    const [B] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `fnd-b-${uniq++}`, draftPosition: 2 }).returning();
    await db.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "of1", slot: "bench" }, { leagueId: league.id, franchiseId: B.id, playerId: "ss1", slot: "bench" }]);
    const facts = new Map([["of1", { name: "Out One", positions: ["OF"] }], ["ss1", { name: "Short Stop", positions: ["SS"] }]]);
    const ranks = { staff: new Map([["of1", 30], ["ss1", 25]]), dynasty: new Map<string, number>() };
    // A band of 0.02 leaves the plain one-for-one outside it, so only a sweetener (no picks here, so FAAB) brings it in.
    const r = await tradeFinder(db as unknown as HostedDb, league, A.id, { ranks, facts, band: 0.02 });
    return r.deals.flatMap((x) => [x.giveFaab ?? 0, x.getFaab ?? 0]).filter((n) => n > 0);
  };
  assert.ok((await faabOffered({ mode: "faab" })).length > 0, "a FAAB league's finder sweetens with FAAB");
  assert.deepEqual(await faabOffered({ mode: "rolling" }), [], "a rolling-waiver league trades no FAAB, so the finder never suggests it");
  assert.deepEqual(await faabOffered({ mode: "continual" }), []);
});
