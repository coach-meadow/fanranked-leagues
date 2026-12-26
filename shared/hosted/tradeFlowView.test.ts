/**
 * The trade flow's words: one state per trade,
 * its chip, its tracker, the clocks (red only in the last 12 hours), the checks under Your Move, who may comment, the
 * counter that replaced an offer, and the Trade Calculator link. Pure: no React.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculatorHref, cardHeading, checksBlock, checksOf, commentOpen, counterChangeLine, counterIdOf, factsFromList, factsFromPage, marketClock, stateNote, stateOf, tradeView, type TradeFacts, type ViewCtx } from "./tradeFlowView";

const NOW = Date.parse("2026-12-13T20:02:00-05:00");
const ME = "rr", THEM = "hh", OTHER = "cc";
const NAMES: Record<string, string> = { rr: "Riverside Rockets", hh: "Harbor Hawks", cc: "Coastal Crabs" };
const swap = [
  { kind: "player", from: THEM, to: ME, playerId: "reynolds" },
  { kind: "player", from: ME, to: THEM, playerId: "arenado" },
];
const facts = (o: Partial<TradeFacts> = {}): TradeFacts => ({
  id: "t1", status: "offered", proposerFranchiseId: THEM, byCommissioner: false, acceptances: [THEM],
  expiresAt: "2026-12-15T20:02:00-05:00", executedAt: null, createdAt: "2026-12-13T20:02:00-05:00", updatedAt: "2026-12-13T20:02:00-05:00",
  expired: false, effectiveOn: null, heldFor: null, assets: swap, review: null, thread: [], ...o,
});
const ctx = (review: string | null = "commissioner", me: string | null = ME): ViewCtx => ({ me, name: (id) => NAMES[id] ?? "A team", settings: { trades: review ? { review, reviewHours: 48, windowHours: 48, votesToVeto: 4 } : {} }, nowMs: NOW });

test("an offer to you reads Trade Offer From <Team>, Waiting on You, with the four steps", () => {
  const v = tradeView(facts(), ctx());
  assert.equal(v.state, "waitingOnYou");
  assert.deepEqual(v.chip, { word: "Waiting on You", tone: "you" });
  assert.equal(v.title, "Trade Offer From Harbor Hawks");
  assert.equal(v.phoneTitle, "From Harbor Hawks");
  assert.deepEqual(v.steps.map((s) => s.label), ["Offered", "Your Answer", "Commissioner Review", "Goes Through"]);
  assert.deepEqual(v.steps.map((s) => s.mark), ["done", "now", "todo", "todo"]);
  assert.equal(v.steps[2].sub, "Up to 2 days");
  assert.equal(v.steps[3].sub, "12:05 AM ET after approval");
  // The meta line: offered, expires with its date and "in 2 days", and the count.
  const meta = v.meta.map((seg) => seg.map((r) => r.t).join("")).join(" · ");
  assert.equal(meta, "Offered Sun, Dec 13 at 8:02 PM · Expires Tue, Dec 15 at 8:02 PM ET (in 2 days) · 1 for 1");
});

test("your own offer waits on them, and the proposer never answers it", () => {
  const v = tradeView(facts({ proposerFranchiseId: ME, acceptances: [ME] }), ctx());
  assert.equal(v.state, "waitingOnThem");
  assert.equal(v.mine, true);
  assert.equal(v.title, "Your Offer to Harbor Hawks");
  assert.deepEqual(v.chip, { word: "Waiting on Harbor Hawks", tone: "open" });
  assert.deepEqual(v.listChip, { word: "Waiting on Them", tone: "open" });
  assert.equal(stateNote(v, facts({ proposerFranchiseId: ME, acceptances: [ME] }), ctx()), "You hear the moment they answer. Counter and Decline are theirs, not yours.");
});

test("every state has its own chip word and color (D-States)", () => {
  const chip = (o: Partial<TradeFacts>, review: string | null = "commissioner") => tradeView(facts(o), ctx(review)).chip;
  assert.deepEqual(chip({ status: "countered" }), { word: "Countered", tone: "counter" });
  assert.deepEqual(chip({ status: "accepted", review: { mode: "vote", windowEndsAt: "2026-12-16T15:00:00-05:00", votes: { cc: "veto" }, vetoesNeeded: 4 } }, "vote"), { word: "League Vote", tone: "review" });
  assert.deepEqual(chip({ status: "accepted", review: { mode: "commissioner" } }), { word: "Commissioner Review", tone: "review" });
  assert.deepEqual(chip({ status: "accepted", effectiveOn: "2026-12-14", heldFor: "day" }), { word: "Goes Through Tonight", tone: "review" });
  assert.deepEqual(chip({ status: "accepted", effectiveOn: "2026-12-21", heldFor: "week" }), { word: "Goes Through Monday", tone: "review" });
  assert.deepEqual(chip({ status: "executed" }), { word: "Done", tone: "done" });
  assert.deepEqual(chip({ status: "declined" }), { word: "Declined", tone: "closed" });
  assert.deepEqual(chip({ status: "vetoed" }), { word: "Vetoed", tone: "veto" });
  assert.deepEqual(chip({ status: "closed", thread: [{ by: "system", kind: "note", text: "Closed: Bryan Reynolds was dropped by Harbor Hawks", at: "2026-12-14T09:00:00-05:00" } as any] }), { word: "Closed: A Player Moved", tone: "closed" });
  assert.deepEqual(chip({ expired: true }), { word: "Expired", tone: "closed" });
});

test("a commissioner outside the deal sees the vote as Trade Up for a League Vote", () => {
  const v = tradeView(facts({ status: "accepted", proposerFranchiseId: ME, acceptances: [ME, THEM], review: { mode: "vote", votes: { cc: "veto" }, vetoesNeeded: 4 } }), ctx("vote", OTHER));
  assert.equal(v.party, false);
  assert.equal(v.title, "Trade Up for a League Vote");
  assert.equal(v.steps[2].sub, "1 of 4 vetoes");
  assert.equal(cardHeading(v, (id) => NAMES[id]), "Riverside Rockets and Harbor Hawks");
});

test("the phone card says From, To or With", () => {
  const name = (id: string) => NAMES[id];
  assert.equal(cardHeading(tradeView(facts(), ctx()), name), "From Harbor Hawks");
  assert.equal(cardHeading(tradeView(facts({ proposerFranchiseId: ME, acceptances: [ME] }), ctx()), name), "To Harbor Hawks");
  assert.equal(cardHeading(tradeView(facts({ status: "accepted", review: { mode: "vote" } }), ctx("vote")), name), "With Harbor Hawks");
});

test("the Trade Market's clock is plain text, red only in the last 12 hours (Should Fix 6)", () => {
  const f = facts();
  assert.deepEqual(marketClock(f, stateOf(f, ME), NOW), { text: "Expires Tue, 8:02 PM", red: false });
  const soon = facts({ expiresAt: new Date(NOW + 11 * 3_600_000).toISOString() });
  assert.equal(marketClock(soon, stateOf(soon, ME), NOW).red, true);
  const vote = facts({ status: "accepted", review: { mode: "vote", windowEndsAt: "2026-12-16T15:00:00-05:00" } });
  assert.equal(marketClock(vote, "vote", NOW).text, "Vote closes Wed, 3:00 PM");
  assert.equal(marketClock(vote, "vote", NOW, true).text, "Closes Wed, 3:00 PM");
});

test("the list row and the page payload read the same trade the same way", () => {
  const row = { id: "t1", status: "offered", proposerFranchiseId: THEM, acceptances: [THEM], expiresAt: "2026-12-15T20:02:00-05:00", createdAt: "2026-12-13T20:02:00-05:00", payload: { assets: swap, thread: [] } };
  const page = { trade: { id: "t1", status: "offered", proposerFranchiseId: THEM, acceptances: [THEM], expiresAt: "2026-12-15T20:02:00-05:00", createdAt: "2026-12-13T20:02:00-05:00", assets: swap }, thread: [] };
  assert.equal(stateOf(factsFromList(row), ME), stateOf(factsFromPage(page), ME));
  assert.equal(tradeView(factsFromList(row), ctx()).title, tradeView(factsFromPage(page), ctx()).title);
});

test("the checks: cap room and roster facts, and a closed window holds Accept", () => {
  const ok = checksOf({ cap: { unit: "$", before: 4, after: 4 }, roster: { after: 26, max: 26 }, window: { open: true, deadline: "2026-08-15" } as any });
  assert.deepEqual(ok.map((c) => c.text), ["Your cap room doesn't change", "No drop needed: 26 of 26 active after", "Trades are open until Sat, Aug 15"]);
  assert.equal(checksBlock(ok), false);
  const over = checksOf({ cap: { unit: "$", before: 2, after: -3 }, roster: { after: 27, max: 26 }, dropsNeeded: 1, problems: ["over the cap"] });
  assert.equal(over[0].text, "Over the cap");
  assert.equal(over[0].tone, "block");
  assert.equal(over[1].text, "Your cap room goes from $2 to −$3");
  assert.deepEqual(over[2], { tone: "warn", text: "Drop 1 to fit: 27 of 26 active after", bold: "Drop 1 to fit" });
  assert.equal(checksBlock(over), true);
  // The engine slice's blockers come first, with their fix.
  assert.deepEqual(checksOf({ blockers: [{ text: "Harbor Hawks would be over the cap.", fix: "Take out a player." }] })[0], { tone: "block", text: "Harbor Hawks would be over the cap. Take out a player." });
});

test("the comment box shows only when the payload says the viewer can comment (Must Fix 11)", () => {
  assert.equal(commentOpen({ can: { comment: true } }), true);
  assert.equal(commentOpen({ can: { comment: false } }), false);
  assert.equal(commentOpen(null), false);
});

test("after a counter, the page finds the new offer (Should Fix 14) and says what it changed", () => {
  const f = facts({ status: "countered" });
  assert.equal(counterIdOf(f, [{ id: "t2", payload: { counterOf: "t1" } }]), "t2");
  assert.equal(counterIdOf({ ...f, counteredBy: "t3" }, []), "t3");
  const after = [...swap, { kind: "player", from: THEM, to: ME, playerId: "adell" }, { kind: "player", from: ME, to: THEM, playerId: "kwan" }];
  const name = (id: string) => ({ adell: "Jo Adell", kwan: "Steven Kwan" } as Record<string, string>)[id] ?? id;
  assert.equal(counterChangeLine(swap, after, ME, name), "The counter adds Jo Adell and asks for Steven Kwan.");
});

test("the Trade Calculator link opens the deal from the viewer's side", () => {
  assert.equal(calculatorHref(swap, ME), "/trade?a=arenado&b=reynolds");
  assert.equal(calculatorHref([], ME), "/trade");
});

test("the engine's flowStatus, when the payload sends it, decides the state", () => {
  assert.equal(stateOf(facts({ status: "accepted", flowStatus: "heldForWeek" }), ME), "held");
  assert.equal(stateOf(facts({ flowStatus: "waitingOnThem" }), OTHER), "offeredOthers");
  assert.equal(stateOf(facts({ status: "taken", flowStatus: "closedPlayerMoved" }), ME), "taken");
  assert.equal(stateOf(facts({ status: "accepted", flowStatus: "commissionerReview" }), ME), "review");
  assert.equal(stateOf(factsFromPage({ trade: { status: "accepted", flowStatus: "leagueVote", assets: swap } }), ME), "vote");
});

test("the counter's fresh clock reads as days or hours", async () => {
  const { clockAdjective } = await import("./tradeFlowView");
  assert.equal(clockAdjective(48), "2-day");
  assert.equal(clockAdjective(36), "36-hour");
});

test("a commissioner's offer names the team it is from, and says who made it on its own", () => {
  const page = { trade: { status: "offered", proposerFranchiseId: "", madeByCommissioner: true, proposedBy: { franchiseId: THEM, name: "Harbor Hawks" }, acceptances: [], assets: swap, createdAt: "2026-12-13T20:02:00-05:00" } };
  const v = tradeView(factsFromPage(page), ctx());
  assert.equal(v.title, "Trade Offer From Harbor Hawks");
  assert.deepEqual(v.meta[v.meta.length - 1], [{ t: "Made by the commissioner" }]);
  // The list row carries proposedBy as an id.
  const row = factsFromList({ status: "offered", proposerFranchiseId: "x", madeByCommissioner: true, proposedBy: ME, acceptances: [ME], payload: { assets: swap } });
  assert.equal(tradeView(row, ctx()).mine, true);
});

test("a trade in a Review Window league reads Review Window, never Commissioner Review", () => {
  const v = tradeView(facts({ status: "accepted", review: { mode: "window", windowEndsAt: "2026-12-14T20:02:00-05:00" } }), ctx("window"));
  assert.equal(v.state, "review");
  assert.deepEqual(v.chip, { word: "Review Window", tone: "review" });
});

test("a commissioner's veto in a league-vote league says the commissioner vetoed it", () => {
  const vetoNote = { by: "commissioner", kind: "note", text: "Vetoed: Lopsided", at: "2026-12-14T09:00:00-05:00" } as any;
  const meta = (o: Partial<TradeFacts>) => tradeView(facts({ status: "vetoed", ...o }), ctx("vote")).meta.map((seg) => seg.map((r) => r.t).join("")).join(" · ");
  assert.match(meta({ thread: [vetoNote] }), /^Vetoed by the commissioner /);
  assert.match(meta({ thread: [] }), /^Vetoed by a league vote /);
});
