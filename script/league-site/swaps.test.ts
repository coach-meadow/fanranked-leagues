import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import { setSiteName } from "../../league-site/identity";
import * as brand from "../../league-site/server/swaps/brand";
import * as browserPool from "../../league-site/server/swaps/browserPool";
import * as demoLeagues from "../../league-site/server/swaps/demoLeagues";
import * as frankPreseason from "../../league-site/server/swaps/frankPreseason";
import * as frankPricing from "../../league-site/server/swaps/frankPricing";

mock.module("../../server/db.ts", { namedExports: { db: {} } });
// One season with a line, so what is real and what is not can be told apart.
const played = { hitters: [{ playerId: "a", name: "A", team: "NYY", positions: ["OF"], stats: { games: 150, pa: 600, hr: 40 } }], pitchers: [] };
const none = { hitters: [], pitchers: [] };
const getActualLines = async (season: number) => (season === 2026 ? played : none);
mock.module("../../server/players/actualLines.ts", {
  namedExports: {
    VALUE_GATE: { pa: 30, ip: 10 }, getActualLines, getRangeValueLines: async () => played, rangeSampleGate: () => ({ pa: 8, ip: 3 }),
    seasonWithValueLines: async () => ({ season: 2026, lines: played }),
  },
});
// A new site: no source of player values picked yet. script/league-site/values.test.ts has the sites that did.
mock.module("../../league-site/server/values/current.ts", { namedExports: { currentValues: async () => null, valueSeason: () => 2027 } });
mock.module("../../league-site/server/values/projections.ts", { namedExports: { projectedLines: async () => null } });
mock.module("../../server/hosted/fun/daySchedule.ts", {
  namedExports: {
    gamesBetween: async (_db: unknown, from: string, to: string) => [
      { gameDate: from, gamePk: 1, gameType: "R", homeTeamId: 10, awayTeamId: 20, homeProbableMlbam: 7, awayProbableMlbam: null },
      { gameDate: to, gamePk: 2, gameType: "W", homeTeamId: 10, awayTeamId: 20, homeProbableMlbam: null, awayProbableMlbam: null },
    ],
  },
});
const frankValues = await import("../../league-site/server/swaps/frankValues");

// The league code is typechecked against Fantasy Baseball Leagues's files, so each swap has to fit where its original does.
// Left out: constants whose type is Fantasy Baseball Leagues's own number, version or words, and the player values answer, which has no dollars
// here and no season for a projection (the draft room, its one caller, takes both as optional).
frankPricing satisfies Omit<typeof import("../../server/hosted/frankPricing"), "H2H_RATE_NOISE_WEIGHT" | "PACE_SHOW_IP">;
frankValues satisfies Omit<typeof import("../../server/hosted/frankValues"), "SEVEN_YEAR_LIVE_VERSION" | "computePublicPlayerValues">;
frankPreseason satisfies typeof import("../../server/hosted/frankPreseason");
brand satisfies Omit<typeof import("../../server/email/brand"), "FROM_ADDRESS" | "REPLY_TO">;
browserPool satisfies Pick<typeof import("../../server/lib/browserPool"), keyof typeof browserPool>;
demoLeagues satisfies Omit<typeof import("../../server/hosted/demoLeagues"), "DEMO_TITLE_PREFIX">;

const line = { playerId: "a", stats: { pa: 600, hr: 40, ip: 180 } };

test("nobody is priced, whatever lines go in", () => {
  assert.deepEqual(frankPricing.valuate([line], [line], frankPricing.DEFAULT_VALUATION_CONFIG), { hitters: [], pitchers: [] });
  assert.deepEqual(frankPricing.paceToFullSeason([line], "hitter"), []);
});

test("stats are the real ones, and nothing is projected", async () => {
  assert.equal(await frankValues.getValueLines(2026, "display"), played);
  assert.deepEqual(await frankValues.getValueLines(2026, "preseason"), none);
  assert.deepEqual(await frankValues.getValueLines(2026, "ros"), none);
  assert.equal(await frankValues.preseasonReady(2027), false);
  assert.equal((await frankValues.getStaffDynastyRankMap()).size, 0);
  assert.equal(await frankValues.getStaffDynastyEntries(), null);
  assert.equal(await frankValues.givenLeagueValues({ id: "a" }), null);
  assert.equal(await frankPreseason.getPreseasonBoard(), null);
});

test("the draft room's season stats carry lines and no dollars; its projections answer no season, which it reads as none", async () => {
  assert.deepEqual(await frankValues.computePublicPlayerValues(), {
    season: 2026, basis: "actuals", pitchers: [],
    hitters: [{ playerId: "a", name: "A", team: "NYY", positions: ["OF"], games: 150, statsYtd: played.hitters[0].stats }],
  });
  assert.equal("season" in (await frankValues.computePublicPlayerValues({ basis: "preseason" })), false);
});

test("the schedule is the real one, playoff games only when asked", async () => {
  assert.deepEqual(await frankValues.fetchProbableGames("2027-05-01", 7), [
    { date: "2027-05-01", gamePk: 1, venueId: null, venueName: null, homeTeamId: 10, awayTeamId: 20, homeProbable: 7, awayProbable: null },
  ]);
  assert.deepEqual((await frankValues.fetchProbableGames("2027-05-01", 7, { postseason: true })).map((g) => g.date), ["2027-05-01", "2027-05-07"]);
});

test("no league is a demo, whatever its settings say: it runs on the real clock and its notices go out unmarked", () => {
  const league = { id: "a", settings: { demo: { today: "2026-06-01", building: true } } };
  const notice = { type: "trade", payload: { x: 1 } };
  assert.equal(demoLeagues.isDemoLeague(league), false);
  assert.equal(demoLeagues.demoSettingsOf(league), null);
  assert.equal(demoLeagues.demoClockMs(league), null);
  assert.equal(demoLeagues.demoBuildQuiet(league.settings, 0), false);
  assert.equal(demoLeagues.asDemoNotice(notice), notice);
});

test("every league passes the job filters", () => {
  const rows = [{ settings: { demo: { today: "2026-06-01" } } }, { settings: null }];
  assert.deepEqual(demoLeagues.withoutDemo(rows), rows);
  for (const where of [demoLeagues.notDemo(), demoLeagues.notDemoLeague("league_id"), demoLeagues.notDemoSettings("settings")]) {
    assert.deepEqual(new PgDialect().sqlToQuery(where), { sql: "true", params: [] });
  }
});

test("a page is refused at once, with the code the share card route answers on", async () => {
  await assert.rejects(browserPool.withPage(async () => null), { code: "no_browser", message: "Share cards are not available on this site." });
});

test("email is from the owner's address in the site's name, and nothing goes to Fantasy Baseball Leagues", () => {
  const was = { ...process.env };
  try {
    delete process.env.EMAIL_FROM; delete process.env.ADMIN_EMAILS;
    process.env.PUBLIC_SITE_URL = "https://elm.example";
    assert.throws(() => brand.leagueFromAddress(), /EMAIL_FROM/);
    assert.equal(brand.replyToAddress(), null);
    assert.equal(brand.reportsAddress(), null);
    assert.equal(brand.REPORTS_PAGE, null);
    assert.equal(brand.pushContact(), "https://elm.example");
    Object.assign(process.env, { EMAIL_FROM: "league@elm.example", ADMIN_EMAILS: "owner@elm.example,second@elm.example" });
    setSiteName("Elm & Oak");
    assert.equal(brand.leagueFromAddress(), '"Elm & Oak" <league@elm.example>');
    assert.equal(brand.replyToAddress(), "owner@elm.example");
    assert.equal(brand.pushContact(), "mailto:owner@elm.example");
    assert.match(brand.wordmark(), />Elm &amp; Oak</);
    process.env.EMAIL_FROM = "Elm Street <league@elm.example>";
    assert.equal(brand.fromAddress(), "Elm Street <league@elm.example>");
  } finally { process.env = was; setSiteName(null); }
});
