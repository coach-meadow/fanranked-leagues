import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePrizes, maxPrizePlace, resolvePrizeWinners, prizeAmount, prizeTotals, statLeader, resetPrizesForNextSeason, type Prize, type PrizeContext } from "./prizes";
import { scoringContext } from "./scoringFormats";

const base = (p: Partial<Prize>): Prize => ({ id: "x", name: "Prize", kind: "side", amount: 10, ...p } as Prize);

test("validatePrizes: shape, ids, kinds and the 100 percent ceiling", () => {
  assert.equal(validatePrizes(null), null);
  assert.equal(validatePrizes([]), null);
  assert.match(validatePrizes({}) ?? "", /list/);
  assert.match(validatePrizes([base({}), base({})]) ?? "", /twice/);
  assert.match(validatePrizes([base({ kind: "bogus" as any })]) ?? "", /kind/);
  assert.match(validatePrizes([base({ amount: null, pct: null })]) ?? "", /amount or a percent/);
  assert.match(validatePrizes([base({ kind: "standings", place: null })]) ?? "", /place/);
  assert.match(validatePrizes([base({ kind: "season_stat", stat: "" })]) ?? "", /category/);
  assert.match(validatePrizes([base({ kind: "weekly_high", week: 0 })]) ?? "", /week/);
  assert.equal(validatePrizes([base({ kind: "weekly_high", week: null })]), null);
  assert.equal(validatePrizes([base({ id: "a", amount: null, pct: 60 }), base({ id: "b", amount: null, pct: 40 })]), null);
  assert.match(validatePrizes([base({ id: "a", amount: null, pct: 60 }), base({ id: "b", amount: null, pct: 41 })]) ?? "", /more than 100/);
  // Fixed dollars never count toward the percent ceiling.
  assert.equal(validatePrizes([base({ id: "a", amount: 500 }), base({ id: "b", amount: null, pct: 100 })]), null);
  assert.match(validatePrizes([base({ paid: { at: 1 } as any })]) ?? "", /paid/);
});

test("prizeAmount and prizeTotals: fixed dollars or percent of the pot", () => {
  assert.equal(prizeAmount({ amount: 25 }, 600), 25);
  assert.equal(prizeAmount({ pct: 12.5 }, 600), 75);
  const t = prizeTotals([base({ amount: 500 }), base({ id: "b", amount: null, pct: 50 })], 600);
  assert.deepEqual(t, { promised: 800, pot: 600, over: true });
});

test("statLeader: direction by category, empty values skipped", () => {
  assert.equal(statLeader("HR", [{ franchiseId: "a", value: 200 }, { franchiseId: "b", value: 240 }])?.franchiseId, "b");
  assert.equal(statLeader("ERA", [{ franchiseId: "a", value: 3.9 }, { franchiseId: "b", value: 3.4 }, { franchiseId: "c", value: null }])?.franchiseId, "b");
  assert.equal(statLeader("HR", [{ franchiseId: "a", value: null }]), null);
  // The league's lowerIsBetter replaces the default set; a custom category wins by its own direction.
  const sctx = scoringContext({ lowerIsBetter: ["L"], customCats: [{ key: "BADK", label: "Bad K", formula: "BB + H", lowerIsBetter: true, pitcher: true }] });
  assert.equal(statLeader("ERA", [{ franchiseId: "a", value: 3.9 }, { franchiseId: "b", value: 3.4 }], sctx)?.franchiseId, "a", "ERA is not in this league's lowest-wins list");
  assert.equal(statLeader("L", [{ franchiseId: "a", value: 9 }, { franchiseId: "b", value: 5 }], sctx)?.franchiseId, "b");
  assert.equal(statLeader("BADK", [{ franchiseId: "a", value: 9 }, { franchiseId: "b", value: 5 }], sctx)?.franchiseId, "b");
});

test("resolvePrizeWinners: every kind, leading versus decided", () => {
  const prizes: Prize[] = [
    base({ id: "p1", name: "Second", kind: "standings", place: 2, amount: null, pct: 20 }),
    base({ id: "p2", name: "Champ", kind: "champion", amount: 100 }),
    base({ id: "p3", name: "Week 2", kind: "weekly_high", week: 2, amount: 10 }),
    base({ id: "p4", name: "Best Week", kind: "weekly_high", amount: 20 }),
    base({ id: "p5", name: "Most HR", kind: "season_stat", stat: "HR", amount: 15 }),
    base({ id: "p6", name: "Worst Trade", kind: "side", amount: 5 }),
    base({ id: "p7", name: "Lowest ERA", kind: "season_stat", stat: "ERA", amount: 15 }),
    base({ id: "p8", name: "Week 9", kind: "weekly_high", week: 9, amount: 10 }),
  ];
  const ctx: PrizeContext = {
    pot: 500, ranked: ["a", "b", "c"], champion: null, final: false,
    weeks: [{ week: 1, franchiseId: "c", score: 140 }, { week: 2, franchiseId: "b", score: 150 }],
    stats: { HR: [{ franchiseId: "a", value: 90 }, { franchiseId: "c", value: 101 }], ERA: [{ franchiseId: "a", value: 3.1 }, { franchiseId: "b", value: 4.2 }] },
  };
  const by = (lines: any[]) => Object.fromEntries(lines.map((l) => [l.id, l]));
  let out = by(resolvePrizeWinners(prizes, ctx));
  assert.deepEqual([out.p1.winnerFranchiseId, out.p1.status, out.p1.amountDue], ["b", "leads", 100]);
  assert.deepEqual([out.p2.winnerFranchiseId, out.p2.status], ["a", "leads"]);
  assert.deepEqual([out.p3.winnerFranchiseId, out.p3.status], ["b", "won"]);
  assert.deepEqual([out.p4.winnerFranchiseId, out.p4.status, out.p4.detail], ["b", "leads", "Week 2, 150"]);
  assert.deepEqual([out.p5.winnerFranchiseId, out.p5.status], ["c", "leads"]);
  assert.deepEqual([out.p6.winnerFranchiseId, out.p6.status], [null, "open"]);
  assert.equal(out.p7.winnerFranchiseId, "a");
  assert.deepEqual([out.p8.winnerFranchiseId, out.p8.status], [null, "open"]);

  // Once the bracket is done, the playoff champion wins over the top seed and leaders become winners.
  out = by(resolvePrizeWinners(prizes.map((p) => (p.id === "p6" ? { ...p, winnerFranchiseId: "c" } : p)), { ...ctx, champion: "c", final: true }));
  assert.deepEqual([out.p2.winnerFranchiseId, out.p2.status], ["c", "won"]);
  assert.equal(out.p1.status, "won");
  assert.equal(out.p5.status, "won");
  assert.deepEqual([out.p6.winnerFranchiseId, out.p6.status], ["c", "won"]);
});

test("resetPrizesForNextSeason: paid marks and side winners clear, the list stays", () => {
  const s = { prizes: { list: [base({ id: "a", winnerFranchiseId: "f1", paid: { at: "2027-10-01", by: "c" } }), base({ id: "b", kind: "weekly_high", paid: { at: "x", by: "c" } })] } };
  const next = resetPrizesForNextSeason(s) as { list: Prize[] };
  assert.equal(next.list.length, 2);
  assert.equal(next.list[0].winnerFranchiseId, null);
  assert.equal(next.list[0].paid, undefined);
  assert.equal(next.list[1].paid, undefined);
});

test("validatePrizes: standings places reach the league's team count, up to 64", () => {
  const place = (n: number) => [base({ kind: "standings", place: n })];
  assert.equal(maxPrizePlace(64), 64);
  assert.equal(maxPrizePlace(12), 12);
  assert.equal(maxPrizePlace(100), 64);
  assert.equal(maxPrizePlace(null), 64);
  // A 64-team league pays 40th and 64th; the old cap stopped at 30.
  assert.equal(validatePrizes(place(40), 64), null);
  assert.equal(validatePrizes(place(64), 64), null);
  assert.equal(validatePrizes(place(64)), null);
  assert.match(validatePrizes(place(65)) ?? "", /1 to 64/);
  // A 12-team league stops at 12th.
  assert.equal(validatePrizes(place(12), 12), null);
  assert.match(validatePrizes(place(13), 12) ?? "", /1 to 12/);
});

test("the prize board's lines, moved from PrizesPanel.tsx", async () => {
  const { prizeWinnerLine, prizesPotLine } = await import("./prizes");
  assert.deepEqual([prizeWinnerLine({ status: "won", winnerName: "Aces" }), prizeWinnerLine({ status: "leads", winnerName: "Aces" }), prizeWinnerLine({ status: "open", winnerName: null })], ["Aces wins", "Aces leads", "Open"]);
  assert.equal(prizesPotLine({ promised: 150, pot: 1200, over: false, standingsAmount: 1000 }), "$150 in prizes from a $1,200 pot.");
  assert.equal(prizesPotLine({ promised: 300, pot: 1200, over: true, standingsAmount: 1000 }), "$300 in prizes from a $1,200 pot. Prizes and the payouts ($1,000) promise more than the pot holds.");
});

// Dec 9 2026: a category prize's line named the stat by its key ("KPCT .19", "R_RBI not tracked yet").
test("a category prize's line names the stat by the league's label, never its key", () => {
  const scoring = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
  const prizes: Prize[] = [
    base({ id: "k", name: "K%", kind: "season_stat", stat: "KPCT", amount: 10 }),
    base({ id: "r", name: "R+RBI", kind: "season_stat", stat: "R_RBI", amount: 10 }),
    base({ id: "o", name: "BAA", kind: "season_stat", stat: "OAVG", amount: 10 }),
  ];
  const ctx: PrizeContext = {
    pot: 100, ranked: ["a", "b"], champion: null, final: false, weeks: [], scoring,
    stats: { KPCT: [{ franchiseId: "a", value: 0.19 }, { franchiseId: "b", value: 0.25 }], R_RBI: [{ franchiseId: "a", value: 380 }, { franchiseId: "b", value: 400 }] },
  };
  const out = Object.fromEntries(resolvePrizeWinners(prizes, ctx).map((l) => [l.id, l.detail]));
  assert.match(out.k ?? "", /^K% /);
  assert.equal(out.r, "Runs Plus RBI 400");
  assert.equal(out.o, "BAA not tracked yet");
  for (const d of Object.values(out)) assert.doesNotMatch(d ?? "", /\b(KPCT|OAVG|R_RBI)\b/);
});
