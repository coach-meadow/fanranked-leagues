import { test } from "node:test";
import assert from "node:assert/strict";
import { isH2HFormat, isH2HLeague } from "@shared/hosted/scoringFormats";
import { isH2h } from "@shared/hosted/setup";
import { DYNASTY_MORE, FRONT_OFFICE_TAB, aliasViews, leagueTabFacts, offeredTabs, phoneDockItems, phoneMoreRows, phoneTabLayout, rosterTabLabel, tabAliases } from "./leagueTabs";
import { aliasedSearch, tabFromUrl, viewFromUrl } from "./tabParam";

const fmt = (format?: string) => ({ scoring: format ? { format } : {} });

test("head-to-head points and categories have matchups; season points and roto do not", () => {
  assert.equal(isH2HLeague(fmt("h2h_categories")), true);
  assert.equal(isH2HLeague(fmt("h2h_points")), true);
  assert.equal(isH2HLeague(fmt("points")), false);
  assert.equal(isH2HLeague(fmt("roto_5x5")), false);
  // No format saved reads as the hosted default, head-to-head categories.
  assert.equal(isH2HLeague(fmt()), true);
  assert.equal(isH2HLeague(null), true);
});

test("isH2HFormat is the one list of head-to-head formats; a missing format is not one", () => {
  assert.deepEqual(["h2h_categories", "h2h_points", "points", "roto_5x5", "", null, undefined].map(isH2HFormat), [true, true, false, false, false, false, false]);
  assert.equal(isH2h, isH2HFormat, "the setup wizard's isH2h is the same predicate");
});

test("phone bottom bar: H2H keeps Matchups, off-season swaps in Dynasty, points and roto drop the slot", () => {
  assert.deepEqual(phoneTabLayout(true, false), { bottom: ["team", "players", "matchups", "league", "more"], parked: "dynasty", moreTabs: DYNASTY_MORE });
  const off = phoneTabLayout(true, true);
  assert.deepEqual(off.bottom, ["team", "players", "dynasty", "league", "more"]);
  assert.equal(off.parked, "matchups");
  assert.deepEqual([...off.moreTabs], ["history", "chat", "rules", "settings", "matchups"]);
  for (const offseason of [false, true]) {
    const l = phoneTabLayout(false, offseason);
    assert.deepEqual(l.bottom, ["team", "players", "league", "more"]);
    assert.equal(l.parked, "dynasty");
    assert.ok(!l.moreTabs.includes("matchups"));
  }
});

test("desktop tabs drop Matchups for points and roto, and ?tab=matchups opens League", () => {
  const tabs = [{ key: "team" }, { key: "players" }, { key: "matchups" }, { key: "league" }, { key: "history" }];
  assert.deepEqual(offeredTabs(tabs, true).map((t) => t.key), ["team", "players", "matchups", "league", "history"]);
  assert.deepEqual(offeredTabs(tabs, false).map((t) => t.key), ["team", "players", "league", "history"]);
  assert.deepEqual(tabAliases(true, true, true), { draft: "league" });
  assert.deepEqual(tabAliases(false, true, true), { matchups: "league", draft: "league" });
});

test("the Front Office tab: between League and League History where the league has one; elsewhere its link opens League", () => {
  const tabs = [{ key: "team" }, { key: "league" }, { key: FRONT_OFFICE_TAB }, { key: "history" }];
  assert.deepEqual(offeredTabs(tabs, true, true, true).map((t) => t.key), ["team", "league", "front-office", "history"]);
  assert.deepEqual(offeredTabs(tabs, true, true, false).map((t) => t.key), ["team", "league", "history"]);
  assert.deepEqual(offeredTabs(tabs, true).map((t) => t.key), ["team", "league", "history"], "off unless the league says it has contracts");
  assert.deepEqual(tabAliases(true), { "front-office": "league", draft: "league" });
  assert.equal(tabAliases(true, true, true)["front-office"], undefined);
  // The link is rewritten to the tab that opens; in a contract league it is left alone.
  assert.equal(aliasedSearch("?tab=front-office", tabAliases(true), aliasViews(true)), "?tab=league");
  assert.equal(viewFromUrl(aliasViews(true), "?tab=front-office&view=charts"), null, "a Front Office view is never a League screen");
  assert.equal(aliasedSearch("?tab=front-office&view=charts", tabAliases(true, true, true), aliasViews(true)), null);
  // The phone: a More tab in a contract league, so the bottom bar lights More; no slot of its own.
  for (const h2h of [false, true]) for (const offseason of [false, true]) for (const roster of [false, true]) {
    const on = phoneTabLayout(h2h, offseason, roster, true);
    const off = phoneTabLayout(h2h, offseason, roster);
    assert.ok(on.moreTabs.includes(FRONT_OFFICE_TAB) && !on.bottom.includes(FRONT_OFFICE_TAB));
    assert.ok(!off.moreTabs.includes(FRONT_OFFICE_TAB));
    assert.deepEqual(on.bottom, off.bottom);
    assert.equal(on.parked, off.parked);
  }
});

test("the Dynasty tab: Dynasty in a dynasty league, Keeper in a keeper league, none in redraft, Guillotine or Best Ball", () => {
  assert.equal(rosterTabLabel({ leagueType: "dynasty" }), "Dynasty");
  assert.equal(rosterTabLabel({ leagueType: "keeper" }), "Keeper");
  assert.equal(rosterTabLabel({ leagueType: "redraft" }), null);
  assert.equal(rosterTabLabel({ leagueType: "redraft", settings: { guillotine: { enabled: true } } }), null);
  assert.equal(rosterTabLabel({ leagueType: "redraft", settings: { bestBallLeague: { enabled: true } } }), null);
  const tabs = [{ key: "team" }, { key: "league" }, { key: "dynasty" }, { key: "rules" }];
  assert.deepEqual(offeredTabs(tabs, true, false).map((t) => t.key), ["team", "league", "rules"]);
  assert.deepEqual(tabAliases(false, false), { matchups: "league", dynasty: "team", "front-office": "league", draft: "league" });
  for (const h2h of [false, true]) for (const offseason of [false, true]) {
    const l = phoneTabLayout(h2h, offseason, false);
    assert.equal(l.parked, null);
    assert.ok(!l.bottom.includes("dynasty") && !l.moreTabs.includes("dynasty"));
    assert.equal(l.bottom.includes("matchups"), h2h);
  }
});

test("a keeper or a dynasty league: the Front Office stands in for the Keeper or Dynasty tab, and old links to that tab open it", () => {
  const SALARY_CONTRACTS = { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 }, contracts: { enabled: true } } };
  // Which kind a league has, and whether it took the roster tab's place.
  assert.deepEqual(leagueTabFacts({ leagueType: "keeper", settings: { keepers: { count: 10 } } }), { rosterTab: null, frontOffice: "keeper", frontOfficeHome: true });
  assert.deepEqual(leagueTabFacts({ leagueType: "dynasty" }), { rosterTab: null, frontOffice: "dynasty", frontOfficeHome: true });
  assert.deepEqual(leagueTabFacts({ leagueType: "dynasty", settings: { keepers: { count: 25 } } }), { rosterTab: null, frontOffice: "keeper", frontOfficeHome: true }, "a dynasty league that keeps a set number declares keepers");
  assert.deepEqual(leagueTabFacts({ leagueType: "keeper" }), { rosterTab: null, frontOffice: "dynasty", frontOfficeHome: true }, "a keeper league with no count yet carries every player over");
  assert.deepEqual(leagueTabFacts({ leagueType: "dynasty", settings: SALARY_CONTRACTS }), { rosterTab: "Dynasty", frontOffice: "contract", frontOfficeHome: false }, "a contract league keeps both tabs it has");
  for (const settings of [undefined, { guillotine: { enabled: true } }, { bestBallLeague: { enabled: true } }]) {
    assert.deepEqual(leagueTabFacts({ leagueType: "redraft", settings }), { rosterTab: null, frontOffice: null, frontOfficeHome: false });
  }
  // The desktop strip: Front Office in, the Keeper or Dynasty tab out.
  const tabs = [{ key: "team" }, { key: "league" }, { key: FRONT_OFFICE_TAB }, { key: "history" }, { key: "dynasty" }, { key: "rules" }];
  assert.deepEqual(offeredTabs(tabs, true, false, true).map((t) => t.key), ["team", "league", "front-office", "history", "rules"]);
  // Old links: ?tab=dynasty lands on the Front Office, and the link is rewritten to say so.
  assert.deepEqual(tabAliases(true, false, true), { dynasty: "front-office", draft: "league" });
  assert.equal(aliasedSearch("?tab=dynasty", tabAliases(true, false, true), aliasViews(true)), "?tab=front-office");
  assert.equal(aliasedSearch("?tab=front-office&view=team&team=f1", tabAliases(true, false, true), aliasViews(true)), null, "a Front Office link is left alone");
  // The phone: it sits where Dynasty Management sat. In the bar in Off-Season Mode, in More the rest of the year.
  assert.deepEqual(phoneTabLayout(true, true, false, true, true), { bottom: ["team", "players", "front-office", "league", "more"], parked: "matchups", moreTabs: ["history", "chat", "rules", "settings", "matchups"] });
  assert.deepEqual(phoneTabLayout(true, false, false, true, true), { bottom: ["team", "players", "matchups", "league", "more"], parked: "front-office", moreTabs: ["history", "front-office", "chat", "rules", "settings"] });
  for (const offseason of [false, true]) {
    const l = phoneTabLayout(false, offseason, false, true, true);
    assert.deepEqual([l.bottom, l.parked], [["team", "players", "league", "more"], "front-office"]);
    assert.ok(l.moreTabs.includes(FRONT_OFFICE_TAB) && !l.moreTabs.includes("dynasty") && !l.moreTabs.includes("matchups"));
  }
});

test("?tab=draft opens the League tab on the Draft screen (TEAM-3); ?tab=matchups with no matchups opens Standings (TEAM-17)", () => {
  for (const h2h of [true, false]) {
    assert.equal(tabAliases(h2h).draft, "league");
    assert.equal(viewFromUrl(aliasViews(h2h), "?tab=draft"), "draft");
    assert.equal(aliasedSearch("?tab=draft", tabAliases(h2h), aliasViews(h2h)), "?tab=league&view=draft");
  }
  // The Draft tab is a desktop and phone tab nowhere in a season league, so offeredTabs has nothing to drop for it.
  assert.deepEqual(offeredTabs([{ key: "team" }, { key: "league" }], true).map((t) => t.key), ["team", "league"]);
  assert.equal(viewFromUrl(aliasViews(false), "?tab=matchups"), "standings");
  assert.equal(viewFromUrl(aliasViews(true), "?tab=matchups"), null, "a head-to-head league keeps its Matchups tab");
  assert.equal(aliasedSearch("?tab=matchups", tabAliases(false), aliasViews(false)), "?tab=league&view=standings");
  assert.equal(aliasedSearch("?tab=matchups", tabAliases(true), aliasViews(true)), null);
  // A link that already names a League screen keeps it; a tab the league offers is left alone.
  assert.equal(viewFromUrl(aliasViews(true), "?tab=league&view=waivers"), "waivers");
  assert.equal(viewFromUrl(aliasViews(true), "?tab=team&view=waivers"), null);
  assert.equal(aliasedSearch("?tab=team&day=2026-10-05", tabAliases(true), aliasViews(true)), null);
  // The Dynasty tab's alias (redraft) moves the tab only.
  assert.equal(aliasedSearch("?tab=dynasty", tabAliases(true, false), aliasViews(true)), "?tab=team");
  // With no window (node:test) tabFromUrl falls back without throwing.
  assert.equal(tabFromUrl(["team", "league"], "team", tabAliases(true)), "team");
});

test("phoneMoreRows: League History first, the Front Office when the bar does not hold it, then the parked tab", () => {
  const keys = (rows: { key: string }[]) => rows.map((r) => r.key);
  // In season a dynasty league's Front Office lives in More; the bar parks Dynasty there too on a head-to-head league.
  const season = phoneTabLayout(true, false, true, true, false);
  const rows = phoneMoreRows(season, { frontOffice: "dynasty", frontOfficeSub: "Every roster as assets", rosterTab: "Dynasty" });
  assert.equal(rows[0].label, "League History");
  assert.ok(keys(rows).includes(FRONT_OFFICE_TAB));
  assert.equal(rows.find((r) => r.key === FRONT_OFFICE_TAB)?.sub, "Every roster as assets");
  // Front Office in the bar: no Front Office row.
  const home = phoneTabLayout(true, true, true, true, true);
  assert.ok(home.bottom.includes(FRONT_OFFICE_TAB));
  assert.ok(!keys(phoneMoreRows(home, { frontOffice: "dynasty", frontOfficeSub: "x", rosterTab: "Dynasty" })).includes(FRONT_OFFICE_TAB));
  // No front office: only history plus the parked tab.
  const plain = phoneTabLayout(true, false);
  const p = phoneMoreRows(plain, { frontOffice: null, frontOfficeSub: null, rosterTab: "Keeper" });
  assert.deepEqual(keys(p), ["history", "dynasty"]);
  assert.equal(p[1].label, "Keeper Management");
  // Off-season mode parks Matchups.
  const off = phoneTabLayout(true, true);
  assert.equal(off.parked, "matchups");
  assert.deepEqual(keys(phoneMoreRows(off, { frontOffice: null, frontOfficeSub: null, rosterTab: null })), ["history", "matchups"]);
});

test("phoneDockItems: the layout's order in Title Case, the roster tab's own word, the chat dot on More only", () => {
  const items = phoneDockItems(phoneTabLayout(true, false), { rosterTab: "Keeper", unreadChat: true });
  assert.deepEqual(items.map((i) => i.label), ["Team", "Players", "Matchups", "League", "More"]);
  assert.equal(items.find((i) => i.key === "more")?.badge, true);
  assert.ok(items.filter((i) => i.key !== "more").every((i) => i.badge === undefined));
  const off = phoneDockItems(phoneTabLayout(true, true), { rosterTab: "Keeper", unreadChat: false });
  assert.equal(off.find((i) => i.key === "dynasty")?.label, "Keeper");
  assert.equal(off.find((i) => i.key === "more")?.badge, false);
  const notice = phoneDockItems(phoneTabLayout(true, false), { rosterTab: null, unreadChat: false, unreadInbox: true });
  assert.equal(notice.find((i) => i.key === "more")?.badge, true, "a new notice, such as a trade offer, dots More too");
});
