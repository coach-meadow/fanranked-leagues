import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compactName, lastAndInitial, matchHistoryPlayers, resolveAuctionBudget, windowFromGameDays, seasonWindow, heldShare, windowAsOf,
  rowIsFresh, seasonIsFinal, pricingHash, historyPlayerRef, TRADE_VALUES_VERSION, seasonLeague, type MatchCandidate,
  TRADE_VALUES_MAX_AGE_MS, seasonsToPrice, repriceAt, type SeasonPlan,
} from "./tradeHistoryPricing";

test("names compact to letters: accents, Jr. and a Yahoo side tag drop out", () => {
  assert.equal(compactName("Ronald Acuña Jr."), "ronaldacuna");
  assert.equal(compactName("Shohei Ohtani (Pitcher)"), "shoheiohtani");
  assert.equal(compactName("J.D. Martinez"), compactName("J. D. Martinez"));
  assert.equal(compactName("Carlos Martínez"), "carlosmartinez");
  assert.deepEqual(lastAndInitial("Michael A. Taylor"), { last: "taylor", initial: "m" });
  assert.deepEqual(lastAndInitial("Vladimir Guerrero Jr."), { last: "guerrero", initial: "v" });
});

const cand = (key: string, first: string, last: string, seasons: MatchCandidate["seasons"]): MatchCandidate => ({ key, first, last, seasons });

test("matching: full name first, the side of the ball and the seasons he was moved break ties", () => {
  const candidates = [
    cand("mlb:1", "Adam", "Jones", { 2016: { H: 650 }, 2017: { H: 640 } }),
    cand("mlb:2", "Will", "Smith", { 2017: { P: 55 }, 2018: { P: 60 } }),        // the reliever
    cand("mlb:3", "Will", "Smith", { 2019: { H: 200 }, 2020: { H: 130 } }),       // the catcher
    cand("mlb:4", "Chris", "Young", { 2015: { P: 120 } }),
    cand("mlb:5", "Chris", "Young", { 2015: { H: 300 } }),
    cand("mlb:6", "Michael", "Fulmer", { 2017: { P: 164 } }),
  ];
  const got = matchHistoryPlayers([
    { ref: "y:1", name: "Adam Jones", position: "OF", seasons: [2017] },
    { ref: "y:2", name: "Will Smith", position: "RP", seasons: [2018] },
    { ref: "y:3", name: "Will Smith", position: "C", seasons: [2020] },
    { ref: "y:4", name: "Chris Young", position: "SP", seasons: [2015] },
    { ref: "y:5", name: "Mike Fulmer", position: "SP", seasons: [2017] },
    { ref: "y:6", name: "Nobody Here", position: "OF", seasons: [2017] },
  ], candidates);
  assert.equal(got.get("y:1")?.key, "mlb:1");
  assert.equal(got.get("y:2")?.key, "mlb:2");
  assert.equal(got.get("y:3")?.key, "mlb:3");
  assert.equal(got.get("y:4")?.key, "mlb:4");
  assert.equal(got.get("y:5")?.key, "mlb:6");
  assert.equal(got.get("y:5")?.how, "initial_season");
  assert.equal(got.get("y:6"), null);
});

test("matching: two players of one name in the same seasons are left unmatched, not guessed", () => {
  const got = matchHistoryPlayers([{ ref: "a", name: "Luis Garcia", position: "SP,RP", seasons: [2021] }], [
    cand("mlb:10", "Luis", "Garcia", { 2021: { P: 150 } }),
    cand("mlb:11", "Luis", "Garcia", { 2021: { P: 40 } }),
  ]);
  assert.equal(got.get("a"), null);
});

test("matching: a prospect moved before his debut matches a unique full name that debuted later", () => {
  const got = matchHistoryPlayers([{ ref: "p", name: "Fernando Tatis Jr.", position: "SS", seasons: [2016] }], [cand("x", "Fernando", "Tatis", { 2019: { H: 372 } })]);
  assert.deepEqual(got.get("p"), { key: "x", how: "name" });
  // A retired namesake who played before the move is not a debut.
  const old = matchHistoryPlayers([{ ref: "p", name: "Fernando Tatis Jr.", position: "SS", seasons: [2016] }], [cand("y", "Fernando", "Tatis", { 2010: { H: 100 } })]);
  assert.equal(old.get("p"), null);
});

test("history refs prefer the provider id", () => {
  assert.equal(historyPlayerRef({ yahooPlayerId: "10646", name: "Ronald Acuña Jr." }), "y:10646");
  assert.equal(historyPlayerRef({ name: "Ronald Acuña Jr." }), "n:ronaldacuna");
});

test("budget: the league's auction draft, then settings, then the salary cap, then an ESPN import, else $260", () => {
  assert.deepEqual(resolveAuctionBudget({}, [300]), { budget: 300, source: "auction_draft" });
  assert.deepEqual(resolveAuctionBudget({ draft: { auction: { budget: 200 } } }, [null]), { budget: 200, source: "settings" });
  assert.deepEqual(resolveAuctionBudget({ espnDraft: { auctionBudget: 400 } }), { budget: 400, source: "espn_import" });
  assert.deepEqual(resolveAuctionBudget({ faab: { budget: 100 } }), { budget: 260, source: "default" });
  // A salary league with no auction budget prices on its cap.
  assert.deepEqual(resolveAuctionBudget({ keepers: { salaryCap: { enabled: true, amount: 1000 } } }), { budget: 1000, source: "salary_cap" });
  assert.deepEqual(resolveAuctionBudget({ cap: { enabled: true, capAmount: 500 } }), { budget: 500, source: "salary_cap" });
  assert.deepEqual(resolveAuctionBudget({ keepers: { salaryCap: { enabled: false, amount: 1000 } } }), { budget: 260, source: "default" });
  // An auction's own budget still comes first.
  assert.deepEqual(resolveAuctionBudget({ draft: { auction: { budget: 300 } }, keepers: { salaryCap: { enabled: true, amount: 1000 } } }), { budget: 300, source: "settings" });
  assert.deepEqual(resolveAuctionBudget({ keepers: { salaryCap: { enabled: true, amount: 1000 } } }, [400]), { budget: 400, source: "auction_draft" });
});

test("season windows skip an overseas opener and fall back before the schedule table", () => {
  const w = windowFromGameDays(2019, [{ date: "2019-03-20", games: 1 }, { date: "2019-03-21", games: 1 }, { date: "2019-03-28", games: 15 }, { date: "2019-09-29", games: 15 }]);
  assert.deepEqual(w, { season: 2019, start: "2019-03-28", end: "2019-09-29" });
  assert.deepEqual(seasonWindow(2014), { season: 2014, start: "2014-03-30", end: "2014-09-28" });
  assert.equal(seasonWindow(2031).start, "2031-03-28");
  assert.deepEqual(windowAsOf({ season: 2026, start: "2026-03-26", end: "2026-09-27" }, "2026-06-01"), { season: 2026, start: "2026-03-26", end: "2026-06-01" });
  assert.equal(windowAsOf({ season: 2027, start: "2027-03-25", end: "2027-09-26" }, "2026-12-01"), null);
});

test("held share: days on the roster inside the window, the day he left not counted", () => {
  const w = { season: 2017, start: "2017-04-01", end: "2017-04-30" };
  assert.equal(heldShare(w, "2017-01-01", null), 1);
  assert.equal(heldShare(w, "2017-04-16", null), 15 / 30);
  assert.equal(heldShare(w, "2017-01-01", "2017-04-16"), 15 / 30);
  assert.equal(heldShare(w, "2017-05-02", null), 0);
  assert.equal(heldShare(w, "2016-05-02", "2017-03-01"), 0);
});

test("stored rows: served while the pricing matches and the season is final or fresh", () => {
  const hash = pricingHash({ cfg: { teams: 10, cats: ["hr"] }, budget: 260, h2h: true });
  assert.equal(hash, pricingHash({ cfg: { cats: ["hr"], teams: 10 }, budget: 260, h2h: true }), "key order does not matter");
  assert.notEqual(hash, pricingHash({ cfg: { teams: 10, cats: ["hr"] }, budget: 300, h2h: true }));
  const now = Date.parse("2026-09-27T12:00:00Z");
  const base = { v: TRADE_VALUES_VERSION, hash, dollars: {}, computedAt: "2026-09-27T01:00:00Z" } as any;
  assert.equal(rowIsFresh({ ...base, final: true, computedAt: "2020-01-01T00:00:00Z" }, hash, now), true);
  assert.equal(rowIsFresh({ ...base, final: false }, hash, now), true);
  assert.equal(rowIsFresh({ ...base, final: false, computedAt: "2026-09-25T00:00:00Z" }, hash, now), false);
  assert.equal(rowIsFresh({ ...base, final: true }, "other", now), false);
  assert.equal(seasonIsFinal({ season: 2026, start: "2026-03-26", end: "2026-09-27" }, "2026-09-27"), false);
  assert.equal(seasonIsFinal({ season: 2025, start: "2025-03-27", end: "2025-09-28" }, "2026-09-27"), true);
});

test("seasonLeague: an imported season's categories, format and team count over today's settings", () => {
  const league = { id: "l", teamCount: 10, settings: { scoring: { format: "h2h_categories", categories: ["R", "OBP"] }, roster: { slots: { OF: 3 } } } };
  const s = seasonLeague(league, { categories: ["R", "3B", "BB"], format: "roto", teams: 12 });
  assert.equal(s.teamCount, 12);
  assert.deepEqual(s.settings.scoring.categories, ["R", "3B", "BB"]);
  assert.equal(s.settings.scoring.format, "roto");
  assert.deepEqual(s.settings.roster, league.settings.roster);
  assert.deepEqual(league.settings.scoring.categories, ["R", "OBP"], "today's settings untouched");
  assert.equal(seasonLeague(league, null), league);
  assert.equal(seasonLeague(league, { categories: [], format: null, teams: null }), league);
});

// ── Freshness and the build's plan ───────────────────────────────────────────────

const H20 = 20 * 3_600_000;

test("rowIsFresh: an open row is fresh for just under TRADE_VALUES_MAX_AGE_MS, the default", () => {
  assert.equal(TRADE_VALUES_MAX_AGE_MS, H20);
  const now = Date.parse("2026-10-14T12:00:00Z");
  const row = (agoMs: number) => ({ v: TRADE_VALUES_VERSION, hash: "h", dollars: {}, final: false, computedAt: new Date(now - agoMs).toISOString() });
  assert.equal(rowIsFresh(row(TRADE_VALUES_MAX_AGE_MS - 1), "h", now), true);
  assert.equal(rowIsFresh(row(TRADE_VALUES_MAX_AGE_MS), "h", now), false);
  assert.equal(rowIsFresh(row(TRADE_VALUES_MAX_AGE_MS - 1), "h", now, TRADE_VALUES_MAX_AGE_MS), rowIsFresh(row(TRADE_VALUES_MAX_AGE_MS - 1), "h", now));
});

test("seasonsToPrice: stale past seasons and the current season after Opening Day, nothing fresh, future or unbegun", () => {
  const plan: SeasonPlan[] = [
    { season: 2023, fresh: true, future: false, start: null },
    { season: 2024, fresh: false, future: false, start: "2024-03-20" },
    { season: 2025, fresh: false, future: false, start: null },
    { season: 2026, fresh: false, future: false, start: "2026-03-26" },
    { season: 2027, fresh: false, future: false, start: "2027-03-25" },
    { season: 2099, fresh: false, future: true, start: null },
  ];
  assert.deepEqual(seasonsToPrice(plan, "2026-10-14"), [2024, 2026]);
  assert.deepEqual(seasonsToPrice(plan, "2026-03-25"), [2024], "the current season before Opening Day has no lines yet");
  assert.deepEqual(seasonsToPrice([], "2026-10-14"), []);
});

test("repriceAt: the earliest open row's age-out, the current year's Opening Day while it is ahead, else null", () => {
  const now = Date.parse("2026-10-14T12:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  const open = (at: string) => ({ final: false, computedAt: at });
  const shut = { final: true, computedAt: "2026-01-01T00:00:00.000Z" };
  const present = { missing: false, start: "2026-03-26" };
  assert.equal(repriceAt([shut, shut], present, now), null, "all final, current priced");
  assert.equal(repriceAt([shut, open("2026-10-14T02:00:00.000Z")], present, now), iso(Date.parse("2026-10-14T02:00:00.000Z") + H20));
  assert.equal(repriceAt([open("2026-10-14T05:00:00.000Z"), open("2026-10-13T23:00:00.000Z")], present, now), iso(Date.parse("2026-10-13T23:00:00.000Z") + H20), "the earlier row");
  const winter = Date.parse("2027-01-10T12:00:00Z");
  assert.equal(repriceAt([shut], { missing: true, start: "2027-03-25" }, winter), "2027-03-25T00:00:00.000Z", "the current year is missing and Opening Day is ahead");
  assert.equal(repriceAt([shut], { missing: true, start: "2026-03-26" }, now), iso(now + H20), "Opening Day passed: due again in 20 hours");
  assert.equal(repriceAt([open("2026-10-14T02:00:00.000Z")], { missing: true, start: "2026-03-26" }, now), iso(Date.parse("2026-10-14T02:00:00.000Z") + H20), "the minimum with the rows");
  assert.equal(repriceAt([shut], present, now), null, "a missing past year is not passed in and never counts");
  assert.equal(repriceAt([{ final: false, computedAt: "garbled" }], present, now), iso(now), "an unreadable computedAt is stale now");
});
