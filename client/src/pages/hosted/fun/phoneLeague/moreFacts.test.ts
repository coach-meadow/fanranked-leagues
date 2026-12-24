import { test } from "node:test";
import assert from "node:assert/strict";
import { moreFacts } from "./moreFacts";

test("each row's fact reads in words", () => {
  const f = moreFacts({
    teams: 10, claimed: 4, place: 1, waiver: { label: "FAAB", text: "$100" }, nextRunAt: "2026-07-11T07:00:00Z", onBlock: 4, hot: "Jo Adell, 4 HR", injuries: 2, moved: 1,
    power: 2, grade: { share: "70%", rank: 2 }, luck: "+5.3", picks: 1, seasons: 12, capRoom: "$30", dues: { paid: 8, owing: 10 },
  });
  assert.deepEqual(f, {
    standings: "1st of 10", trades: "4 on the Block", waivers: "$100 Left, Runs Sat", hot: "Jo Adell, 4 HR", news: "2 to the IL", activity: "1 Team Moved", power: "2nd", grades: "70%, 2nd",
    schedule: "5.3 Wins of Luck", picks: "1 Pick", history: "12 Seasons", cap: "$30 Room", dues: "8 of 10 Paid", members: "4 of 10 Claimed",
  });
});

test("a read with nothing to say leaves its row without a fact", () => {
  const f = moreFacts({ teams: 8, claimed: 0, onBlock: 0, moved: 0, dues: { paid: 0, owing: 0 }, waiver: { label: "Claim", text: "3" } });
  assert.equal(f.waivers, "3rd Claim");
  assert.equal(f.members, "0 of 8 Claimed");
  for (const k of ["standings", "trades", "hot", "news", "activity", "power", "grades", "schedule", "picks", "history", "cap", "dues"]) assert.equal(f[k], null, k);
});
