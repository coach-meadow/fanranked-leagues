import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { planAssistantSettings, settingLabel, ASSISTANT_SECTIONS } from "../../shared/hosted/assistantApply";
import { SETTINGS_HELP } from "../../shared/hosted/settingsHelp";
import { previewAssistantSettings, applyAssistantSettings, CAP_WIZARD_MESSAGE } from "./assistant";
import { resetSchemaProbe } from "./schemaProbe";
import { DraftEngineError } from "./core/errors";

let uniq = 7710;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

const CURRENT = {
  scoring: { format: "roto_5x5", categories: ["R", "HR", "RBI", "SB", "AVG"], weights: { HR: 4, SB: 2 } },
  roster: { slots: { C: 1, OF: 3, SP: 5, BN: 3, IL: 2 } },
  cap: { enabled: false, total: 260 },
  waivers: { mode: "faab", runDays: [0, 3], lastRunAt: "2027-06-01" },
  trades: { review: "commissioner", windowHours: 48 },
  keepers: { count: 5, raisePct: 10 },
  dues: { amount: 50, payouts: [{ place: 1, pct: 70 }, { place: 2, pct: 30 }] },
  rules: { eligibility: { gamesThisSeason: 5, gamesLastSeason: 20 }, maxAddsPerWeek: 7 },
  calendar: { tradeDeadline: "2027-07-31" },
  divisions: { names: ["East", "West"] },
  tiebreakers: ["h2h", "points_for"],
  playoffs: { teams: 4, weeksPerRound: 1, seeds: ["a", "b"], champion: null },
  api: { hash: "keep" },
};

test("assistant apply plan: partial drafts deep-merge onto today's settings; lists replace; labels read as Title Case", () => {
  const plan = planAssistantSettings(CURRENT, { roster: { slots: { BN: 5 } } });
  assert.deepEqual(plan.after.roster.slots, { C: 1, OF: 3, SP: 5, BN: 5, IL: 2 }, "the other slots stay");
  assert.deepEqual(plan.patch, { roster: { slots: { C: 1, OF: 3, SP: 5, BN: 5, IL: 2 } } }, "the patch carries the full merged slot map");
  assert.deepEqual(plan.changes, [{ path: "roster.slots.BN", label: "Bench Spots", before: "3", after: "5" }]);
  assert.equal(plan.capWizard, false);

  // A slot count of 0 removes the slot; a category list replaces whole.
  const p2 = planAssistantSettings(CURRENT, { roster: { slots: { IL: 0 } }, scoring: { categories: ["R", "HR", "RBI", "SB", "OBP"] } });
  assert.deepEqual(p2.after.roster.slots, { C: 1, OF: 3, SP: 5, BN: 3 });
  assert.deepEqual(p2.after.scoring.weights, { HR: 4, SB: 2 });
  assert.ok(p2.changes.some((c) => c.label === SETTINGS_HELP.categories.label && c.before === "R, HR, RBI, SB, AVG" && c.after === "R, HR, RBI, SB, OBP"));
  assert.ok(p2.changes.some((c) => c.label === "IL Spots" && c.after === "Not Set"));

  // Nested objects merge key by key.
  const p3 = planAssistantSettings(CURRENT, { rules: { eligibility: { gamesThisSeason: 10 } } });
  assert.deepEqual(p3.patch.rules, { eligibility: { gamesThisSeason: 10, gamesLastSeason: 20 } });
  assert.deepEqual(p3.changes.map((c) => c.label), ["Lineup and Roster Rules: Eligibility Games This Season"]);

  assert.equal(planAssistantSettings(CURRENT, { cap: { enabled: true } }).capWizard, true);
  assert.equal(planAssistantSettings(CURRENT, { cap: { total: 300 } }).capWizard, false, "a cap edit that leaves it off is fine");
  assert.equal(planAssistantSettings({ ...CURRENT, cap: { enabled: true, total: 260 } }, { cap: { total: 300 } }).capWizard, false);
  assert.deepEqual(planAssistantSettings(CURRENT, { game: { format: "points" }, api: {} }).unknownSections, ["game", "api"]);

  assert.equal(settingLabel("keepers.count"), "Keepers per Team");
  assert.equal(settingLabel("trades.review"), "Trade Review");
  assert.equal(settingLabel("scoring.weights.HR"), "HR Points");
  assert.equal(settingLabel("waivers.addEffective"), SETTINGS_HELP.instantAdds.label);
  assert.equal(settingLabel("rules.roster.minors.international"), SETTINGS_HELP.overseasProspects.label, "a field's own label, never the stored word");
  assert.equal(settingLabel("rules.eligibility.spCurrent"), `${SETTINGS_HELP.eligSpStarts.label} (This Season)`);
  assert.equal(settingLabel("calendar.openingDay"), SETTINGS_HELP.seasonStart.label);
  assert.equal(settingLabel("roster.slots.NA"), "NA Spots");
  assert.equal(settingLabel("roster.slots.IR60"), "60-Day IL Spots");
  assert.equal(settingLabel("roster.slots.SP"), "Starting Pitcher Spots");
  assert.equal(settingLabel("tiebreakers"), SETTINGS_HELP.tiebreakers.label);
});

test("assistant apply: every section the assistant may draft lands through the settings path; the cap can only go on in the wizard", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  // Predraft: a seeded bracket in season keeps its shape (SP2), and this test changes Playoff Teams.
  const [league] = await d.insert(hostedLeagues).values({ name: "Apply League", commissionerUserId: "c", teamCount: 10, seasonYear: 2027, inviteCode: `aa-${uniq++}`, state: "predraft", settings: CURRENT }).returning();

  const draft = {
    scoring: { format: "h2h_categories" },
    roster: { slots: { BN: 5 } },
    cap: { total: 300 },
    waivers: { mode: "rolling" },
    faab: { budget: 200 },
    trades: { review: "vote" },
    keepers: { count: 6 },
    dues: { amount: 75 },
    rules: { eligibility: { hitterCurrent: 10 } },
    calendar: { tradeDeadline: "2027-08-15" },
    divisions: { names: ["North", "South"] },
    tiebreakers: ["points_for", "h2h"],
    playoffs: { teams: 6 },
    schedule: { divisionWeeks: 2 },
  };
  assert.deepEqual(Object.keys(draft).sort(), [...ASSISTANT_SECTIONS].sort(), "the test covers every section");

  const pv = await previewAssistantSettings(d, league.id, draft);
  assert.equal(pv.problem, null);
  assert.equal(pv.capWizard, false);
  const byLabel = Object.fromEntries(pv.changes.map((c) => [c.label, `${c.before} -> ${c.after}`]));
  assert.equal(byLabel["Bench Spots"], "3 -> 5");
  assert.equal(byLabel[SETTINGS_HELP.scoringFormat.label], "Rotisserie -> Head-to-Head Categories");
  assert.equal(byLabel["Keepers per Team"], "5 -> 6");
  assert.equal(byLabel["Playoff Teams"], "4 -> 6");
  assert.equal(byLabel[SETTINGS_HELP.tiebreakers.label], "Head-to-head results, Points scored -> Points scored, Head-to-head results", "tie-breakers by name, as League Settings words them (audit SA6)");
  assert.equal(byLabel[SETTINGS_HELP.faabBudget.label], "Not Set -> 200");
  assert.equal(byLabel[SETTINGS_HELP.divisionWeeks.label], "Not Set -> 2");
  assert.equal(pv.changes.length, 14);
  const unchanged = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.deepEqual(unchanged.settings, CURRENT, "a preview writes nothing");

  const out = await applyAssistantSettings(d, league.id, draft, "c");
  assert.equal(out.ok, true);
  const s = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings;
  assert.deepEqual(s.roster.slots, { C: 1, OF: 3, SP: 5, BN: 5, IL: 2 });
  assert.equal(s.scoring.format, "h2h_categories"); assert.deepEqual(s.scoring.categories, CURRENT.scoring.categories); assert.deepEqual(s.scoring.weights, { HR: 4, SB: 2 });
  assert.deepEqual(s.cap, { enabled: false, total: 300 });
  assert.equal(s.waivers.mode, "rolling"); assert.deepEqual(s.waivers.runDays, [0, 3]); assert.equal(s.waivers.lastRunAt, "2027-06-01");
  assert.deepEqual(s.faab, { budget: 200 });
  assert.equal(s.trades.review, "vote"); assert.equal(s.trades.windowHours, 48);
  assert.deepEqual(s.keepers, { count: 6, raisePct: 10 });
  assert.equal(s.dues.amount, 75); assert.deepEqual(s.dues.payouts, CURRENT.dues.payouts);
  assert.deepEqual(s.rules, { eligibility: { gamesThisSeason: 5, gamesLastSeason: 20, hitterCurrent: 10 }, maxAddsPerWeek: 7 });
  assert.equal(s.schedule.divisionWeeks, 2, "Division Weeks at the End lands where the schedule reads it (audit SE2)");
  assert.equal(s.calendar.tradeDeadline, "2027-08-15");
  assert.deepEqual(s.divisions.names, ["North", "South"]);
  assert.deepEqual(s.tiebreakers, ["points_for", "h2h"]);
  assert.equal(s.playoffs.teams, 6); assert.deepEqual(s.playoffs.seeds, ["a", "b"], "engine-managed playoff keys stay");
  assert.deepEqual(s.api, { hash: "keep" });
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.ok(audit.some((a: any) => a.action === "settings_updated"));

  // Turning the cap on is refused, in the preview and on apply.
  const capOn = await previewAssistantSettings(d, league.id, { cap: { enabled: true } });
  assert.equal(capOn.capWizard, true); assert.equal(capOn.problem, CAP_WIZARD_MESSAGE);
  assert.equal(await code(applyAssistantSettings(d, league.id, { cap: { enabled: true, total: 250 } }, "c")), "cap_wizard");
  // An invalid value shows in the preview and is refused on apply with the settings path's message.
  const bad = await previewAssistantSettings(d, league.id, { keepers: { count: 500 } });
  assert.match(bad.problem ?? "", /Keepers per Team must be a whole number from 0 to 60\./);
  assert.equal(await code(applyAssistantSettings(d, league.id, { keepers: { count: 500 } }, "c")), "invalid_settings");
  // Sections the assistant may not draft, and drafts that change nothing.
  assert.equal(await code(applyAssistantSettings(d, league.id, { api: { hash: "x" } }, "c")), "bad_draft");
  assert.equal(await code(applyAssistantSettings(d, league.id, {}, "c")), "bad_draft");
  assert.equal(await code(applyAssistantSettings(d, league.id, { keepers: { count: 6 } }, "c")), "no_change");
  // A key no field writes and no engine reads is refused, in the preview's apply and on save.
  for (const dead of [{ divisions: { weeks: 2 } }, { playoffs: { championshipWeeks: 2 } }, { waivers: { budget: 300 } }, { schedule: { plan: { start: "x" } } }]) {
    assert.equal(await code(applyAssistantSettings(d, league.id, dead, "c")), "bad_draft", JSON.stringify(dead));
  }
  const after = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings;
  assert.equal(after.divisions.weeks, undefined);
  assert.equal(after.playoffs.championshipWeeks, undefined);
});

test("audit SE2: the assistant drafts Division Weeks at the End at schedule.divisionWeeks and offers no path nothing reads", async () => {
  const { DRAFT_PATHS } = await import("../../shared/hosted/settingsDraft");
  const { PATH_HELP } = await import("../../shared/hosted/assistantApply");
  assert.ok(DRAFT_PATHS.includes("schedule.divisionWeeks"));
  for (const dead of ["divisions.weeks", "playoffs.championshipWeeks", "waivers.budget"]) {
    assert.ok(!DRAFT_PATHS.includes(dead), dead);
    assert.equal(PATH_HELP[dead], undefined, dead);
  }
});

test("assistant preview: payouts read by place name (audit W002)", async () => {
  const { settingValue } = await import("../../shared/hosted/assistantApply");
  assert.equal(settingValue("dues.payouts", [{ place: 1, pct: 70 }, { place: 2, pct: 30 }]), "1st: 70%, 2nd: 30%");
  assert.equal(settingValue("dues.payouts", []), "None");
});
