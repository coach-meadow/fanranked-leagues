import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSeasonMode, seasonModeApplies, normalizeSeasonPatch, offseasonBanner, offseasonOpenLine, OFFSEASON_ALERT_HEAD } from "./seasonMode";

const cal = { openingDay: "2026-03-26", playoffsStart: "2026-09-21", seasonEnd: "2026-09-27" };
const league = (over: any = {}) => {
  const { settings, ...rest } = over;
  return { kind: "dynasty", mode: "season", state: "in_season", seasonYear: 2026, ...rest, settings: { calendar: cal, playoffs: { teams: 6 }, ...(settings ?? {}) } };
};

test("only season-long dynasty-kind leagues get a mode", () => {
  assert.equal(seasonModeApplies({ kind: "dynasty", mode: "season" }), true);
  assert.equal(seasonModeApplies({ kind: null, mode: null }), true);
  assert.equal(seasonModeApplies({ kind: "dynasty", mode: "postseason" }), false);
  assert.equal(seasonModeApplies({ kind: "one_and_done", mode: "season" }), false);
  assert.equal(resolveSeasonMode({ kind: "box_pool", state: "in_season", seasonYear: 2026 }, "2026-09-29"), null);
});

test("calendar: Season Mode from Opening Day through Season Ends, Off-Season Mode around it", () => {
  const pre = resolveSeasonMode(league({ state: "predraft" }), "2026-03-25")!;
  assert.equal(pre.mode, "offseason");
  assert.equal(pre.changesOn, "2026-03-26");
  assert.equal(resolveSeasonMode(league({ state: "predraft" }), "2026-03-26")!.mode, "season");
  assert.equal(resolveSeasonMode(league(), "2026-09-27")!.mode, "season");
  const after = resolveSeasonMode(league(), "2026-09-28")!;
  assert.equal(after.mode, "offseason");
  assert.equal(after.rosterRulesOn, false);
  assert.equal(after.addsOpen, false, "free agent adds are closed by default");
  assert.equal(after.tradesOpen, true, "trades are open by default");
});

test("the final week holds Season Mode past Season Ends when the playoffs run later", () => {
  // SCV 2600007: Season Ends Sep 27, championship week to Oct 4.
  const i = resolveSeasonMode(league(), "2026-09-29", { lastMatchupEnd: "2026-10-04" })!;
  assert.equal(i.mode, "season");
  assert.equal(i.finalDay, "2026-10-04");
  assert.equal(i.changesOn, "2026-10-05");
  assert.equal(i.changesTo, "offseason");
  assert.equal(resolveSeasonMode(league(), "2026-10-05", { lastMatchupEnd: "2026-10-04" })!.mode, "offseason");
});

test("a started week that is not scored yet keeps an in-season league in Season Mode", () => {
  assert.equal(resolveSeasonMode(league(), "2026-10-06", { lastMatchupEnd: "2026-10-04", unfinishedStarted: true })!.mode, "season");
  // Only while the league is in season: a league in setup with a stale schedule does not hold.
  assert.equal(resolveSeasonMode(league({ state: "setup" }), "2026-10-06", { lastMatchupEnd: "2026-10-04", unfinishedStarted: true })!.mode, "offseason");
});

test("a league set up for next season is in Off-Season Mode until its Opening Day (2600016)", () => {
  const next = { kind: "dynasty", mode: "season", state: "setup", seasonYear: 2027, settings: { calendar: { openingDay: "2027-03-25", seasonEnd: "2027-09-20", draftDate: "2027-03-07" } } };
  const i = resolveSeasonMode(next, "2026-09-29")!;
  assert.equal(i.mode, "offseason");
  assert.equal(i.changesOn, "2027-03-25");
  assert.equal(i.changesTo, "season");
  assert.equal(resolveSeasonMode(next, "2027-03-25")!.mode, "season");
});

test("a league whose draft is done is in Season Mode before Opening Day, with grace from the draft", () => {
  const i = resolveSeasonMode(league(), "2026-03-20", { inSeasonSince: "2026-03-15" })!;
  assert.equal(i.mode, "season");
  assert.equal(i.seasonStartedOn, "2026-03-15");
  assert.equal(i.changesOn, "2026-09-28", "the next change is the off-season, not Opening Day");
  assert.equal(resolveSeasonMode(league(), "2026-04-10", { inSeasonSince: "2026-03-15" })!.seasonStartedOn, "2026-03-15");
  // An imported league already in season keeps Opening Day as its start.
  assert.equal(resolveSeasonMode(league(), "2026-04-10")!.seasonStartedOn, "2026-03-26");
});

test("the offseason state is always Off-Season Mode", () => {
  assert.equal(resolveSeasonMode(league({ state: "offseason" }), "2026-06-01")!.mode, "offseason");
});

test("commissioner switch to Off-Season Mode: only after the regular season, held until the calendar catches up", () => {
  const during = resolveSeasonMode(league(), "2026-09-15")!;
  assert.equal(during.canSetOffseason, false);
  assert.equal(during.regularSeasonEnd, "2026-09-20");
  assert.equal(resolveSeasonMode(league(), "2026-09-22")!.canSetOffseason, true);
  const manual = { settings: { season: { manual: { mode: "offseason", setOn: "2026-09-22" } } } };
  const i = resolveSeasonMode(league(manual), "2026-09-25", { lastMatchupEnd: "2026-10-04" })!;
  assert.equal(i.mode, "offseason");
  assert.equal(i.manual, true);
  // Next spring the calendar decides again.
  const spring = resolveSeasonMode({ ...league(manual), seasonYear: 2027, state: "in_season", settings: { season: manual.settings.season } }, "2027-04-01")!;
  assert.equal(spring.mode, "season");
  assert.equal(spring.manual, false);
});

test("commissioner switch to Season Mode early holds until Opening Day and keeps its start date", () => {
  const early = { kind: "dynasty", state: "predraft", seasonYear: 2027, settings: { season: { manual: { mode: "season", setOn: "2027-03-10" } } } };
  const i = resolveSeasonMode(early, "2027-03-12")!;
  assert.equal(i.mode, "season");
  assert.equal(i.manual, true);
  assert.equal(i.seasonStartedOn, "2027-03-10");
  const od = resolveSeasonMode(early, "2027-04-02")!;
  assert.equal(od.mode, "season");
  assert.equal(od.manual, false);
  assert.equal(od.seasonStartedOn, "2027-03-10", "grace clocks do not restart on Opening Day");
  // Without a switch, the season starts on Opening Day.
  assert.equal(resolveSeasonMode({ ...early, settings: {} }, "2027-04-02")!.seasonStartedOn, "2027-03-25");
});

test("a switch dated in the future is ignored", () => {
  const i = resolveSeasonMode(league({ settings: { season: { manual: { mode: "offseason", setOn: "2026-09-30" } } } }), "2026-09-25")!;
  assert.equal(i.mode, "season");
});

test("off-season adds and trades follow the commissioner's toggles", () => {
  const i = resolveSeasonMode(league({ settings: { season: { offseasonAdds: true, offseasonTrades: false } } }), "2026-11-01")!;
  assert.equal(i.addsOpen, true);
  assert.equal(i.tradesOpen, false);
  assert.equal(offseasonBanner(i), "Offseason: roster rules paused. Trades closed, free agents open.");
  // In Season Mode the toggles do nothing.
  const s = resolveSeasonMode(league({ settings: { season: { offseasonAdds: false, offseasonTrades: false } } }), "2026-06-01")!;
  assert.equal(s.addsOpen, true);
  assert.equal(s.tradesOpen, true);
});

test("the settings patch takes booleans only", () => {
  assert.deepEqual(normalizeSeasonPatch({ offseasonAdds: true }), { value: { offseasonAdds: true } });
  assert.ok("error" in normalizeSeasonPatch({ offseasonTrades: "yes" }));
});

test("the phone's one-line offseason alert: the head, and what is open behind its info", () => {
  assert.equal(OFFSEASON_ALERT_HEAD, "Offseason: Roster Rules Paused");
  assert.equal(offseasonOpenLine({ tradesOpen: true, addsOpen: false }), "Trades open, free agents closed.");
  assert.equal(offseasonOpenLine({ tradesOpen: false, addsOpen: true }), "Trades closed, free agents open.");
});
