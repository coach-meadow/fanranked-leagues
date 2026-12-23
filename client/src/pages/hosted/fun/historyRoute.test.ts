import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HISTORY_ROUTE, HISTORY_PARAMS, HISTORY_VIEWS, historyRouteFrom, historySearch, hubViewsFor, legacyHistorySearch, nextHistoryRoute, routePatchOfFilters,
  seasonViewRoute, tradeFiltersOf, withoutHistoryParams, withoutReport, type HistoryRoute,
} from "./historyRoute";
import { DEFAULT_VALUE_MODE } from "@shared/hosted/tradeHistoryWalk";

const route = (r: Partial<HistoryRoute>): HistoryRoute => ({ ...DEFAULT_HISTORY_ROUTE, ...r });
const params = (search: string) => Object.fromEntries(new URLSearchParams(search));

// ── Parse ───────────────────────────────────────────────────────────────────

test("parse: an empty link is the default route", () => {
  assert.deepEqual(historyRouteFrom(""), DEFAULT_HISTORY_ROUTE);
  assert.deepEqual(historyRouteFrom("?tab=history"), DEFAULT_HISTORY_ROUTE);
  assert.deepEqual(DEFAULT_HISTORY_ROUTE, { view: "seasons", season: null, part: "final", week: null, mode: null, picks: true, tseason: null, team: null, draft: null, dview: "board" });
});

test("parse: a full seasons route", () => {
  assert.deepEqual(historyRouteFrom("?tab=history&hv=seasons&season=2024&sv=matchups"), route({ season: 2024, part: "matchups" }));
  for (const sv of ["final", "standings", "matchups", "moves"]) assert.equal(historyRouteFrom(`?hv=seasons&season=2024&sv=${sv}`).part, sv);
});

test("parse: an unknown view, a short season, a bogus tab and a tab with no season read as their defaults", () => {
  assert.equal(historyRouteFrom("?hv=bogus").view, "seasons");
  assert.equal(historyRouteFrom("?hv=Records").view, "seasons");
  assert.deepEqual(historyRouteFrom("?hv=seasons&season=25&sv=standings"), DEFAULT_HISTORY_ROUTE, "a two-digit season is no season, so the tab is Final");
  assert.deepEqual(historyRouteFrom("?hv=seasons&season=20245"), DEFAULT_HISTORY_ROUTE);
  assert.deepEqual(historyRouteFrom("?hv=seasons&season=2024&sv=bogus"), route({ season: 2024 }));
  assert.deepEqual(historyRouteFrom("?hv=seasons&sv=moves"), DEFAULT_HISTORY_ROUTE);
});

test("parse: a trades route with its mode, picks left out and a season", () => {
  assert.deepEqual(historyRouteFrom("?tab=history&hv=trades&mode=total&picks=off&tseason=2023"), route({ view: "trades", mode: "total", picks: false, tseason: 2023 }));
  assert.deepEqual(historyRouteFrom("?hv=trades&mode=bogus&picks=on&tseason=23"), route({ view: "trades" }));
});

test("parse: the trades params count only on Trades, a season only on Seasons and Records, a tab only on Seasons", () => {
  assert.deepEqual(historyRouteFrom("?hv=seasons&mode=total&picks=off&tseason=2023"), DEFAULT_HISTORY_ROUTE);
  // League History PR 8b: Records reads the year the Record Book narrows to; sv and mode stay ignored.
  assert.deepEqual(historyRouteFrom("?hv=records&season=2024&sv=moves&mode=total"), route({ view: "records", season: 2024 }));
  assert.equal(historyRouteFrom("?hv=records&season=2024&sv=moves").part, "final");
  assert.deepEqual(historyRouteFrom("?hv=records&season=24"), route({ view: "records" }), "a bad year reads as All Time");
  assert.deepEqual(historyRouteFrom("?hv=trades&season=2024&sv=moves"), route({ view: "trades" }));
});

// ── Write ───────────────────────────────────────────────────────────────────

test("historySearch always writes the tab and the view", () => {
  for (const view of HISTORY_VIEWS) assert.deepEqual(params(historySearch("", route({ view }))), { tab: "history", hv: view });
  assert.deepEqual(params(historySearch("?tab=league", DEFAULT_HISTORY_ROUTE)), { tab: "history", hv: "seasons" });
});

test("historySearch writes the season on Seasons and Records, the tab only on Seasons and the trades params only on Trades", () => {
  assert.deepEqual(params(historySearch("", route({ season: 2024, part: "moves" }))), { tab: "history", hv: "seasons", season: "2024", sv: "moves" });
  assert.deepEqual(params(historySearch("", route({ view: "trades", mode: "total", picks: false, tseason: 2023 }))), { tab: "history", hv: "trades", mode: "total", picks: "off", tseason: "2023" });
  assert.deepEqual(params(historySearch("", route({ view: "trades" }))), { tab: "history", hv: "trades" }, "the trades defaults stay out of the link");
  assert.deepEqual(params(historySearch("", route({ view: "records", season: 2024, part: "moves", mode: "total", picks: false, tseason: 2023 }))), { tab: "history", hv: "records", season: "2024" }, "no sv and no wk on Records");
  assert.deepEqual(params(historySearch("", route({ view: "records", season: 2024, part: "matchups", week: 7 }))), { tab: "history", hv: "records", season: "2024" });
  assert.deepEqual(params(historySearch("?hv=trades&mode=total&picks=off&tseason=2023&season=2024&sv=moves", route({ view: "seasons" }))), { tab: "history", hv: "seasons" }, "stale params are cleared");
});

test("historySearch drops the League screen params and keeps the rest", () => {
  assert.deepEqual(params(historySearch("?tab=league&view=records&stand=records&report=t1&day=2026-10-01", route({ view: "records" }))), { tab: "history", report: "t1", day: "2026-10-01", hv: "records" });
});

test("a canonical route survives the round trip", () => {
  const routes: HistoryRoute[] = [
    DEFAULT_HISTORY_ROUTE,
    route({ season: 2024 }),
    route({ season: 2019, part: "standings" }),
    route({ season: 2021, part: "matchups" }),
    route({ season: 2021, part: "matchups", week: 7 }),
    route({ season: 2022, part: "moves" }),
    route({ view: "records" }),
    route({ view: "records", season: 2024 }),
    route({ view: "teams" }),
    route({ view: "trades" }),
    route({ view: "trades", mode: "total" }),
    route({ view: "trades", picks: false }),
    route({ view: "trades", tseason: 2023 }),
    route({ view: "trades", mode: "team", picks: false, tseason: 2020 }),
    route({ view: "teams", team: "f1" }),
    route({ view: "teams", team: "g:abc" }),
    route({ view: "trades", team: "f2", tseason: 2024 }),
  ];
  for (const r of routes) assert.deepEqual(historyRouteFrom(historySearch("?day=2026-10-01", r)), r, JSON.stringify(r));
});

test("nextHistoryRoute: a new view starts on its default season and tab unless they are given", () => {
  const open = route({ season: 2024, part: "moves" });
  assert.deepEqual(nextHistoryRoute(open, { part: "standings" }), route({ season: 2024, part: "standings" }));
  assert.deepEqual(nextHistoryRoute(open, { season: 2023 }), route({ season: 2023, part: "moves" }), "the stepper keeps the tab");
  assert.deepEqual(nextHistoryRoute(open, { view: "records" }), route({ view: "records" }));
  assert.deepEqual(nextHistoryRoute(open, { view: "seasons" }), open, "the same view keeps its season");
  assert.deepEqual(nextHistoryRoute(route({ view: "records" }), { view: "seasons", season: 2024, part: "final" }), route({ season: 2024 }));
  assert.deepEqual(nextHistoryRoute(route({ view: "trades", mode: "total" }), { picks: false }), route({ view: "trades", mode: "total", picks: false }));
  // League History PR 8b: Records 2024 to Seasons starts the list; Teams to Records starts All Time.
  assert.deepEqual(nextHistoryRoute(route({ view: "records", season: 2024 }), { view: "seasons" }), route({}));
  assert.deepEqual(nextHistoryRoute(route({ view: "teams", team: "f1" }), { view: "records" }), route({ view: "records" }));
  assert.deepEqual(nextHistoryRoute(route({ view: "records" }), { season: 2024 }), route({ view: "records", season: 2024 }), "the Season control");
  const full = nextHistoryRoute(route({ view: "records", season: 2024 }), seasonViewRoute(2024));
  assert.deepEqual(params(historySearch("", full)), { tab: "history", hv: "seasons", season: "2024", sv: "final" }, "See full season");
});

// ── The Matchups week (League History PR 7c) ─────────────────────────────────

test("wk: read only for a season's Matchups tab, a whole week from 1 to 99", () => {
  assert.deepEqual(historyRouteFrom("?hv=seasons&season=2024&sv=matchups&wk=7"), route({ season: 2024, part: "matchups", week: 7 }));
  assert.equal(historyRouteFrom("?hv=seasons&season=2024&sv=matchups&wk=99").week, 99);
  for (const wk of ["0", "100", "07", "-1", "2.5", "x", ""]) assert.equal(historyRouteFrom(`?hv=seasons&season=2024&sv=matchups&wk=${wk}`).week, null, `wk=${wk}`);
  assert.equal(historyRouteFrom("?hv=seasons&season=2024&sv=final&wk=7").week, null, "Final has no week");
  assert.equal(historyRouteFrom("?hv=seasons&season=2024&sv=standings&wk=7").week, null);
  assert.equal(historyRouteFrom("?hv=seasons&sv=matchups&wk=7").week, null, "no season, no week");
  assert.equal(historyRouteFrom("?hv=records&season=2024&sv=matchups&wk=7").week, null, "Records has no week");
});

test("wk: written only for a season's Matchups tab", () => {
  assert.deepEqual(params(historySearch("", route({ season: 2024, part: "matchups", week: 7 }))), { tab: "history", hv: "seasons", season: "2024", sv: "matchups", wk: "7" });
  assert.deepEqual(params(historySearch("", route({ season: 2024, part: "matchups" }))), { tab: "history", hv: "seasons", season: "2024", sv: "matchups" }, "the last week stays out of the link");
  assert.deepEqual(params(historySearch("?wk=3", route({ season: 2024, part: "final", week: 7 }))), { tab: "history", hv: "seasons", season: "2024", sv: "final" }, "a stale week is cleared");
  assert.deepEqual(params(historySearch("", route({ view: "records", week: 7 }))), { tab: "history", hv: "records" });
});

test("nextHistoryRoute: a new tab, season or view starts on the last week unless one is given", () => {
  const open = route({ season: 2024, part: "matchups", week: 7 });
  assert.deepEqual(nextHistoryRoute(open, { week: 3 }), route({ season: 2024, part: "matchups", week: 3 }), "the stepper");
  assert.deepEqual(nextHistoryRoute(open, { part: "final" }), route({ season: 2024, part: "final" }));
  assert.deepEqual(nextHistoryRoute(open, { season: 2023, part: "matchups" }), route({ season: 2023, part: "matchups" }), "the season stepper keeps the tab, not the week");
  assert.deepEqual(nextHistoryRoute(open, { view: "records" }), route({ view: "records" }));
  assert.deepEqual(nextHistoryRoute(open, { season: 2024, part: "matchups" }), open, "the same place keeps its week");
  assert.deepEqual(nextHistoryRoute(route({ season: 2024 }), { part: "matchups", week: 9 }), route({ season: 2024, part: "matchups", week: 9 }), "a week link on Final");
});

// ── Old links ───────────────────────────────────────────────────────────────

test("legacyHistorySearch: Record Book, Awards and Season History open the hub", () => {
  assert.deepEqual(params(legacyHistorySearch("?tab=league&view=records")!), { tab: "history", hv: "records" });
  assert.deepEqual(params(legacyHistorySearch("?tab=league&view=awards")!), { tab: "history", hv: "records" });
  assert.deepEqual(params(legacyHistorySearch("?tab=league&view=history")!), { tab: "history", hv: "seasons" });
});

test("legacyHistorySearch: the desktop standings' Record Book view opens Records on any tab", () => {
  assert.deepEqual(params(legacyHistorySearch("?tab=league&stand=records")!), { tab: "history", hv: "records" });
  assert.deepEqual(params(legacyHistorySearch("?stand=records")!), { tab: "history", hv: "records" });
  assert.deepEqual(params(legacyHistorySearch("?tab=team&stand=records")!), { tab: "history", hv: "records" });
});

test("legacyHistorySearch: any other link is left alone", () => {
  assert.equal(legacyHistorySearch("?tab=league&view=waivers"), null);
  assert.equal(legacyHistorySearch("?tab=team&view=records"), null);
  assert.equal(legacyHistorySearch("?tab=league&stand=cats"), null);
  assert.equal(legacyHistorySearch("?tab=history&hv=records"), null);
  assert.equal(legacyHistorySearch(""), null);
});

test("legacyHistorySearch keeps every other param, the report among them", () => {
  assert.deepEqual(params(legacyHistorySearch("?tab=league&view=history&report=t9&mode=total&day=2026-10-01")!), { tab: "history", report: "t9", mode: "total", day: "2026-10-01", hv: "seasons" });
});

// ── Leaving the tab ─────────────────────────────────────────────────────────

test("withoutHistoryParams drops the hub's params and keeps the rest", () => {
  assert.deepEqual(params(withoutHistoryParams("?tab=team&hv=trades&mode=total&picks=off&tseason=2023&day=2026-10-01")!), { tab: "team", day: "2026-10-01" });
  assert.deepEqual(params(withoutHistoryParams("?tab=league&hv=seasons&season=2024&sv=moves")!), { tab: "league" });
  assert.deepEqual(params(withoutHistoryParams("?tab=league&hv=seasons&season=2024&sv=matchups&wk=7")!), { tab: "league" }, "the week goes too");
  assert.equal(withoutHistoryParams("?hv=records"), "");
});

test("withoutHistoryParams leaves the params the open tab reads too (the Front Office's season and team)", () => {
  assert.equal(withoutHistoryParams("?tab=front-office&view=charts&season=2029&team=f1", ["season", "team"]), null);
  assert.deepEqual(params(withoutHistoryParams("?tab=front-office&hv=teams&sv=moves&season=2029&team=f1", ["season", "team"])!), { tab: "front-office", season: "2029", team: "f1" });
  assert.deepEqual(params(withoutHistoryParams("?tab=team&season=2029&team=f1")!), { tab: "team" }, "any other tab drops them");
});

test("withoutHistoryParams drops every param the hub writes; the mode stays only for an open trade report", () => {
  const all = new URLSearchParams([["tab", "team"], ["report", "t1"], ...HISTORY_PARAMS.map((k) => [k, "x"] as [string, string])]).toString();
  assert.deepEqual(params(withoutHistoryParams(`?${all}`)!), { tab: "team", report: "t1", mode: "x" });
  const noReport = new URLSearchParams([["tab", "team"], ...HISTORY_PARAMS.map((k) => [k, "x"] as [string, string])]).toString();
  assert.deepEqual(params(withoutHistoryParams(`?${noReport}`)!), { tab: "team" });
});

test("withoutHistoryParams keeps the mode while a trade report is open, and answers null when nothing changes", () => {
  assert.deepEqual(params(withoutHistoryParams("?tab=team&report=t1&mode=total&hv=trades")!), { tab: "team", report: "t1", mode: "total" });
  assert.equal(withoutHistoryParams("?tab=team&report=t1&mode=total"), null);
  assert.equal(withoutHistoryParams("?tab=team&day=2026-10-01"), null);
  assert.equal(withoutHistoryParams(""), null);
});

// ── Closing a trade report ──────────────────────────────────────────────────

test("withoutReport keeps the mode over the hub's Trades view, where it is the list's filter", () => {
  assert.deepEqual(params(withoutReport("?tab=history&hv=trades&mode=total&picks=off&tseason=2023&report=t1")), { tab: "history", hv: "trades", mode: "total", picks: "off", tseason: "2023" });
  assert.equal(historyRouteFrom(withoutReport("?tab=history&hv=trades&mode=total&report=t1")).mode, "total", "the list reopens in the same mode");
});

test("withoutReport drops the mode on any other view or tab, and keeps the rest", () => {
  assert.deepEqual(params(withoutReport("?tab=history&hv=seasons&season=2024&sv=moves&report=t1&mode=total")), { tab: "history", hv: "seasons", season: "2024", sv: "moves" });
  assert.deepEqual(params(withoutReport("?tab=history&report=t1&mode=total")), { tab: "history" }, "no view is Seasons");
  assert.deepEqual(params(withoutReport("?tab=history&hv=records&report=t1&mode=total")), { tab: "history", hv: "records" });
  assert.deepEqual(params(withoutReport("?tab=league&hv=trades&report=t1&mode=total&day=2026-10-01")), { tab: "league", hv: "trades", day: "2026-10-01" }, "the Trades params count only on the History tab");
  assert.deepEqual(params(withoutReport("?tab=team&report=t1")), { tab: "team" });
  assert.equal(withoutReport("?report=t1&mode=total"), "");
});

// ── Who sees which view ─────────────────────────────────────────────────────

test("hubViewsFor: a member has every view at the route's; a visitor to a public league has the trade history alone", () => {
  for (const view of HISTORY_VIEWS) assert.deepEqual(hubViewsFor(view, true), { views: HISTORY_VIEWS, view });
  for (const view of HISTORY_VIEWS) assert.deepEqual(hubViewsFor(view, false), { views: ["trades"], view: "trades" }, view);
});

// ── Trades filters ──────────────────────────────────────────────────────────

test("tradeFiltersOf reads the route as the trade list's filters", () => {
  assert.deepEqual(tradeFiltersOf(DEFAULT_HISTORY_ROUTE), { mode: DEFAULT_VALUE_MODE, season: "all", noPicks: false, team: null });
  assert.deepEqual(tradeFiltersOf(route({ view: "trades", mode: "total", picks: false, tseason: 2023 })), { mode: "total", season: "2023", noPicks: true, team: null });
  assert.deepEqual(tradeFiltersOf(route({ view: "trades", team: "f2" })), { mode: DEFAULT_VALUE_MODE, season: "all", noPicks: false, team: "f2" });
});

test("routePatchOfFilters moves only the filters given, the defaults leaving the link", () => {
  assert.deepEqual(routePatchOfFilters({}), {});
  assert.deepEqual(routePatchOfFilters({ mode: DEFAULT_VALUE_MODE }), { mode: null });
  assert.deepEqual(routePatchOfFilters({ mode: "total" }), { mode: "total" });
  assert.deepEqual(routePatchOfFilters({ season: "all" }), { tseason: null });
  assert.deepEqual(routePatchOfFilters({ season: "2023" }), { tseason: 2023 });
  assert.deepEqual(routePatchOfFilters({ noPicks: true }), { picks: false });
  assert.deepEqual(routePatchOfFilters({ noPicks: false }), { picks: true });
  assert.deepEqual(routePatchOfFilters({ team: "f2" }), { team: "f2" });
  assert.deepEqual(routePatchOfFilters({ team: null }), { team: null });
  const r = route({ view: "trades", mode: "total", tseason: 2023, picks: false, team: "f2" });
  assert.deepEqual(tradeFiltersOf({ ...r, ...routePatchOfFilters(tradeFiltersOf(r)) }), tradeFiltersOf(r), "filters round-trip through the route");
});

test("seasonViewRoute: a link to one past season opens the Seasons view on that season's Final tab", () => {
  assert.deepEqual(seasonViewRoute(2025), { view: "seasons", season: 2025, part: "final" });
  // The link openHistory writes from the League tab (useHistoryRoute.openHistory).
  assert.equal(historySearch("?tab=league", { ...DEFAULT_HISTORY_ROUTE, ...seasonViewRoute(2025) }), "?tab=history&hv=seasons&season=2025&sv=final");
  assert.deepEqual(historyRouteFrom("?tab=history&hv=seasons&season=2025&sv=final"), route(seasonViewRoute(2025)), "and reads back as the same place");
});

// ── The team (League History PR 9c) ─────────────────────────────────────────

test("team: read and written on Teams and Trades, dropped on Seasons and Records", () => {
  assert.equal(historyRouteFrom("?tab=history&hv=teams&team=f1").team, "f1");
  assert.equal(historyRouteFrom("?tab=history&hv=trades&team=f2").team, "f2");
  assert.equal(historyRouteFrom("?tab=history&hv=teams&team=%20g%3Aabc%20").team, "g:abc", "trimmed");
  assert.equal(historyRouteFrom("?hv=seasons&team=f1").team, null);
  assert.equal(historyRouteFrom("?hv=records&team=f1").team, null);
  assert.equal(historyRouteFrom(`?hv=teams&team=${"x".repeat(201)}`).team, null, "a 201-character team reads as none");
  assert.equal(historyRouteFrom(`?hv=teams&team=${"x".repeat(200)}`).team, "x".repeat(200));
  assert.equal(historyRouteFrom("?hv=teams&team=").team, null);
  assert.deepEqual(params(historySearch("", route({ view: "teams", team: "f1" }))), { tab: "history", hv: "teams", team: "f1" });
  assert.deepEqual(params(historySearch("", route({ view: "trades", team: "f2" }))), { tab: "history", hv: "trades", team: "f2" });
  assert.deepEqual(params(historySearch("?hv=teams&team=f1", route({ view: "seasons", team: "f1" }))), { tab: "history", hv: "seasons" });
  assert.deepEqual(params(historySearch("", route({ view: "records", team: "f1" }))), { tab: "history", hv: "records" });
});

test("team: a view change resets it unless the change names it", () => {
  const card = route({ view: "teams", team: "f1" });
  assert.deepEqual(nextHistoryRoute(card, { view: "seasons", season: 2024, part: "final" }), route({ season: 2024 }));
  assert.deepEqual(nextHistoryRoute(card, { view: "trades", team: "f1" }), route({ view: "trades", team: "f1" }));
  assert.deepEqual(nextHistoryRoute(card, { team: "f2" }), route({ view: "teams", team: "f2" }), "the same view swaps the card");
  assert.deepEqual(nextHistoryRoute(card, { team: null }), route({ view: "teams" }));
  assert.deepEqual(nextHistoryRoute(route({ view: "trades", team: "f2", mode: "total" }), { view: "teams" }), route({ view: "teams", mode: "total" }), "the mode rides along as before; the team does not");
});

test("team: withoutHistoryParams drops it; closing a report over Trades keeps it", () => {
  assert.ok(HISTORY_PARAMS.includes("team"));
  assert.deepEqual(params(withoutHistoryParams("?tab=team&hv=teams&team=f1")!), { tab: "team" });
  assert.deepEqual(params(withoutReport("?tab=history&hv=trades&team=f2&report=t1")), { tab: "history", hv: "trades", team: "f2" });
});

// ── Drafts ─────────────────────────────────────────────────

test("drafts: the open draft and its tab live in the link, only on Drafts", () => {
  const open = route({ view: "drafts", draft: "s2025", dview: "teams" });
  assert.deepEqual(params(historySearch("", open)), { tab: "history", hv: "drafts", draft: "s2025", dv: "teams" });
  assert.deepEqual(historyRouteFrom("?hv=drafts&draft=s2025&dv=teams"), open);
  assert.deepEqual(historyRouteFrom("?hv=drafts&draft=nope&dv=nope"), route({ view: "drafts" }), "a bad draft opens the newest");
  assert.deepEqual(historyRouteFrom("?hv=seasons&draft=s2025&dv=teams"), DEFAULT_HISTORY_ROUTE);
  assert.deepEqual(nextHistoryRoute(open, { draft: "s2024" }), { ...open, draft: "s2024" }, "the stepper keeps the tab");
  assert.deepEqual(nextHistoryRoute(open, { view: "records" }), route({ view: "records" }));
  assert.equal(withoutHistoryParams("?tab=league&draft=s2025&dv=teams"), "?tab=league");
});
