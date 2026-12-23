/**
 * The Keeper Preview model: the sample roster priced under the
 * settings being edited, the kept-salary meter against the cap or the auction budget, the math for one row, and
 * the warnings, all from the keeper engine's own functions.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildKeeperPreview, samplePlayers, projectSheetSalaries, joinedOf, joinedLabel } from "./keeperPreview";
import { isTitleCase } from "./titleCase";
import { keepersWithCostType, salaryKeeperDefaults, resolveKeeperSettings } from "./keeperCost";

const salary = (cap: boolean, draft: "auction" | "snake" = "auction") => {
  const k = keepersWithCostType({ count: 4, years: { maxConsecutive: 3, maxTotal: null } }, "salary", 260);
  return { keepers: { ...k, salaryCap: { ...k.salaryCap, enabled: cap } }, draft };
};
/** The season the sample team plays here; the wizard passes the league's own first season. */
const SEASON = 2026;
const build = (settings: any, draft: "auction" | "snake" = "auction", players = samplePlayers(draft), sample = true) => buildKeeperPreview(settings, players, { baseSeason: SEASON, draft, budget: 260, sample });
/** League Settings' preview (no sample): the one place it names a keeper cost the draft cannot work with. */
const league = (settings: Record<string, unknown>, draft: "auction" | "snake") => build(settings, draft, samplePlayers(draft), false);

test("salary keepers with the cap on: the mockup's sample team, priced by the engine", () => {
  const m = build(salary(true));
  assert.deepEqual(m.seasons, [2027, 2028, 2029]);
  const witt = m.rows[0];
  assert.equal(witt.how, "SS · Auction, $48 · #2");
  assert.equal(witt.chip, "Top 10");
  assert.equal(witt.start, "$48");
  assert.deepEqual(witt.cells.map((c) => c.label), ["$65", "$88", "$119"]);
  assert.deepEqual(witt.lines.map((l) => l.math), ["$48 +$5 raise +$12 Top 10", "$65 +$7 raise +$16 Top 10", "$88 +$9 raise +$22 Top 10"]);
  const pca = m.rows[3];
  assert.equal(pca.how, "OF · Pickup, $6 FAAB · #22");
  assert.equal(pca.start, "$6");
  // Kept: Witt, Skenes, Chourio, Crow-Armstrong.
  assert.equal(m.meter.kind, "salary");
  assert.equal(m.meter.label, "Kept Salary in 2027");
  assert.ok(isTitleCase(m.meter.label));
  assert.equal(m.meter.of, "$260");
  assert.equal(m.meter.room?.label, "Room for the Auction and Pickups");
  assert.ok(isTitleCase(m.meter.room!.label));
  assert.equal(m.meter.legend.length, 4);
  assert.equal(m.meter.legend[0].label, "Witt $65");
  assert.deepEqual(m.warnings, []);
  assert.equal(m.foot, "Sample team and prices. Later seasons repeat each player's 2026 finish. Check a box to keep a player; pick a row for the math.");
});

test("the seasons limit sends a player back to the draft, and the math says so", () => {
  const s = salary(true);
  s.keepers.years = { maxConsecutive: 2, maxTotal: null };
  const witt = build(s).rows[0];
  assert.deepEqual(witt.cells.map((c) => c.out), [false, false, true]);
  assert.equal(witt.cells[2].label, "Out");
  assert.equal(witt.lines[2].math, "Back to the draft after 2 seasons");
});

test("cap off: kept salaries come off the auction budget; a snake league with no cap is warned in League Settings", () => {
  const m = build(salary(false));
  assert.equal(m.meter.room?.label, "Left for the Auction");
  assert.ok(isTitleCase(m.meter.room!.label));
  assert.ok(league(salary(false, "snake"), "snake").warnings.includes("A snake draft has no auction budget for kept salaries to come off. Turn on the team salary cap, switch to an auction draft or pick another cost."));
  // The wizard's sample leaves it to the step's Problems list.
  assert.ok(!build(salary(false, "snake"), "snake").warnings.some((w) => /snake draft/.test(w)));
  // With the cap on, a snake round signs for the Salary by Draft Round scale.
  const capped = build(salary(true, "snake"), "snake");
  assert.equal(capped.rows[0].start, "$45");
  assert.equal(capped.rows[0].how, "SS · Round 1 · #2");
});

test("over the cap, too many keepers, and Minors keepers at the cap's Minors share", () => {
  const s = salary(true);
  s.keepers.salaryCap = { ...s.keepers.salaryCap, amount: 100, minorsPct: 0 };
  const players = samplePlayers("auction").map((p) => ({ ...p, keep: true }));
  const m = build(s, "auction", players);
  assert.ok(m.meter.over);
  assert.ok(m.warnings.some((w) => w.startsWith("Over the cap by $")));
  assert.ok(m.warnings.includes("8 kept; the limit is 4. Uncheck 4."));
  const anthony = m.meter.legend.find((l) => l.label.startsWith("Anthony"))!;
  assert.match(anthony.label, /^Anthony \$0 \(of \$\d+\)$/);
});

test("pick costs: the round he went in, earlier each season; an auction league is warned in League Settings", () => {
  const k = keepersWithCostType({ count: 4, years: { maxConsecutive: 3, maxTotal: null } }, "pick", 260);
  const m = build({ keepers: k }, "snake");
  assert.equal(m.meter.label, "Picks Given Up in 2027");
  assert.ok(isTitleCase(m.meter.label));
  assert.equal(m.meter.value, "4");
  const skenes = m.rows[1];
  assert.equal(skenes.start, "Rd 2");
  assert.deepEqual(skenes.cells.map((c) => c.label), ["Rd 2", "Rd 1", "Out"]);
  // An out cell puts the Out sentence third in the foot.
  assert.equal(m.foot, "Sample team and prices. Later seasons repeat each player's 2026 finish. Out means he goes back to the draft that season. Check a box to keep a player; pick a row for the math.");
  assert.equal(m.rows[3].start, "Rd 15", "pickups cost round 15");
  assert.equal(m.rows[3].how, "OF · Pickup · #22");
  assert.ok(league({ keepers: k }, "auction").warnings.includes("Pick costs need a snake draft. Switch to a snake draft or pick another cost."));
  assert.ok(!build({ keepers: k }, "auction").warnings.some((w) => /snake draft/.test(w)), "the wizard's sample leaves it to Problems");
});

test("free keepers: a count and the seasons limit only", () => {
  const k = keepersWithCostType({ count: 4 }, "none", 260);
  const m = build({ keepers: k });
  assert.equal(m.meter.label, "Kept for Free in 2027");
  assert.ok(isTitleCase(m.meter.label));
  assert.deepEqual(m.rows[0].cells.map((c) => c.label), ["Free", "Free", "Free"]);
  assert.equal(m.rows[0].lines[0].math, "Kept free");
});

test("salary defaults for a new league: 10% raise, percent tiers 25/15/10, a 50% limit, whole dollars, cap on at the budget", () => {
  const d = salaryKeeperDefaults(1000);
  assert.deepEqual([d.raisePct, d.raiseRounding, d.escalator.tierUnit, d.escalator.maxRaise, d.escalator.maxRaiseUnit], [10, "dollars", "percent", 50, "percent"]);
  assert.deepEqual(d.escalator.tiers, [{ top: 10, add: 25 }, { top: 25, add: 15 }, { top: 60, add: 10 }]);
  const k = keepersWithCostType({ count: 4 }, "salary", 1000);
  assert.deepEqual([k.costType, k.salaryCap.enabled, k.salaryCap.amount], ["salary", true, 1000]);
  assert.equal(keepersWithCostType(k, "pick", 1000).salaryCap.enabled, false, "a pick league turns the cap off");
});

test("the preview's years follow the season it is given (audit W086)", () => {
  const m = buildKeeperPreview(salary(true), samplePlayers("auction"), { baseSeason: 2027, draft: "auction", budget: 260, sample: true });
  assert.equal(m.baseSeason, 2027);
  assert.deepEqual(m.seasons, [2028, 2029, 2030]);
  assert.match(m.meter.label, /in 2028$/);
  assert.match(m.foot, /each player's 2027 finish/);
});

test("short cell values (audit W098): Out for a season back in the draft, Rd 1+ for a first plus the next pick; the math and legend keep the words", () => {
  const k = keepersWithCostType({ count: 4, years: { maxConsecutive: 3, maxTotal: null } }, "pick", 260);
  // Round one plus the team's next pick: the cell is short, the math line and its end say it in full.
  const plus = { keepers: { ...k, cost: { ...k.cost, floor: "round_one_plus_next" } } };
  const witt = build(plus, "snake").rows[0];
  assert.deepEqual(witt.cells.map((c) => c.label), ["Rd 1", "Rd 1+", "Rd 1+"]);
  assert.deepEqual(witt.lines.slice(1).map((l) => [l.math, l.end]), [["Round 1 and the team's next pick", "Rd 1 + next"], ["Round 1 and the team's next pick", "Rd 1 + next"]]);
  // A player already kept once costs round one plus the next pick next season: the legend keeps the long form.
  const keptOnce = samplePlayers("snake").map((p, i) => (i === 0 ? { ...p, kept: 1, keptTotal: 1 } : p));
  assert.equal(build(plus, "snake", keptOnce).meter.legend[0].label, "Bobby Witt Jr.: Rd 1 + next");
  // A player at his seasons limit is out next season: "Out" in the cell, "Back to Draft" in the legend, the math in words.
  const atLimit = samplePlayers("snake").map((p, i) => (i === 0 ? { ...p, kept: 3, keptTotal: 3 } : p));
  const m = build({ keepers: k }, "snake", atLimit);
  assert.deepEqual(m.rows[0].cells.map((c) => c.label), ["Out", "Out", "Out"]);
  assert.equal(m.meter.legend[0].label, "Bobby Witt Jr.: Back to Draft");
  assert.match(m.rows[0].lines[0].math, /^Back to the draft/);
  // No out cell anywhere: the foot leaves the Out sentence off.
  assert.doesNotMatch(build(plus, "snake").foot, /Out means/);
});

test("the Cap Sheet stepped ahead prices each row as the Preview does: one raise a keep, past the seasons limit left off", () => {
  const settings = { keepers: { count: 3, costType: "salary", raisePct: 10, raiseRounding: "dollars", years: { maxConsecutive: 2, maxTotal: null }, salaryCap: { enabled: true, amount: 260 } } };
  const facts = (kept: number) => ({ via: "draft" as const, round: 3, kept, keptTotal: kept, lockedRound: null });
  const rows = [
    { playerId: "a", salary: 20, startSeason: 2026, facts: facts(0), finish: null },
    { playerId: "b", salary: 10, startSeason: 2026, facts: facts(1), finish: null },
    { playerId: "c", salary: 30, startSeason: 2027, facts: facts(0), finish: null },
  ];
  const next = projectSheetSalaries(settings, rows, 2027);
  assert.deepEqual(next.get("a"), { salary: 22, out: false }, "+10% at the cut");
  assert.deepEqual(next.get("b"), { salary: 11, out: false });
  assert.equal(next.has("c"), false, "a row already for the season is its salary");
  const two = projectSheetSalaries(settings, rows, 2028);
  assert.deepEqual(two.get("a"), { salary: 24, out: false }, "two raises: 20, 22, 24 (whole dollars)");
  assert.deepEqual(two.get("b"), { salary: null, out: true }, "kept two seasons in a row by then: back to the draft");
  assert.deepEqual(two.get("c"), { salary: 33, out: false });
  // The preview's own first season agrees with the sheet's next season.
  const pv = buildKeeperPreview(settings, [{ playerId: "a", name: "A Player", mlb: null, pos: "OF", minors: false, joined: { kind: "round", round: 3 }, finish: null, salary: 20, kept: 0, keptTotal: 0, keep: true }], { baseSeason: 2026, draft: "auction", budget: 260 });
  assert.equal(pv.rows[0].cells[0].label, "$22");
  // Last price leagues and pick leagues keep their rows as stored.
  assert.equal(projectSheetSalaries({ keepers: { ...settings.keepers, salaryCap: { enabled: false } } }, rows, 2027).size, 0, "no cap: last price, not the contract row");
  assert.equal(projectSheetSalaries({ keepers: { count: 3, costType: "pick" } }, rows, 2027).size, 0);
});

test("LS6: League Settings' refusal shows as the reason Save is off, in place of the plain warning", async () => {
  const { KEEPER_SAVE_REFUSED } = await import("./keeperPreview");
  const k = keepersWithCostType({ count: 4 }, "pick", 260);
  const line = "Pick costs need a snake draft. Switch to a snake draft or pick another cost.";
  const refused = buildKeeperPreview({ keepers: k }, samplePlayers("auction"), { baseSeason: SEASON, draft: "auction", budget: 260, saveProblem: line });
  assert.equal(refused.saveProblem, `${KEEPER_SAVE_REFUSED} ${line}`);
  assert.equal(refused.saveProblem, "Save is off until this is fixed. Pick costs need a snake draft. Switch to a snake draft or pick another cost.");
  assert.ok(!refused.warnings.includes(line), "said once, as the refusal");
  // A league already saved that way (W035) saves, so it keeps the warning; the wizard's sample never shows either.
  const kept = league({ keepers: k }, "auction");
  assert.equal(kept.saveProblem, null);
  assert.ok(kept.warnings.includes(line));
  assert.equal(buildKeeperPreview({ keepers: k }, samplePlayers("auction"), { baseSeason: SEASON, draft: "auction", budget: 260, sample: true, saveProblem: line }).saveProblem, null);
});

test("LS6: after a finished draft the preview says what the next draft has to be, as a note; nothing is refused or warned", () => {
  const pick = keepersWithCostType({ count: 4 }, "pick", 260);
  const after = (settings: any, last: "auction" | "snake") => buildKeeperPreview(settings, samplePlayers(last), { baseSeason: SEASON, draft: last, budget: 260, lastDraft: last });
  const a = after({ keepers: pick }, "auction");
  assert.equal(a.nextDraftNote, "Your last draft was an auction. Pick costs need a snake draft, so schedule the next draft as a snake draft.");
  assert.equal(a.saveProblem, null);
  assert.ok(!a.warnings.some((w) => /snake draft/.test(w)), "no warning beside the note");
  const s = after(salary(false, "snake"), "snake");
  assert.equal(s.nextDraftNote, "Your last draft was a snake draft. Kept salaries with no team cap come off an auction budget, so schedule the next draft as an auction, or turn on Team Salary Cap.");
  assert.equal(after(salary(true, "snake"), "snake").nextDraftNote, null, "a cost that fits the last draft needs no note");
  assert.equal(after({ keepers: pick }, "snake").nextDraftNote, null);
  // A pending draft (no lastDraft) keeps the warning, and the wizard's sample never shows the note.
  assert.equal(buildKeeperPreview({ keepers: pick }, samplePlayers("auction"), { baseSeason: SEASON, draft: "auction", budget: 260 }).nextDraftNote, null);
  assert.equal(buildKeeperPreview({ keepers: pick }, samplePlayers("auction"), { baseSeason: SEASON, draft: "auction", budget: 260, sample: true, lastDraft: "auction" }).nextDraftNote, null);
});

test("how a player joined: Kept only for one a keeper cut kept; a player brought over on a sheet reads nothing", () => {
  const salary = resolveKeeperSettings({ keepers: keepersWithCostType({ count: 5 }, "salary", 260) });
  // A sheet import: a price paid on the ledger, no draft record, and the ledger's `via` reads as a draft with no round.
  const imported = joinedOf({ source: "ledger", base: 18 }, { via: "draft", round: null });
  assert.deepEqual(imported, { kind: "unknown" });
  assert.equal(joinedLabel(salary, { joined: imported }), "");
  // A player the last keeper cut kept, with no record of how he first joined.
  const kept = joinedOf({ source: "locked", base: 18 }, { via: "keeper", round: null });
  assert.deepEqual(kept, { kind: "unknown", kept: true });
  assert.equal(joinedLabel(salary, { joined: kept }), "Kept");
  // What is known is still said.
  assert.equal(joinedLabel(salary, { joined: joinedOf({ source: "auction", base: 48 }, { via: "draft", round: null }) }), "Auction, $48");
  assert.equal(joinedLabel(salary, { joined: joinedOf({ source: "pickup", base: 6 }, { via: "pickup", round: null }) }), "Pickup, $6 FAAB");
  assert.equal(joinedLabel(salary, { joined: joinedOf(null, { via: "draft", round: 4 }) }), "Round 4");
});

test("the preview's auction budget is the one league prices read: settings, then the salary cap, else $260 (Dec 2 2026)", async () => {
  const { leagueAuctionBudget } = await import("./keeperPreview");
  assert.equal(leagueAuctionBudget({}), 260);
  assert.equal(leagueAuctionBudget({ draft: { budget: 400 } }), 400);
  assert.equal(leagueAuctionBudget({ draft: { auction: { budget: 300 } } }), 300);
  assert.equal(leagueAuctionBudget({ keepers: { salaryCap: { enabled: true, amount: 1000 } } }), 1000);
});
