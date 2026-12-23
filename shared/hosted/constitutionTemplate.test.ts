import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleBook, type RuleBookInput } from "./rulesBook";
import {
  ANSWER_QUESTIONS, DEFAULT_ANSWERS, applyStaleChoices, buildTemplate, emptySource, mergeArticles, publishedArticles, renderBody, resolveAnswers,
  rowLine, staleCheck, templateLeagueOf, templateOffered, templateSnapshot, validateSource, wordDiff, type ConstitutionSource,
} from "./constitutionTemplate";

const CATS = ["R", "HR", "AVG", "W", "ERA"];
const BASE = { scoring: { format: "h2h_categories", h2hMode: "each_category", categories: CATS }, waivers: { mode: "faab" }, faab: { budget: 100 }, playoffs: { teams: 4 } };
const franchises = [{ id: "f1", name: "Northside Nine", userId: "u1" }, { id: "f2", name: "Rally Boys", userId: "u2" }, { id: "f3", name: "Third Team", userId: "u3" }, { id: "f4", name: "Fourth", userId: null }];
const league = (settings: any, over: any = {}) => ({ name: "Lakeshore Dynasty", kind: "dynasty", leagueType: "dynasty", state: "in_season", hasPlayedASeason: true, seasonYear: 2027, visibility: "private", calendar: { tradeDeadline: "2027-08-15", playoffsStart: "2027-09-01", seasonEnd: "2027-09-26" }, commissionerUserId: "u1", settings, ...over });
const input = (settings: any, over: any = {}): RuleBookInput => ({ league: league(settings, over), franchises, isCommissioner: false, today: "2027-07-10" });
const template = (settings: any, answers: any = null, over: any = {}) => buildTemplate(ruleBook(input(settings, over)), templateLeagueOf(league(settings, over), franchises.length), answers);

test("the template: settings articles in the rule book's words, then how the league runs", () => {
  const t = template(BASE);
  const ids = t.map((x) => x.id);
  assert.deepEqual(ids.slice(0, 3), ["league", "scoring", "rosters"]);
  assert.ok(ids.includes("waivers") && ids.includes("trades") && ids.includes("playoffs") && ids.includes("dates"));
  assert.deepEqual(ids.slice(-6), ["commish", "collusion", "inactive", "disputes", "amend", "conduct"]);
  assert.ok(!ids.includes("dues"), "no dues, no dues article");
  assert.ok(!ids.includes("contracts"));
  const lg = t.find((x) => x.id === "league")!;
  assert.match(lg.body, /^Lakeshore Dynasty is a dynasty league of 4 teams, run on Fantasy Baseball Leagues\./);
  assert.match(lg.body, /League Settings decide/);
  // A rule book row reads "Label: sentence." with a full stop.
  const sc = t.find((x) => x.id === "scoring")!;
  assert.match(sc.body, /Hitting Categories: R, HR, AVG\./);
  assert.match(sc.body, /Lower wins: ERA\./);
  // The trade rows are their own article; the waiver rows stay with waivers.
  const tr = t.find((x) => x.id === "trades")!.body;
  assert.match(tr, /^Trade Review: /m);
  assert.doesNotMatch(t.find((x) => x.id === "waivers")!.body, /Trade Review/);
  assert.ok(t.filter((x) => x.src === "answers").every((x) => x.chapter === "runs"));
});

test("rowLine: Also reads as a paragraph, and only the trade deadline keeps its tail", () => {
  assert.equal(rowLine({ label: "Teams", short: "12", full: "12" }), "Teams: 12.");
  assert.equal(rowLine({ label: "Also", short: "x", full: "More words here." }), "More words here.");
  assert.equal(rowLine({ label: "Trade Deadline", short: "Aug 15", full: "Sun, Aug 15", tail: { full: " · trades reopen Nov 1" } }), "Trade Deadline: Sun, Aug 15, trades reopen Nov 1.");
  assert.equal(rowLine({ label: "Players Not on Waivers", short: "x", full: "Add at once", tail: { full: " · closed in Offseason Mode" } }), "Players Not on Waivers: Add at once.");
});

test("the answers shape the league-running articles, and the league's type and settings do too", () => {
  const t = template(BASE, { collusionPenalty: "remove", inactiveDays: 7, appeal: "none", amendWho: "commish", amendWhen: "any" });
  const body = (id: string) => t.find((x) => x.id === id)!.body;
  assert.match(body("collusion"), /are removed from the league/);
  assert.match(body("inactive"), /in 7 days gets a warning/);
  assert.match(body("inactive"), /takes over the roster and picks/);
  assert.match(body("disputes"), /ruling is final/);
  assert.match(body("amend"), /^The commissioner can change a rule\. A change can be made at any time/);
  // Commissioner trades: a co-commissioner reviews only when the league has one.
  assert.match(template(BASE, { commishTrades: "co" }).find((x) => x.id === "commish")!.body, /Until the league has one/);
  assert.match(template({ ...BASE, commissioners: { co: ["u2"] } }, { commishTrades: "co" }).find((x) => x.id === "commish")!.body, /reviewed by a co-commissioner instead/);
  // The reversal window comes from League Settings › Trades.
  assert.match(template({ ...BASE, trades: { reversalDays: 3 } }).find((x) => x.id === "collusion")!.body, /For 3 days after a trade goes through/);
  // A redraft league hands the team over without a roster to carry.
  assert.doesNotMatch(template(BASE, null, { leagueType: "redraft" }).find((x) => x.id === "inactive")!.body, /takes over the roster/);
  // A best ball league has no trades: no trades article, no collusion article.
  const bb = template({ ...BASE, bestBallLeague: { enabled: true } }).map((x) => x.id);
  assert.ok(!bb.includes("trades") && !bb.includes("collusion"));
});

test("dues turn on their article; answers fall back to the defaults", () => {
  assert.ok(template({ ...BASE, dues: { amount: 50 } }).some((x) => x.id === "dues"));
  assert.deepEqual(resolveAnswers({ inactiveDays: 30, appeal: "majority", junk: 1 }), { ...DEFAULT_ANSWERS, appeal: "majority" });
  assert.equal(ANSWER_QUESTIONS.length, Object.keys(DEFAULT_ANSWERS).length);
  assert.equal(templateOffered("dynasty"), true);
});

test("merge: edits, removals and added articles, numbered in chapter order, rendered as one text", () => {
  const t = template(BASE);
  const src: ConstitutionSource = { ...emptySource(), edits: { conduct: "Be nice." }, removed: ["dates"], added: [{ id: "add-trophy", title: "The Trophy", body: "Last place buys it." }] };
  const m = mergeArticles(t, src);
  assert.equal(m.find((x) => x.id === "conduct")!.status, "edited");
  assert.equal(m.find((x) => x.id === "dates")!.n, null);
  const added = m.find((x) => x.id === "add-trophy")!;
  assert.equal(added.chapter, "added");
  assert.equal(added.n, m.filter((x) => x.n != null).length, "added articles come last");
  const body = renderBody(m);
  assert.match(body, /^THE GAME\n\nArticle 1\. The League\n/);
  assert.match(body, /HOW THE LEAGUE RUNS/);
  assert.match(body, /ADDED BY THE COMMISSIONER\n\nArticle \d+\. The Trophy\nLast place buys it\.$/);
  assert.doesNotMatch(body, /Key Dates/);
  assert.match(body, /Article \d+\. Conduct\nBe nice\./);
  // An edit that matches the template is not an edit.
  assert.equal(mergeArticles(t, { ...emptySource(), edits: { conduct: t.find((x) => x.id === "conduct")!.body } }).find((x) => x.id === "conduct")!.status, "answers");
  assert.equal(publishedArticles(m).length, m.filter((x) => x.n != null).length);
});

test("validateSource: what it refuses, and what it cleans", () => {
  assert.ok("problem" in validateSource(null));
  assert.ok("problem" in validateSource({ edits: { conduct: "  " } }));
  assert.ok("problem" in validateSource({ added: [{ id: "add-x", title: "", body: "words" }] }));
  assert.ok("problem" in validateSource({ added: [{ id: "bad id", title: "T", body: "words" }] }));
  assert.ok("problem" in validateSource({ added: Array.from({ length: 31 }, (_, i) => ({ id: `add-${i}`, title: "T", body: "b" })) }));
  const ok = validateSource({ edits: { conduct: " Be nice.\r\n " }, removed: ["dates", "dates", "bad id"], added: [{ id: "add-a", title: " Trophy ", body: " Words. " }], answers: { appeal: "none" } });
  assert.ok("source" in ok);
  if ("source" in ok) {
    assert.equal(ok.source.edits.conduct, "Be nice.");
    assert.deepEqual(ok.source.removed, ["dates"]);
    assert.deepEqual(ok.source.added, [{ id: "add-a", title: "Trophy", body: "Words." }]);
    assert.equal(ok.source.answers.appeal, "none");
  }
});

test("staleCheck: a settings change rewrites template articles, flags edited ones, adds and drops articles", () => {
  const before = template({ ...BASE, keepers: { count: 3 } });
  const src: ConstitutionSource = { ...emptySource(), edits: { trades: "Trades are reviewed by the league." } };
  const published = publishedArticles(mergeArticles(before, src));
  const snap = templateSnapshot(before);
  assert.deepEqual(staleCheck(before, src, snap, published), [], "nothing changed");
  // FAAB budget and trade review change, dues turn on, keepers turn off.
  const after = template({ ...BASE, faab: { budget: 200 }, trades: { review: "commissioner" }, dues: { amount: 50 } });
  const stale = staleCheck(after, src, snap, published);
  const kind = (id: string) => stale.find((x) => x.id === id)?.kind;
  assert.equal(kind("waivers"), "changed");
  assert.equal(kind("trades"), "conflict");
  assert.equal(stale.find((x) => x.id === "trades")!.mine, "Trades are reviewed by the league.");
  assert.equal(kind("dues"), "new");
  assert.equal(kind("keepers"), "gone");
  // The commissioner's picks: update takes the template, keep holds their words, a new article can be left out.
  const next = applyStaleChoices(src, stale, { trades: "keep", dues: "keep" });
  assert.equal(next.edits.trades, "Trades are reviewed by the league.");
  assert.ok(next.removed.includes("dues"));
  const next2 = applyStaleChoices(src, stale, { trades: "update" });
  assert.equal(next2.edits.trades, undefined);
  // A removed article is never flagged.
  assert.equal(staleCheck(after, { ...src, removed: ["waivers"] }, snap, published).some((x) => x.id === "waivers"), false);
});

test("wordDiff marks the words that changed", () => {
  const d = wordDiff("FAAB is $100 a team.", "FAAB is $200 a team.");
  assert.deepEqual(d.before.filter((x) => x.k === "del").map((x) => x.t), ["$100"]);
  assert.deepEqual(d.after.filter((x) => x.k === "add").map((x) => x.t), ["$200"]);
  assert.equal(d.after.map((x) => x.t).join(""), "FAAB is $200 a team.");
});

test("stale picks: keep holds the words managers have, an edit is the commissioner's own, a conflict must be picked", async () => {
  const { staleOpen, articleChanges } = await import("./constitutionTemplate");
  const before = template(BASE);
  const src: ConstitutionSource = { ...emptySource(), edits: { trades: "Trades are reviewed by the league." } };
  const published = publishedArticles(mergeArticles(before, src));
  const after = template({ ...BASE, faab: { budget: 200 }, trades: { review: "commissioner" } });
  const stale = staleCheck(after, src, templateSnapshot(before), published);
  assert.deepEqual(staleOpen(stale, {}), ["Trades"]);
  assert.deepEqual(staleOpen(stale, { trades: "keep" }), []);
  const kept = applyStaleChoices(src, stale, { waivers: "keep", trades: { edit: "Our own trade words." } });
  assert.equal(kept.edits.waivers, published.find((x) => x.id === "waivers")!.body, "keep = the published words, as an edit");
  assert.equal(kept.edits.trades, "Our own trade words.");
  // The change list against the published articles.
  const next = mergeArticles(after, applyStaleChoices(src, stale, { trades: "update" }));
  const lines = articleChanges(published, next);
  assert.ok(lines.some((l) => /Waivers and Free Agents: new words$/.test(l)));
  assert.ok(lines.some((l) => /Trades: new words$/.test(l)));
  assert.deepEqual(articleChanges(published, mergeArticles(before, src)), []);
  assert.match(articleChanges(null, next)[0], /^Written from League Settings: \d+ articles$/);
  assert.ok(articleChanges(published, mergeArticles(before, { ...src, removed: ["conduct"] })).includes("Conduct: removed"));
});
