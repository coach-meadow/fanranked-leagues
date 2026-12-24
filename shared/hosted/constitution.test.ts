import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveConstitution, validateConstitution, nextConstitution, diffLines, articlePoint, constitutionArticles } from "./constitution";

test("constitution: resolve, validate, version bumps with history, line diff", () => {
  const empty = resolveConstitution({});
  assert.equal(empty.current, null); assert.deepEqual(empty.history, []);
  assert.match(validateConstitution({ body: "  " }) ?? "", /empty/);
  assert.match(validateConstitution({ body: "x".repeat(20_001) }) ?? "", /20000/);
  assert.equal(validateConstitution({ body: "Article 1", summary: "first" }), null);
  const v1 = nextConstitution(empty, "Article 1\r\nRosters are 26.\r\n", "first draft", "c", "Commissioner", "2027-01-01T00:00:00Z");
  assert.equal(v1.current!.version, 1); assert.equal(v1.current!.body, "Article 1\nRosters are 26."); assert.deepEqual(v1.history, []);
  const v2 = nextConstitution({ ...v1, acks: { u1: 1 } }, "Article 1\nRosters are 28.\nArticle 2\nDues are 50.", null, "c", "Commissioner", "2027-02-01T00:00:00Z");
  assert.equal(v2.current!.version, 2); assert.equal(v2.history.length, 1); assert.equal(v2.history[0].version, 1); assert.deepEqual(v2.acks, {}, "a new version clears the read marks");
  let c = v2; for (let i = 0; i < 30; i++) c = nextConstitution(c, `v${i}`, null, "c", null, "2027-03-01T00:00:00Z");
  assert.equal(c.history.length, 31, "no cap: the server moves every past version into its own table, none is dropped");
  const d = diffLines(v1.current!.body, v2.current!.body);
  assert.equal(d.added, 3); assert.equal(d.removed, 1);
  assert.deepEqual(d.changed.map((x) => x.kind + x.line), ["+Rosters are 28.", "+Article 2", "+Dues are 50.", "-Rosters are 26."]);
  assert.deepEqual(diffLines("same", "same"), { added: 0, removed: 0, changed: [] });
});

test("constitutionReadersLine: the Rules tab's line, moved from ConstitutionPanel.tsx", async () => {
  const { constitutionReadersLine } = await import("./constitution");
  assert.equal(constitutionReadersLine(4, 10, true), "4 of 10 managers have read it · you have");
  assert.equal(constitutionReadersLine(1, 0, false), "1 of 1 manager have read it");
});

test("articlePoint: an article's first sentence, never cut at an abbreviation or a price", () => {
  assert.equal(articlePoint("Claims run at 3:00 a.m. Eastern. Highest bid wins."), "Claims run at 3:00 a.m. Eastern");
  assert.equal(articlePoint("Each add costs $1.50 all year. No refunds."), "Each add costs $1.50 all year");
  assert.equal(articlePoint("No period here"), "No period here");
});

test("constitutionArticles: numbered paragraphs read as articles, any other text does not", () => {
  const read = constitutionArticles("Our League\n\n1. Trades. Any two teams can deal. Votes run a day.\nNo collusion.\n2. Dues. Pay by May 1.")!;
  assert.equal(read.intro, "Our League");
  assert.deepEqual(read.articles.map((a) => [a.n, a.title, a.point]), [[1, "Trades", "Any two teams can deal"], [2, "Dues", "Pay by May 1"]]);
  assert.match(read.articles[0].body, /No collusion\.$/);
  assert.equal(constitutionArticles("Be nice.\nHave fun."), null);
  assert.equal(constitutionArticles("1. Only one. It is not a list."), null);
});
