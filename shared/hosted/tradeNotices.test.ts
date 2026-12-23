/** Storyboard T8: the words trade notices use. Pure, no DB. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tradeHeadline, counterChanges, vetoLine, vetoedByLeague, reviewWaitLine, tradeNoticeCopy, resolvedReviewNotice, closesAtText, teamsWithNoManager, noManagerOfferLine, NO_MANAGER_TAG, tradeNotice, tradeDealPhrase, dealCountHeadline, tradeWhenShort, tradeWhenLong, tradeGoesThrough } from "./tradeNotices";
import { andList, andListGlue } from "../words";

const sides = (mine: string[], theirs: string[]) => [
  { id: "a", team: "Cheese and Crackers", sends: mine },
  { id: "b", team: "Bat Flips", sends: theirs },
];

test("headline names the proposing team and the deal, and shortens a long side", () => {
  assert.equal(andList(["A"]), "A");
  assert.equal(andList(["A", "B"]), "A and B");
  assert.equal(andList(["A", "B", "C"]), "A, B and C");
  assert.equal(andList([]), "");
  assert.equal(andList(["A", "B", "C", "D"]), "A, B, C and D");
  assert.deepEqual([0, 1, 2].map((i) => andListGlue(i, 3)), ["", ", ", " and "], "the glue a list of links uses");
  assert.equal(
    tradeHeadline(sides(["Vladimir Guerrero Jr.", "Evan Carter", "2028 R2 pick"], ["Jackson Merrill"]), "a"),
    "Cheese and Crackers offers Vladimir Guerrero Jr., Evan Carter and 2028 R2 pick for Jackson Merrill",
  );
  assert.equal(
    tradeHeadline(sides(["P1", "P2", "P3", "P4", "P5"], ["Q1"]), "a"),
    "Cheese and Crackers offers P1, P2 and 3 more for Q1",
  );
  assert.equal(tradeHeadline(sides([], ["Q1"]), "a"), "Cheese and Crackers offers nothing for Q1");
  assert.equal(tradeHeadline(sides(["Q1"], ["P1"]), "b"), "Bat Flips offers P1 for Q1", "told from the proposer's side");
  assert.equal(
    tradeHeadline([...sides(["P1"], ["Q1"]), { id: "c", team: "Third Team", sends: ["R1"] }], "a"),
    "Cheese and Crackers offers P1 in a three-team deal with Bat Flips and Third Team",
  );
  assert.equal(tradeHeadline(sides(["P1"], ["Q1"]), "a", "sends"), "Cheese and Crackers sends P1 for Q1");
});

test("a counter says what it added, asked for and took out", () => {
  const before = [
    { kind: "player", playerId: "x", from: "a", to: "b", label: "Evan Carter" },
    { kind: "player", playerId: "y", from: "b", to: "a", label: "Jackson Merrill" },
  ];
  const after = [
    { kind: "player", playerId: "y", from: "b", to: "a", label: "Jackson Merrill" },
    { kind: "player", playerId: "z", from: "b", to: "a", label: "Bobby Witt Jr." },
    { kind: "pick", pickId: "k", from: "a", to: "b", label: "2028 R1 pick" },
  ];
  assert.equal(counterChanges(before, after, "b"), "Adds Bobby Witt Jr., asks for 2028 R1 pick and takes out Evan Carter");
  assert.equal(counterChanges(before, before, "b"), null, "the same terms change nothing");
  const faab = (amount: number) => ({ kind: "faab", amount, from: "a", to: "b", label: `$${amount} FAAB` });
  assert.equal(counterChanges([faab(5)], [faab(10)], "b"), "Asks for $10 FAAB and takes out $5 FAAB");
});

test("a veto says who vetoed it", () => {
  assert.equal(vetoLine(true, { teams: "T1 and T2", vetoes: 3 }), "The league voted down the trade between T1 and T2 (3 vetoes).");
  assert.equal(vetoLine(true, { vetoes: 1 }), "The league voted down the trade (1 veto).");
  assert.equal(vetoLine(false, { teams: "T1 and T2", reason: "not even close" }), "The commissioner vetoed the trade between T1 and T2: not even close.");
  assert.equal(vetoLine(false, { reason: "Lopsided!" }), "The commissioner vetoed the trade: Lopsided!");
  assert.equal(vetoedByLeague({ by: "league" }), true);
  assert.equal(vetoedByLeague({ by: "commissioner", reason: "league vote rigging" }), false);
  assert.equal(vetoedByLeague({ reason: "vetoed by league vote (2 vetoes)" }), true, "an older notice reads its reason");
  assert.equal(vetoedByLeague({ reason: "lopsided" }), false);
});

test("a trade in review says what it waits on and when that ends", () => {
  const at = "2027-05-13T19:00:00.000Z";
  assert.equal(closesAtText(at), "Thu, May 13, 3:00 PM ET");
  assert.equal(reviewWaitLine("vote", at, 2), "Every team accepted, so the league votes on it until Thu, May 13, 3:00 PM ET. It goes through unless 2 teams veto it. Players move after midnight Eastern, so today's stats stay with their current teams.");
  assert.equal(reviewWaitLine("commissioner", at), "Every team accepted, so it waits on the commissioner until Thu, May 13, 3:00 PM ET. With no decision by then it goes through. Players move after midnight Eastern, so today's stats stay with their current teams.");
  assert.equal(reviewWaitLine("window", null), "Every team accepted. It goes through when the review window closes unless the commissioner vetoes it. Players move after midnight Eastern, so today's stats stay with their current teams.");
});

test("notice copy: new payloads get the new words, older ones fall back, decided reviews read as closed", () => {
  // Trade flow respec: push titles in Title Case, the line is the board's short line, the note stays in
  // the email (and the decline's "Their message"); a payload with no names still reads, in plain words.
  const offer = tradeNoticeCopy("trade_offered", { fromTeam: "T1", headline: "T1 offers A for B", note: "Fair?" })!;
  assert.equal(offer.title, "Trade Offer From T1");
  assert.equal(offer.subject, "T1 sent you a trade: T1 offers A for B");
  assert.equal(offer.line, "T1 offers A for B.");
  assert.deepEqual(tradeNoticeCopy("trade_offered", { tradeId: "t" }), { subject: "Another team sent you a trade", title: "New Trade Offer", line: "Accept, counter or decline on the trade page." }, "an older offer still reads");
  const counter = tradeNoticeCopy("trade_countered", { fromTeam: "T2", headline: "T2 offers B for A and C", changes: "Asks for C" })!;
  assert.equal(counter.title, "T2 Countered");
  assert.equal(counter.line, "Asks for C. New deal: T2 offers B for A and C.");
  assert.equal(tradeNoticeCopy("trade_declined", { byTeam: "T2", note: "No thanks" })!.line, "Nothing moved. Their message: “No thanks”");
  assert.equal(tradeNoticeCopy("trade_declined", { byTeam: "T2" })!.line, "Nothing moved.");
  assert.equal(tradeNoticeCopy("trade_declined", { byTeam: "T2" })!.title, "T2 Declined");
  assert.equal(tradeNoticeCopy("trade_withdrawn", { byTeam: "T1", note: "Changed my mind" })!.line, "T1 pulled the offer back. Nothing moved. Their note: “Changed my mind”");
  assert.deepEqual(tradeNoticeCopy("trade_withdrawn", { byCommissioner: true }), { subject: "The commissioner withdrew the trade offer", title: "Offer Withdrawn", line: "The commissioner pulled the offer back. Nothing moved." });
  assert.equal(tradeNoticeCopy("trade_vetoed", { by: "league", vetoes: 2, reason: "vetoed by league vote (2 vetoes)" })!.line, "The league voted down your trade (2 vetoes). Nothing moved.");
  assert.equal(tradeNoticeCopy("trade_vetoed", { by: "commissioner", reason: "not even close" })!.line, "The commissioner vetoed your trade: not even close. Nothing moved.");
  assert.equal(tradeNoticeCopy("trade_in_review", { mode: "commissioner" })!.subject, "Your trade is waiting on the commissioner");
  assert.equal(tradeNoticeCopy("trade_vote_open", { teams: "T1 and T2" })!.line, "T1 and T2 agreed to a trade. Vote to approve or veto it before the window closes.");
  assert.deepEqual(tradeNoticeCopy("trade_vote_open", { teams: "T1 and T2", resolved: "executed" }), { subject: "Trade vote closed", title: "Trade Vote Closed", line: "The trade took effect. Nothing left to decide." });
  assert.equal(resolvedReviewNotice("trade_review_needed", { resolved: "vetoed" })?.title, "Trade Review Closed");
  assert.equal(resolvedReviewNotice("trade_offered", { resolved: "vetoed" }), null, "only review notices stand down");
  assert.equal(tradeNoticeCopy("trade_comment", {})!.title, "New Comment on Your Trade", "every trade notice has words, an older one too");
  for (const t of ["trade_offered", "trade_countered", "trade_declined", "trade_withdrawn", "trade_vetoed", "trade_vote_open", "trade_in_review"]) {
    const c = tradeNoticeCopy(t, { fromTeam: "T1", byTeam: "T2", headline: "T1 offers A for B", changes: "Adds C", mode: "vote", votesToVeto: 2, closesAt: "2027-05-13T19:00:00.000Z" });
    assert.ok(c, t);
    for (const s of [c.subject, c.title, c.line]) assert.ok(!s.includes("—"), `${t}: no em dash`);
  }
});

test("an offer to a team with no manager (Dec 4 2026): which teams those are, the builder's line, and the commissioner's notice", () => {
  const owners = [{ id: "a", userId: "u1" }, { id: "b", userId: null }, { id: "c" }, { id: "d", userId: "u4" }];
  assert.deepEqual(teamsWithNoManager(["a", "b", "c", "d"], owners), ["b", "c"]);
  assert.deepEqual(teamsWithNoManager(["a", "b"], undefined), [], "no team list, nothing to say");
  assert.equal(NO_MANAGER_TAG, "No Manager Yet");
  assert.equal(noManagerOfferLine("Intentional Balks"), "Intentional Balks has no manager yet. Nobody can answer this offer until someone claims the team, and it expires if nobody does. The commissioner is told it is waiting.");
  const p = { forCommissioner: true, openTeam: "Intentional Balks", fromTeam: "Milwaukee High Lifes", headline: "Milwaukee High Lifes offers Nick Kurtz for Aaron Judge", note: "Deal?" };
  assert.deepEqual(tradeNoticeCopy("trade_offered", p), {
    subject: "A trade offer is waiting on Intentional Balks, which has no manager",
    title: "Offer to a Team With No Manager",
    line: "Milwaukee High Lifes sent Intentional Balks a trade offer: Milwaukee High Lifes offers Nick Kurtz for Aaron Judge. Their note: \"Deal?\" Intentional Balks has no manager yet, so nobody can answer until someone claims the team.",
  });
  assert.doesNotMatch(tradeNoticeCopy("trade_countered", p)!.line, /Accept, counter or decline/, "the commissioner has nothing to press");
  // A manager's own copy is untouched.
  assert.equal(tradeNoticeCopy("trade_offered", { fromTeam: "Bat Flips", headline: "Bat Flips offers A for B" })!.title, "Trade Offer From Bat Flips");
});

// ── Trade flow respec: the Emails and Notices board's words, event by event ────────────────────────────

const AT = "2026-12-11T17:00:00.000Z"; // Fri, Dec 11, noon ET
const P = {
  noticeAt: AT, leagueName: "Dynasty", forTeam: "Riverside Rockets", otherTeam: "Harbor Hawks",
  deal: [
    { id: "a", team: "Riverside Rockets", you: true, gets: [{ kind: "player", name: "Bryan Reynolds", club: "PIT", pos: "OF", salary: "$1", years: "Final Year" }] },
    { id: "b", team: "Harbor Hawks", gets: [{ kind: "player", name: "Nolan Arenado", club: "STL", pos: "3B", salary: "$4", years: "2 Years" }] },
  ],
};
const words = (type: string, extra: Record<string, unknown> = {}) => tradeNotice(type, { ...P, ...extra })!;

test("board: times carry their day, and the next night's run reads as tonight", () => {
  assert.equal(tradeWhenShort("2026-12-16T01:02:00.000Z", AT), "Tue at 8:02 PM ET");
  assert.equal(tradeWhenLong("2026-12-16T01:02:00.000Z"), "Tue, Dec 15 at 8:02 PM ET");
  assert.match(tradeWhenShort("2026-12-30T01:02:00.000Z", AT)!, /Dec 29/, "more than six days out names the date");
  const g = tradeGoesThrough("2026-12-12", AT);
  assert.equal(g.short, "at 12:05 AM ET tonight");
  assert.equal(g.subject, "tonight");
});

test("board: the deal reads what you get for what you send, the first player a side and +N more", () => {
  assert.equal(tradeDealPhrase(P), "Bryan Reynolds for Nolan Arenado");
  const many = { ...P, deal: [{ ...P.deal[0], gets: [...P.deal[0].gets, { kind: "player", name: "A" }, { kind: "pick", name: "2027 1st" }] }, P.deal[1]] };
  assert.equal(tradeDealPhrase(many), "Bryan Reynolds +2 more for Nolan Arenado");
  assert.equal(dealCountHeadline([1, 1]), "1 for 1");
  assert.equal(dealCountHeadline([2, 1]), "2 for 1");
  assert.equal(dealCountHeadline([1, 1, 1]), "3 teams", "the share card's words, unchanged");
});

test("board: every event's push title and line, the email subject and preview", () => {
  const offer = words("trade_offered", { fromTeam: "Harbor Hawks", proposerIsMe: false, expiresAt: "2026-12-16T01:02:00.000Z" });
  assert.equal(offer.subject, "Harbor Hawks sent you a trade: Bryan Reynolds for Nolan Arenado");
  assert.equal(offer.preheader, "Expires Tue, Dec 15 at 8:02 PM ET. Answer on the trade page.");
  assert.deepEqual([offer.title, offer.line], ["Trade Offer From Harbor Hawks", "Bryan Reynolds for Nolan Arenado. Expires Tue at 8:02 PM ET."]);
  assert.deepEqual([offer.button.label, offer.deal], ["Review and Answer", "table"]);

  const acc = words("trade_accepted", { byTeam: "Harbor Hawks", final: true, effectiveOn: "2026-12-12" });
  assert.deepEqual([acc.title, acc.line], ["Harbor Hawks Accepted", "Your trade goes through at 12:05 AM ET tonight."]);

  const review = words("trade_in_review", { byTeam: "Harbor Hawks", mode: "commissioner", closesAt: "2026-12-16T02:40:00.000Z" });
  assert.deepEqual([review.title, review.line], ["Harbor Hawks Accepted", "The commissioner has until Tue at 9:40 PM ET to review it."]);

  const ok = words("trade_approved", { approvedBy: "commissioner", effectiveOn: "2026-12-12" });
  assert.equal(ok.subject, "Approved: your trade with Harbor Hawks goes through tonight");
  assert.deepEqual([ok.title, ok.line, ok.button.label], ["Trade Approved", "Your trade with Harbor Hawks goes through at 12:05 AM ET tonight.", "See the Trade"]);

  const done = words("trade_executed", { noticeAt: "2026-12-12T05:05:00.000Z" });
  assert.equal(done.subject, "Trade done: Bryan Reynolds is on Riverside Rockets");
  assert.deepEqual([done.title, done.line], ["Trade Done", "Bryan Reynolds is on your roster. Nolan Arenado went to Harbor Hawks."]);
  assert.deepEqual([done.deal, done.button], ["card", { label: "Set My Lineup", to: "team" }]);

  const no = words("trade_declined", { byTeam: "Harbor Hawks", note: "Not moving him" });
  assert.deepEqual([no.title, no.line], ["Harbor Hawks Declined", "Nothing moved. Their message: “Not moving him”"]);

  const soon = words("trade_expiring", { proposer: true, expiresAt: "2026-12-16T01:02:00.000Z" });
  assert.deepEqual([soon.title, soon.line], ["Your Offer Expires Soon", "Harbor Hawks hasn't answered. It closes Tue at 8:02 PM ET."]);
  assert.ok(!/accept/i.test(`${soon.line} ${soon.foot}`) && !soon.button.label.includes("Answer"), "never asks the proposer to accept their own offer");

  const shut = words("trade_expired", { reason: "deadline", tradeDeadline: "2026-08-15" });
  assert.deepEqual([shut.title, shut.line], ["Offer Closed at the Deadline", "Trades closed Sat, Aug 15, so this offer closed. Nothing moved."]);

  const blocked = words("trade_blocked", { reason: "Harbor Hawks would be $4 over the cap after it.", retryUntil: "2026-12-18T17:00:00.000Z" });
  assert.deepEqual([blocked.title, blocked.line], ["Trade Couldn't Go Through", "Harbor Hawks would be $4 over the cap after it. It tries again each night until Fri."]);

  const long = "y".repeat(120);
  const comment = words("trade_comment", { byTeam: "Harbor Hawks", comment: long });
  assert.deepEqual([comment.title, comment.line], ["Harbor Hawks on Your Trade", `“${"y".repeat(80)}…”`]);

  const rev = words("trade_reversed", { reason: "collusion" });
  assert.match(rev.line, /^The commissioner reversed your trade with Harbor Hawks: collusion\./);
  const veto = words("trade_vetoed", { by: "commissioner", reason: "lopsided" });
  assert.equal(veto.note?.text, "“lopsided”", "the commissioner's reason shows in the email");
});

test("board: no copy says Executed or Reject, and none carries an em dash, a value or a rank", () => {
  const types = ["trade_offered", "trade_countered", "trade_accepted", "trade_in_review", "trade_approved", "trade_executed", "trade_declined", "trade_withdrawn",
    "trade_taken", "trade_edited", "trade_closed", "trade_expired", "trade_expiring", "trade_blocked", "trade_comment", "trade_vetoed", "trade_reversed",
    "trade_vote_open", "trade_review_closing", "trade_review_needed", "trade_flagged"];
  for (const t of types) {
    for (const extra of [{}, { proposer: true, final: true, byTeam: "Harbor Hawks", fromTeam: "Harbor Hawks" }]) {
      const n = words(t, extra);
      const all = [n.subject, n.preheader, n.title, n.line, ...n.lead.map((r) => r.text), ...n.more, n.note?.text ?? "", n.button.label, n.foot ?? ""].join(" ");
      assert.ok(!all.includes("\u2014"), `${t}: no em dash`);
      assert.doesNotMatch(all, /\bExecuted\b|\bReject/, t);
      assert.doesNotMatch(all, /\$\d+(\.\d+)? value|\brank(ed)? #/i, t);
    }
  }
});
