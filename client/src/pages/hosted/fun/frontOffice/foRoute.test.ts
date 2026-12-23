import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FO_ROUTE, FO_SHARED_PARAMS, FO_VIEWS, FO_VIEW_LABEL, foRouteFor, foRouteFrom, foSearch, foViewsFor } from "./foRoute";
import { withoutHistoryParams } from "../historyRoute";
import { changesIn, steadyRows, toggleCut, toggleTarget } from "./whatIfScenario";

const params = (search: string) => Object.fromEntries(new URLSearchParams(search));

test("the Front Office's place reads from the link: its view, the season and the team; anything else is the default", () => {
  assert.deepEqual(foRouteFrom(""), DEFAULT_FO_ROUTE);
  assert.deepEqual(foRouteFrom("?tab=front-office&view=charts&season=2029&team=f1"), { view: "charts", season: 2029, team: "f1" });
  assert.deepEqual(foRouteFrom("?tab=front-office&view=waivers&season=next&team="), DEFAULT_FO_ROUTE, "a League screen's view, a word for a season and an empty team");
  assert.deepEqual(FO_VIEWS.map((v) => FO_VIEW_LABEL[v]), ["League Books", "Every Contract", "Free-Agent Market", "Free-Agent Auction", "Charts", "Team View"]);
});

test("the Free-Agent Auction is a view only where the league's auction is blind daily; a link to it anywhere else opens League Books", () => {
  assert.deepEqual(foViewsFor(true), FO_VIEWS);
  assert.deepEqual(foViewsFor(false).map((v) => FO_VIEW_LABEL[v]), ["League Books", "Every Contract", "Free-Agent Market", "Charts", "Team View"]);
  assert.deepEqual(foRouteFrom("?tab=front-office&view=auction"), { view: "auction", season: null, team: null });
  assert.equal(foRouteFor({ view: "auction", season: null, team: null }, [2027], ["f1"], foViewsFor(true)).view, "auction");
  assert.equal(foRouteFor({ view: "auction", season: null, team: null }, [2027], ["f1"], foViewsFor(false)).view, "books");
  assert.equal(foRouteFor({ view: "charts", season: null, team: null }, [2027], ["f1"], foViewsFor(false)).view, "charts");
});

test("the link says only what is not the default, on the Front Office tab, and keeps every other param", () => {
  assert.equal(foSearch("?tab=league&day=2026-10-05", DEFAULT_FO_ROUTE), "?tab=front-office&day=2026-10-05");
  assert.deepEqual(params(foSearch("?tab=front-office", { view: "team", season: 2028, team: "f2" })), { tab: "front-office", view: "team", season: "2028", team: "f2" });
  assert.deepEqual(params(foSearch("?tab=front-office&view=team&season=2028&team=f2", { view: "books", season: null, team: null })), { tab: "front-office" });
  // Arriving from a League screen: that screen's `view` is not one of this tab's, so it goes.
  assert.equal(foSearch("?tab=front-office&view=waivers", foRouteFrom("?tab=front-office&view=waivers")), "?tab=front-office");
  for (const v of FO_VIEWS) assert.deepEqual(foRouteFrom(foSearch("", { view: v, season: 2030, team: "f9" })), { view: v, season: 2030, team: "f9" }, v);
});

test("a season off the books or a team not in the league reads as none picked; this season is the default", () => {
  const seasons = [2027, 2028, 2029], teams = ["f1", "f2"];
  assert.deepEqual(foRouteFor({ view: "charts", season: 2028, team: "f2" }, seasons, teams), { view: "charts", season: 2028, team: "f2" });
  assert.deepEqual(foRouteFor({ view: "charts", season: 2024, team: "gone" }, seasons, teams), { view: "charts", season: null, team: null });
  assert.deepEqual(foRouteFor({ view: "team", season: 2027, team: null }, seasons, teams), { view: "team", season: null, team: null });
});

test("the League History hub leaves the Front Office's season and team in the link on its tab", () => {
  assert.equal(withoutHistoryParams("?tab=front-office&view=charts&season=2029&team=f1", FO_SHARED_PARAMS), null);
  assert.deepEqual(params(withoutHistoryParams("?tab=front-office&hv=trades&tseason=2024&season=2029", FO_SHARED_PARAMS)!), { tab: "front-office", season: "2029" });
});

test("a what-if's scenario: cuts and auction targets, never an extension; a second click takes a choice back", () => {
  const cut = toggleCut({}, "a");
  assert.deepEqual(cut, { cuts: ["a"] }, "the page sends no extensions (the server refuses a what-if that lists one)");
  assert.deepEqual(toggleCut(cut, "a"), { cuts: [] });
  assert.deepEqual(toggleCut({ cuts: ["b"] }, "a"), { cuts: ["b", "a"] }, "other players stay");
  assert.deepEqual([changesIn({}), changesIn({ cuts: ["a", "b"], targets: [{ playerId: "fa1", years: 1 }] })], [0, 3]);
  const one = toggleTarget({ cuts: ["b"] }, "fa1", 2);
  assert.deepEqual(one, { cuts: ["b"], targets: [{ playerId: "fa1", years: 2 }] });
  assert.deepEqual(toggleTarget(one, "fa1", 4).targets, [{ playerId: "fa1", years: 4 }]);
  assert.deepEqual(toggleTarget(one, "fa1", 2).targets, []);
});

test("a what-if keeps the team's rows where they were, and its auction targets follow", () => {
  const before = [{ playerId: "a" }, { playerId: "b" }, { playerId: "c" }];
  const sent = [{ playerId: "b", hit: 40 }, { playerId: "t1", hit: 30 }, { playerId: "c", hit: 20 }, { playerId: "t2", hit: 12 }, { playerId: "a", hit: 10 }];
  assert.deepEqual(steadyRows(before, sent).map((r) => r.playerId), ["a", "b", "c", "t1", "t2"]);
  assert.deepEqual(steadyRows(before, before), before);
});

test("Pick My Keepers: the link every Declare button of a keeper league opens, and the view it names", async () => {
  const { PICK_MY_KEEPERS_HREF, PICK_MY_KEEPERS_VIEW, KEEPER_VIEWS, KEEPER_VIEW_LABEL, foPlaceFrom } = await import("./foRoute");
  assert.equal(PICK_MY_KEEPERS_HREF, "?tab=front-office&view=mine");
  assert.deepEqual(foPlaceFrom(PICK_MY_KEEPERS_HREF, KEEPER_VIEWS), { view: PICK_MY_KEEPERS_VIEW, season: null, team: null });
  assert.equal(KEEPER_VIEW_LABEL[PICK_MY_KEEPERS_VIEW], "Pick My Keepers");
  assert.equal(KEEPER_VIEWS[0], "keepers", "the tab still opens on League Keepers");
});
