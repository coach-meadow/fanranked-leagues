/**
 * What a trade builder offers (tradeOffer.ts), and the proof that the website's trade table reads the same as before it
 * moved here: the table's old inline rules are copied below as the oracle and compared over a spread of leagues.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { offerSeasons, offeredKinds, tradeOfferOf, unofferedAssetProblem } from "./tradeOffer";
import { resolveWaiverSettings } from "./waivers";
import { hostedCapConfig } from "./contracts";
import { resolveEnforcement } from "./capEnforcement";
import { allowedConditionKinds, conditionsLine, describeCondition } from "./pickConditions";
import { heldPickDetail, tradePickDetail } from "./pickLabel";

const CAP = { enabled: true, amount: 100 };
const LEAGUES: { kind?: string; leagueType?: string; settings: any }[] = [
  { kind: "dynasty", leagueType: "dynasty", settings: {} },
  { kind: "dynasty", leagueType: "dynasty", settings: null },
  { kind: "dynasty", leagueType: "redraft", settings: { waivers: { mode: "rolling" } } },
  { kind: "dynasty", leagueType: "dynasty", settings: { waivers: { mode: "faab" }, trades: { nextSeasonFaab: false, capSpaceSeasons: 9, conditions: ["finish"] } } },
  { kind: "dynasty", leagueType: "keeper", settings: { keepers: { count: 3, costType: "salary", salaryCap: CAP }, trades: { capSpaceSeasons: 2 } } },
  { kind: "dynasty", leagueType: "keeper", settings: { keepers: { count: 3, costType: "salary", salaryCap: { ...CAP, tradeSpace: false } }, trades: { capSpaceSeasons: "x" } } },
  { kind: "dynasty", leagueType: "keeper", settings: { keepers: { count: 3, costType: "salary", salaryCap: { ...CAP, enforcement: { capLoans: true } } }, trades: null } },
  { kind: "long_ball", leagueType: "redraft", settings: {} },
  { kind: "dynasty", leagueType: "dynasty", settings: { waivers: { mode: "continual" }, trades: { conditions: [] } } },
];

test("the trade table reads what it read before the rule moved here", () => {
  for (const league of LEAGUES) {
    const settings = league.settings;
    // TradeTable.tsx before Nov 9 2026, line for line.
    const faabOn = resolveWaiverSettings(settings, "dynasty").mode === "faab";
    const before = {
      faab: faabOn,
      nextSeasonFaab: faabOn && settings?.trades?.nextSeasonFaab !== false,
      capSpace: hostedCapConfig(settings)?.tradeSpace === true,
      capSpaceSeasons: Math.max(1, Math.min(5, Number(settings?.trades?.capSpaceSeasons ?? 3) || 3)),
      capLoans: resolveEnforcement(settings).capLoans,
      // Step 2b: retained salary, null outside a contract league that turns it on.
      retained: null,
      // Dec 22 2026: adds, off in every league that has not turned them on.
      adds: false,
      conditions: allowedConditionKinds(league),
    };
    assert.deepEqual(tradeOfferOf(league, 2026), before, JSON.stringify(league));
  }
});

test("FAAB trades where waivers run on bids, next season's unless turned off; cap space where the cap allows it; cash never", () => {
  const plain = tradeOfferOf({ kind: "dynasty", leagueType: "dynasty", settings: {} }, 2026);
  assert.deepEqual(offeredKinds(plain), ["player", "pick", "swap", "faab", "drop"]);
  assert.deepEqual(offerSeasons(plain, 2026), { faab: [2026, 2027], capSpace: [] });

  const rolling = tradeOfferOf({ kind: "dynasty", leagueType: "dynasty", settings: { waivers: { mode: "rolling" } } }, 2026);
  assert.deepEqual(offeredKinds(rolling), ["player", "pick", "swap", "drop"]);
  assert.deepEqual(offerSeasons(rolling, 2026).faab, []);
  assert.match(unofferedAssetProblem(rolling, [{ kind: "player" }, { kind: "faab" }])!, /does not trade FAAB/);

  const thisSeason = tradeOfferOf({ kind: "dynasty", leagueType: "dynasty", settings: { trades: { nextSeasonFaab: false } } }, 2026);
  assert.deepEqual(offerSeasons(thisSeason, 2026).faab, [2026]);

  const cap = tradeOfferOf({ kind: "dynasty", leagueType: "keeper", settings: { keepers: { count: 3, costType: "salary", salaryCap: CAP }, trades: { conditions: ["protect"] } } }, 2026);
  assert.deepEqual(offeredKinds(cap), ["player", "pick", "faab", "cap_space", "drop"]);
  assert.deepEqual(offerSeasons(cap, 2026).capSpace, [2026, 2027, 2028]);
  assert.match(unofferedAssetProblem(cap, [{ kind: "swap" }])!, /swap rights/);
  assert.equal(unofferedAssetProblem(cap, [{ kind: "cap_space" }, { kind: "faab" }, { kind: "pick" }, { kind: "drop" }]), null);

  for (const offer of [plain, rolling, cap]) assert.match(unofferedAssetProblem(offer, [{ kind: "cash" }])!, /no cash/);
  assert.equal(unofferedAssetProblem(plain, [{ kind: "made_up" }]), "This league does not trade that.");
});

test("a held pick's second line and its conditions read as the trade screens print them", () => {
  const names = (id: string) => ({ a: "The Aces", b: "Rally Boys" } as Record<string, string>)[id] ?? "A team";
  assert.equal(heldPickDetail({ slot: "early", originalFranchiseId: "b", currentFranchiseId: "a" }, names), tradePickDetail({ slot: "early", fromName: "Rally Boys" }));
  assert.equal(heldPickDetail({ slot: "early", slotNo: 3, originalFranchiseId: "a", currentFranchiseId: "a" }, names), null, "a set slot is in the title, and an own pick names no team");
  const pick = { season: 2027, round: 2, originalFranchiseId: "b" };
  const conds = [{ kind: "protect" as const, top: 3 }, { kind: "finish" as const, place: 6, toRound: 1 }];
  const joined = conds.map((c) => describeCondition(c, pick, names)).join("; ");
  assert.equal(conditionsLine(conds, pick, names), `${joined.charAt(0).toUpperCase()}${joined.slice(1)}`);
  assert.match(conditionsLine(conds, pick, names)!, /^Top-3 protected: inside the top 3 it becomes Rally Boys's 2028 round 2 pick; becomes a round 1 pick if Rally Boys finishes 6th or worse$/);
  assert.equal(conditionsLine([], pick, names), null);
});
