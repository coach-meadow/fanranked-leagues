/**
 * The Keeper Preview's roster for League Settings: one team's players with how each joined, this
 * season's salary, seasons kept and the keeper flag, priced by the shared preview the same way the cut prices.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { keeperPreviewRoster } from "./keeperPreview";
import { buildKeeperPreview } from "@shared/hosted/keeperPreview";
import { resetSchemaProbe } from "./schemaProbe";
import type { HostedDb } from "./core/db";

test("one team's roster: salaries from the cap league's stored rows, seasons kept from the ledger, keeper flags", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const keepers = { count: 3, costType: "salary", raisePct: 10, raiseRounding: "dollars", salaryCap: { enabled: true, amount: 260 } };
  const ledger = { k: { via: "keeper", round: null, season: 2026, kept: 1, keptTotal: 1, lockedRound: null, at: "2026-03-01T00:00:00Z", source: "lock" } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Preview", leagueType: "keeper", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "kp-1", state: "in_season", settings: { keepers, keeperLedger: ledger, draft: { format: "auction" } } }).returning();
  const [a] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: "kp-a", draftPosition: 1 }).returning();
  await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: "kp-b", draftPosition: 2 });
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: a.id, playerId: "k", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2026-03-01"), keeper: true },
    { leagueId: league.id, franchiseId: a.id, playerId: "m", slot: "minors", acquiredVia: "draft", acquiredAt: new Date("2027-03-01") },
  ]);
  await d.insert(hostedContracts).values([
    { leagueId: league.id, franchiseId: a.id, playerId: "k", salary: "40", years: 1, startSeason: 2027 },
    { leagueId: league.id, franchiseId: a.id, playerId: "m", salary: "5", years: 1, startSeason: 2027 },
  ]);
  const r = await keeperPreviewRoster(d, league, a.id);
  assert.deepEqual([r.franchiseId, r.teams.length, r.baseSeason, r.draft], [a.id, 2, 2027, "auction"]);
  const k = r.players.find((p) => p.playerId === "k")!;
  assert.deepEqual([k.salary, k.kept, k.keep], [40, 1, true]);
  const m = r.players.find((p) => p.playerId === "m")!;
  assert.deepEqual([m.salary, m.minors, m.keep], [5, true, false]);
  // The page prices them under the settings as edited: $40 kept again at 10% is $44.
  const model = buildKeeperPreview({ keepers }, r.players, { baseSeason: r.baseSeason, draft: r.draft, budget: r.budget, rounds: r.rounds });
  assert.equal(model.rows.find((x) => x.playerId === "k")!.cells[0].label, "$44");
  assert.equal(model.meter.value, "$44");
});

// ── The league's real startup draft ──────────────────────────────

/** A salary keeper league priced by last price paid (the guess reads that as an auction), with one team. */
async function lastPriceLeague(d: HostedDb, code: string) {
  const keepers = { count: 3, costType: "salary", priceBasis: "last_price" };
  const [league] = await d.insert(hostedLeagues).values({ name: "Startup", leagueType: "keeper", commissionerUserId: "c", teamCount: 1, seasonYear: 2027, inviteCode: code, state: "predraft", settings: { keepers } }).returning();
  const [team] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `${code}-a`, draftPosition: 1 }).returning();
  return { league, team };
}
const draftRow = (leagueId: string, teamId: string, extra: Record<string, unknown>) => ({ leagueId, type: "startup", mode: "slow", rounds: 23, pickClockSeconds: 3600, draftOrder: [teamId], poolFilter: { kind: "universe" }, ...extra });
const kindAndBudget = async (d: HostedDb, league: { id: string }, teamId: string) => { const r = await keeperPreviewRoster(d, league, teamId); return [r.draft, r.budget]; };

test("League Settings keepers read the league's startup draft, not a guess from the settings", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d = db as unknown as HostedDb;

  const auction = await lastPriceLeague(d, "sd-auction");
  await d.insert(hostedDraftsV2).values(draftRow(auction.league.id, auction.team.id, { format: "auction", auction: { budget: 300, minBid: 1, increment: 1, nominationClockSeconds: 30, bidClockSeconds: 30 } }));
  assert.deepEqual(await kindAndBudget(d, auction.league, auction.team.id), ["auction", 300], "an auction startup gives its own budget");

  const snake = await lastPriceLeague(d, "sd-snake");
  await d.insert(hostedDraftsV2).values(draftRow(snake.league.id, snake.team.id, {}));
  assert.deepEqual(await kindAndBudget(d, snake.league, snake.team.id), ["snake", 260], "a snake startup is a snake, though the guess says auction");

  const later = await lastPriceLeague(d, "sd-later");
  await d.insert(hostedDraftsV2).values(draftRow(later.league.id, later.team.id, { createdAt: new Date("2027-01-01T00:00:00Z") }));
  await d.insert(hostedDraftsV2).values(draftRow(later.league.id, later.team.id, { type: "reserve", rounds: 2, createdAt: new Date("2027-02-01T00:00:00Z"), format: "auction", auction: { budget: 50, minBid: 1, increment: 1, nominationClockSeconds: 30, bidClockSeconds: 30 } }));
  assert.deepEqual(await kindAndBudget(d, later.league, later.team.id), ["snake", 260], "a newer MiLB auction does not change the startup draft");

  const none = await lastPriceLeague(d, "sd-none");
  assert.deepEqual(await kindAndBudget(d, none.league, none.team.id), ["auction", 260], "no draft row: the guess from the settings");
});
