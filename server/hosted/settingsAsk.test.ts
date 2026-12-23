import { test } from "node:test";
import assert from "node:assert/strict";
import { askSetupQuestion, askLeagueQuestion, draftLeagueChange, takeDailyAsk, type AskCaller } from "./settingsAsk";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";

let uniq = 9310;
async function league(settings: Record<string, unknown>) {
  const { db } = await createTestDb();
  const d: any = db;
  const [row] = await d.insert(hostedLeagues).values({ name: "Ask League", commissionerUserId: "c", teamCount: 10, seasonYear: 2027, inviteCode: `ask-${uniq++}`, state: "in_season", settings }).returning();
  return { d, row };
}
/** The page's values: what League Settings shows (stored values with the defaults filled in). */
const PAGE = { roster: { slots: { C: 2, OF: 4, SP: 5, BN: 14, IL: 8 } }, trades: { review: "none", reversalDays: 14 }, faab: { budget: 100 }, waivers: { mode: "faab" } };

const reply = (o: object) => JSON.stringify({ answer: "Yes.", settings: [], sections: [], supported: true, onTopic: true, wantsChange: false, ...o });

test("a setup question goes out with the setup's context and comes back checked", async () => {
  let sent = "";
  const caller: AskCaller = async (_system, question) => { sent = question; return reply({ settings: ["rosterSlots", "bogus"] }); };
  const a = await askSetupQuestion({ question: "Can I have two catchers?", setup: { leagueType: "dynasty", teamCount: 12 } }, caller);
  assert.deepEqual(a.settings, ["rosterSlots"]);
  assert.match(sent, /setup wizard/);
  assert.match(sent, /League type: Dynasty/);
  assert.match(sent, /Teams: 12\./);
  assert.match(sent, /Question: Can I have two catchers\?$/);
});

test("an empty question is refused before anything is sent", async () => {
  let called = false;
  await assert.rejects(askSetupQuestion({ question: "  " }, async () => { called = true; return reply({}); }), (e: any) => e.code === "bad_question");
  assert.equal(called, false);
});

test("an answer that is not the agreed shape is an error, not a blank answer", async () => {
  await assert.rejects(askSetupQuestion({ question: "Two catchers?" }, async () => "sorry"), (e: any) => e.code === "ask_unavailable");
});

test("the site-wide daily ceiling stops at the cap and starts over the next day", () => {
  for (let i = 0; i < 3; i++) assert.equal(takeDailyAsk("2030-01-01", 3), true);
  assert.equal(takeDailyAsk("2030-01-01", 3), false);
  assert.equal(takeDailyAsk("2030-01-02", 3), true);
});

test("a league question reads the page's values: the ones it likely needs go out, the named one comes back", async () => {
  const { d, row } = await league({ trades: { review: "none" } });
  let sent = "";
  const caller: AskCaller = async (_s, q) => { sent = q; return reply({ answer: "Yes, within 14 days.", settings: ["reversalWindow"] }); };
  const a = await askLeagueQuestion(d, row, { question: "Can I undo a trade?", values: PAGE }, caller);
  assert.match(sent, /Current values: [^\n]*Reversal Window \(Days\) = 14/);
  assert.deepEqual(a.values, { reversalWindow: "14" });
  // Without the page's values it reads what the league stores, and leaves out what it does not hold.
  const b = await askLeagueQuestion(d, row, { question: "Can I undo a trade?" }, caller);
  assert.deepEqual(b.values, {});
});

test("a change request is drafted from the page's values and previewed, and nothing is written", async () => {
  const stored = { roster: { slots: { C: 2, OF: 4, SP: 5, BN: 14, IL: 8 } }, faab: { budget: 100 } };
  const { d, row } = await league(stored);
  let sent = "";
  const caller: AskCaller = async (_s, q) => { sent = q; return JSON.stringify({ changes: [{ path: "roster.slots.BN", value: "15" }, { path: "not.a.path", value: 1 }], cannot: null }); };
  const out = await draftLeagueChange(d, row, { question: "add a bench spot", settings: ["slotBench"], values: PAGE }, caller);
  assert.match(sent, /roster\.slots\.BN \| Bench Spots \| 14/);
  assert.match(sent, /roster\.slots\.IL \|/, "the league's injured key, not IR");
  assert.deepEqual(out.settings, { roster: { slots: { BN: 15 } } }, "a count stays a number; unknown paths dropped");
  assert.deepEqual(out.changes.map((c) => `${c.label}: ${c.before} -> ${c.after}`), ["Bench Spots: 14 -> 15"]);
  assert.equal(out.problem, null);
  assert.equal(out.focus, "slotBench");
  const after = (await d.select().from(hostedLeagues))[0];
  assert.deepEqual(after.settings, stored, "a draft writes nothing");
});

test("a request the settings cannot do comes back with the reason and no draft", async () => {
  const { d, row } = await league({});
  const caller: AskCaller = async () => JSON.stringify({ changes: [], cannot: "Fantasy Baseball Leagues has no fee for each pickup." });
  const out = await draftLeagueChange(d, row, { question: "charge $5 per pickup", settings: ["faabBudget"], values: PAGE }, caller);
  assert.deepEqual([out.settings, out.changes, out.problem], [null, [], "Fantasy Baseball Leagues has no fee for each pickup."]);
});

test("a draft the settings refuse shows the reason from the preview", async () => {
  const { d, row } = await league({ keepers: { count: 5 } });
  const caller: AskCaller = async () => JSON.stringify({ changes: [{ path: "keepers.count", value: 500 }], cannot: null });
  const out = await draftLeagueChange(d, row, { question: "let every team keep 500", settings: ["keepersPerTeam"], values: { keepers: { count: 5 } } }, caller);
  assert.match(out.problem ?? "", /Keepers per Team must be a whole number/);
});
