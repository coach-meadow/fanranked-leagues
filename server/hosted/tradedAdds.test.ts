/**
 * Adds in a trade: a team sends some of its season's adds, both limits change when the trade goes through,
 * and a reversal gives them back (shared/hosted/tradedAdds.ts). Through the real engine on an in-memory Postgres.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedTrades, hostedTransactions } from "../../shared/models/hostedTransactions";
import { acceptTrade, processTradeWindows, proposeTrade, reverseTrade } from "./transactionEngine";
import { addsLeft, addsLeftByTeam, assertMoveAllowed, moveBudget, moveCountsFor } from "./legality";
import { tradeDollars } from "./tradeValues";
import { runWithClock } from "../lib/clock";
import { offeredKinds, tradeOfferOf, unofferedAssetProblem } from "../../shared/hosted/tradeOffer";
import { amountAssetText, tradeMoneyText } from "../../shared/hosted/trades";
import { addsUsedLabel, moveBudgetLine } from "../../shared/hosted/rules";

let uniq = 71000;
const NOON = Date.parse("2026-06-10T12:00:00-04:00"), DAY = 86_400_000;
const at = <T>(ms: number, fn: () => Promise<T>): Promise<T> => runWithClock(ms, fn);

/** Two teams, `limit` adds each a season; A has used `used` of its own. */
async function seed(o: { limit?: number; used?: number; on?: boolean } = {}) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db, n = uniq++, id = (k: string) => `${k}${n}`;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ${["a1", "b1"].map((k) => `('${id(k)}','Player ${k}','SEA','{OF}')`).join(", ")}`);
  const settings = { scoring: { format: "h2h_points" }, roster: { slots: { OF: 1, BN: 3 } }, rules: { transactions: { seasonLimit: o.limit ?? 60 } }, trades: { review: "none", tradeAdds: o.on ?? true } };
  const [league] = await d.insert(hostedLeagues).values({ name: `Adds ${n}`, kind: "dynasty", leagueType: "dynasty", mode: "season", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `ta-${n}`, state: "in_season", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values(["a", "b"].map((k, i) => ({ leagueId: league.id, name: k.toUpperCase(), userId: `u${k}`, claimToken: `ta-${k}-${n}`, draftPosition: i + 1 }))).returning();
  await d.insert(hostedRosters).values([[A, "a1"], [B, "b1"]].map(([f, p]: any) => ({ leagueId: league.id, franchiseId: f.id, playerId: id(p), slot: "OF", acquiredVia: "draft" })));
  for (let i = 0; i < (o.used ?? 0); i++) await d.insert(hostedTransactions).values({ leagueId: league.id, kind: "add", status: "executed", franchiseId: A.id, payload: {}, createdAt: new Date(NOON - DAY), executedAt: new Date(NOON - DAY) });
  const adds = (amount: number, season = 2026, from = A, to = B) => ({ kind: "adds" as const, from: from.id, to: to.id, amount, season });
  const deal = (...assets: any[]) => at(NOON, () => proposeTrade(d, { leagueId: league.id, proposerFranchiseId: A.id, assets, nowMs: NOON } as any)) as Promise<any>;
  const player = { kind: "player" as const, from: B.id, to: A.id, playerId: id("b1") };
  /** Both teams agree and the trade goes through overnight. */
  const goThrough = async (tradeId: string) => {
    await at(NOON, () => acceptTrade(d, tradeId, B.id, NOON));
    await at(NOON + DAY, () => processTradeWindows(d, league.id, NOON + DAY));
    return (await d.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)))[0];
  };
  const left = (f: any, season = 2026) => at(NOON + DAY, () => addsLeft(d, league, f.id, season));
  return { d, client, league, A, B, adds, deal, player, goThrough, left };
}
const idOf = (t: any): string => String(t.id ?? t.trade?.id ?? t.tradeId);

test("traded adds move both limits when the trade goes through, and a reversal moves them back", async () => {
  const s = await seed({ used: 4 });
  const t = idOf(await s.deal(s.adds(10), s.player));
  assert.deepEqual([await s.left(s.A), await s.left(s.B)], [56, 60], "an open offer moves nothing");
  assert.equal((await s.goThrough(t)).status, "executed");
  assert.deepEqual([await s.left(s.A), await s.left(s.B)], [46, 70]);
  const b = await at(NOON + DAY, () => moveBudget(s.d, s.league, s.A.id));
  assert.equal(moveBudgetLine(b), "4 of 50 this season");
  const [row] = await at(NOON + DAY, () => moveCountsFor(s.d, s.league, s.B.id));
  assert.deepEqual([row.limit, row.used, row.left], [70, 0, 70], "the commissioner's Move Counts reads the same limit");
  await at(NOON + 2 * DAY, () => reverseTrade(s.d, t, "c", NOON + 2 * DAY, "sent by mistake"));
  assert.deepEqual([await s.left(s.A), await s.left(s.B)], [56, 60]);
  await s.client.close?.();
});

test("a team sends only the adds it has left, counted across the whole deal", async () => {
  const s = await seed({ limit: 10, used: 4 });
  await assert.rejects(s.deal(s.adds(7), s.player), /A has 6 adds left, not the 7 adds this trade sends\./);
  await assert.rejects(s.deal(s.adds(4), s.adds(3), s.player), /has 6 adds left, not the 7 adds/);
  await assert.rejects(s.deal(s.adds(1.5), s.player), /whole number of adds/);
  await assert.rejects(s.deal(s.adds(1, 2028), s.player), /this season or next season only/);
  await assert.rejects(s.deal(s.adds(1, 2025), s.player), /this season or next season only/);
  await s.client.close?.();
});

test("a team that trades every add away can make no more, and the counts still say so", async () => {
  const s = await seed({ limit: 5 });
  await s.goThrough(idOf(await s.deal(s.adds(5), s.player)));
  const b = await at(NOON + DAY, () => moveBudget(s.d, s.league, s.A.id));
  assert.deepEqual([b.seasonLimit, b.seasonLeft, b.reason], [0, 0, "Season move limit reached (0)."]);
  assert.equal(moveBudgetLine(b), "0 of 0 this season");
  assert.equal(addsUsedLabel(b), "0 of 0 Adds Used");
  await assert.rejects(at(NOON + DAY, () => assertMoveAllowed(s.d, s.league, s.A.id)), /Season move limit reached/);
  await at(NOON + DAY, () => assertMoveAllowed(s.d, s.league, s.B.id));
  await s.client.close?.();
});

test("the adds used between the offer and the trade stop it", async () => {
  const s = await seed({ limit: 5 });
  const t = idOf(await s.deal(s.adds(5), s.player));
  await at(NOON, () => acceptTrade(s.d, t, s.B.id, NOON));
  await s.d.insert(hostedTransactions).values({ leagueId: s.league.id, kind: "add", status: "executed", franchiseId: s.A.id, payload: {}, createdAt: new Date(NOON), executedAt: new Date(NOON) });
  await at(NOON + DAY, () => processTradeWindows(s.d, s.league.id, NOON + DAY));
  const [row] = await s.d.select().from(hostedTrades).where(eq(hostedTrades.id, t));
  assert.notEqual(row.status, "executed");
  assert.deepEqual([await s.left(s.A), await s.left(s.B)], [4, 5]);
  await s.client.close?.();
});

test("next season's adds change next season only; a finished season's adds do not trade", async () => {
  const s = await seed();
  await s.goThrough(idOf(await s.deal(s.adds(12, 2027), s.player)));
  assert.deepEqual([await s.left(s.A), await s.left(s.A, 2027), await s.left(s.B, 2027)], [60, 48, 72]);
  assert.deepEqual((await at(NOON + DAY, () => addsLeftByTeam(s.d, s.league))).teams.find((t) => t.franchiseId === s.B.id), { franchiseId: s.B.id, thisSeason: 60, nextSeason: 72 });
  // After the rollover the same trade is this season's.
  assert.equal(await at(NOON + DAY, () => addsLeft(s.d, { ...s.league, seasonYear: 2027 }, s.B.id, 2027)), 72);
  const winter = Date.parse("2026-12-10T12:00:00-05:00");
  const offer = (season: number) => at(winter, () => proposeTrade(s.d, { leagueId: s.league.id, proposerFranchiseId: s.B.id, assets: [s.adds(3, season, s.B, s.A)], nowMs: winter } as any));
  await assert.rejects(offer(2026), /The 2026 season is over, so its adds cannot be traded\./);
  await offer(2027);
  await s.client.close?.();
});

test("adds are offered only with the setting on and a season limit set", async () => {
  const offer = (settings: any) => tradeOfferOf({ kind: "dynasty", leagueType: "dynasty", settings }, 2026);
  const limited = { rules: { transactions: { seasonLimit: 60 } } };
  assert.equal(offer(limited).adds, false, "off until the commissioner turns it on");
  assert.equal(offer({ trades: { tradeAdds: true } }).adds, false, "no season limit, nothing to trade");
  const on = offer({ ...limited, trades: { tradeAdds: true } });
  assert.ok(on.adds && offeredKinds(on).includes("adds"));
  assert.equal(unofferedAssetProblem(offer(limited), [{ kind: "adds" }]), "This league does not trade adds.");
  const s = await seed({ on: false });
  await assert.rejects(s.deal(s.adds(5), s.player), /This league does not trade adds\./);
  await s.client.close?.();
});

test("traded adds read the same everywhere and carry no dollars", async () => {
  assert.deepEqual([amountAssetText({ kind: "adds", amount: 1 }), amountAssetText({ kind: "adds", amount: 12 }), amountAssetText({ kind: "faab", amount: 5 }), amountAssetText({ kind: "cap_space", amount: 5 })], ["1 add", "12 adds", "$5 FAAB", "$5 cap space"]);
  assert.equal(tradeMoneyText({ kind: "adds", amount: 12, year: 2027 }), "12 adds for 2027");
  const s = await seed();
  const view = await at(NOON, () => tradeDollars(s.d, s.league, [s.adds(10, 2027), s.player] as any));
  const piece = view.teams.find((t) => t.franchiseId === s.B.id)!.gets[0];
  assert.deepEqual([piece.kind, piece.label, piece.detail], ["adds", "10 adds", "For 2027"]);
  await s.client.close?.();
});
