import { test } from "node:test";
import assert from "node:assert/strict";
import { checkArticle, writeRule, readPasted } from "./constitutionAi";
import { leagueTemplate } from "./constitution";
import { DraftEngineError } from "./core/errors";

const settings = { scoring: { format: "h2h_categories", h2hMode: "each_category", categories: ["R", "HR", "W", "ERA"] }, faab: { budget: 150 }, playoffs: { teams: 4 } };
const league = { id: "L1", name: "AI League", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", seasonYear: 2027, settings };
const franchises = [{ id: "f1", name: "A", userId: "c" }, { id: "f2", name: "B", userId: "u1" }, { id: "f3", name: "C", userId: "u2" }, { id: "f4", name: "D", userId: "u3" }];
const read = { input: { league, franchises, isCommissioner: true, today: "2027-07-10" }, managers: 4 } as any;
const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

/** A stand-in for the model: records what it was sent and answers with `reply`. */
function fake(reply: (prompt: string) => unknown) {
  const sent: string[] = [];
  return { sent, call: async (_system: string, prompt: string) => { sent.push(prompt); return JSON.stringify(reply(prompt)); } };
}
const budgetLine = () => {
  const w = leagueTemplate(league, read).find((a) => a.id === "waivers")!;
  return w.body.split("\n").find((l) => l.includes("$150"))!;
};

test("Rule Check sends the league's settings articles and keeps only findings that quote real words", async () => {
  const line = budgetLine();
  assert.ok(line, "the template states the waiver budget");
  const f = fake(() => ({ findings: [
    { article: "waivers", phrase: "$100 a year", settings: line, fix: "$150 a season" },
    { article: "waivers", phrase: "made up words", settings: line, fix: "x" },
  ] }));
  const out = await checkArticle(league, read, { title: "Money", body: "FAAB is $100 a year." }, f.call);
  assert.equal(out.findings.length, 1);
  assert.equal(out.findings[0].phrase, "$100 a year");
  assert.match(f.sent[0], /\[waivers\] Waivers and Free Agents/);
  assert.match(f.sent[0], /The commissioner's article "Money":\nFAAB is \$100 a year\./);
  assert.equal(await code(checkArticle(league, read, { body: "  " }, f.call)), "bad_constitution");
});

test("Write a Rule returns a drafted article, and refuses words the chat filter refuses", async () => {
  const f = fake(() => ({ kind: "article", title: "The Trophy", body: "Last place buys the trophy.", article: "", settings: "", phrase: "" }));
  assert.deepEqual(await writeRule(league, read, { text: "last place buys the trophy" }, f.call), { kind: "article", title: "The Trophy", body: "Last place buys the trophy." });
  const bad = fake(() => ({ kind: "covered", article: "waivers", settings: "Not a real line at all, anywhere.", title: "", body: "", phrase: "" }));
  assert.equal(await code(writeRule(league, read, { text: "faab is 150" }, bad.call)), "ask_unavailable", "an answer that does not hold up is not shown");
});

test("Paste splits the text before the model reads it and matches parts to template articles", async () => {
  const line = budgetLine();
  const f = fake(() => ({ parts: [{ part: 1, article: "waivers", findings: [{ article: "waivers", phrase: "$100", settings: line, fix: "$150" }] }, { part: 2, article: "", findings: [] }] }));
  const out = await readPasted(league, read, { text: "Our Rules\n\n1. Waivers. FAAB is $100.\n\n2. Trophy. Last place buys it." }, f.call);
  assert.deepEqual(out.parts.map((p) => [p.heading, p.article, p.findings.length]), [["Waivers", "waivers", 1], ["Trophy", null, 0]]);
  assert.match(f.sent[0], /Part 1: Waivers\nFAAB is \$100\./);
  assert.equal(await code(readPasted(league, read, { text: "" }, f.call)), "bad_constitution");
});
