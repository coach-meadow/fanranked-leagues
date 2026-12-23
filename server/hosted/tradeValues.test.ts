import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { valueTrade, tradeDollars } from "./tradeValues";
import { tradePreview } from "./tradePreview";
import { balanceTrade } from "./tradeBalance";
import { DraftEngineError } from "./core/errors";
import { MAX_TRADE_ASSETS, TOO_MANY_ASSETS } from "../../shared/hosted/trades";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 9800;

test("valueTrade prices players off the staff board with consensus fallback, picks by round, dollars as a token, and calls the deal", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Value League", commissionerUserId: "c", teamCount: 12, seasonYear: 2027, inviteCode: `val-${uniq++}`, state: "in_season", settings: {} }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `val-a-${uniq}`, draftPosition: 1 }).returning();
  const [B] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `val-b-${uniq}`, draftPosition: 2 }).returning();
  const [pick] = await d.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2028, round: 1, originalFranchiseId: B.id, currentFranchiseId: B.id }).returning();
  const ranks = { staff: new Map([["star", 5]]), dynasty: new Map([["star", 9], ["piece", 80]]) };
  const now = new Date("2027-06-01T12:00:00Z");
  const r = await valueTrade(d, league, [
    { kind: "player", playerId: "star", from: A.id, to: B.id },
    { kind: "player", playerId: "piece", from: B.id, to: A.id },
    { kind: "pick", pickId: pick.id, from: B.id, to: A.id },
    { kind: "faab", amount: 50, from: B.id, to: A.id },
    { kind: "nonsense", from: A.id, to: B.id },
  ], { ranks, now });
  const star = r.assets.find((a) => a.id === "star")!;
  assert.equal(star.rank, 5, "staff board wins over consensus");
  assert.equal(star.value, 33.3);
  assert.equal(star.note, "staff board");
  const piece = r.assets.find((a) => a.id === "piece")!;
  assert.equal(piece.rank, 80); assert.equal(piece.note, "consensus dynasty");
  const pk = r.assets.find((a) => a.kind === "pick")!;
  assert.equal(pk.rank, 25, "Beta sits last of two by team slot, so its first-rounder projects early"); assert.equal(pk.label, "2028 R1");
  assert.match(pk.note ?? "", /projected early pick/);
  const faab = r.assets.find((a) => a.kind === "faab")!;
  assert.equal(faab.value, 1);
  assert.equal(r.assets.length, 4, "unknown asset kinds are skipped");
  const alpha = r.sides.find((s) => s.franchiseId === A.id)!;
  assert.equal(alpha.out, 33.3);
  assert.equal(alpha.in, Math.round((piece.value + pk.value + 1) * 10) / 10);
  assert.equal(r.fairness.favors, B.id);
  assert.match(r.fairness.line, /Favors Beta/);
});

test("the trade table's value, preview and balance refuse a deal past MAX_TRADE_ASSETS before any read", async () => {
  const noDb: any = new Proxy({}, { get: () => { throw new Error("read the database"); } });
  const assets = Array.from({ length: MAX_TRADE_ASSETS + 1 }, (_, i) => ({ kind: "faab", amount: 1, from: `t${i}`, to: `u${i}` }));
  const league = { id: "lg", teamCount: 12, seasonYear: 2027, settings: {} };
  const ranks = { staff: new Map(), dynasty: new Map() };
  for (const run of [() => tradeDollars(noDb, league, assets), () => tradePreview(noDb, league, assets), () => balanceTrade(noDb, league, assets as any, { ranks })]) {
    await assert.rejects(run(), (e: unknown) => e instanceof DraftEngineError && e.code === "bad_request" && e.message === TOO_MANY_ASSETS);
  }
});
