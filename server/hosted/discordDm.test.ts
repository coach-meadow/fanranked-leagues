import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDm } from "./discordDm";

test("a DM is one embed with the push title and line, the league footer and a link button", () => {
  const dm = renderDm({ id: "n1", userId: "u", leagueId: "l", draftId: null, type: "trade_offered", payload: { url: "/leagues/fun/l?tab=league" } }, "SCV College Dynasty");
  assert.equal(dm.embeds.length, 1);
  assert.equal(dm.embeds[0].title, "New Trade Offer");
  assert.equal(dm.embeds[0].url, "https://league.example.com/leagues/fun/l?tab=league");
  assert.equal(dm.embeds[0].footer?.text, "SCV College Dynasty");
  assert.equal(dm.embeds[0].color, 0xc2410c);
  assert.equal(dm.components[0].components[0].url, dm.embeds[0].url);
});

test("no league means no footer, and a draft notice takes the draft color", () => {
  const dm = renderDm({ id: "n2", userId: "u", leagueId: null, draftId: "d1", type: "on_the_clock", payload: { pickNo: 12 } }, null);
  assert.equal(dm.embeds[0].footer, undefined);
  assert.equal(dm.embeds[0].color, 0x7c3aed);
  assert.match(dm.embeds[0].description, /Pick 12/);
});

test("the commissioner's copy of an offer to a team with no manager has no Accept, Decline or Counter to press", () => {
  const base = { id: "n9", userId: "u", leagueId: "l", draftId: null, type: "trade_offered" };
  const mine = renderDm({ ...base, payload: { tradeId: "t1", headline: "A offers X for Y", fromTeam: "A" } }, "League");
  assert.equal(mine.components[0].components.length, 4, "a manager's offer keeps Accept, Decline, Counter and the link");
  const commish = renderDm({ ...base, payload: { tradeId: "t1", headline: "A offers X for Y", fromTeam: "A", forCommissioner: true, openTeam: "B" } }, "League");
  assert.equal(commish.components[0].components.length, 1, "only the link");
  assert.equal(commish.embeds[0].title, "Offer to a Team With No Manager");
});
