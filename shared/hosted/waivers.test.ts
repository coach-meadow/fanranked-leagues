import { test } from "node:test";
import assert from "node:assert/strict";
import { claimsDecidedByRun, droppedPlayer, pendingMovesInChat, resolveWaiverSettings, validateWaiverSettings, othersClaimsView, claimsForViewer, ownClaimPlans, pendingHighBids, highBidsShown, claimedPlayerProblem, requiredDropProblem, pickedUpPlayer, churnedDrop, dropNoteDays, nextRunAt, runDue, waiversClearAt, rollPriority, reverseStandingsPriority, normalizePriority, usesClaims, dropOutcome, dayBoundaryRunAt, nextDayAddAt, waiversClearDay, boardStatus, waiverLostLead, priorityDecides, claimRunsAt, claimDecidesAt, INSTANT_NOTE, DROP_NOTE, bidProblem, faabBudgetOf, faabMinBidProblem, waiverPrice, winnerPaysText, waiverPaidOf, waiverColumnLabel, bidLimitLabel, waiverWonPriceText, claimOptionsOn, stepClaimOrder, isQueuedNote } from "./waivers";

test("league chat says a pending move only when every manager may read it", () => {
  const chat = (settings: unknown) => pendingMovesInChat(resolveWaiverSettings(settings, "dynasty"));
  assert.equal(chat({}), false, "a claim is its team's alone by default");
  assert.equal(chat({ waivers: { pendingVisibleTo: "own" } }), false);
  assert.equal(chat({ waivers: { pendingVisibleTo: "commissioner" } }), false, "the commissioner may read it; the league may not");
  assert.equal(chat({ waivers: { pendingVisibleTo: "all" } }), true);
});

test("droppedPlayer reads who left from each audit action, and never takes the player a claim brought in", () => {
  assert.equal(droppedPlayer("roster_move", { add: "in", drop: "out" }), "out");
  assert.equal(droppedPlayer("roster_move", { add: "in", drop: null }), null);
  assert.equal(droppedPlayer("roster_edit", { drop: "out" }), "out");
  assert.equal(droppedPlayer("roster_edit", { playerId: "someone" }), null);
  assert.equal(droppedPlayer("roster_drop", { playerId: "out" }), "out");
  assert.equal(droppedPlayer("transaction_reversed", { drop: "out", playerId: "someone" }), "out");
  assert.equal(droppedPlayer("queued_drop_run", { playerId: "out" }), "out");
  assert.equal(droppedPlayer("waiver_awarded", { playerId: "in", dropPlayerId: "out" }), "out");
  assert.equal(droppedPlayer("waiver_awarded", { playerId: "in", dropPlayerId: null }), null);
  assert.equal(droppedPlayer("roster_drop", null), null);
});

test("defaults by kind and validation", () => {
  assert.equal(resolveWaiverSettings({}, "playoff_draft").mode, "continual");
  assert.equal(resolveWaiverSettings({}, "dynasty").mode, "faab");
  assert.equal(resolveWaiverSettings({}, "dynasty").postDropDays, 2);
  const w = resolveWaiverSettings({ waivers: { mode: "rolling", runDays: [2, 5], runTime: "09:30", postDropDays: 1 } }, "dynasty");
  assert.deepEqual(w.runDays, [2, 5]);
  assert.equal(w.runTime, "09:30");
  assert.equal(usesClaims(w), true);
  assert.equal(usesClaims(resolveWaiverSettings({}, "playoff_draft")), false);
  assert.equal(validateWaiverSettings({ mode: "blind" }), "Waiver Mode must be FAAB, rolling priority, reverse standings or first come, first served.");
  assert.equal(validateWaiverSettings({ runTime: "9am" }), "Run Time must be a time of day, such as 03:00.");
  assert.equal(validateWaiverSettings({ mode: "faab", runDays: [1, 3], runTime: "03:00", postDropDays: 2, minBid: 1 }), null);
  // Whole dollars: a FAAB minimum bid has no cents.
  assert.equal(validateWaiverSettings({ minBid: 0.5 }), "FAAB Minimum Bid must be a whole number of dollars from 0 to 10,000.");
  // Plain words, the setup label and the range.
  assert.equal(validateWaiverSettings({ postDropDays: 1.5 }), "Post-Drop Waiver Days must be a whole number from 0 to 14.");
  assert.equal(validateWaiverSettings({ postDropDays: 15 }), "Post-Drop Waiver Days must be a whole number from 0 to 14.");
});

test("nextRunAt honors run days and Eastern time; runDue fires once per scheduled run", () => {
  const w = resolveWaiverSettings({ waivers: { mode: "faab", runDays: [2, 5], runTime: "03:00" } }, "dynasty");
  // Wed Sep 2 2026 12:00 ET (EDT) -> next run Fri Sep 4 03:00 ET = 07:00 UTC.
  const wed = Date.UTC(2026, 8, 2, 16, 0, 0);
  assert.equal(nextRunAt(w, wed), Date.UTC(2026, 8, 4, 7, 0, 0));
  // Just before Friday's run it is still Friday; just after, next is Tuesday.
  assert.equal(nextRunAt(w, Date.UTC(2026, 8, 4, 6, 59, 0)), Date.UTC(2026, 8, 4, 7, 0, 0));
  assert.equal(nextRunAt(w, Date.UTC(2026, 8, 4, 7, 0, 0)), Date.UTC(2026, 8, 8, 7, 0, 0));
  // December uses EST: 03:00 ET = 08:00 UTC.
  const daily = resolveWaiverSettings({ waivers: { mode: "rolling", runTime: "03:00" } }, "dynasty");
  assert.equal(nextRunAt(daily, Date.UTC(2026, 11, 3, 12, 0, 0)), Date.UTC(2026, 11, 4, 8, 0, 0));
  assert.equal(nextRunAt(resolveWaiverSettings({}, "playoff_draft"), wed), null);

  assert.equal(runDue(w, null, Date.UTC(2026, 8, 4, 7, 5, 0)), true);
  assert.equal(runDue(w, new Date(Date.UTC(2026, 8, 4, 7, 5, 0)).toISOString(), Date.UTC(2026, 8, 4, 9, 0, 0)), false);
  assert.equal(runDue(w, new Date(Date.UTC(2026, 8, 4, 7, 5, 0)).toISOString(), Date.UTC(2026, 8, 8, 7, 1, 0)), true);
  assert.equal(runDue(w, null, Date.UTC(2026, 8, 3, 12, 0, 0)), false);
});

test("post-drop waivers and priority lists", () => {
  const w = resolveWaiverSettings({ waivers: { mode: "rolling", postDropDays: 2 } }, "dynasty");
  const dropped = Date.UTC(2026, 8, 2, 12, 0, 0);
  assert.equal(waiversClearAt(w, dropped), dropped + 2 * 86_400_000);
  assert.equal(waiversClearAt(resolveWaiverSettings({}, "playoff_draft"), dropped), null);
  assert.deepEqual(rollPriority(["a", "b", "c"], "a"), ["b", "c", "a"]);
  assert.deepEqual(rollPriority(["a", "b", "c"], "b"), ["a", "c", "b"]);
  assert.deepEqual(reverseStandingsPriority(["best", "mid", "worst"]), ["worst", "mid", "best"]);
  assert.deepEqual(normalizePriority(["b", "gone", "a"], ["a", "b", "c"]), ["b", "a", "c"]);
});

test("claimDecidesAt: a claim waits for the first run at or after processAfter; queued moves and continual leagues at processAfter", () => {
  const w = resolveWaiverSettings({ waivers: { mode: "faab", runDays: [2, 5], runTime: "03:00" } }, "dynasty");
  const wed = Date.UTC(2026, 8, 2, 16, 0, 0);
  const fri3 = Date.UTC(2026, 8, 4, 7, 0, 0);
  assert.equal(claimDecidesAt(w, { processAfterMs: wed }), fri3);
  // Stored at the run itself (a held player's claim): that run decides it.
  assert.equal(claimDecidesAt(w, { processAfterMs: fri3 }), fri3);
  assert.equal(claimDecidesAt(w, { processAfterMs: wed, note: INSTANT_NOTE }), wed);
  assert.equal(claimDecidesAt(w, { processAfterMs: wed, note: DROP_NOTE }), wed);
  assert.equal(claimDecidesAt(resolveWaiverSettings({ waivers: { mode: "continual" } }, "playoff_draft"), { processAfterMs: wed }), wed);
});

test("claimRunsAt: a claim mode decides at its next run; a continual league when the hold clears", () => {
  const w = resolveWaiverSettings({ waivers: { mode: "faab", runDays: [2, 5], runTime: "03:00" } }, "dynasty");
  const wed = Date.UTC(2026, 8, 2, 16, 0, 0);
  assert.equal(claimRunsAt(w, wed), Date.UTC(2026, 8, 4, 7, 0, 0));
  const fcfs = resolveWaiverSettings({ waivers: { mode: "continual" } }, "playoff_draft");
  assert.equal(claimRunsAt(fcfs, wed, wed + 3_600_000), wed + 3_600_000);
  assert.equal(claimRunsAt(fcfs, wed), wed);
  // A player dropped Thu 12:00 ET with a 2-day hold clears Sat 12:00 ET: Friday's run is too soon, so the
  // claim waits for Tuesday's.
  const thu = Date.UTC(2026, 8, 3, 16, 0, 0);
  assert.equal(claimRunsAt(w, thu + 60_000, thu + 2 * 86_400_000), Date.UTC(2026, 8, 8, 7, 0, 0));
  // A hold that clears exactly at a run counts for that run; one already cleared changes nothing.
  assert.equal(claimRunsAt(w, wed, Date.UTC(2026, 8, 4, 7, 0, 0)), Date.UTC(2026, 8, 4, 7, 0, 0));
  assert.equal(claimRunsAt(w, wed, wed - 1), Date.UTC(2026, 8, 4, 7, 0, 0));
  assert.equal(claimRunsAt(fcfs, wed, wed - 1), wed);
});

// ICU puts a narrow no-break space before AM/PM; the tests read plain spaces.
const plain = (t: string) => t.replace(/\u202f/g, " ");

test("dropOutcome: waivers until the hold clears, or a free agent at once", () => {
  const fri = Date.parse("2026-10-09T23:30:00Z"); // Fri, Oct 9, 7:30 PM ET
  assert.equal(plain(dropOutcome({ postDropDays: 2 }, fri)), "He goes on waivers until Sun, Oct 11, 7:30 PM ET.");
  assert.equal(dropOutcome({ postDropDays: 0 }, fri), "He becomes a free agent right away.");
  assert.equal(dropOutcome({ postDropDays: 0 }, fri, { name: "Bo Bichette" }), "Bo Bichette becomes a free agent right away.");
  // Effective tomorrow: the drop runs five past midnight Eastern, and the hold counts from then.
  assert.equal(plain(dropOutcome({ postDropDays: 2 }, fri, { deferred: true })), "He goes on waivers until Mon, Oct 12, 12:05 AM ET.");
  // A weekly league's locked week: the drop runs when the next week starts.
  assert.equal(plain(dropOutcome({ postDropDays: 2 }, fri, { effectiveOn: "2026-10-12", name: "Bo" })), "Bo goes on waivers until Wed, Oct 14, 12:05 AM ET.");
  // A known run time wins over the rest.
  assert.equal(plain(dropOutcome({ postDropDays: 1 }, fri, { atMs: Date.parse("2026-10-10T07:00:00Z"), deferred: true })), "He goes on waivers until Sun, Oct 11, 3:00 AM ET.");
});

test("day boundary runs, the clear day and the board status", () => {
  assert.equal(new Date(dayBoundaryRunAt("2026-10-12")).toISOString(), "2026-10-12T04:05:00.000Z");
  assert.equal(new Date(dayBoundaryRunAt("2026-12-01")).toISOString(), "2026-12-01T05:05:00.000Z");
  assert.equal(nextDayAddAt(Date.parse("2026-10-09T23:30:00Z")), dayBoundaryRunAt("2026-10-10"));
  // 1 AM UTC Monday is still Sunday evening in Eastern time.
  assert.equal(waiversClearDay("2026-10-12T01:00:00.000Z"), "Sun");
  assert.equal(waiversClearDay(null), "");
  assert.equal(boardStatus({ owner: "Team A", waiversUntil: "2026-10-12T01:00:00.000Z" }), "Team A");
  assert.equal(boardStatus({ owner: null, waiversUntil: "2026-10-12T01:00:00.000Z" }), "W");
  assert.equal(boardStatus({}), "FA");
});

test("a lost claim says outranked in priority leagues and outbid otherwise", () => {
  assert.equal(priorityDecides("rolling"), true);
  assert.equal(priorityDecides("reverse_standings"), true);
  assert.equal(priorityDecides("faab"), false);
  assert.equal(waiverLostLead("rolling", "Bo"), "A team higher on the priority list outranked your claim for Bo.");
  assert.equal(waiverLostLead("reverse_standings", null), "A team higher on the priority list outranked your claim.");
  assert.equal(waiverLostLead("faab", "Bo", 30), "Another team outbid you for Bo at $30.");
  assert.equal(waiverLostLead(undefined, "Bo"), "Another team outbid you for Bo.");
});

test("bidProblem: the min bid first, then the budget, as the sentence the engine refuses with", () => {
  assert.equal(bidProblem(12, 1, 100), null);
  assert.equal(bidProblem(0, 1, 100), "Bids start at $1.");
  assert.equal(bidProblem(150, 0, 100), "Your $150 bid is more than your $100 left. Bid $100 or less.");
  assert.equal(bidProblem(100, 0, 100), null);
  assert.equal(bidProblem(150, null, null), null);
  assert.equal(bidProblem(0, null, 100), null);
  // WA6: a budget lowered below what a team spent leaves it under zero; a $0 claim still goes in, a bid says why not.
  assert.equal(bidProblem(0, null, -15), null);
  assert.equal(bidProblem(3, null, -15), "Your team has no FAAB left, so it can bid $0 only.");
  assert.equal(bidProblem(0, null, -15, "cap_room"), null);
});

test("faabMinBidProblem: a FAAB minimum bid above the season budget is refused in plain words (audit W036)", () => {
  assert.equal(faabBudgetOf({}), 100);
  assert.equal(faabBudgetOf(null), 100);
  assert.equal(faabBudgetOf({ faab: { budget: 250 } }), 250);
  assert.equal(faabMinBidProblem({ waivers: { mode: "faab", minBid: 500 }, faab: { budget: 100 } }), "The minimum bid ($500) is more than the FAAB budget ($100). Lower the minimum bid to $100 or less, or raise the budget.");
  // No stored budget runs on the standard one.
  assert.match(faabMinBidProblem({ waivers: { mode: "faab", minBid: 101 } }) ?? "", /FAAB budget \(\$100\)/);
  // A minimum bid equal to the budget can still be bid.
  assert.equal(faabMinBidProblem({ waivers: { mode: "faab", minBid: 100 }, faab: { budget: 100 } }), null);
  // A league that does not bid has no minimum to check.
  assert.equal(faabMinBidProblem({ waivers: { mode: "continual", minBid: 500 }, faab: { budget: 100 } }), null);
  assert.equal(faabMinBidProblem({ waivers: { mode: "rolling", minBid: 500 }, faab: { budget: 100 } }), null);
  // With no mode stored, the kind's own mode decides, as the engine reads it.
  assert.ok(faabMinBidProblem({ waivers: { minBid: 500 }, faab: { budget: 100 } }, "dynasty"));
  assert.equal(faabMinBidProblem({ waivers: { minBid: 500 }, faab: { budget: 100 } }, "playoff_draft"), null);
  // A league whose free agents are bid on in FAAB (its waiver mode a priority list) bids too.
  assert.ok(faabMinBidProblem({ waivers: { mode: "rolling", freeAgentSystem: "faab", minBid: 500 }, faab: { budget: 100 } }), "free agents on FAAB");
  // A league whose bids come out of cap room has no FAAB budget for the minimum to exceed.
  assert.equal(faabMinBidProblem({ waivers: { mode: "faab", minBid: 150 }, faab: { budget: 100 }, keepers: { costType: "salary", salaryCap: { enabled: true, amount: 260 }, contracts: { enabled: true } } }, "dynasty"), null, "a contract league bids from cap room");
});

test("the run schedule in one sentence, the run time as a 3:00 AM clock (audit W055)", async () => {
  const { runScheduleLine } = await import("./waivers");
  assert.equal(runScheduleLine({ runDays: [], runTime: "03:00" }), "Claims run every day at 3:00 AM Eastern.");
  assert.equal(runScheduleLine({ runDays: [0, 3], runTime: "18:30" }), "Claims run on Sun, Wed at 6:30 PM Eastern.");
});

test("Pending Claims Visible To: Own Team by default, validated, and resolved per viewer", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").pendingVisibleTo, "own");
  assert.equal(resolveWaiverSettings({ waivers: { pendingVisibleTo: "nobody" } }, "dynasty").pendingVisibleTo, "own");
  assert.equal(resolveWaiverSettings({ waivers: { pendingVisibleTo: "all" } }, "dynasty").pendingVisibleTo, "all");
  assert.equal(validateWaiverSettings({ pendingVisibleTo: "commissioner" }), null);
  assert.match(String(validateWaiverSettings({ pendingVisibleTo: "nobody" })), /Pending Claims Visible To must be/);
  const manager = { isCommissioner: false, franchiseIds: ["fA"] };
  const commissioner = { isCommissioner: true, franchiseIds: [] };
  const visitor = { isCommissioner: false, franchiseIds: [] };
  assert.deepEqual([manager, commissioner, visitor].map((v) => othersClaimsView({ pendingVisibleTo: "own" }, v)), ["hidden", "hidden", "hidden"]);
  assert.deepEqual([manager, commissioner, visitor].map((v) => othersClaimsView({ pendingVisibleTo: "commissioner" }, v)), ["hidden", "full", "hidden"]);
  assert.deepEqual([manager, commissioner, visitor].map((v) => othersClaimsView({ pendingVisibleTo: "all" }, v)), ["without_bids", "full", "hidden"]);
});

test("claimsForViewer: the Waivers list a viewer gets, with bids blanked and decided claims kept to their team", () => {
  const claims = [
    { id: "a1", franchiseId: "fA", status: "pending", bid: "10" },
    { id: "a2", franchiseId: "fA", status: "won", bid: "11" },
    { id: "b1", franchiseId: "fB", status: "pending", bid: "40" },
    { id: "b2", franchiseId: "fB", status: "lost", bid: "41" },
    { id: "c1", franchiseId: "fC", status: "pending", bid: "50" },
  ];
  const me = { isCommissioner: false, mine: "fA", owned: ["fA", "fC"] };
  const ids = (xs: { id: string }[]) => xs.map((c) => c.id);
  assert.deepEqual(ids(claimsForViewer(claims, me, "hidden")), ["a1", "a2"], "off: my team's claims only, as before");
  const opened = claimsForViewer(claims, me, "without_bids");
  assert.deepEqual(ids(opened), ["a1", "a2", "b1", "c1"], "open: other teams' pending claims, not their history");
  assert.equal(opened.find((c) => c.id === "b1")?.bid, null);
  assert.equal(opened.find((c) => c.id === "a1")?.bid, "10");
  assert.equal(opened.find((c) => c.id === "c1")?.bid, "50", "a second team I run keeps its bid");
  assert.equal(claims[2].bid, "40", "the rows read from the table are not changed");
  const commissioner = claimsForViewer(claims, { isCommissioner: true, mine: null, owned: [] }, "hidden");
  assert.deepEqual(ids(commissioner), ids(claims), "the commissioner reads every claim on this list in every league, as today");
  assert.equal(commissioner[2].bid, "40");
});

test("Show Pending High Bids: off by default, FAAB only, and the top pending bid on each player", () => {
  assert.equal(highBidsShown(resolveWaiverSettings({}, "dynasty")), false);
  assert.equal(highBidsShown(resolveWaiverSettings({ waivers: { mode: "faab", showHighBids: true } }, "dynasty")), true);
  assert.equal(highBidsShown(resolveWaiverSettings({ waivers: { mode: "rolling", showHighBids: true } }, "dynasty")), false, "only a league that bids");
  assert.match(String(validateWaiverSettings({ showHighBids: "yes" })), /Show Pending High Bids must be on or off/);
  const claims = [
    { playerId: "p1", franchiseId: "fA", status: "pending", bid: "12", createdAt: "2026-06-10T10:00:00Z" },
    { playerId: "p1", franchiseId: "fB", status: "pending", bid: "30", createdAt: "2026-06-10T11:00:00Z" },
    { playerId: "p1", franchiseId: "fC", status: "lost", bid: "90", createdAt: "2026-06-09T11:00:00Z" },
    { playerId: "p2", franchiseId: "fB", status: "pending", bid: "5", createdAt: "2026-06-10T12:00:00Z" },
    { playerId: "p2", franchiseId: "fA", status: "pending", bid: "5", createdAt: "2026-06-10T09:00:00Z" },
    { playerId: "p3", franchiseId: "fA", status: "pending", bid: "0", note: INSTANT_NOTE },
    { playerId: "p4", franchiseId: "fA", status: "pending", bid: "0", note: DROP_NOTE },
    { playerId: "p5", franchiseId: "fA", status: "pending", bid: "0", createdAt: "2026-06-10T09:00:00Z" },
  ];
  assert.deepEqual(pendingHighBids(claims), { p1: { bid: 30, franchiseId: "fB" }, p2: { bid: 5, franchiseId: "fA" }, p5: { bid: 0, franchiseId: "fA" } });
});

test("Block Claims on Injured Players: off by default, with an MLB injured list only choice", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").blockInjured, "off");
  assert.equal(resolveWaiverSettings({ waivers: { blockInjured: "sometimes" } }, "dynasty").blockInjured, "off");
  assert.equal(validateWaiverSettings({ blockInjured: "mlb_il" }), null);
  assert.match(String(validateWaiverSettings({ blockInjured: "sometimes" })), /Block Claims on Injured Players must be/);
  const onIl = { name: "Hurt Guy", onIl: true, onMlbIl: true, minorLeaguer: false };
  const leagueTag = { name: "Tagged Guy", onIl: true, onMlbIl: false, minorLeaguer: false };
  const healthy = { name: "Fine Guy", onIl: false, onMlbIl: false, minorLeaguer: false };
  assert.equal(claimedPlayerProblem({ blockInjured: "off", blockMinors: "off" }, onIl), null);
  assert.match(String(claimedPlayerProblem({ blockInjured: "any", blockMinors: "off" }, leagueTag)), /Tagged Guy is injured, and this league blocks claims on injured players/);
  assert.equal(claimedPlayerProblem({ blockInjured: "mlb_il", blockMinors: "off" }, leagueTag), null, "MLB list only leaves a league tag alone");
  assert.match(String(claimedPlayerProblem({ blockInjured: "mlb_il", blockMinors: "off" }, onIl)), /Hurt Guy is on the MLB injured list/);
  assert.equal(claimedPlayerProblem({ blockInjured: "any", blockMinors: "off" }, healthy), null);
});

test("Block Claims on Minor Leaguers: off by default, and it names the player", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").blockMinors, "off");
  assert.match(String(validateWaiverSettings({ blockMinors: "yes" })), /Block Claims on Minor Leaguers must be off, players in the minors or minors-eligible players/);
  const prospect = { name: "Young Guy", onIl: false, onMlbIl: false, minorLeaguer: true, minorsEligible: true };
  assert.equal(claimedPlayerProblem({ blockInjured: "off", blockMinors: "off" }, prospect), null);
  assert.match(String(claimedPlayerProblem({ blockInjured: "off", blockMinors: "minors" }, prospect)), /Young Guy is in the minor leagues, and this league blocks claims on minor leaguers/);
  assert.equal(claimedPlayerProblem({ blockInjured: "off", blockMinors: "minors" }, { ...prospect, minorLeaguer: false }), null);
});

test("Block Claims on Minor Leaguers (Dec 5 2026): the stored on and off still read, and the three choices", () => {
  // The setting was a switch: a stored true is Players in the Minors, false or missing is Off.
  assert.equal(resolveWaiverSettings({ waivers: { blockMinors: true } }, "dynasty").blockMinors, "minors");
  assert.equal(resolveWaiverSettings({ waivers: { blockMinors: false } }, "dynasty").blockMinors, "off");
  assert.equal(resolveWaiverSettings({ waivers: {} }, "redraft").blockMinors, "off");
  for (const v of ["off", "minors", "eligible"] as const) assert.equal(resolveWaiverSettings({ waivers: { blockMinors: v } }, "dynasty").blockMinors, v);
  assert.equal(resolveWaiverSettings({ waivers: { blockMinors: "sometimes" } }, "dynasty").blockMinors, "off");
  for (const v of [true, false, "off", "minors", "eligible"]) assert.equal(validateWaiverSettings({ blockMinors: v }), null, String(v));
  // Only an option that is on is stored: an old on rides as it is, an old off is dropped.
  assert.deepEqual(claimOptionsOn({ blockMinors: true } as any), { blockMinors: true });
  assert.deepEqual(claimOptionsOn({ blockMinors: false } as any), {});
  assert.deepEqual(claimOptionsOn({ blockMinors: "off" }), {});
  assert.deepEqual(claimOptionsOn({ blockMinors: "eligible" }), { blockMinors: "eligible" });
});

test("Block Claims on Minor Leaguers: a rookie just called up, under each choice", () => {
  // Up from Triple-A, on the active roster, still under the league's minors limits: no longer a minor leaguer, still eligible.
  const rookie = { name: "Called Up", onIl: false, onMlbIl: false, minorLeaguer: false, minorsEligible: true };
  const inAaa = { name: "Still Down", onIl: false, onMlbIl: false, minorLeaguer: true, minorsEligible: true };
  const veteranInAaa = { name: "Old Hand", onIl: false, onMlbIl: false, minorLeaguer: true, minorsEligible: false };
  const ws = (blockMinors: unknown) => resolveWaiverSettings({ waivers: { blockMinors } }, "dynasty");
  assert.equal(claimedPlayerProblem(ws(false), rookie), null, "Off");
  assert.equal(claimedPlayerProblem(ws(undefined), inAaa), null, "missing is Off");
  assert.equal(claimedPlayerProblem(ws(true), rookie), null, "the old on: a called-up rookie can be claimed");
  assert.match(String(claimedPlayerProblem(ws(true), inAaa)), /Still Down is in the minor leagues/);
  assert.equal(claimedPlayerProblem(ws("minors"), rookie), null, "Players in the Minors: a called-up rookie can be claimed");
  assert.match(String(claimedPlayerProblem(ws("minors"), veteranInAaa)), /Old Hand is in the minor leagues/);
  assert.equal(claimedPlayerProblem(ws("eligible"), rookie), "Called Up is eligible for this league's Minors spot, and this league blocks claims on minors-eligible players.");
  assert.match(String(claimedPlayerProblem(ws("eligible"), inAaa)), /Still Down is eligible for this league's Minors spot/);
  assert.equal(claimedPlayerProblem(ws("eligible"), veteranInAaa), null, "past the league's minors limits, he can be claimed");
  assert.equal(claimedPlayerProblem(ws("eligible"), { ...rookie, minorsEligible: undefined }), null, "eligibility not read: no refusal");
});

test("Force a Drop with Each Claim: off by default; only an empty roster is excused", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").requireDrop, false);
  assert.match(String(validateWaiverSettings({ requireDrop: 1 })), /Force a Drop with Each Claim must be on or off/);
  assert.equal(requiredDropProblem({ requireDrop: false }, false, 20), null);
  assert.match(String(requiredDropProblem({ requireDrop: true }, false, 20)), /requires a drop with each claim/);
  assert.equal(requiredDropProblem({ requireDrop: true }, true, 20), null);
  assert.equal(requiredDropProblem({ requireDrop: true }, false, 0), null);
});

test("Force a Claim for Each Drop: off by default and validated", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").requireAdd, false);
  assert.equal(resolveWaiverSettings({ waivers: { requireAdd: true } }, "dynasty").requireAdd, true);
  assert.match(String(validateWaiverSettings({ requireAdd: "yes" })), /Force a Claim for Each Drop must be on or off/);
});

test("Prevent Waiver Churning: off by default, what a pickup is, and when a drop skips the hold", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").preventChurn, false);
  assert.match(String(validateWaiverSettings({ preventChurn: "yes" })), /Prevent Waiver Churning must be on or off/);
  assert.equal(pickedUpPlayer("add", { add: "p1" }), "p1");
  assert.equal(pickedUpPlayer("add_drop", { add: "p1", drop: "p2" }), "p1");
  assert.equal(pickedUpPlayer("waiver", { playerId: "p1", dropPlayerId: "p2" }), "p1");
  assert.equal(pickedUpPlayer("waiver", { playerId: "p1", dropPlayerId: "p1" }), null, "a queued drop names him twice and brings nobody in");
  assert.equal(pickedUpPlayer("add", {}), null);
  const drop = { franchiseId: "fA", playerId: "p1", atMs: 1_000, periodStartMs: 500 };
  assert.equal(churnedDrop(drop, [{ franchiseId: "fA", playerId: "p1", atMs: 600 }]), true);
  assert.equal(churnedDrop(drop, [{ franchiseId: "fA", playerId: "p1", atMs: 400 }]), false, "picked up in an earlier period");
  assert.equal(churnedDrop(drop, [{ franchiseId: "fB", playerId: "p1", atMs: 600 }]), false, "another team's pickup");
  assert.equal(churnedDrop(drop, [{ franchiseId: "fA", playerId: "p9", atMs: 600 }]), false);
  assert.equal(churnedDrop(drop, [{ franchiseId: "fA", playerId: "p1", atMs: 1_100 }]), false, "picked up again after the drop");
  assert.equal(dropNoteDays({ postDropDays: 2, preventChurn: false }), 2);
  assert.equal(dropNoteDays({ postDropDays: 2, preventChurn: true }), null, "the sheets stay silent rather than promise a hold");
});

test("ownClaimPlans: claim order, groups and alternate drops stay a manager's own, however far the league opens claims", () => {
  const info = {
    settings: { mode: "faab" },
    claimOrder: { fA: ["a1"], fB: ["b1"] },
    claimGroups: { fA: [{ id: "g1" }], fB: [{ id: "g2" }] },
    claimAltDrops: { a1: ["p1"], b1: ["p2"] },
  };
  const manager = ownClaimPlans(info, { isCommissioner: false, mine: "fA" }, new Set(["a1"]));
  assert.deepEqual(manager.claimOrder, { fA: ["a1"] });
  assert.deepEqual(manager.claimGroups, { fA: [{ id: "g1" }] });
  assert.deepEqual(manager.claimAltDrops, { a1: ["p1"] }, "B's alternate drop stays B's, though A can see B's pending claim");
  assert.deepEqual(manager.settings, info.settings, "the rest of the answer rides along");
  const noTeam = ownClaimPlans(info, { isCommissioner: false, mine: null }, new Set());
  assert.deepEqual([noTeam.claimOrder, noTeam.claimGroups, noTeam.claimAltDrops], [{}, {}, {}]);
  const commissioner = ownClaimPlans(info, { isCommissioner: true, mine: null }, new Set(["a1", "b1"]));
  assert.deepEqual(commissioner.claimAltDrops, info.claimAltDrops);
  assert.deepEqual(commissioner.claimGroups, info.claimGroups);
  assert.deepEqual(commissioner.claimOrder, info.claimOrder);
});

// ── The Waivers list (the website's panel and the app's GET /waivers) ─────────────────────────────────────────

test("waiverListOf: my pending in my claim order, others as served, history newest first and at most 30, from JSON or Date times", async () => {
  const { waiverListOf, CLAIM_HISTORY_LIMIT } = await import("./waivers");
  const c = (id: string, franchiseId: string, status: string, createdAt: unknown, resolvedAt: unknown = null) => ({ id, franchiseId, status, createdAt, resolvedAt });
  const claims = [
    c("m1", "me", "pending", "2026-07-01T00:00:00.000Z"), c("o1", "you", "pending", "2026-07-03T00:00:00.000Z"), c("m2", "me", "pending", "2026-07-02T00:00:00.000Z"),
    c("o2", "you", "pending", "2026-07-02T00:00:00.000Z"), c("h1", "me", "won", "2026-06-01T00:00:00.000Z", new Date("2026-06-05T00:00:00Z")), c("h2", "you", "lost", new Date("2026-06-02T00:00:00Z"), new Date("2026-06-09T00:00:00Z")),
  ];
  const out = waiverListOf(claims, "me", ["m2"]);
  assert.deepEqual(out.minePending.map((x) => x.id), ["m2", "m1"]);
  assert.deepEqual(out.otherPending.map((x) => x.id), ["o1", "o2"], "other teams' claims keep the order served");
  assert.deepEqual(out.history.map((x) => x.id), ["h2", "h1"]);
  assert.deepEqual(waiverListOf(claims, "me", []).minePending.map((x) => x.id), ["m1", "m2"], "oldest first with no order set");
  const many = Array.from({ length: 40 }, (_, i) => c(`h${i}`, "me", "lost", `2026-06-${String(1 + (i % 28)).padStart(2, "0")}T00:00:00.000Z`));
  assert.equal(waiverListOf(many, "me", []).history.length, CLAIM_HISTORY_LIMIT);
});

test("the Waivers list labels: status, kind, the order line, high bids highest first, and the visibility note", async () => {
  const { claimStatusLabel, claimKindOf, waiverOrderShown, highBidsInOrder, waiverListNote } = await import("./waivers");
  assert.deepEqual(["won", "lost", "invalid", "skipped", "other"].map(claimStatusLabel), ["Won", "Lost", "Invalid", "Skipped", "other"]);
  assert.deepEqual([null, INSTANT_NOTE, DROP_NOTE, "Roster is full."].map(claimKindOf), ["claim", "queued_add", "queued_drop", "claim"]);
  assert.deepEqual(["faab", "continual", "rolling", "reverse_standings"].map(waiverOrderShown), [false, false, true, true]);
  assert.deepEqual(highBidsInOrder({ a: { bid: 2 }, b: { bid: 9 } }).map(([id]) => id), ["b", "a"]);
  assert.deepEqual(highBidsInOrder(null), []);
  const note = (others: "hidden" | "without_bids" | "full", highBidsShown: boolean, isCommissioner = false) => waiverListNote({ others, faab: true, highBidsShown, isCommissioner });
  assert.match(note("hidden", false), /private\. Bids are blind until the run\. .*your team's/);
  assert.match(note("without_bids", true), /without their bids\. The highest pending bid/);
  assert.match(note("full", false, true), /as commissioner\. Claim History lists every team's/);
  assert.ok(!waiverListNote({ others: "hidden", faab: false, highBidsShown: false, isCommissioner: false }).includes("Bids"));
  for (const o of ["hidden", "without_bids", "full"] as const) assert.ok(!note(o, false).includes("\u2014"), "no em-dash");
});

test("LU12: the waiver run's Eastern time follows the real daylight-saving dates (2027: Mar 14 and Nov 7)", () => {
  const w = resolveWaiverSettings({ waivers: { mode: "faab", runDays: [0, 1, 2, 3, 4, 5, 6], runTime: "03:00" } }, "dynasty");
  assert.equal(nextRunAt(w, Date.UTC(2027, 2, 10, 0, 0, 0)), Date.UTC(2027, 2, 10, 8, 0, 0), "Mar 10, 2027 is standard time: 3 am EST");
  assert.equal(nextRunAt(w, Date.UTC(2027, 10, 3, 0, 0, 0)), Date.UTC(2027, 10, 3, 7, 0, 0), "Nov 3, 2027 is daylight time: 3 am EDT");
  assert.equal(nextRunAt(w, Date.UTC(2027, 10, 8, 0, 0, 0)), Date.UTC(2027, 10, 8, 8, 0, 0), "Nov 8, 2027: standard time again");
});

test("waiverPrice: what he bid, or $1 over the next bid, never more than the bid and never under the minimum", () => {
  assert.equal(waiverPrice(30, 12, 0, "bid"), 30, "the standard pays the bid");
  assert.equal(waiverPrice(30, 12, 0, "next_bid"), 13, "$1 over the runner-up");
  assert.equal(waiverPrice(30, 30, 0, "next_bid"), 30, "a tie pays its own bid");
  assert.equal(waiverPrice(30, 29, 0, "next_bid"), 30);
  assert.equal(waiverPrice(30, null, 0, "next_bid"), 1, "a lone bid pays $1");
  assert.equal(waiverPrice(30, null, 5, "next_bid"), 5, "or the league's minimum bid");
  assert.equal(waiverPrice(30, 2, 5, "next_bid"), 5);
  assert.equal(waiverPrice(0, null, 0, "next_bid"), 0, "a $0 bid pays $0");
  assert.equal(waiverPrice(0, 0, 0, "next_bid"), 0);
});

test("Winning Bid Pays: stored only when changed, read back, refused when unknown, and said in words", () => {
  assert.equal(resolveWaiverSettings({}, "dynasty").winnerPays, "bid");
  assert.equal(resolveWaiverSettings({ waivers: { winnerPays: "next_bid" } }, "dynasty").winnerPays, "next_bid");
  assert.equal(resolveWaiverSettings({ waivers: { winnerPays: "vickrey" } }, "dynasty").winnerPays, "bid");
  assert.deepEqual(claimOptionsOn({ winnerPays: "bid" }), {});
  assert.deepEqual(claimOptionsOn({ winnerPays: "next_bid" }), { winnerPays: "next_bid" });
  assert.equal(validateWaiverSettings({ winnerPays: "next_bid" }), null);
  assert.match(String(validateWaiverSettings({ winnerPays: "first" })), /Winning Bid Pays/);
  assert.match(winnerPaysText("next_bid", true), /\$1 more than the next-highest bid.*his salary/);
  assert.match(winnerPaysText("bid", false), /pays what it bid/);
});

test("stepClaimOrder: a claim trades places with its neighbour; the ends do not move", () => {
  assert.deepEqual(stepClaimOrder(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
  assert.deepEqual(stepClaimOrder(["a", "b", "c"], "b", 1), ["a", "c", "b"]);
  assert.equal(stepClaimOrder(["a", "b", "c"], "a", -1), null);
  assert.equal(stepClaimOrder(["a", "b", "c"], "c", 1), null);
  assert.equal(stepClaimOrder(["a", "b"], "x", 1), null);
});

test("stepClaimOrder: a step passes over what may not move, which keeps its place", () => {
  const claim = (id: string) => id !== "q";
  assert.deepEqual(stepClaimOrder(["a", "q", "b"], "b", -1, claim), ["b", "q", "a"]);
  assert.deepEqual(stepClaimOrder(["a", "q", "b"], "a", 1, claim), ["b", "q", "a"]);
  assert.equal(stepClaimOrder(["q", "a"], "a", -1, claim), null);
});

test("isQueuedNote: next-day adds and drops are queued moves; claims are not", () => {
  assert.equal(isQueuedNote(INSTANT_NOTE), true);
  assert.equal(isQueuedNote(DROP_NOTE), true);
  assert.equal(isQueuedNote(null), false);
  assert.equal(isQueuedNote(undefined), false);
  assert.equal(isQueuedNote("free-agent"), false);
});

test("what a won claim paid: the award's `paid`, else the FAAB it charged, else unknown (Dec 3 2026)", () => {
  assert.equal(waiverPaidOf({ paid: 13, faabCharged: 13 }), 13, "a FAAB win");
  assert.equal(waiverPaidOf({ paid: 13, faabCharged: 0 }), 13, "a cap room win charges no FAAB but says its price");
  assert.equal(waiverPaidOf({ paid: 0, faabCharged: 0 }), 0, "a $0 win paid $0");
  assert.equal(waiverPaidOf({ faabCharged: 9 }), 9, "an older FAAB win: what it charged");
  assert.equal(waiverPaidOf({ faabCharged: 0 }), null, "an older cap room or $0 win cannot say");
  assert.equal(waiverPaidOf({ bid: 30 }), null, "the offered bid is never the price");
  assert.equal(waiverPaidOf(null), null);
});

test("the waiver column and the bid's source, as labels", () => {
  assert.deepEqual([bidLimitLabel("faab"), bidLimitLabel("cap_room"), bidLimitLabel()], ["FAAB", "Cap Room", "FAAB"]);
  assert.deepEqual([waiverColumnLabel("faab"), waiverColumnLabel("faab", "cap_room"), waiverColumnLabel("priority"), waiverColumnLabel("priority", "cap_room")], ["FAAB", "Cap Room", "Waiver", "Waiver"]);
});

test("the won email's price: FAAB or cap room, and the bid when the price came in under it", () => {
  assert.equal(waiverWonPriceText({ bid: 13 }), " for $13 FAAB");
  assert.equal(waiverWonPriceText({ bid: 13, limit: "cap_room" }), " for $13 of cap room");
  assert.equal(waiverWonPriceText({ bid: 13, offered: 30 }), " for $13 FAAB (you bid $30)");
  assert.equal(waiverWonPriceText({ bid: 13, offered: 30, limit: "cap_room" }), " for $13 of cap room (you bid $30)");
  assert.equal(waiverWonPriceText({ bid: 0 }), "", "a $0 or no-bid win names no price");
  assert.equal(waiverWonPriceText(null), "");
});

test("Bid Tie-Breaker and Claim Groups Decide By: defaults keep every league as it was, and bad values are refused", async () => {
  const w = await import("./waivers");
  const d = w.resolveWaiverSettings({ waivers: {} }, "dynasty");
  assert.deepEqual([d.bidTieBreak, d.groupOrder], ["budget_left", "bid"]);
  const set = w.resolveWaiverSettings({ waivers: { bidTieBreak: "random", groupOrder: "rank" } }, "dynasty");
  assert.deepEqual([set.bidTieBreak, set.groupOrder], ["random", "rank"]);
  assert.deepEqual(w.resolveWaiverSettings({ waivers: { bidTieBreak: "coin", groupOrder: "x" } }, "dynasty").bidTieBreak, "budget_left");
  assert.match(w.validateWaiverSettings({ bidTieBreak: "coin" }) ?? "", /Bid Tie-Breaker must be/);
  assert.match(w.validateWaiverSettings({ groupOrder: "x" }) ?? "", /Claim Groups Decide By must be/);
  assert.equal(w.validateWaiverSettings({ bidTieBreak: "first_bid", groupOrder: "rank" }), null);
  assert.deepEqual(w.claimOptionsOn({ bidTieBreak: "budget_left", groupOrder: "rank" }), { groupOrder: "rank" });
});

test("bidTieOrder, bidTieShort, bidTieText: the standard rule reads as it always has", async () => {
  const w = await import("./waivers");
  assert.deepEqual(w.bidTieOrder("budget_left", false), ["Highest bid", "Most FAAB left", "Best waiver priority"]);
  assert.deepEqual(w.bidTieOrder("budget_left", true), ["Highest bid", "Most cap room", "Best waiver priority"]);
  assert.deepEqual(w.bidTieOrder("standings", false), ["Highest bid", "Lower in the standings"]);
  assert.equal(w.bidTieShort("first_bid", false), "Earliest claim");
  for (const t of w.BID_TIE_BREAKS) assert.ok(!/—/.test(w.bidTieText(t, false)), "no em-dash");
});

test("rollsInRun: a FAAB pool rolls its tie order only when the tie goes by priority", async () => {
  const w = await import("./waivers");
  assert.deepEqual(w.BID_TIE_BREAKS.map((t) => w.rollsInRun("faab", t)), [true, true, false, false, false]);
  assert.equal(w.rollsInRun("faab"), true, "the standard rule rolls, as before");
  assert.equal(w.rollsInRun("rolling", "random"), true);
  assert.equal(w.rollsInRun("reverse_standings"), false);
});

test("bidTieOrderFor: the rolling list, reverse standings, a fixed draw for the run, or reverse draft order", async () => {
  const w = await import("./waivers");
  const reverseDraft = ["d", "c", "b", "a"];
  assert.deepEqual(w.bidTieOrderFor("budget_left", { reverseDraft, seed: "s" }), reverseDraft);
  assert.deepEqual(w.bidTieOrderFor("first_bid", { reverseDraft, seed: "s" }), reverseDraft);
  assert.deepEqual(w.bidTieOrderFor("priority", { reverseDraft, stored: ["b", "zz", "a"], seed: "s" }), ["b", "a", "d", "c"], "the stored list, newcomers after, leavers out");
  assert.deepEqual(w.bidTieOrderFor("priority", { reverseDraft, stored: null, seed: "s" }), reverseDraft);
  assert.deepEqual(w.bidTieOrderFor("standings", { reverseDraft, ranked: ["a", "b", "c", "d"], seed: "s" }), ["d", "c", "b", "a"], "worst team first");
  const r1 = w.bidTieOrderFor("random", { reverseDraft, seed: "L1:1000" });
  assert.deepEqual(r1, w.bidTieOrderFor("random", { reverseDraft, seed: "L1:1000" }), "the same run draws the same order");
  assert.deepEqual([...r1].sort(), ["a", "b", "c", "d"]);
  const draws = new Set(Array.from({ length: 12 }, (_, i) => w.bidTieOrderFor("random", { reverseDraft, seed: `L1:${i}` }).join("")));
  assert.ok(draws.size > 3, "different runs draw different orders");
});

test("a FAAB claim that lost on the same bid is told it tied, not that it was outbid (audit SE8)", () => {
  assert.equal(waiverLostLead("faab", "Bo", 5, 5), "Your $5 bid for Bo tied the winning bid, and the tie went to the other team.");
  // A $0 tie read "Another team outbid you for Bo." with no amount.
  assert.equal(waiverLostLead("faab", "Bo", 0, 0), "Your $0 bid for Bo tied the winning bid, and the tie went to the other team.");
  assert.equal(waiverLostLead("faab", null, 0, 0), "Your $0 bid tied the winning bid, and the tie went to the other team.");
  // A lower bid was outbid, and a priority league never bids.
  assert.equal(waiverLostLead("faab", "Bo", 30, 12), "Another team outbid you for Bo at $30.");
  assert.equal(waiverLostLead("rolling", "Bo", 0, 0), "A team higher on the priority list outranked your claim for Bo.");
});

test("Process Claims under its row: the claims a run decided are the ones not decided before it", () => {
  const before = new Set(["c1", "c2"]);
  const now = [{ id: "c4", status: "won" }, { id: "c3", status: "lost" }, { id: "c1", status: "won" }, { id: "c2", status: "lost" }];
  assert.deepEqual(claimsDecidedByRun(before, now).map((c) => c.id), ["c4", "c3"]);
  assert.deepEqual(claimsDecidedByRun(new Set(["c1", "c2", "c3", "c4"]), now), []);
});

test("Process Claims says why nothing ran when the claims wait for their run time (Dec 26 2026)", async () => {
  const { processClaimsToast } = await import("./waivers");
  assert.deepEqual(processClaimsToast({ processed: 2, awarded: [1], invalid: 1 }), { title: "Waivers processed", description: "1 awarded, 1 invalid" });
  assert.deepEqual(processClaimsToast({ processed: 0, awarded: [], invalid: 0, waiting: 3, nextClaimAt: "2026-06-14T07:00:00.000Z" }),
    { title: "No claims due yet", description: "3 claims wait for the run at Sun 3:00 AM ET. Process Claims runs only claims whose run time has passed." });
  assert.equal(processClaimsToast({ processed: 0, waiting: 1, nextClaimAt: null }).description, "1 claim waits for the next run. Process Claims runs only claims whose run time has passed.");
  assert.deepEqual(processClaimsToast({ processed: 0, waiting: 0 }), { title: "No claims to process", description: "No claims are pending." });
});
