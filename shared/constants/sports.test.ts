import { test } from "node:test";
import assert from "node:assert/strict";
import { SPORTS, DEFAULT_SPORT, getSportDef, isInSeasonForSport, isActiveSeason, sportForMode, connectionSport, upcomingSeasonYear, sportForPath } from "./sports";
import { sleeperBaseballOn } from "./sleeperBaseball";
import { draftSeason } from "../mockDraft/dynastyPool";
import { isInSeason } from "./staleness";
import { playerSchema } from "../schema";

// ---- Baseball parity: the registry must mirror the legacy constants exactly.

test("schema position enum is exactly the union of every sport's positions", () => {
  const zodPositions = playerSchema.shape.positions.element.options;
  assert.deepEqual(
    [...zodPositions],
    [...SPORTS.baseball.positions, ...SPORTS.football.positions],
  );
});

test("baseball season window matches staleness.isInSeason for every month", () => {
  for (let m = 0; m < 12; m++) {
    const d = new Date(Date.UTC(2026, m, 15));
    assert.equal(isInSeasonForSport("baseball", d), isInSeason(d), `month ${m}`);
  }
});

// ---- Football window wraps the year boundary.

test("football season window: Sep–Jan, wrapping the year boundary", () => {
  assert.equal(isInSeasonForSport("football", new Date("2026-09-01T12:00:00Z")), true);
  assert.equal(isInSeasonForSport("football", new Date("2026-12-25T12:00:00Z")), true);
  assert.equal(isInSeasonForSport("football", new Date("2027-01-31T12:00:00Z")), true);
  assert.equal(isInSeasonForSport("football", new Date("2026-02-15T12:00:00Z")), false);
  assert.equal(isInSeasonForSport("football", new Date("2026-08-31T12:00:00Z")), false);
});

test("baseball rankedPositions mirror the legacy server literals exactly", () => {
  // POS_ORDER (seo.ts), validPositions (index.ts), sitemap slugs (seo.routes.ts)
  assert.deepEqual(
    SPORTS.baseball.rankedPositions.map((p) => p.pos),
    ["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP", "DH"],
  );
  assert.deepEqual(
    SPORTS.baseball.rankedPositions.map((p) => p.slug),
    ["c", "1b", "2b", "3b", "ss", "of", "sp", "rp", "dh"],
  );
  // The directory grouping labels (old POS_LABEL) and the consensus position
  // names (old positionNames) that buildPlayersDirectoryMeta and
  // buildConsensusPositionRankingsMeta hardcoded.
  const bySlug = new Map(SPORTS.baseball.rankedPositions.map((p) => [p.slug, p]));
  assert.equal(bySlug.get("dh")?.label, "Designated Hitter");
  assert.equal(bySlug.get("dh")?.plural, "Designated Hitters");
});

test("roster/dedicated position lists mirror the legacy client literals exactly", () => {
  // BASEBALL_ROSTER_POS (MockDraftRoom), REAL_POSITIONS (baseballMockDraftPool),
  // ESPN_REAL_POSITIONS (espn/api), the MyRankingsEditor ORDER — hitters, DH, arms.
  assert.deepEqual(
    [...SPORTS.baseball.rosterPositions],
    ["C", "1B", "2B", "3B", "SS", "OF", "DH", "SP", "RP"],
  );
  // ASSIGNABLE_POSITIONS (positionAssignment), PICKER_POSITIONS (PositionExplorer),
  // BASEBALL_DEDICATED (shared/mockDraft/roster) — no DH, no UTIL.
  assert.deepEqual(
    [...SPORTS.baseball.dedicatedPositions],
    ["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP"],
  );
  // Football has no slot-only positions: all three lists are the same six.
  assert.deepEqual([...SPORTS.football.rosterPositions], [...SPORTS.football.positions]);
  assert.deepEqual([...SPORTS.football.dedicatedPositions], [...SPORTS.football.positions]);
  for (const sport of Object.values(SPORTS)) {
    for (const p of [...sport.rosterPositions, ...sport.dedicatedPositions]) {
      assert.ok(sport.positions.includes(p), `${sport.id}: ${p} not in positions`);
    }
  }
});

// ---- Registry hygiene.

test("registry fallbacks warn once per distinct unknown key, never for null/undefined/empty", () => {
  const seen: string[] = [];
  const orig = console.warn;
  console.warn = (msg: unknown) => { seen.push(String(msg)); };
  try {
    getSportDef(null); getSportDef(undefined); getSportDef("");
    sportForMode(null); sportForMode(undefined); sportForMode("");
    connectionSport(null); connectionSport({ provider: null, sport: null }); connectionSport({ provider: "yahoo" });
    assert.equal(seen.length, 0, "no-sport-given path stays silent");
    assert.equal(getSportDef("cricket-e3").id, DEFAULT_SPORT);
    assert.equal(getSportDef("cricket-e3").id, DEFAULT_SPORT);
    assert.equal(sportForMode("no_such_mode_e3"), DEFAULT_SPORT);
    assert.equal(sportForMode("no_such_mode_e3"), DEFAULT_SPORT);
    assert.equal(connectionSport({ provider: "nosuchprovider-e3" }), "baseball");
    assert.equal(connectionSport({ provider: "nosuchprovider-e3" }), "baseball");
    assert.equal(connectionSport({ provider: "yahoo", sport: "hockey-e3" }), "baseball");
    assert.equal(seen.length, 4, seen.join(" | "));
  } finally {
    console.warn = orig;
  }
});

test("getSportDef falls back to the default sport for unknown/missing input", () => {
  assert.equal(getSportDef(null).id, DEFAULT_SPORT);
  assert.equal(getSportDef(undefined).id, DEFAULT_SPORT);
  assert.equal(getSportDef("cricket").id, DEFAULT_SPORT);
  assert.equal(getSportDef("football").id, "football");
});

test("every sport's position pages point at positions the sport defines", () => {
  for (const sport of Object.values(SPORTS)) {
    for (const page of sport.positionPages) {
      assert.ok(sport.positions.includes(page.pos), `${sport.id}: ${page.pos}`);
    }
  }
});

test("positionPages is an ordered prefix of rankedPositions for every sport", () => {
  for (const sport of Object.values(SPORTS)) {
    const rankedPos = sport.rankedPositions.map((p) => p.pos);
    assert.deepEqual(
      rankedPos.slice(0, sport.positionPages.length),
      sport.positionPages.map((p) => p.pos),
      sport.id,
    );
    for (const p of sport.rankedPositions) {
      assert.ok(sport.positions.includes(p.pos), `${sport.id}: ${p.pos}`);
    }
  }
});

test("sportForMode: legacy modes are baseball, football modes are football, unknown defaults", () => {
  assert.equal(sportForMode("season_long"), "baseball");
  assert.equal(sportForMode("dynasty"), "baseball");
  assert.equal(sportForMode("prospects"), "baseball");
  assert.equal(sportForMode("football_dynasty"), "football");
  assert.equal(sportForMode("football_dynasty_sf"), "football");
  assert.equal(sportForMode("football_redraft"), "football");
  assert.equal(sportForMode("football_rookie"), "football");
  assert.equal(sportForMode(null), DEFAULT_SPORT);
  assert.equal(sportForMode("nonsense"), DEFAULT_SPORT);
});

test("connectionSport: explicit connection.sport wins over the provider mapping", () => {
  assert.equal(connectionSport({ provider: "fantrax", sport: "football" }), "football");
  assert.equal(connectionSport({ provider: "espn", sport: "football" }), "football");
  assert.equal(connectionSport({ provider: "fantrax", sport: "baseball" }), "baseball");
  // A football-only provider with 'baseball' is the 0038 column default
  // leaking through an import that forgot to set sport (Sleeper, Aug 16-18
  // 2026), so the provider wins there. See the dedicated test below.
  assert.equal(connectionSport({ provider: "sleeper", sport: "baseball" }, { sleeperSportTrusted: false }), "football");
});

test("connectionSport: provider mapping covers rows without a sport (pre-0038 + single-sport providers)", () => {
  assert.equal(connectionSport({ provider: "sleeper" }), "football");
  assert.equal(connectionSport({ provider: "sleeper", sport: null }), "football");
  assert.equal(connectionSport({ provider: "fleaflicker" }), "football");
  assert.equal(connectionSport({ provider: "fleaflicker", sport: null }), "football");
  assert.equal(connectionSport({ provider: "mfl" }), "football");
  assert.equal(connectionSport({ provider: "mfl", sport: null }), "football");
  assert.equal(connectionSport({ provider: "yahoo" }), "baseball");
  assert.equal(connectionSport({ provider: "fantrax" }), "baseball");
  assert.equal(connectionSport({ provider: "espn", sport: null }), "baseball");
  assert.equal(connectionSport(null), "baseball");
  assert.equal(connectionSport(undefined), "baseball");
  // Unknown sport strings fall back to the provider mapping, not a crash.
  assert.equal(connectionSport({ provider: "sleeper", sport: "cricket" }), "football");
  assert.equal(connectionSport({ provider: "espn", sport: "cricket" }), "baseball");
});

test("mode strings are globally unique across sports", () => {
  const all = Object.values(SPORTS).flatMap((s) => [...s.modes]);
  assert.equal(new Set(all).size, all.length);
});

test("route prefixes are unique so sports cannot claim each other's URLs", () => {
  const prefixes = Object.values(SPORTS).map((s) => s.routePrefix);
  assert.equal(new Set(prefixes).size, prefixes.length);
});

test("lineup slot vocab: aliases resolve to declared starter slots or null; eligibility lists real positions", () => {
  for (const sport of Object.values(SPORTS)) {
    const starters = new Set(sport.lineupSlots.starterSlots);
    for (const [label, slot] of Object.entries(sport.lineupSlots.aliases)) {
      assert.equal(label, label.toUpperCase(), `${sport.id} alias ${label} must be uppercase`);
      if (slot !== null) assert.ok(starters.has(slot), `${sport.id} alias ${label} → unknown slot ${slot}`);
    }
    for (const [slot, positions] of Object.entries(sport.lineupSlots.slotEligibility)) {
      assert.ok(starters.has(slot), `${sport.id} eligibility for unknown slot ${slot}`);
      assert.ok(positions.length > 0, `${sport.id} ${slot} eligibility empty`);
    }
  }
  // The provider spellings the sync workers actually see.
  assert.equal(SPORTS.baseball.lineupSlots.aliases.DH, "UTIL");
  assert.equal(SPORTS.baseball.lineupSlots.aliases.IL, null);
  assert.equal(SPORTS.football.lineupSlots.aliases.SUPER_FLEX, "SFLEX");
  assert.equal(SPORTS.football.lineupSlots.aliases.TAXI, null);
});

// X8: the route fields the former `isFootball ? A : B` ternaries picked
// between. Values are pinned exactly so a registry edit can't silently move a
// link.
test("route fields carry the exact paths the sport ternaries used to pick", () => {
  assert.equal(SPORTS.baseball.homePath, "/");
  assert.equal(SPORTS.football.homePath, "/football");
  assert.equal(SPORTS.baseball.playerPathPrefix, "/player");
  assert.equal(SPORTS.football.playerPathPrefix, "/football/players");
  assert.equal(SPORTS.baseball.tradeCalculatorPath, "/trade");
  assert.equal(SPORTS.football.tradeCalculatorPath, "/football/trade-calculator");
  // routePrefix templating (`${routePrefix}/connections`) must keep yielding
  // the legacy unprefixed baseball URLs.
  assert.equal(`${SPORTS.baseball.routePrefix}/connections`, "/connections");
  assert.equal(`${SPORTS.football.routePrefix}/connections`, "/football/connections");
  assert.equal(`${SPORTS.baseball.routePrefix}/mock-draft-simulator`, "/mock-draft-simulator");
  assert.equal(`${SPORTS.football.routePrefix}/mock-draft-simulator`, "/football/mock-draft-simulator");
  // A registry miss (undefined / legacy callers) still resolves to baseball paths.
  assert.equal(getSportDef(undefined).playerPathPrefix, "/player");
  assert.equal(getSportDef(null).homePath, "/");
});

test("connectionSport: football-only providers are football even when the row carries the 'baseball' column default", () => {
  for (const provider of ["sleeper", "fleaflicker", "mfl"]) {
    assert.equal(connectionSport({ provider, sport: "baseball" }, { sleeperSportTrusted: false }), "football", provider);
    assert.equal(connectionSport({ provider, sport: null }), "football", provider);
    assert.equal(connectionSport({ provider, sport: "football" }), "football", provider);
  }
  // Dual-sport providers keep trusting the explicit column.
  assert.equal(connectionSport({ provider: "fantrax", sport: "football" }), "football");
  assert.equal(connectionSport({ provider: "fantrax", sport: "baseball" }), "baseball");
  assert.equal(connectionSport({ provider: "espn", sport: null }), "baseball");
});

test("isActiveSeason baseball: March 1 through November 5 inclusive (UTC day)", () => {
  const on = (iso: string) => isActiveSeason("baseball", new Date(iso));
  assert.equal(on("2026-02-28T23:59:59Z"), false);
  assert.equal(on("2026-03-01T00:00:00Z"), true);
  assert.equal(on("2026-10-03T12:00:00Z"), true, "today: the postseason is live");
  assert.equal(on("2026-11-05T23:59:59Z"), true, "latest possible World Series game");
  assert.equal(on("2026-11-06T00:00:00Z"), false);
  assert.equal(on("2026-12-25T12:00:00Z"), false);
  assert.equal(on("2028-02-29T12:00:00Z"), false, "leap day is still winter");
});

test("isActiveSeason football: August 1 through February 15, wrapping the new year", () => {
  const on = (iso: string) => isActiveSeason("football", new Date(iso));
  assert.equal(on("2026-07-31T23:59:59Z"), false);
  assert.equal(on("2026-08-01T00:00:00Z"), true);
  assert.equal(on("2026-10-03T12:00:00Z"), true);
  assert.equal(on("2026-12-31T23:59:59Z"), true);
  assert.equal(on("2027-01-01T00:00:00Z"), true);
  assert.equal(on("2027-02-15T23:59:59Z"), true);
  assert.equal(on("2027-02-16T00:00:00Z"), false);
  assert.equal(on("2027-05-01T12:00:00Z"), false);
});

test("every sport declares an active season at least as wide as its in-season months", () => {
  for (const def of Object.values(SPORTS)) {
    assert.match(def.activeSeason.start, /^\d{2}-\d{2}$/);
    assert.match(def.activeSeason.end, /^\d{2}-\d{2}$/);
    for (let m = 0; m < 12; m++) {
      const d = new Date(Date.UTC(2026, m, 15, 12));
      if (isInSeasonForSport(def.id, d)) assert.equal(isActiveSeason(def.id, d), true, `${def.id} month ${m}`);
    }
  }
});

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d, 12));

test("upcomingSeasonYear: baseball turns to next season on October 1 UTC", () => {
  assert.equal(upcomingSeasonYear("baseball", utc(2026, 9, 30)), 2026);
  assert.equal(upcomingSeasonYear("baseball", new Date(Date.UTC(2026, 9, 1, 0, 0, 0))), 2027);
  assert.equal(upcomingSeasonYear("baseball", utc(2026, 12, 31)), 2027);
  assert.equal(upcomingSeasonYear("baseball", utc(2027, 1, 1)), 2027);
  assert.equal(upcomingSeasonYear("baseball", utc(2027, 7, 15)), 2027);
});

test("upcomingSeasonYear: football keeps the current season through Feb 15 and turns Feb 16", () => {
  assert.equal(upcomingSeasonYear("football", utc(2026, 9, 10)), 2026);
  assert.equal(upcomingSeasonYear("football", utc(2026, 12, 31)), 2026);
  assert.equal(upcomingSeasonYear("football", utc(2027, 1, 1)), 2026);
  assert.equal(upcomingSeasonYear("football", utc(2027, 2, 15)), 2026);
  assert.equal(upcomingSeasonYear("football", utc(2027, 2, 16)), 2027);
});

test("draftSeason is the baseball upcoming season on every day of a year", () => {
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 86_400_000) {
    const d = new Date(t);
    const old = d.getUTCMonth() >= 9 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
    assert.equal(draftSeason(d), old, d.toISOString());
    assert.equal(upcomingSeasonYear("baseball", d), old, d.toISOString());
  }
});

test("sportForPath: football only under /football", () => {
  assert.equal(sportForPath("/football"), "football");
  assert.equal(sportForPath("/football/dynasty-rankings"), "football");
  assert.equal(sportForPath("/footballers"), "baseball");
  assert.equal(sportForPath("/dynasty-rankings"), "baseball");
  assert.equal(sportForPath("/"), "baseball");
});

test("connectionSport: a Sleeper row's own sport is believed only once the data fix has run (migration 0128)", () => {
  const trusted = { sleeperSportTrusted: true };
  // After the fix a Sleeper row that says baseball is a baseball league; every other Sleeper row stays football.
  assert.equal(connectionSport({ provider: "sleeper", sport: "baseball" }, trusted), "baseball");
  assert.equal(connectionSport({ provider: "sleeper", sport: "football" }, trusted), "football");
  assert.equal(connectionSport({ provider: "sleeper", sport: null }, trusted), "football");
  assert.equal(connectionSport({ provider: "sleeper" }, trusted), "football", "a row read without its sport stays football");
  assert.equal(connectionSport({ provider: "sleeper", sport: "cricket" }, trusted), "football");
  // The switch is Sleeper's alone: the other football-only hosts never read the column.
  assert.equal(connectionSport({ provider: "fleaflicker", sport: "baseball" }, trusted), "football");
  assert.equal(connectionSport({ provider: "mfl", sport: "baseball" }, trusted), "football");
  assert.equal(connectionSport({ provider: "fantrax", sport: "baseball" }, trusted), "baseball");
  // Used as an array callback, the index must not be read as the switch.
  assert.deepEqual([{ provider: "sleeper", sport: "football" }, { provider: "yahoo" }].map(connectionSport as (c: { provider: string; sport?: string }) => string), ["football", "baseball"]);
});

test("sleeperBaseballOn: nobody before the data fix, admins after it, everyone at launch", () => {
  const on = (isAdmin: boolean, trusted: boolean, open: boolean) => sleeperBaseballOn({ isAdmin }, { trusted, open });
  assert.equal(on(true, false, false), false);
  assert.equal(on(true, false, true), false, "opening without the data fix opens nothing");
  assert.equal(on(true, true, false), true);
  assert.equal(on(false, true, false), false);
  assert.equal(on(false, true, true), true);
});
