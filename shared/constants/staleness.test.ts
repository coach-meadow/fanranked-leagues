import { test } from "node:test";
import assert from "node:assert/strict";
import {
  freshnessQuickPicks,
  freshnessRange,
  freshnessSelection,
  inConsensus,
  votesOnBoard,
  isSourceStale,
  isSourceStaleForModes,
  isInSeason,
  redraftListCutoff,
  sourceAgeDays,
  stalenessWindowDays,
  IN_SEASON_STALENESS_DAYS,
  OFF_SEASON_STALENESS_DAYS,
  SOURCE_STALENESS_DAYS,
} from "./staleness";

const DAY_MS = 24 * 60 * 60 * 1000;

// Two reference "now"s: one mid-season (May), one mid-off-season (January).
const IN_SEASON_NOW = new Date("2026-05-21T12:00:00Z");
const OFF_SEASON_NOW = new Date("2026-01-15T12:00:00Z");

test("isSourceStale is false for null/undefined (no signal yet)", () => {
  assert.equal(isSourceStale(null, IN_SEASON_NOW), false);
  assert.equal(isSourceStale(undefined, OFF_SEASON_NOW), false);
});

test("isInSeason: Apr 1 – Oct 31 in-season, otherwise off-season", () => {
  assert.equal(isInSeason(new Date("2026-03-31T12:00:00Z")), false); // off-season
  assert.equal(isInSeason(new Date("2026-04-01T12:00:00Z")), true); // season starts
  assert.equal(isInSeason(new Date("2026-07-04T12:00:00Z")), true);
  assert.equal(isInSeason(new Date("2026-10-31T12:00:00Z")), true);
  assert.equal(isInSeason(new Date("2026-11-01T12:00:00Z")), false); // off-season
  assert.equal(isInSeason(new Date("2026-12-25T12:00:00Z")), false);
});

test("stalenessWindowDays is 30 in-season and 180 off-season", () => {
  assert.equal(stalenessWindowDays(IN_SEASON_NOW), IN_SEASON_STALENESS_DAYS);
  assert.equal(stalenessWindowDays(IN_SEASON_NOW), 30);
  assert.equal(stalenessWindowDays(OFF_SEASON_NOW), OFF_SEASON_STALENESS_DAYS);
  assert.equal(stalenessWindowDays(OFF_SEASON_NOW), 180);
});

test("a 90-day-old source is stale in-season but still aggregates off-season", () => {
  const inSeasonOld = new Date(IN_SEASON_NOW.getTime() - 90 * DAY_MS);
  assert.equal(isSourceStale(inSeasonOld, IN_SEASON_NOW), true); // > 30
  const offSeasonOld = new Date(OFF_SEASON_NOW.getTime() - 90 * DAY_MS);
  assert.equal(isSourceStale(offSeasonOld, OFF_SEASON_NOW), false); // < 180
});

test("a 200-day-old source is stale even off-season (past 180)", () => {
  const old = new Date(OFF_SEASON_NOW.getTime() - 200 * DAY_MS);
  assert.equal(isSourceStale(old, OFF_SEASON_NOW), true);
});

test("threshold edges: exactly at the window is not stale, one ms past is", () => {
  // in-season (30d)
  const at30 = new Date(IN_SEASON_NOW.getTime() - 30 * DAY_MS);
  assert.equal(isSourceStale(at30, IN_SEASON_NOW), false);
  assert.equal(isSourceStale(new Date(at30.getTime() - 1), IN_SEASON_NOW), true);
  // off-season (180d)
  const at180 = new Date(OFF_SEASON_NOW.getTime() - 180 * DAY_MS);
  assert.equal(isSourceStale(at180, OFF_SEASON_NOW), false);
  assert.equal(isSourceStale(new Date(at180.getTime() - 1), OFF_SEASON_NOW), true);
});

test("isSourceStale accepts ISO strings", () => {
  const oldIso = new Date(IN_SEASON_NOW.getTime() - 31 * DAY_MS).toISOString();
  assert.equal(isSourceStale(oldIso, IN_SEASON_NOW), true);
  const recentIso = new Date(IN_SEASON_NOW.getTime() - 1 * DAY_MS).toISOString();
  assert.equal(isSourceStale(recentIso, IN_SEASON_NOW), false);
});

test("season transition: an off-season list goes stale once the season starts", () => {
  // Source last changed Feb 20 (off-season). On Mar 31 it still aggregates
  // (39 days < 180); on Apr 1 the window snaps to 30 and it's stale.
  const lastChanged = new Date("2026-02-20T12:00:00Z");
  assert.equal(isSourceStale(lastChanged, new Date("2026-03-31T12:00:00Z")), false);
  assert.equal(isSourceStale(lastChanged, new Date("2026-04-01T12:00:00Z")), true);
});

test("mode-aware in-season: dynasty and prospects get 90d, season_long 30d", () => {
  assert.equal(stalenessWindowDays(IN_SEASON_NOW, "dynasty"), 90);
  assert.equal(stalenessWindowDays(IN_SEASON_NOW, "prospects"), 90);
  assert.equal(stalenessWindowDays(IN_SEASON_NOW, "season_long"), 30);
  const sixtyDaysAgo = new Date(IN_SEASON_NOW.getTime() - 60 * DAY_MS);
  assert.equal(isSourceStale(sixtyDaysAgo, IN_SEASON_NOW, "dynasty"), false);
  assert.equal(isSourceStale(sixtyDaysAgo, IN_SEASON_NOW, "prospects"), false);
  assert.equal(isSourceStale(sixtyDaysAgo, IN_SEASON_NOW, "season_long"), true);
  const hundredDaysAgo = new Date(IN_SEASON_NOW.getTime() - 100 * DAY_MS);
  assert.equal(isSourceStale(hundredDaysAgo, IN_SEASON_NOW, "prospects"), true);
  // Off-season the mode doesn't matter — everything widens to 180.
  assert.equal(stalenessWindowDays(OFF_SEASON_NOW, "prospects"), 180);
  assert.equal(SOURCE_STALENESS_DAYS, 30);
});

test("football modes use the football season window (Sep–Jan)", () => {
  const JULY = new Date("2026-07-15T12:00:00Z"); // baseball in-season, football off-season
  const OCTOBER = new Date("2026-10-15T12:00:00Z"); // in-season for both sports
  assert.equal(stalenessWindowDays(JULY, "football_dynasty"), 180);
  assert.equal(stalenessWindowDays(JULY, "football_redraft"), 180);
  assert.equal(stalenessWindowDays(JULY, "football_rookie"), 180);
  assert.equal(stalenessWindowDays(OCTOBER, "football_dynasty"), 90); // dynasty cadence, any sport
  assert.equal(stalenessWindowDays(OCTOBER, "football_dynasty_sf"), 90);
  assert.equal(stalenessWindowDays(OCTOBER, "football_redraft"), 30);
  // Rookie lists publish monthly — dynasty cadence, so the wide window.
  assert.equal(stalenessWindowDays(OCTOBER, "football_rookie"), 90);
  // January: football still in-season (wraps the year), baseball is not.
  assert.equal(stalenessWindowDays(OFF_SEASON_NOW, "football_redraft"), 30);
  assert.equal(stalenessWindowDays(OFF_SEASON_NOW, "football_rookie"), 90);
  assert.equal(stalenessWindowDays(OFF_SEASON_NOW, "dynasty"), 180);
  // February: off-season for both sports.
  assert.equal(stalenessWindowDays(new Date("2026-02-15T12:00:00Z"), "football_dynasty"), 180);
});

test("isSourceStaleForModes: stale only when every supported mode's window expired", () => {
  const sixtyDaysAgo = new Date(IN_SEASON_NOW.getTime() - 60 * DAY_MS);
  assert.equal(isSourceStaleForModes(sixtyDaysAgo, ["dynasty"], IN_SEASON_NOW), false);
  assert.equal(isSourceStaleForModes(sixtyDaysAgo, ["prospects"], IN_SEASON_NOW), false);
  assert.equal(isSourceStaleForModes(sixtyDaysAgo, ["season_long"], IN_SEASON_NOW), true);
  assert.equal(isSourceStaleForModes(sixtyDaysAgo, ["season_long", "dynasty"], IN_SEASON_NOW), false);
});

test("redraft cutoff: from Nov 1 2026 a season_long list must date from Oct 6 on", () => {
  const now = new Date("2026-11-04T12:00:00Z");
  assert.equal(isSourceStale(new Date("2026-10-05T18:00:00Z"), now, "season_long"), true);
  assert.equal(isSourceStale(new Date("2026-09-30T00:00:00Z"), now, "season_long"), true);
  assert.equal(isSourceStale(new Date("2026-10-06T00:00:00Z"), now, "season_long"), false);
  assert.equal(isSourceStale(new Date("2026-10-16T16:00:00Z"), now, "season_long"), false);
  assert.equal(isSourceStale(new Date("2026-10-30T00:00:00Z"), now, "season_long"), false);
});

test("redraft cutoff: only baseball redraft, and only from Nov 1 2026", () => {
  const before = new Date("2026-10-31T23:00:00Z");
  const after = new Date("2026-11-01T00:00:00Z");
  const augList = new Date("2026-08-15T00:00:00Z");
  assert.equal(redraftListCutoff(before, "season_long"), null);
  assert.equal(isSourceStale(augList, new Date("2026-09-01T00:00:00Z"), "season_long"), false);
  assert.equal(isSourceStale(augList, after, "season_long"), true);
  assert.equal(redraftListCutoff(after, "football_redraft"), null);
  for (const mode of ["dynasty", "prospects", undefined]) {
    assert.equal(redraftListCutoff(after, mode), null);
    assert.equal(isSourceStale(augList, after, mode), false);
  }
  assert.equal(isSourceStale(null, after, "season_long"), false, "no signal stays not stale");
});

test("redraft cutoff: holds through Mar 31, rolls each off-season, stops in season", () => {
  assert.deepEqual(redraftListCutoff(new Date("2027-01-15T00:00:00Z"), "season_long"), new Date("2026-10-06T00:00:00Z"));
  assert.deepEqual(redraftListCutoff(new Date("2027-03-31T12:00:00Z"), "season_long"), new Date("2026-10-06T00:00:00Z"));
  assert.equal(redraftListCutoff(new Date("2027-04-01T00:00:00Z"), "season_long"), null);
  assert.equal(redraftListCutoff(new Date("2027-10-15T00:00:00Z"), "season_long"), null);
  assert.deepEqual(redraftListCutoff(new Date("2027-11-01T00:00:00Z"), "season_long"), new Date("2027-10-06T00:00:00Z"));
});

test("redraft cutoff: a position board's lists are one-year lists too", () => {
  const jan = new Date("2027-01-15T00:00:00Z");
  assert.deepEqual(redraftListCutoff(jan, "season_long_c"), new Date("2026-10-06T00:00:00Z"));
  assert.deepEqual(redraftListCutoff(jan, "season_long_sp"), redraftListCutoff(jan, "season_long"));
  assert.equal(redraftListCutoff(jan, "dynasty"), null);
  // A 2026 list (changed Sep 30) is out of the 2027 catcher board; one changed Nov 2 is in.
  assert.equal(isSourceStale("2026-09-30T00:00:00Z", jan, "season_long_c"), true);
  assert.equal(isSourceStale("2026-11-02T00:00:00Z", jan, "season_long_c"), false);
});

test("inConsensus: the one rule behind a consensus page's source count (Nov 16 2026)", () => {
  const now = new Date("2026-11-16T12:00:00Z");
  const live = { isActive: true, isDraft: false, excludeFromConsensus: false, modesSupported: ["dynasty"], lastChangedAt: "2026-10-23T00:00:00Z" };
  assert.equal(inConsensus(live, "dynasty", now), true);
  assert.equal(inConsensus(live, "prospects", now), false, "another mode");
  assert.equal(inConsensus({ ...live, isActive: false }, "dynasty", now), false);
  assert.equal(inConsensus({ ...live, isDraft: true }, "dynasty", now), false);
  assert.equal(inConsensus({ ...live, excludeFromConsensus: true }, "dynasty", now), false, "the staff board is held out");
  assert.equal(inConsensus({ ...live, lastChangedAt: "2025-01-01T00:00:00Z" }, "dynasty", now), false, "stale");
});

test("inConsensus: a rostered-% feed is never a consensus source (Nov 23 2026)", () => {
  const now = new Date("2026-11-23T12:00:00Z");
  // The live rows: redraft mode, active, no change date (which reads as not stale).
  const feed = { isActive: true, isDraft: false, excludeFromConsensus: false, modesSupported: ["season_long"], lastChangedAt: null };
  for (const scraperType of ["espn_ownership", "yahoo_ownership", "fantrax_ownership"]) {
    assert.equal(inConsensus({ ...feed, scraperType }, "season_long", now), false, scraperType);
  }
  assert.equal(inConsensus({ ...feed, scraperType: "espn" }, "season_long", now), true, "a ranked list with no change date still counts");
  assert.equal(inConsensus(feed, "season_long", now), true, "a caller that reads no scraper type is unchanged");
});

// ── Pick Your Sources: the freshness slider ──────────────────────────────────

const SLIDER_NOW = new Date("2026-11-20T12:00:00Z");
const aged = (id: string, days: number | null) => ({
  id,
  lastChangedAt: days == null ? null : new Date(SLIDER_NOW.getTime() - days * DAY_MS - 60 * 60 * 1000),
});
const SLIDER_SOURCES = [aged("a", 0), aged("b", 27), aged("c", 55), aged("d", 63), aged("e", 120), aged("undated", null)];

test("sourceAgeDays counts whole days and has no answer for an undated source", () => {
  assert.equal(sourceAgeDays(aged("x", 0).lastChangedAt, SLIDER_NOW), 0);
  assert.equal(sourceAgeDays(aged("x", 27).lastChangedAt, SLIDER_NOW), 27);
  assert.equal(sourceAgeDays(aged("x", 27).lastChangedAt!.toISOString(), SLIDER_NOW), 27);
  assert.equal(sourceAgeDays(null, SLIDER_NOW), null);
  assert.equal(sourceAgeDays("not a date", SLIDER_NOW), null);
  // A stamp a little ahead of the clock is today, never a negative age.
  assert.equal(sourceAgeDays(new Date(SLIDER_NOW.getTime() + 1000), SLIDER_NOW), 0);
});

test("freshnessRange runs from the tightest window that leaves the minimum to the oldest list", () => {
  assert.deepEqual(freshnessRange(SLIDER_SOURCES, 2, SLIDER_NOW), { minDays: 27, maxDays: 120 });
  assert.deepEqual(freshnessRange(SLIDER_SOURCES, 3, SLIDER_NOW), { minDays: 55, maxDays: 120 });
});

test("freshnessRange is null when there is nothing to slide", () => {
  assert.equal(freshnessRange([aged("a", 5), aged("undated", null)], 2, SLIDER_NOW), null);
  assert.equal(freshnessRange([aged("a", 5), aged("b", 5)], 2, SLIDER_NOW), null);
  assert.equal(freshnessRange([], 2, SLIDER_NOW), null);
});

test("freshnessSelection keeps the lists changed inside the window", () => {
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 30, 2, SLIDER_NOW), { days: 30, ids: ["a", "b"] });
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 63, 2, SLIDER_NOW), { days: 63, ids: ["a", "b", "c", "d"] });
  // The day a list turns 55 days old it is still inside a 55-day window.
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 55, 2, SLIDER_NOW).ids, ["a", "b", "c"]);
});

test("freshnessSelection never drops below the minimum number of sources", () => {
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 7, 2, SLIDER_NOW), { days: 27, ids: ["a", "b"] });
});

test("freshnessSelection at or past the oldest list is the standard consensus, undated sources included", () => {
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 120, 2, SLIDER_NOW), { days: null, ids: null });
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 400, 2, SLIDER_NOW), { days: null, ids: null });
  assert.deepEqual(freshnessSelection([aged("a", 5), aged("b", 5)], 3, 2, SLIDER_NOW), { days: null, ids: null });
});

test("a saved window drops a list by itself once the list ages past it", () => {
  const later = new Date(SLIDER_NOW.getTime() + 5 * DAY_MS);
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 30, 3, SLIDER_NOW).ids, ["a", "b", "c"]);
  assert.deepEqual(freshnessSelection(SLIDER_SOURCES, 30, 2, later), { days: 32, ids: ["a", "b"] });
});

test("freshnessQuickPicks offers only the picks inside the slider's range", () => {
  // Range 27 to 120: all three would change the board.
  assert.deepEqual(freshnessQuickPicks(SLIDER_SOURCES, 2, SLIDER_NOW), [
    { days: 30, usable: true },
    { days: 60, usable: true },
    { days: 90, usable: true },
  ]);
  // Range 55 to 120 with a floor of three sources: 30 days would leave two.
  assert.equal(freshnessQuickPicks(SLIDER_SOURCES, 3, SLIDER_NOW)[0].usable, false);
  // Every list is under 60 days old: 60 and 90 are the same as any time.
  assert.deepEqual(
    freshnessQuickPicks([aged("a", 0), aged("b", 12), aged("c", 35)], 2, SLIDER_NOW).map((p) => p.usable),
    [true, false, false],
  );
  assert.deepEqual(freshnessQuickPicks([], 2, SLIDER_NOW).map((p) => p.usable), [false, false, false]);
});

test("votesOnBoard: a position board credits its published lists and the overall lists cut to it (Nov 24 2026)", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  const base = { isActive: true, isDraft: false, excludeFromConsensus: false, lastChangedAt: "2026-11-20T00:00:00Z" };
  const published = { ...base, modesSupported: ["season_long_ss"] };
  const cut = { ...base, modesSupported: ["season_long"], cutForModes: ["season_long_ss", "season_long_of"] };
  const replaced = { ...base, modesSupported: ["season_long"], cutForModes: ["season_long_of"] };
  assert.equal(votesOnBoard(published, "season_long_ss", now), true);
  assert.equal(votesOnBoard(cut, "season_long_ss", now), true);
  assert.equal(votesOnBoard(replaced, "season_long_ss", now), false, "his own shortstop list votes there instead");
  assert.equal(votesOnBoard({ ...cut, lastChangedAt: "2026-09-30T00:00:00Z" }, "season_long_ss", now), false, "last season's list");
  assert.equal(votesOnBoard({ ...cut, isActive: false }, "season_long_ss", now), false);
  // Every other board is inConsensus and nothing more.
  assert.equal(votesOnBoard(cut, "season_long", now), true);
  assert.equal(votesOnBoard(cut, "dynasty", now), false);
});
