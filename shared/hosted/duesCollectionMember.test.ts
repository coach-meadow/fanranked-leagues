import { test } from "node:test";
import assert from "node:assert/strict";
import { TREASURY_PARTNER_NAME, duesCollection, memberDues, prizePaidNote, duesHeldRule, payoutEmailLine } from "./duesCollection";

const partner = { dues: { amount: 100, collect: "partner", partnerUrl: "https://pay.example.com/join/123" } };
const self = { dues: { amount: 100 } };

test("member dues for the Welcome sheet", () => {
  assert.equal(memberDues({ dues: { amount: 0, collect: "partner" } }), null);
  const m = memberDues(partner)!;
  assert.equal(m.amount, 100);
  assert.equal(m.partnerUrl, "https://pay.example.com/join/123");
  assert.equal(m.payLabel, `Pay on ${TREASURY_PARTNER_NAME}`);
  assert.equal(memberDues(self)!.held, null);
});

test("prize note, rules line and payout email line", () => {
  assert.match(prizePaidNote(duesCollection(partner)), /then mark them paid here/);
  assert.equal(prizePaidNote(null), "Paid is a record for the league; no money moves.");
  assert.equal(duesHeldRule(partner), `Held by ${TREASURY_PARTNER_NAME}`);
  assert.equal(duesHeldRule(self), "");
  assert.match(String(payoutEmailLine(partner)), /once the league approves them/);
  assert.equal(payoutEmailLine(self), null);
  assert.equal(payoutEmailLine({ dues: { collect: "partner" } }), null);
});
