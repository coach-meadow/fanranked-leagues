import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePayouts, validatePayouts, payoutLines, DEFAULT_PAYOUTS, maxPayoutPlace, payoutTotal, payoutTotalLine, payoutChoices, payoutRows, payoutsLine, offeredPayouts, newLeagueDues, payoutKey, payoutLabel, placesPay, placeOrder, PAYOUTS_HEADING, PAYOUTS_LABEL, payoutPlacesNote, REGULAR_SEASON_LABEL, isRegularSeasonPayout, type PayoutRule } from "./payouts";

test("payout rules resolve, validate, and split the pot by the final order", () => {
  assert.deepEqual(resolvePayouts({}), DEFAULT_PAYOUTS);
  assert.deepEqual(resolvePayouts({ dues: { payouts: [{ place: 2, pct: 25 }, { place: 1, pct: 75 }] } }), [{ place: 1, pct: 75 }, { place: 2, pct: 25 }]);
  assert.equal(validatePayouts([{ place: 1, pct: 70 }, { place: 2, pct: 30 }]), null);
  assert.match(validatePayouts([{ place: 1, pct: 70 }, { place: 1, pct: 30 }]) ?? "", /twice/);
  assert.match(validatePayouts([{ place: 1, pct: 70 }, { place: 2, pct: 40 }]) ?? "", /more than 100/);
  assert.match(validatePayouts([{ place: 0, pct: 10 }]) ?? "", /place/);
  const lines = payoutLines(1000, DEFAULT_PAYOUTS, ["A", "B"]);
  assert.deepEqual(lines, [{ place: 1, pct: 60, amount: 600, franchiseId: "A" }, { place: 2, pct: 30, amount: 300, franchiseId: "B" }, { place: 3, pct: 10, amount: 100, franchiseId: null }]);
});

test("payout places reach the team count, up to 64 teams", () => {
  assert.equal(maxPayoutPlace(64), 64);
  assert.equal(maxPayoutPlace(12), 12);
  assert.equal(maxPayoutPlace(100), 64);
  assert.equal(maxPayoutPlace(null), 64);
  // A 64-team league can pay 40th and 64th; the old cap stopped at 30.
  assert.equal(validatePayouts([{ place: 1, pct: 50 }, { place: 40, pct: 25 }, { place: 64, pct: 25 }], 64), null);
  assert.equal(validatePayouts([{ place: 64, pct: 10 }]), null);
  assert.match(validatePayouts([{ place: 65, pct: 10 }]) ?? "", /1 to 64/);
  // A 12-team league stops at 12th.
  assert.match(validatePayouts([{ place: 13, pct: 10 }], 12) ?? "", /1 to 12/);
  assert.equal(validatePayouts([{ place: 12, pct: 10 }], 12), null);
  // Every place can pay: a list as long as the league.
  const all = Array.from({ length: 64 }, (_, i) => ({ place: i + 1, pct: 1 }));
  assert.equal(validatePayouts(all, 64), null);
  assert.match(validatePayouts(all, 20) ?? "", /up to 20 places/);
  assert.deepEqual(payoutLines(100, [{ place: 64, pct: 5 }], Array.from({ length: 64 }, (_, i) => `T${i + 1}`)), [{ place: 64, pct: 5, amount: 5, franchiseId: "T64" }]);
});

test("a saved empty or all-zero split pays no standings places; only an unsaved split gets the default", () => {
  assert.deepEqual(resolvePayouts({ dues: { amount: 50 } }), DEFAULT_PAYOUTS);
  assert.deepEqual(resolvePayouts({ dues: { payouts: [] } }), []);
  assert.deepEqual(resolvePayouts({ dues: { payouts: [{ place: 1, pct: 0 }] } }), []);
  assert.deepEqual(payoutLines(500, resolvePayouts({ dues: { payouts: [] } }), ["A"]), []);
});

test("a league imported since new leagues save their split has none until one is saved (Dec 3 2026); older leagues keep 60/30/10", () => {
  // Imported from Fantrax in Dec 2026 before the import saved its split: no Payouts split, so the Prizes box is the one place.
  const fantrax = { template: "fantrax", importedFrom: { provider: "fantrax", leagueId: "x", importedAt: "2026-12-02T18:00:00.000Z" }, dues: { amount: 20 }, prizes: { list: [{ id: "a", name: "1st Place", kind: "standings", place: 1, amount: 400 }] } };
  assert.deepEqual(resolvePayouts(fantrax), []);
  assert.deepEqual(resolvePayouts({ importedFrom: { provider: "yahoo", importedAt: "2026-10-15T00:41:46.000Z" } }), [], "from the minute the wizard began saving its split");
  // A split the commissioner saved since is what it pays.
  assert.deepEqual(resolvePayouts({ ...fantrax, dues: { amount: 20, payouts: [{ place: 1, pct: 100 }] } }), [{ place: 1, pct: 100 }]);
  // A wizard league made before Oct 2026 that never saved a split keeps paying 60/30/10.
  assert.deepEqual(resolvePayouts({ template: "standard", dues: { amount: 50 } }), DEFAULT_PAYOUTS);
  // So does a league imported before then, and one whose import kept no time (the plain source import).
  assert.deepEqual(resolvePayouts({ importedFrom: { provider: "yahoo", importedAt: "2026-10-14T23:00:00.000Z" }, dues: { amount: 50 } }), DEFAULT_PAYOUTS);
  assert.deepEqual(resolvePayouts({ importedFrom: { provider: "espn", connectionId: null }, dues: { amount: 50 } }), DEFAULT_PAYOUTS);
});

test("one payout total (audit W112): the sum, its line and the over-100 check", () => {
  assert.equal(payoutTotal([{ pct: 60 }, { pct: 30 }, { pct: 10 }]), 100);
  assert.equal(payoutTotal([]), 0);
  assert.equal(payoutTotalLine([{ pct: 60 }, { pct: 30 }, { pct: 10 }]), "100% of the pot assigned.");
  // An older league may hold decimal shares; the line rounds to cents.
  assert.equal(payoutTotalLine([{ pct: 10.1 }, { pct: 20.2 }]), "30.3% of the pot assigned.");
  assert.match(validatePayouts([{ place: 1, pct: 80 }, { place: 2, pct: 40 }]) ?? "", /more than 100/);
  assert.equal(validatePayouts([{ place: 1, pct: 50 }, { place: 2, pct: 50.00001 }]), null);
});

test("payout rows (audit W002): choices to the last place, saved rows, their line and the new-league split", () => {
  assert.deepEqual(payoutChoices(4, "standings").map((c) => c.label), ["1st", "2nd", "3rd", "4th"]);
  assert.deepEqual(payoutChoices(4, "standings")[2], { key: "place_3", label: "3rd", rule: { place: 3 } });
  assert.equal(payoutChoices(100, "standings").at(-1)!.label, "64th");
  assert.equal(payoutChoices(100, "standings").length, 64);
  assert.equal(payoutKey({ place: 12 }), "place_12");
  assert.equal(payoutLabel({ place: 11 }), "11th");
  // Saved rows: 0% rows go, the rest in place order, each share as given.
  const rows = [{ place: 3, pct: 30 }, { place: 1, pct: 60 }, { place: 2, pct: 0 }];
  assert.deepEqual(payoutRows(rows), [{ place: 1, pct: 60 }, { place: 3, pct: 30 }]);
  assert.deepEqual(payoutRows([{ place: 1, pct: 33.33 }]), [{ place: 1, pct: 33.33 }]);
  assert.equal(payoutsLine(rows), "1st 60%, 3rd 30%");
  assert.equal(payoutsLine([]), "");
  // A smaller league leaves the places past its last team out; 0% rows being typed stay.
  assert.deepEqual(offeredPayouts([{ place: 1, pct: 50 }, { place: 10, pct: 50 }], payoutChoices(8, "standings")), [{ place: 1, pct: 50 }]);
  assert.deepEqual(offeredPayouts([{ place: 2, pct: 0 }], payoutChoices(8, "standings")), [{ place: 2, pct: 0 }]);
  // A new league always saves its own split, an empty one too, and its places pay the final finish.
  assert.deepEqual(newLeagueDues(undefined), { payouts: [], placesPay: "finish" });
  assert.deepEqual(newLeagueDues({ amount: 50 }), { amount: 50, payouts: [], placesPay: "finish" });
  assert.deepEqual(newLeagueDues({ amount: 50, payouts: [{ place: 1, pct: 100 }] }), { amount: 50, payouts: [{ place: 1, pct: 100 }], placesPay: "finish" });
  assert.deepEqual(resolvePayouts({ dues: newLeagueDues({ amount: 50 }) }), []);
});

test("a Regular Season payout, and places that pay the final finish in new leagues (audit W002)", () => {
  const rs = (pct: number, place = 1): PayoutRule => ({ place, pct, kind: "regular_season" });
  // Offered only where places pay the final finish: there it would pay a different team than 1st.
  const finish = payoutChoices(12, "finish");
  assert.equal(finish.length, 13);
  assert.deepEqual(finish.at(-1), { key: "regular_season", label: "Regular Season", rule: { place: 1, kind: "regular_season" } });
  assert.equal(payoutChoices(12, "standings").length, 12);
  assert.deepEqual(offeredPayouts([{ place: 1, pct: 60 }, rs(10)], payoutChoices(12, "standings")), [{ place: 1, pct: 60 }]);
  assert.deepEqual(offeredPayouts([{ place: 1, pct: 60 }, rs(10)], finish), [{ place: 1, pct: 60 }, rs(10)]);
  assert.equal(payoutKey(rs(10)), "regular_season");
  assert.equal(payoutLabel(rs(10)), REGULAR_SEASON_LABEL);
  assert.equal(isRegularSeasonPayout(rs(10)), true);
  const first: PayoutRule = { place: 1, pct: 10 };
  assert.equal(isRegularSeasonPayout(first), false);
  // Saved rows: places in place order, then the regular season with its kind.
  const rows = [{ place: 3, pct: 30 }, rs(10), { place: 1, pct: 60 }, { place: 2, pct: 0 }];
  assert.deepEqual(payoutRows(rows), [{ place: 1, pct: 60 }, { place: 3, pct: 30 }, { place: 1, pct: 10, kind: "regular_season" }]);
  assert.equal(payoutsLine(rows), "1st 60%, 3rd 30%, regular season 10%");
  // One check, on every write path.
  assert.equal(validatePayouts([{ place: 1, pct: 60 }, rs(10)]), null);
  assert.equal(validatePayouts([{ place: 1, pct: 60 }, rs(10)], 12, "finish"), null);
  assert.match(validatePayouts([{ place: 1, pct: 60 }, rs(10)], 12, "standings") ?? "", /pay the standings/);
  assert.match(validatePayouts([rs(10), rs(5)]) ?? "", /listed twice/);
  assert.match(validatePayouts([{ place: 1, pct: 10, kind: "x" }]) ?? "", /finishing place or the regular season/);
  assert.match(validatePayouts([{ kind: "x" }]) ?? "", /finishing place or the regular season/);
  assert.match(validatePayouts([rs(10, 2)]) ?? "", /1st place/);
  assert.match(validatePayouts([rs(101)]) ?? "", /percent from 0 to 100/);
  assert.match(validatePayouts([{ place: 1, pct: 95 }, rs(10)]) ?? "", /more than 100/);
  const twelve = Array.from({ length: 12 }, (_, i) => ({ place: i + 1, pct: 5 }));
  assert.equal(validatePayouts([...twelve, rs(10)], 12, "finish"), null);
  // A league's saved rows keep the kind and sort the regular season last; an unknown kind pays nothing.
  assert.deepEqual(resolvePayouts({ dues: { payouts: [rs(10), { place: 2, pct: 30 }, { place: 1, pct: 60 }] } }), [{ place: 1, pct: 60 }, { place: 2, pct: 30 }, rs(10)]);
  assert.deepEqual(resolvePayouts({ dues: { payouts: [{ place: 1, pct: 60, kind: "x" }, { place: 2, pct: 40 }] } }), [{ place: 2, pct: 40 }]);
  // Places read the order they pay; the regular season reads the standings.
  assert.deepEqual(payoutLines(100, [{ place: 1, pct: 60 }, rs(10)], ["B", "A"], ["A", "B"]), [
    { place: 1, pct: 60, amount: 60, franchiseId: "B" },
    { place: 1, pct: 10, amount: 10, franchiseId: "A", kind: "regular_season" },
  ]);
  // Which order places pay: an older league (no placesPay) its standings, a new league the final finish.
  assert.equal(placesPay({}), "standings");
  assert.equal(placesPay({ dues: { placesPay: "standings" } }), "standings");
  assert.equal(placesPay({ dues: { placesPay: "finish" } }), "finish");
  assert.deepEqual(placeOrder({ dues: {}, playoffs: { champion: "C" } }, ["A", "B", "C"]), ["A", "B", "C"]);
  assert.deepEqual(placeOrder({ dues: { placesPay: "finish" }, playoffs: { champion: "C" } }, ["A", "B", "C"]), ["C", "A", "B"]);
  assert.deepEqual(placeOrder({ dues: { placesPay: "finish" } }, ["A", "B", "C"]), ["A", "B", "C"]);
  // The Dues box heading and the field label are one name for every league (W087 M2); the note says which order pays.
  assert.equal(PAYOUTS_HEADING, "Payouts");
  assert.equal(PAYOUTS_LABEL, "Payouts (% of the Pot)");
  assert.match(payoutPlacesNote("finish"), /1st is the champion/);
  assert.equal(payoutPlacesNote("standings"), "Places pay the standings.");
});

test("payoutPotLine: the line over the payout split, moved from DuesPanel.tsx", async () => {
  const { payoutPotLine } = await import("./payouts");
  assert.equal(payoutPotLine({ pot: 400, expected: 1000, source: "draft_position" }, "Held by Treasury Partner"), "Pot $400 held by Treasury Partner of $1,000 expected · standings not in yet, places follow team slots.");
  assert.equal(payoutPotLine({ pot: 1000, expected: 1000, source: "standings" }, null), "Pot $1,000.");
});
