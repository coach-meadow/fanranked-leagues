import { test } from "node:test";
import assert from "node:assert/strict";
import { managerRows,
  assetFate, duesEachLine, duesTag, duesTiles, newsDay, payoutsMeta, headlineCase, keyDateWhen, managerLine, moveHead, movesCountLine, newsClub, newsHeadline, newsPositions,
  phoneMoveShown, previewOnWord, seasonLine, sourceTag, wltLine,
} from "./h4words";

test("phone move filter: drops fold into Adds, claims and trades stand alone (spec block activity)", () => {
  assert.equal(phoneMoveShown("drop", "adds"), true);
  assert.equal(phoneMoveShown("add_drop", "adds"), true);
  assert.equal(phoneMoveShown("claim", "adds"), false);
  assert.equal(phoneMoveShown("claim", "claims"), true);
  assert.equal(phoneMoveShown("trade", "trades"), true);
  assert.equal(phoneMoveShown("trade", "adds"), false);
  assert.equal(phoneMoveShown("commish", "all"), true);
});

test("move head: a won claim, a lost claim, a trade", () => {
  const claim = { kind: "claim" as const, teamName: "Rally Boys", added: [1], dropped: [1] };
  assert.deepEqual(moveHead(claim, null), { teams: ["Rally Boys"], verb: "won a waiver claim", tag: { label: "Claim", tone: "" } });
  assert.deepEqual(moveHead({ ...claim, teamName: "Salt Sluggers" }, { text: "Lost", dead: true }, "outbid"),
    { teams: ["Salt Sluggers"], verb: "were outbid on a claim", tag: { label: "Lost", tone: "r" } });
  const trade = { kind: "trade" as const, sides: [{ teamName: "Rally Boys" }, { teamName: "Backdoor Sliders" }], added: [], dropped: [] };
  assert.deepEqual(moveHead(trade, null), { teams: ["Rally Boys", "Backdoor Sliders"], verb: "traded", tag: { label: "Trade", tone: "n" } });
  assert.equal(moveHead({ kind: "drop", teamName: "Mud Hens", added: [], dropped: [1] }, null).verb, "dropped a player");
  assert.deepEqual(moveHead(trade, { text: "pending", dead: false }).tag, { label: "Pending", tone: "w" });
});

test("asset fate and the count line", () => {
  assert.equal(assetFate("added", false), "Added");
  assert.equal(assetFate("dropped", true), "Not Dropped");
  assert.equal(assetFate({ to: "Rally Boys" }, false), "To Rally Boys");
  assert.equal(movesCountLine(10, "48-hour window"), "10 moves · trade review: 48-hour window");
  assert.equal(movesCountLine(1, null), "1 move");
});

test("news: the IL line, the return line, other moves in Title Case", () => {
  const il = { kind: "il", playerName: "Zack Gelof", team: "Athletics", text: "Athletics placed 3B Zack Gelof on the 10-day injured list. Right knee laceration" };
  assert.deepEqual(newsHeadline(il), { text: "10-Day IL: Right Knee Laceration", tone: "bad" });
  assert.equal(newsPositions(il), "3B");
  assert.equal(newsClub(il), "ATH");
  const retro = { kind: "il", playerName: "Ranger Suarez", team: "Boston Red Sox", text: "Boston Red Sox placed LHP Ranger Suarez on the 15-day injured list retroactive to July 6, 2026. Left groin strain" };
  assert.equal(newsHeadline(retro).text, "15-Day IL: Left Groin Strain");
  const back = { kind: "activated", playerName: "Ryan Jeffers", team: "Minnesota Twins", text: "Minnesota Twins activated C Ryan Jeffers from the 10-day injured list" };
  assert.deepEqual(newsHeadline(back), { text: "Activated From the 10-Day IL", tone: "ok" });
  const rehab = { kind: "signed", playerName: "Max Scherzer", team: "Buffalo Bisons", text: "Toronto Blue Jays sent RHP Max Scherzer on a rehab assignment to Buffalo Bisons" };
  assert.deepEqual(newsHeadline(rehab), { text: "Sent on a Rehab Assignment to Buffalo Bisons", tone: null });
  assert.equal(newsHeadline({ kind: "other", playerName: "Willson Contreras", team: "Boston Red Sox", text: "1B Willson Contreras suspended" }).text, "Suspended");
  assert.equal(newsPositions({ ...rehab, positions: ["SP"] }), "SP");
  assert.equal(newsClub({ ...rehab, club: "TOR" }), "TOR");
  assert.equal(headlineCase("recalled from the minors"), "Recalled From the Minors");
});

test("chat preview ends on a whole word when the read cut it", () => {
  const cut = "Priya: Matchup of the week is Mud Hens against Dinger Kings and I am up 9-8 with the Fri";
  assert.equal(previewOnWord(cut), "Priya: Matchup of the week is Mud Hens against Dinger Kings and I am up 9-8 with the");
  assert.equal(previewOnWord("Waivers ran. 3 claims awarded, 2 lost."), "Waivers ran. 3 claims awarded, 2 lost.");
  assert.equal(previewOnWord(null), "");
});

test("history lines", () => {
  assert.equal(managerLine({ seasons: 11, titles: 0, best: 2 }), "11 seasons · best 2nd");
  assert.equal(managerLine({ seasons: 10, titles: 1, best: 1 }), "10 seasons · 1 title");
  assert.equal(wltLine({ w: 1760, l: 1602, t: 224 }), "1760-1602-224");
  assert.equal(wltLine({ w: 80, l: 70, t: 0 }), "80-70");
  assert.equal(seasonLine({ manager: "Elena", line: "226-135-17", myFinish: 3 }), "Elena · 226-135-17 · You finished 3rd");
  assert.equal(seasonLine({ myFinish: 9 }), "You finished 9th");
  assert.equal(sourceTag("From Yahoo"), "Yahoo");
  assert.equal(sourceTag("Pasted Standings"), "Pasted Standings");
});

test("key date wording", () => {
  assert.equal(keyDateWhen(36), "In 36 days");
  assert.equal(keyDateWhen(1), "In 1 day");
  assert.equal(keyDateWhen(0), "Today");
  assert.equal(keyDateWhen(-3), "3 days ago");
  assert.equal(keyDateWhen(-1), "1 day ago", "yesterday is one day, not one days");
});

test("dues tiles, tags and heads", () => {
  assert.deepEqual(duesTiles({ collected: 400, expected: 500, paid: 8, total: 10 }, { status: "paid", amount: "50.00" }), [
    { value: "$400", label: "Collected of $500" }, { value: "8 of 10", label: "Teams Paid" }, { value: "Paid", label: "Your $50" },
  ]);
  assert.equal(duesTiles({ collected: 0, paid: 0, total: 10 }, { status: "pending", amount: 50, paidAmount: 20 })[2].value, "$30 Due");
  assert.equal(duesTiles({ collected: 0, paid: 0, total: 10 }, { status: "waived", amount: 50 })[2].value, "Waived");
  assert.equal(duesTiles({ collected: 0, paid: 0, total: 10 }, null).length, 2);
  assert.deepEqual(duesTag({ status: "paid" }), { label: "Paid", tone: "g" });
  assert.deepEqual(duesTag({ status: "pending", paidAmount: 0 }), { label: "Due", tone: "w" });
  assert.deepEqual(duesTag({ status: "pending", paidAmount: 20 }), { label: "$20 In", tone: "w" });
  assert.equal(duesEachLine([{ amount: "50.00" }, { amount: 50 }]), "$50 a Team");
  assert.equal(duesEachLine([{ amount: 50 }, { amount: 60 }]), null);
  assert.equal(payoutsMeta({ pot: 400, expected: 500 }), "Pot $400 of $500");
  assert.equal(newsDay("2026-07-10"), "Friday, Jul 10");
});

test("the Managers card hides real names on a public sample", () => {
  const m = { managers: [{ userId: "a", name: "Pat Doe", role: "owner", you: true }, { userId: "b", name: "Sam Roe", role: "co_manager", you: false }] };
  assert.deepEqual(managerRows(m, true), [
    { key: "a", name: "You", line: "Owner · your name hidden on a public sample" },
    { key: "b", name: "Co-Manager", line: "Name hidden on a public sample" },
  ]);
  assert.deepEqual(managerRows(m, false).map((r) => [r.name, r.line]), [["You", "Owner · Pat Doe"], ["Sam Roe", "Co-Manager"]]);
});
