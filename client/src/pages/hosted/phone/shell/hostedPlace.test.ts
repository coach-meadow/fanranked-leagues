/** The hosted phone shell's place words: which spec screen, the bar, the bottom bar and the More sheet's icons. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOSTED_SPEC_IDS, hostedBarWords, hostedDockIcon, hostedMoreIcon, hostedSpecOf, hostedTabTitle, type HostedPlace } from "./hostedPlace";

const at = (o: Partial<HostedPlace>): HostedPlace => ({ tab: "team", leaguePage: null, matchup: false, report: false, teamLog: false, foKind: null, foView: null, ...o });

test("tabs to spec screens", () => {
  assert.equal(hostedSpecOf(at({ tab: "team" })), "team");
  assert.equal(hostedSpecOf(at({ tab: "players" })), "players");
  assert.equal(hostedSpecOf(at({ tab: "league" })), "league");
  assert.equal(hostedSpecOf(at({ tab: "matchups" })), "matchups");
  assert.equal(hostedSpecOf(at({ tab: "history" })), "history");
  assert.equal(hostedSpecOf(at({ tab: "chat" })), "chat");
  assert.equal(hostedSpecOf(at({ tab: "rules" })), "rules");
  assert.equal(hostedSpecOf(at({ tab: "settings" })), "settings");
  assert.equal(hostedSpecOf(at({ tab: "dynasty" })), null, "a Dynasty tab with no contract books: no spec screen");
  assert.equal(hostedSpecOf(at({ tab: "dynasty", foKind: "contract" })), "dynasty-ledger", "a contract league's Dynasty tab: the ledger");
});

test("the Front Office by kind, and the contract league's auction view", () => {
  assert.equal(hostedSpecOf(at({ tab: "front-office", foKind: "dynasty" })), "assets-ledger", "a dynasty league's Front Office: the ledger");
  assert.equal(hostedSpecOf(at({ tab: "front-office", foKind: "keeper" })), "keeper-ledger", "a Keeper or Salary Cap league's Front Office: the ledger");
  assert.equal(hostedSpecOf(at({ tab: "front-office", foKind: "contract" })), "fo-books");
  assert.equal(hostedSpecOf(at({ tab: "front-office", foKind: "contract", foView: "books" })), "fo-books");
  assert.equal(hostedSpecOf(at({ tab: "front-office", foKind: "contract", foView: "auction" })), "auction");
  assert.equal(hostedSpecOf(at({ tab: "front-office", foKind: null })), null);
});

test("League screens to spec screens; the ones the spec does not draw stay today's", () => {
  const want: Record<string, string | null> = {
    standings: "standings", trades: "trades", waivers: "waivers", power: "tables", grades: "tables", schedule: "tables",
    transactions: "activity", activity: "activity", dues: "smallscreens", members: "smallscreens", picks: "smallscreens",
    hot: "smallscreens", news: "smallscreens", cap: "cap", games: null, draft: null,
  };
  for (const [page, spec] of Object.entries(want)) assert.equal(hostedSpecOf(at({ tab: "league", leaguePage: page })), spec, page);
});

test("the trade report wins over everything, then the matchup, a League screen, the Team Log", () => {
  assert.equal(hostedSpecOf(at({ tab: "league", leaguePage: "trades", report: true })), null);
  assert.equal(hostedSpecOf(at({ tab: "matchups", matchup: true })), "matchups");
  assert.equal(hostedSpecOf(at({ tab: "league", matchup: true, leaguePage: "standings" })), "matchups");
  assert.equal(hostedSpecOf(at({ tab: "team", teamLog: true })), null);
});

test("every spec id a place can reach is one the registry knows", () => {
  const ids = new Set<string>(HOSTED_SPEC_IDS);
  for (const tab of ["team", "players", "league", "matchups", "history", "chat", "rules", "settings"]) assert.ok(ids.has(hostedSpecOf(at({ tab }))!), tab);
});

test("the bar: the section with the league under it; the team in view on Team; inner screens name themselves", () => {
  const L = "Northside Dynasty League";
  assert.deepEqual(hostedBarWords({ place: at({ tab: "team" }), leagueName: L, teamName: "Northside Nine" }), { title: "Team", sub: "Northside Nine ▾ · Northside Dynasty League" });
  assert.deepEqual(hostedBarWords({ place: at({ tab: "team" }), leagueName: L, teamName: null }), { title: "Team", sub: L }, "no team in view: the league");
  assert.deepEqual(hostedBarWords({ place: at({ tab: "players" }), leagueName: L, teamName: "Northside Nine" }), { title: "Players", sub: L });
  assert.deepEqual(hostedBarWords({ place: at({ tab: "front-office" }), leagueName: L }), { title: "Front Office", sub: L });
  assert.deepEqual(hostedBarWords({ place: at({ tab: "league", leaguePage: "standings" }), leagueName: L, screenTitle: "Standings" }), { title: "Standings", sub: L });
  assert.deepEqual(hostedBarWords({ place: at({ tab: "matchups", matchup: true }), leagueName: L, matchupWeek: 15 }), { title: "Week 15", sub: L });
  assert.deepEqual(hostedBarWords({ place: at({ report: true }), leagueName: L }), { title: "Trade Report", sub: L });
  assert.deepEqual(hostedBarWords({ place: at({ teamLog: true }), leagueName: L, teamName: "Northside Nine" }), { title: "Team Log", sub: "Northside Nine · Northside Dynasty League" });
  assert.deepEqual(hostedBarWords({ place: at({ tab: "dynasty" }), leagueName: L, rosterTab: "Keeper" }), { title: "Keeper", sub: L });
});

test("titles, dock icons and More icons in the spec's words (Title Case, no em-dashes)", () => {
  assert.equal(hostedTabTitle("history"), "League History");
  assert.equal(hostedTabTitle("front-office"), "Front Office");
  assert.equal(hostedDockIcon("team"), "team");
  assert.equal(hostedDockIcon("front-office"), "fo");
  assert.equal(hostedDockIcon("dynasty"), "fo");
  assert.equal(hostedMoreIcon("history"), "hist");
  assert.equal(hostedMoreIcon("settings"), "gear");
  assert.equal(hostedMoreIcon("inbox"), "bell");
  assert.equal(hostedMoreIcon("install"), "phone");
  for (const t of ["team", "players", "matchups", "league", "front-office", "history", "chat", "rules", "settings", "more"]) {
    const w = hostedTabTitle(t);
    assert.ok(!/[—–]/.test(w), w);
    assert.equal(w, w.split(" ").map((x) => x[0].toUpperCase() + x.slice(1)).join(" "), `Title Case: ${w}`);
  }
});
