import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAFT_ORDER_MODULE, EMPTY_ROSTER_MODULES, boardModeForDraft, draftPending, leaguePreDraft, placeholderTeamName, preCutBoardLine, preDraftHiddenModules, preDraftModuleLine, preDraftSteps, preDraftTeam, rosterToFill, type PreDraftQueue } from "./preDraft";
import { leaguePageModule } from "./leaguePage";
import { daysAwayText } from "./calendar";

const when = (iso: string) => `at ${iso}`;
const q = (over: Partial<PreDraftQueue> = {}): PreDraftQueue => ({ draftId: "d1", name: "MLB Draft", queued: 0, scheduledAt: null, ...over });

test("a draft is pending in setup or predraft, or while any draft has not finished", () => {
  assert.equal(draftPending("setup", []), true);
  assert.equal(draftPending("predraft", null), true);
  assert.equal(draftPending("in_season", [{ status: "complete" }, { status: "scheduled" }]), true);
  assert.equal(draftPending("in_season", [{ status: "complete" }]), false);
  assert.equal(draftPending("offseason", undefined), false);
});

test("the team page is the pre-draft page only with a pending draft and nobody on the team", () => {
  assert.equal(preDraftTeam(true, 0), true);
  assert.equal(preDraftTeam(true, 3), false, "a keeper league whose rosters carried over keeps its team page");
  assert.equal(preDraftTeam(false, 0), false);
  assert.equal(preDraftTeam(true, undefined), false, "not known yet");
});

test("a seat's own name is a placeholder; a chosen one is not", () => {
  assert.equal(placeholderTeamName("Team 24"), true);
  assert.equal(placeholderTeamName(" Team 3 "), true);
  assert.equal(placeholderTeamName("Team Rocket"), false);
  assert.equal(placeholderTeamName("Fantasy Baseball Leagues Admin"), false);
});

test("the checklist: name and logo, a queue per draft, the draft time", () => {
  const steps = preDraftSteps({ teamName: "Fantasy Baseball Leagues Admin", hasLogo: false, queues: [q({ queued: 12 }), q({ draftId: "d2", name: "MiLB Draft" })], when });
  assert.deepEqual(steps.map((s) => [s.label, s.value, s.done]), [
    ["Team Name and Logo", "Fantasy Baseball Leagues Admin · no logo yet", false],
    ["MLB Draft Queue", "12 ranked", true],
    ["MiLB Draft Queue", "0 ranked", false],
    ["Draft Time", "Not scheduled", false],
  ]);
  assert.equal(steps[1].draftId, "d1");
});

test("a placeholder name is not done even with a logo; every draft scheduled is done", () => {
  const steps = preDraftSteps({ teamName: "Team 7", hasLogo: true, queues: [q({ scheduledAt: "2027-03-06T00:00:00Z" }), q({ draftId: "d2", scheduledAt: "2027-03-01T00:00:00Z" })], when });
  assert.deepEqual(steps[0], { key: "team", label: "Team Name and Logo", value: "Not named yet", done: false });
  // A missed clock always takes the queue first, so the checklist has no auto-draft step.
  assert.deepEqual(steps.map((s) => s.key), ["team", "queue", "queue", "time"]);
  assert.deepEqual(steps.find((s) => s.key === "time"), { key: "time", label: "Draft Time", value: "at 2027-03-01T00:00:00Z", done: true }, "the earliest start");
});

test("one draft scheduled of two says how many are not set", () => {
  const steps = preDraftSteps({ teamName: "A", hasLogo: true, queues: [q({ scheduledAt: "2027-03-06T00:00:00Z" }), q({ draftId: "d2" })], when });
  assert.equal(steps.find((s) => s.key === "time")?.value, "at 2027-03-06T00:00:00Z · 1 not set");
});

test("with no pending draft the checklist is the team step alone", () => {
  assert.deepEqual(preDraftSteps({ teamName: "A", hasLogo: true, queues: [], when }).map((s) => s.key), ["team"]);
});

test("the roster to fill: hitters, pitchers and the bench in roster order; reserve spots by their short codes", () => {
  const fill = rosterToFill({ roster: { slots: { C: 1, "1B": 1, OF: 3, UTIL: 1, SP: 2, RP: 1, P: 1, BN: 2, IR: 3, MiLB: 15 } } });
  assert.deepEqual(fill.groups, [
    { label: "Hitters", slots: ["C", "1B", "OF", "OF", "OF", "UTIL"] },
    { label: "Pitchers", slots: ["SP", "SP", "RP", "P"] },
    { label: "Bench", slots: ["BN", "BN"] },
  ]);
  assert.deepEqual(fill.reserve, [{ code: "IL", count: 3 }, { code: "MiLB", count: 15 }]);
  assert.equal(fill.draftable, 12);
});

test("custom slots join the hitters, or the pitchers when only pitchers fit; empty groups drop out", () => {
  const fill = rosterToFill({ roster: { slots: { C: 1 } }, customSlots: [{ key: "X1", label: "Corner", eligible: ["1B", "3B"], count: 1 }, { key: "X2", label: "Swingman", eligible: ["SP", "RP"], count: 2 }] });
  assert.deepEqual(fill.groups, [
    { label: "Hitters", slots: ["C", "Corner"] },
    { label: "Pitchers", slots: ["Swingman", "Swingman"] },
  ]);
  assert.deepEqual(rosterToFill(null).groups, []);
  // DS11: League Settings and the wizard save custom spots under roster.customSlots; those count, ahead of an old top-level list.
  const saved = rosterToFill({ roster: { slots: { C: 1 }, customSlots: [{ key: "X1", label: "Corner", eligible: ["1B", "3B"], count: 2 }] }, customSlots: [{ key: "X2", label: "Old", eligible: ["OF"], count: 1 }] });
  assert.deepEqual(saved.groups, [{ label: "Hitters", slots: ["C", "Corner", "Corner"] }]);
});

test("an IL the league keeps as IL counts like one kept as IR; a fun league reads its game slots", () => {
  assert.deepEqual(rosterToFill({ roster: { slots: { C: 1, IL: 3, MiLB: 10 } } }).reserve, [{ code: "IL", count: 3 }, { code: "MiLB", count: 10 }]);
  assert.deepEqual(rosterToFill({ game: { rosterSlots: { SP: 1 } } }).groups, [{ label: "Pitchers", slots: ["SP"] }]);
});

test("days away reads as Key Dates prints it", () => {
  assert.equal(daysAwayText(0), "today");
  assert.equal(daysAwayText(1), "in 1 day");
  assert.equal(daysAwayText(124), "in 124 days");
  assert.equal(daysAwayText(-3), "3 days ago");
});

test("the board that suits a draft: prospects for a MiLB draft, season-long in redraft and a keeper league keeping 5 or fewer, dynasty otherwise", () => {
  assert.equal(boardModeForDraft("reserve", "dynasty", {}), "prospects");
  assert.equal(boardModeForDraft("startup", "redraft", {}), "season_long");
  assert.equal(boardModeForDraft("startup", "keeper", { keepers: { count: 3 } }), "season_long");
  assert.equal(boardModeForDraft("startup", "keeper", { keepers: { count: 6 } }), "dynasty");
  assert.equal(boardModeForDraft("rookie", "dynasty", { keepers: { count: 3 } }), "dynasty");
});

// ── The League tab before the draft ────────────────────────

const waits = { status: "scheduled", orderWaits: true };
const seated = { status: "scheduled", orderWaits: false };

test("a new league with a random order still to draw: rosters are empty and the order is open", () => {
  assert.deepEqual(leaguePreDraft({ state: "predraft", drafts: [waits, waits], anyRostered: false }), { emptyRosters: true, orderOpen: true });
});

test("the order is set once nothing waits: the draw ran, the commissioner set one, or the draft keeps the seat order", () => {
  assert.deepEqual(leaguePreDraft({ state: "predraft", drafts: [seated], anyRostered: false }), { emptyRosters: true, orderOpen: false });
  assert.equal(leaguePreDraft({ state: "predraft", drafts: [seated, waits], anyRostered: false }).orderOpen, true, "one draft still waiting keeps it open");
});

test("an empty league with no draft yet has no order; a league with players and no draft is left alone", () => {
  assert.deepEqual(leaguePreDraft({ state: "setup", drafts: [], anyRostered: false }), { emptyRosters: true, orderOpen: true });
  assert.deepEqual(leaguePreDraft({ state: "predraft", drafts: [{ status: "complete", orderWaits: false }], anyRostered: true }), { emptyRosters: false, orderOpen: false }, "a keeper league after its rollover");
  assert.deepEqual(leaguePreDraft({ state: "in_season", drafts: [{ status: "complete", orderWaits: false }], anyRostered: true }), { emptyRosters: false, orderOpen: false });
});

test("rosters that carried over or came in by import are not empty, and a waiting draw there leaves the pick board up: it also holds later seasons' picks", () => {
  assert.deepEqual(leaguePreDraft({ state: "predraft", drafts: [waits], anyRostered: true }), { emptyRosters: false, orderOpen: false });
  assert.deepEqual(leaguePreDraft({ state: "offseason", drafts: [{ status: "complete", orderWaits: false }, waits], anyRostered: true }), { emptyRosters: false, orderOpen: false }, "a rookie draft in an established league");
});

test("before the draft the roster cards wait for players and Draft Picks for the order, each on its own fact", () => {
  assert.deepEqual(preDraftHiddenModules(null), []);
  assert.deepEqual(preDraftHiddenModules({ emptyRosters: false, orderOpen: false }), []);
  assert.deepEqual(preDraftHiddenModules({ emptyRosters: true, orderOpen: false }), [...EMPTY_ROSTER_MODULES]);
  assert.deepEqual(preDraftHiddenModules({ emptyRosters: false, orderOpen: true }), [DRAFT_ORDER_MODULE]);
  const both = preDraftHiddenModules({ emptyRosters: true, orderOpen: true });
  for (const id of ["power", "keeperMarket", "dynastyPower", "picks"]) assert.ok(both.includes(id), id);
  // What a new league still needs before its draft stays: the draft itself, its members, chat and dues.
  for (const id of ["draft", "members", "chat", "dues", "standings", "matchups"]) assert.ok(!both.includes(id), id);
  for (const id of both) assert.ok(leaguePageModule(id), `${id} is a League page module`);
});

test("a link that opens a waiting card says why; any other card says nothing", () => {
  const p = { emptyRosters: true, orderOpen: true };
  assert.match(String(preDraftModuleLine(p, "picks")), /draft order is not set yet/);
  assert.match(String(preDraftModuleLine(p, "power")), /No team has a player yet/);
  assert.equal(preDraftModuleLine(p, "standings"), null);
  assert.equal(preDraftModuleLine({ emptyRosters: false, orderOpen: false }, "picks"), null);
  assert.equal(preDraftModuleLine({ emptyRosters: true, orderOpen: false }, "picks"), null);
  assert.equal(preDraftModuleLine(undefined, "power"), null);
  for (const line of [preDraftModuleLine(p, "picks"), preDraftModuleLine(p, "power")]) assert.doesNotMatch(String(line), /—/);
});

test("DR6: a keeper league's board before its cut says which players are missing and when they join", () => {
  assert.equal(preCutBoardLine("2027-03-01"), "Players on a roster today are not on this board yet. Everyone who is not kept joins it when keepers lock: the night after the keeper deadline, Mon, Mar 1, or when the draft starts if that comes first.");
  assert.equal(preCutBoardLine(null), "Players on a roster today are not on this board yet. Everyone who is not kept joins it when keepers lock: the night after the keeper deadline, or when the draft starts if that comes first.");
  assert.doesNotMatch(preCutBoardLine("2027-03-01"), /—/);
});
