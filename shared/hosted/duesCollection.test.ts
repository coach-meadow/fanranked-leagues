import test from "node:test";
import assert from "node:assert/strict";
import { duesOrder,
  TREASURY_PARTNER_NAME, cleanPartnerUrl, duesCollection, validateDuesCollection, ledgerMethodFor,
  duesTrustLine, duesHeldTag, payButtonLabel, howToPayLine, paidLabel,
} from "./duesCollection";
import { sectionProblem } from "./settingsValidation";

test("a league with no choice collects dues itself", () => {
  const c = duesCollection({ dues: { amount: 100 } });
  assert.equal(c.mode, "self");
  assert.equal(c.partnerUrl, null);
  assert.equal(c.canPayPartner, false);
  assert.equal(duesCollection(null).mode, "self");
});

test("partner mode reads the link only when it is https", () => {
  assert.deepEqual(duesCollection({ dues: { collect: "partner", partnerUrl: "https://pay.example.com/join/123/x" } }), {
    mode: "partner", partnerUrl: "https://pay.example.com/join/123/x", partnerName: TREASURY_PARTNER_NAME, canPayPartner: true,
  });
  const noLink = duesCollection({ dues: { collect: "partner", partnerUrl: "http://pay.example.com" } });
  assert.equal(noLink.partnerUrl, null);
  assert.equal(noLink.canPayPartner, false);
  // A self-collecting league ignores a leftover link.
  assert.equal(duesCollection({ dues: { collect: "self", partnerUrl: "https://pay.example.com" } }).partnerUrl, null);
});

test("cleanPartnerUrl rejects scripts, plain http and overlong links", () => {
  assert.equal(cleanPartnerUrl("javascript:alert(1)"), null);
  assert.equal(cleanPartnerUrl("http://x.com"), null);
  assert.equal(cleanPartnerUrl(`https://x.com/${"a".repeat(400)}`), null);
  assert.equal(cleanPartnerUrl("  https://x.com/a  "), "https://x.com/a");
  assert.equal(cleanPartnerUrl(42), null);
});

test("validation accepts the two modes and an https link or a blank", () => {
  assert.equal(validateDuesCollection({ collect: "partner", partnerUrl: "https://x.com/a" }), null);
  assert.equal(validateDuesCollection({ collect: "self", partnerUrl: "" }), null);
  assert.match(String(validateDuesCollection({ collect: "venmo" })), /self or partner/);
  assert.match(String(validateDuesCollection({ partnerUrl: "ftp://x.com" })), /https/);
});

test("the dues settings section runs the collection check", () => {
  assert.equal(sectionProblem("dues", { amount: 100, collect: "partner", partnerUrl: "https://x.com/a" }), null);
  assert.match(String(sectionProblem("dues", { amount: 100, collect: "bank" })), /self or partner/);
});

test("a commissioner's mark paid in a partner league records the partner", () => {
  assert.equal(ledgerMethodFor({ dues: { collect: "partner" } }), "partner");
  assert.equal(ledgerMethodFor({ dues: {} }), "manual");
});

test("copy names who holds the money", () => {
  const self = duesCollection({ dues: {} });
  const partner = duesCollection({ dues: { collect: "partner", partnerUrl: "https://x.com/a" } });
  const partnerNoLink = duesCollection({ dues: { collect: "partner" } });
  assert.equal(duesTrustLine(self, "Dave"), "Dues go to Dave, not Fantasy Baseball Leagues.");
  assert.equal(duesTrustLine(self, null), "Dues go to the commissioner, not Fantasy Baseball Leagues.");
  assert.equal(duesTrustLine(partner, "Dave"), `Dues are held by ${TREASURY_PARTNER_NAME} until the season ends, not by Fantasy Baseball Leagues or the commissioner.`);
  assert.equal(duesHeldTag(self), null);
  assert.equal(duesHeldTag(partner), `Held by ${TREASURY_PARTNER_NAME}`);
  assert.equal(payButtonLabel(partner), `Pay on ${TREASURY_PARTNER_NAME}`);
  assert.match(howToPayLine(partner), /^Pay on /);
  assert.match(howToPayLine(partnerNoLink), /will share the link/);
  assert.match(howToPayLine(self), /commissioner directly/);
  assert.equal(paidLabel("partner"), `paid on ${TREASURY_PARTNER_NAME}`);
  assert.equal(paidLabel("stripe"), "paid by card");
  assert.equal(paidLabel("manual"), "paid");
  for (const s of [duesTrustLine(partner, "Dave"), howToPayLine(partner), howToPayLine(partnerNoLink), howToPayLine(self)]) assert.ok(!s.includes("—"), "no em dashes in copy");
});

test("the Dues box's row words, moved from DuesPanel.tsx", async () => {
  const { duesStatusLabel, duesOwed, duesOwingCount, duesPaidLine } = await import("./duesCollection");
  assert.deepEqual([duesStatusLabel("paid", "stripe"), duesStatusLabel("paid", null), duesStatusLabel("pending", null), duesStatusLabel("waived", null), duesStatusLabel("odd", null)], ["paid by card", "paid", "due", "waived", "odd"]);
  assert.deepEqual([duesOwed({ status: "pending", amount: "100", paidAmount: 40 }), duesOwed({ status: "paid", amount: 100, paidAmount: 100 })], [60, 0]);
  assert.equal(duesPaidLine({ paid: 4, total: 11, waived: 1 }), "4 of 10 paid");
  assert.equal(duesOwingCount({ paid: 0, total: 3 }), 3);
});

test("duesOrder: yours first, then paid, settled and due, each by name", () => {
  assert.deepEqual(duesOrder([{ status: "pending", name: "A", mine: false }, { status: "waived", name: "W", mine: false }, { status: "paid", name: "Z", mine: false }, { status: "paid", name: "M", mine: true }, { status: "paid", name: "B", mine: false }]).map((r) => r.name), ["M", "B", "Z", "W", "A"]);
});

test("the Dues card: who owes first, then waived and refunded, then paid; the tag says what is owed or was paid", async () => {
  const { duesDueFirst, duesTag } = await import("./duesCollection");
  const rows = [{ name: "Paid B", status: "paid" }, { name: "Waived", status: "waived" }, { name: "Due B", status: "pending" }, { name: "Paid A", status: "paid" }, { name: "Due A", status: "pending" }];
  assert.deepEqual(duesDueFirst(rows).map((r) => r.name), ["Due A", "Due B", "Waived", "Paid A", "Paid B"]);
  assert.deepEqual(duesTag({ status: "pending", amount: "50.00", paidAmount: 20 }), { word: "Due", dollars: 30 });
  assert.deepEqual(duesTag({ status: "paid", amount: "50.00", paidAmount: 50 }), { word: "Paid", dollars: 50 });
  assert.deepEqual(duesTag({ status: "refunded", amount: "50.00" }), { word: "Refunded", dollars: null });
});
