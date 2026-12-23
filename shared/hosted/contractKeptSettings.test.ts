/**
 * A kept-model league's rules once it is made: the Rules tab, the invite page and the apps say the kept rules, not the classic ones,
 * and add each switch the league turned on.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contractRuleSentences, keptPlainWords, keptRuleSentences, keptFloatShareLabel, keptStaticRaiseLabel } from "./contractMode";
import { contractLeagueKeepers } from "./keeperTemplates";

const KEPT = (extra: Record<string, unknown> = {}) => ({ keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 }, contracts: { enabled: true, model: "kept", maxYears: 5, slotCounts: { 5: 1, 4: 2, 3: 3, 2: 4 }, cutPenaltyPct: 50, ...extra } } });
const CLASSIC = { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 }, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 50 } } };

test("a kept league's rule sentences are its plain words, never the classic ones", () => {
  const s = KEPT({ floatSharePct: 75, staticRaisePct: 5 });
  const lines = contractRuleSentences(s, 12);
  assert.deepEqual(lines, keptPlainWords(s, 12));
  assert.ok(lines.some((l) => l.includes("75% of what he out-earned")));
  assert.ok(lines.some((l) => l.includes("rises 5% a season")));
  assert.ok(!lines.some((l) => /year contracts\. The team picks the years/.test(l)), "no classic years sentence");
  // A new league made by the wizard reads the same.
  assert.deepEqual(contractRuleSentences({ keepers: contractLeagueKeepers(260) }, 12), keptPlainWords({ keepers: contractLeagueKeepers(260) }, 12));
});

test("a kept league adds cap loans and the retained share when on, after its plain words", () => {
  const s = KEPT({ capLoans: true, retained: { enabled: true, maxPct: 40, seasons: 2 } });
  const lines = keptRuleSentences(s, 12);
  assert.deepEqual(lines.slice(0, keptPlainWords(s, 12).length), keptPlainWords(s, 12));
  assert.ok(lines.some((l) => l.startsWith("Cap space traded during the season is a cap loan")));
  assert.ok(lines.some((l) => l.includes("up to 40% of a player's salary, for up to 2 seasons")));
});

test("a classic contract league keeps its own sentences", () => {
  const lines = contractRuleSentences(CLASSIC, 12);
  assert.notDeepEqual(lines, keptPlainWords(CLASSIC, 12));
  assert.ok(lines.some((l) => l.startsWith("Cutting a player under contract costs 50%")));
});

test("the kept knobs' labels", () => {
  assert.equal(keptFloatShareLabel(50), "50% of What He Out-Earns");
  assert.equal(keptStaticRaiseLabel(10), "+10% a Season");
  assert.equal(keptStaticRaiseLabel(0), "Flat, Never Changes");
});

test("a kept league with arbitration on says it once on the Rules tab, in arbitration's own sentences", () => {
  const s = KEPT({ arbitration: { mode: "allocation", budgetPerTeam: 25, minPerTeam: 1, maxPerTeam: 3, maxPerPlayer: 0, raiseCapPct: 0, raiseCapAmount: 0 } });
  const lines = keptRuleSentences(s, 12);
  assert.equal(lines.filter((l) => /arbitration/i.test(l) && !/^What each team put/.test(l)).length, 1, lines.join("\n"));
  assert.ok(lines.some((l) => l.startsWith("Arbitration: in its window after the Decision Window, each team spreads $25")));
  assert.ok(keptPlainWords(s, 12).some((l) => l.startsWith("In arbitration each offseason")), "the setup's In Plain Words still says it");
});

test("Winning Bid Pays: under $1 More Than the Next Bid the rules say the price, not the bid, is his salary", () => {
  const next = { ...KEPT(), waivers: { mode: "faab", winnerPays: "next_bid" } };
  assert.match(keptPlainWords(next, 12)[1], /^A player's first salary is what he went for at the auction\. A waiver claim pays \$1 more than the next-highest bid, never more than its own bid, and a free agent nobody claimed signs for \$1\.$/);
  assert.match(keptPlainWords(KEPT(), 12)[1], /A waiver claim pays his winning bid/);
  const classicNext = { ...CLASSIC, waivers: { mode: "faab", winnerPays: "next_bid" } };
  assert.ok(contractRuleSentences(classicNext, 12).some((l) => l.includes("pays $1 more than the next-highest bid, never more than its own bid, and that price is his salary")));
  assert.ok(contractRuleSentences(CLASSIC, 12).some((l) => l.includes("the winning bid is his salary")));
});
