/**
 * Setup tiers, scoring and transactions: tiers are cumulative; Medium and Advanced
 * set their own points; Simple and Medium have no adds, drops or trades; Advanced toggles both (off
 * by default). Enforcement keys ONLY off a stored setupTier, so CSCC (aec14462, prod settings copied
 * below verbatim, no setupTier) keeps its moves and trades exactly as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { resetSchemaProbe } from "../schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { submitWaiverClaim, proposeTrade } from "../transactionEngine";
import { addPlayer } from "../rosterEngine";
import { DraftEngineError } from "../core/errors";
import { movesOpen } from "./freeAgency";
import { PLAYOFF_DRAFT_WEIGHTS, validateGameSection } from "./kinds";
import {
  STANDARD_POINTS, applySetupTier, resolveTierPatch, tierTransactionBlock, tierAllowsCustomPoints, tierChosen,
} from "../../../shared/hosted/playoffDraftTiers";
import { pickRuleFor } from "../../../shared/hosted/draftLegality";

const CSCC_GAME = {
  kind: "playoff_draft", format: "points", rounds: 12, lineups: "starters",
  teamIds: [111, 112, 114, 117, 119, 135, 139, 143, 144, 145, 147, 158],
  weights: { L: -2, R: 1, W: 4, "1B": 1, "2B": 2, "3B": 3, BB: 1, ER: -2, HR: 4, IP: 1, QS: 3, SB: 2, SV: 5, HBP: 1, HLD: 3, H_P: -0.5, K_B: -0.5, K_P: 1, RBI: 1, BB_P: -0.5 },
  categories: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"],
  multipliers: { DS: 1, WC: 1, WS: 2, LCS: 1.5 },
};

test("CSCC (prod settings, no setupTier): no tier block on moves or trades; moves stay open as today; every control shows as before", () => {
  assert.equal(tierChosen(CSCC_GAME), false);
  assert.equal(tierTransactionBlock("playoff_draft", CSCC_GAME, "moves"), null);
  assert.equal(tierTransactionBlock("playoff_draft", CSCC_GAME, "trades"), null);
  assert.equal(movesOpen(CSCC_GAME), true, "no moves key = open, same as main");
  assert.equal(tierAllowsCustomPoints(CSCC_GAME), true);
  assert.equal(pickRuleFor("playoff_draft", { game: CSCC_GAME }), null, "draft pick rule unchanged");
});

test("CSCC: a settings save without a tier passes through untouched, before and after the draft, whatever it carries", () => {
  const patches = [
    { ...CSCC_GAME },
    { moves: "none" },
    { moves: "open" },
    { weights: { ...CSCC_GAME.weights, HR: 6 } },
    { trades: "open" },
  ];
  for (const p of patches) for (const started of [false, true]) {
    const r = resolveTierPatch(CSCC_GAME, p, started);
    assert.equal(r.error, null);
    assert.deepEqual(r.game, p, `${JSON.stringify(p)} started=${started}`);
  }
});

test("standard points match the server's Playoff Draft defaults", () => {
  assert.deepEqual(STANDARD_POINTS, PLAYOFF_DRAFT_WEIGHTS);
});

test("tier blocks: Simple and Medium refuse moves and trades; Advanced follows its toggles", () => {
  for (const tier of ["simple", "medium"]) {
    const g = { setupTier: tier, moves: "none", trades: "none" };
    assert.match(String(tierTransactionBlock("playoff_draft", g, "moves")), /no adds or drops/);
    assert.match(String(tierTransactionBlock("playoff_draft", g, "trades")), /no trades/);
    // Even a stray "open" never opens a Simple or Medium league.
    assert.ok(tierTransactionBlock("playoff_draft", { ...g, moves: "open", trades: "open" }, "moves"));
    assert.ok(tierTransactionBlock("playoff_draft", { ...g, moves: "open", trades: "open" }, "trades"));
  }
  const adv = { setupTier: "advanced", moves: "none", trades: "none" };
  assert.match(String(tierTransactionBlock("playoff_draft", adv, "moves")), /adds and drops turned off/);
  assert.match(String(tierTransactionBlock("playoff_draft", adv, "trades")), /trades turned off/);
  assert.equal(tierTransactionBlock("playoff_draft", { ...adv, moves: "open" }, "moves"), null);
  assert.equal(tierTransactionBlock("playoff_draft", { ...adv, trades: "open" }, "trades"), null);
  assert.equal(tierTransactionBlock("dynasty", { setupTier: "simple" }, "trades"), null, "other kinds never");
  assert.equal(tierAllowsCustomPoints({ setupTier: "simple" }), false);
  assert.equal(tierAllowsCustomPoints({ setupTier: "medium" }), true);
});

test("resolveTierPatch after the draft: Advanced toggles change; Simple and Medium refuse to open; Simple refuses new points, Medium takes them", () => {
  const slots = { C: 1, OF: 2, SP: 1, BN: 0 };
  const adv = applySetupTier({ setupTier: "advanced", rosterSlots: slots }).game;
  const on = resolveTierPatch(adv, { ...adv, moves: "open", trades: "open" }, true);
  assert.equal(on.error, null); assert.equal(on.game.moves, "open"); assert.equal(on.game.trades, "open");
  const simple = applySetupTier({ setupTier: "simple", rounds: 10 }).game;
  assert.equal(resolveTierPatch(simple, { ...simple, moves: "open" }, true).status, 409);
  assert.equal(resolveTierPatch(simple, { ...simple, weights: { ...STANDARD_POINTS, HR: 9 } }, true).status, 409);
  assert.equal(resolveTierPatch(simple, { ...simple }, true).error, null, "an unchanged save is fine");
  const medium = applySetupTier({ setupTier: "medium", positionLimits: { maxHitters: 6, maxPitchers: 4 } }).game;
  assert.equal(resolveTierPatch(medium, { ...medium, trades: "open" }, true).status, 409);
  const pts = resolveTierPatch(medium, { ...medium, weights: { ...STANDARD_POINTS, HR: 9 } }, true);
  assert.equal(pts.error, null); assert.equal(pts.game.weights.HR, 9);
  // Before the draft, switching Medium to Simple resets points and closes moves.
  const sw = resolveTierPatch({ ...medium, weights: { ...STANDARD_POINTS, HR: 9 } }, { setupTier: "simple", rounds: 10 }, false);
  assert.equal(sw.error, null); assert.deepEqual(sw.game.weights, STANDARD_POINTS); assert.equal(sw.game.moves, "none"); assert.equal(sw.game.trades, "none");
});

let uniq = 7100;
async function seed(db: any, game: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Tier Tx", commissionerUserId: "commish", teamCount: 2, seasonYear: 2026, inviteCode: `ttx-${uniq++}`,
    state: "in_season", kind: "playoff_draft", mode: "postseason", settings: { game },
  } as any).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `ttx-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  await addPlayer(db, league.id, fs[0].id, "a-1", { season: 2026 });
  await addPlayer(db, league.id, fs[1].id, "b-1", { season: 2026 });
  return { league, fs };
}
const tierMsg = (e: any) => /leagues have no|turned off/.test(String(e?.message ?? ""));
const claim = (db: any, league: any, f: any) => submitWaiverClaim(db, { leagueId: league.id, franchiseId: f.id, playerId: "fa-1", dropPlayerId: "a-1", bid: 0, processAfterMs: Date.UTC(2026, 9, 2) });
const trade = (db: any, league: any, fs: any[]) => proposeTrade(db, { leagueId: league.id, proposerFranchiseId: fs[0].id, assets: [{ kind: "player", playerId: "a-1", from: fs[0].id, to: fs[1].id }, { kind: "player", playerId: "b-1", from: fs[1].id, to: fs[0].id }] as any, nowMs: Date.UTC(2026, 9, 2) });
async function outcome(p: Promise<any>) { try { await p; return "ok"; } catch (e: any) { return tierMsg(e) ? "tier" : `other:${e?.code}`; } }

test("engine: a CSCC-shaped league is never refused by the tier gate (claims and trades reach the same checks as before)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe(); // another file in this process may have probed its own database
  const { league, fs } = await seed(db, CSCC_GAME);
  const c = await outcome(claim(db, league, fs[0])), t = await outcome(trade(db, league, fs));
  assert.notEqual(c, "tier");
  assert.notEqual(t, "tier");
});

test("engine: Simple and Medium refuse claims and trades; the commissioner's claim for a team still goes through the tier gate", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe(); // another file in this process may have probed its own database
  for (const game of [applySetupTier({ ...CSCC_GAME, setupTier: "simple" }).game, applySetupTier({ ...CSCC_GAME, setupTier: "medium", positionLimits: { maxHitters: 8, maxPitchers: 4 } }).game]) {
    const { league, fs } = await seed(db, game);
    await assert.rejects(claim(db, league, fs[0]), (e: DraftEngineError) => e.code === "not_allowed" && /no adds or drops/.test(e.message));
    await assert.rejects(trade(db, league, fs), (e: DraftEngineError) => e.code === "not_allowed" && /no trades/.test(e.message));
    const byCommish = await outcome(submitWaiverClaim(db, { leagueId: league.id, franchiseId: fs[0].id, playerId: "fa-2", dropPlayerId: "a-1", bid: 0, processAfterMs: Date.UTC(2026, 9, 2), byCommissioner: true }));
    assert.notEqual(byCommish, "tier");
  }
});

test("engine: Advanced follows its toggles", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe(); // another file in this process may have probed its own database
  const base = { ...CSCC_GAME, setupTier: "advanced", rosterSlots: { C: 1, OF: 2, SP: 1, BN: 1 } };
  const off = await seed(db, applySetupTier(base).game);
  assert.equal(await outcome(claim(db, off.league, off.fs[0])), "tier");
  assert.equal(await outcome(trade(db, off.league, off.fs)), "tier");
  const on = await seed(db, applySetupTier({ ...base, moves: "open", trades: "open" }).game);
  assert.notEqual(await outcome(claim(db, on.league, on.fs[0])), "tier");
  assert.notEqual(await outcome(trade(db, on.league, on.fs)), "tier");
});
