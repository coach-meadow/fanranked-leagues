import { test } from "node:test";
import assert from "node:assert/strict";
import { catsAfterLead, lineCats, orderCats } from "./categoryOrder";

test("a stat line's categories run in the one order, ratio stats last", () => {
  assert.deepEqual(lineCats(["SLG", "HR", "R", "AVG", "RBI"], "H"), ["R", "HR", "RBI", "AVG", "SLG"]);
  assert.deepEqual(lineCats(["SV", "K_P", "W", "ERA", "HLD", "L"], "P"), ["W", "L", "K_P", "HLD", "SV", "ERA"]);
});

test("innings lead a pitcher's line, so IP is not repeated; a hitter's singles sit in H/AB", () => {
  assert.deepEqual(lineCats(["IP", "W", "ERA"], "P"), ["W", "ERA"]);
  assert.deepEqual(lineCats(["1B", "HR", "R"], "H"), ["R", "HR"]);
  // Only the side's own lead folds: a hitter list keeps a stray IP where orderCats puts it.
  assert.deepEqual(lineCats(["IP", "HR"], "H"), orderCats(["IP", "HR"], "H"));
});

// Dec 9 2026 (Dave Thomas Memorial League): IP is one of its pitching categories, and the IP lead beside it drew a
// second IP column on My Team, the Team Log, League Home and the matchup box score.
test("catsAfterLead: a league's IP category sits in the pitchers' lead, every key once, the same every time", () => {
  const P = ["IP", "W", "K_P", "NSVH", "ERA", "WHIP", "BB9", "OAVG", "IP"];
  const H = ["R", "HR", "RBI", "SB", "OBP", "SLG", "KPCT", "R_RBI", "H", "BB"];
  assert.deepEqual(catsAfterLead(P, "P"), ["W", "K_P", "NSVH", "ERA", "WHIP", "BB9", "OAVG"]);
  assert.deepEqual(catsAfterLead(H, "H"), ["R", "H", "HR", "RBI", "SB", "BB", "OBP", "SLG", "KPCT", "R_RBI"]);
  // Toggling Hitters and Pitchers back and forth never grows or reorders either side, and never touches its input.
  const firstP = catsAfterLead(P, "P"), firstH = catsAfterLead(H, "H");
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? "H" : "P";
    const cols = catsAfterLead(side === "P" ? P : H, side);
    assert.deepEqual(cols, side === "P" ? firstP : firstH);
    assert.equal(new Set(["lead", ...cols]).size, cols.length + 1, "no two columns share a key");
  }
  assert.equal(P.length, 9, "the league's list is left as it was");
  // A hitter keeps a 1B column (lineCats folds it for the phone Players rows only).
  assert.deepEqual(catsAfterLead(["1B", "HR"], "H"), ["1B", "HR"]);
});
