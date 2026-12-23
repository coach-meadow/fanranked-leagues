import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFindings, groundFinding, parseCheck, parsePaste, parseWrite, pastedSource, splitPasted, PASTE_PARTS_MAX } from "./constitutionAi";
import { DEFAULT_ANSWERS } from "./constitutionTemplate";
import type { TemplateArticle } from "./constitutionTemplate";

const art = (id: string, title: string, body: string, src: "settings" | "answers" = "settings"): TemplateArticle => ({ id, title, chapter: src === "settings" ? "game" : "runs", src, from: title, body, qs: [] }) as TemplateArticle;
const TEMPLATE = [
  art("waivers", "Waivers and Free Agents", "Waiver Budget: $200 a season.\nClaims Run: Daily at 3:00 AM Eastern."),
  art("dues", "Dues and Payouts", "Dues per Team: $75 a team."),
  art("collusion", "Trade Review and Collusion", "Trades are for making your own team better.", "answers"),
];

const EXAMPLE = "Lakeshore Dynasty League Rules (2026)\n\n1. Entry. $40 a team, paid to the commissioner on Venmo before opening day.\n\n2. Waivers. FAAB, $100 a year, claims run at 3 AM. Ties go to the worse team.\n\n3. Trades. The commissioner approves every trade.\n\n6. Tanking. Every team sets a full lineup every week.\n\n## Last Place\nWhoever finishes last buys the trophy engraving.";

test("a pasted constitution splits into its numbered and headed parts, the title line dropped", () => {
  const parts = splitPasted(EXAMPLE);
  assert.deepEqual(parts.map((p) => p.heading), ["Entry", "Waivers", "Trades", "Tanking", "Last Place"]);
  assert.equal(parts[1].body, "FAAB, $100 a year, claims run at 3 AM. Ties go to the worse team.");
  assert.equal(parts[4].body, "Whoever finishes last buys the trophy engraving.");
  assert.deepEqual(splitPasted("No heading here, just a rule. It runs on.").map((p) => p.heading), ["Part 1"]);
  const many = Array.from({ length: PASTE_PARTS_MAX + 5 }, (_, i) => `${i + 1}. Rule ${i + 1}. Words ${i + 1}.`).join("\n\n");
  assert.equal(splitPasted(many).length, PASTE_PARTS_MAX);
});

test("a finding stands only when it quotes the commissioner's words and a real settings line", () => {
  const text = "FAAB is $100 a year.";
  const good = { article: "waivers", phrase: "$100 a year", settings: "Waiver Budget: $200 a season.", fix: "$200 a season" };
  assert.deepEqual(groundFinding(good, text, TEMPLATE), { article: "waivers", articleTitle: "Waivers and Free Agents", phrase: "$100 a year", fix: "$200 a season", label: "Waiver Budget", now: "$200 a season." });
  assert.equal(groundFinding({ ...good, phrase: "$150 a year" }, text, TEMPLATE), null, "a phrase the commissioner did not write");
  assert.equal(groundFinding({ ...good, settings: "Waiver Budget: $500 a season." }, text, TEMPLATE), null, "a settings line that is not there");
  assert.equal(groundFinding({ ...good, article: "collusion", settings: "Trades are for making your own team better." }, text, TEMPLATE), null, "only articles from settings are checked against");
  assert.equal(groundFinding({ ...good, fix: "$100 a year" }, text, TEMPLATE), null, "a fix that changes nothing");
  assert.deepEqual(parseCheck(JSON.stringify({ findings: [good, good] }), text, TEMPLATE)!.length, 1, "the same phrase once");
  assert.equal(parseCheck("not json", text, TEMPLATE), null);
  assert.equal(applyFindings(text, [good]), "FAAB is $200 a season.");
});

test("Write a Rule: an article, a setting it would change, or a setting that already says it", () => {
  const w = (o: object, text = "FAAB should be $100") => parseWrite(JSON.stringify({ kind: "", title: "", body: "", article: "", settings: "", phrase: "", ...o }), text, TEMPLATE);
  assert.deepEqual(w({ kind: "article", title: "The Trophy", body: "Last place buys the trophy." }), { kind: "article", title: "The Trophy", body: "Last place buys the trophy." });
  const s = w({ kind: "setting", article: "waivers", settings: "Waiver Budget: $200 a season.", phrase: "$100" });
  assert.equal(s?.kind, "setting");
  assert.equal(s?.kind === "setting" && s.finding.label, "Waiver Budget");
  assert.deepEqual(w({ kind: "covered", article: "dues", settings: "Dues per Team: $75 a team." }, "dues are $75"), { kind: "covered", article: "dues", articleTitle: "Dues and Payouts", label: "Dues per Team", now: "$75 a team." });
  assert.equal(w({ kind: "covered", article: "dues", settings: "Dues per Team: $90 a team." }), null, "a line that is not there");
  assert.equal(w({ kind: "article", title: "", body: "x" }), null);
});

test("Paste: each part matched to one article at most, its findings checked against its own words", () => {
  const parts = splitPasted(EXAMPLE);
  const raw = JSON.stringify({ parts: [
    { part: 1, article: "dues", findings: [{ article: "dues", phrase: "$40 a team", settings: "Dues per Team: $75 a team.", fix: "$75 a team" }] },
    { part: 2, article: "waivers", findings: [{ article: "waivers", phrase: "$100 a year", settings: "Waiver Budget: $200 a season.", fix: "$200 a season" }, { article: "waivers", phrase: "$40 a team", settings: "Waiver Budget: $200 a season.", fix: "x" }] },
    { part: 3, article: "collusion", findings: [] },
    { part: 4, article: "nope", findings: [] },
    { part: 5, article: "dues", findings: [] },
  ] });
  const read = parsePaste(raw, parts, TEMPLATE)!;
  assert.deepEqual(read.map((p) => p.article), ["dues", "waivers", "collusion", null, null]);
  assert.deepEqual(read.map((p) => p.findings.length), [1, 1, 0, 0, 0], "a phrase from another part is not this part's");
});

test("a pasted constitution saves each part as the commissioner chose, and leaves out the uncovered articles they skip", () => {
  const parts = [
    { heading: "Waivers", body: "FAAB is $100 a year.", article: "waivers", findings: [{ article: "waivers", articleTitle: "Waivers and Free Agents", phrase: "$100 a year", fix: "$200 a season", label: "Waiver Budget", now: "$200 a season." }] },
    { heading: "Dues", body: "Pay $75.", article: "dues", findings: [] },
    { heading: "Trophy", body: "Last place buys it.", article: null, findings: [] },
    { heading: "Tanking", body: "Do not tank.", article: null, findings: [] },
  ];
  const s = pastedSource({ ...DEFAULT_ANSWERS, inactiveDays: 21 }, parts, { 0: "fixed", 1: "template", 2: "own", 3: "leave" }, { collusion: true, dues: true });
  assert.deepEqual(s.edits, { waivers: "FAAB is $200 a season." });
  assert.deepEqual(s.added, [{ id: "add-paste-3", title: "Trophy", body: "Last place buys it." }]);
  assert.deepEqual(s.removed, ["collusion"], "a covered article is never left out");
  assert.equal(s.answers.inactiveDays, 21);
  assert.deepEqual(pastedSource(DEFAULT_ANSWERS, parts, { 0: "mine" }, {}).edits, { waivers: "FAAB is $100 a year." });
});
