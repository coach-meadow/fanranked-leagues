import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTransaction, parseTransactions, ilWords } from "./newsFeed";

test("transactions classify and parse newest first", () => {
  assert.equal(classifyTransaction("SC", "Status Change", "Kansas City Royals placed SS Bobby Witt Jr. on the 10-day injured list retroactive to May 2, 2027. Right oblique strain."), "il");
  assert.equal(classifyTransaction("SC", "Status Change", "Kansas City Royals activated SS Bobby Witt Jr. from the 10-day injured list."), "activated");
  assert.equal(classifyTransaction("TR", "Trade", "Los Angeles Dodgers traded RHP Someone to Miami Marlins for cash."), "trade");
  assert.equal(classifyTransaction("OPT", "Optioned", "Seattle Mariners optioned RHP Someone to Tacoma Rainiers."), "optioned");
  assert.equal(classifyTransaction("REC", "Recalled", "Seattle Mariners recalled RHP Someone from Tacoma Rainiers."), "recalled");
  assert.equal(classifyTransaction("CLW", "Claimed Off Waivers", "New York Yankees claimed RHP Someone off waivers from Boston Red Sox."), "claimed");
  assert.equal(classifyTransaction("DFA", "Designated for Assignment", "Boston Red Sox designated RHP Someone for assignment."), "released");
  assert.equal(classifyTransaction("SFA", "Signed as Free Agent", "Texas Rangers signed free agent RHP Someone to a minor league contract."), "signed");
  assert.equal(classifyTransaction("SC", "Status Change", "Someone underwent surgery on his right knee."), "injury");
  assert.equal(classifyTransaction("XX", "Other", "Something else happened"), "other");
  const items = parseTransactions({ transactions: [
    { id: 1, date: "2027-05-01", typeCode: "SC", typeDesc: "Status Change", description: "Team placed SS Bobby Witt Jr. on the 10-day injured list.", person: { id: 677951, fullName: "Bobby Witt Jr." }, toTeam: { abbreviation: "KC" } },
    { id: 2, date: "2027-05-03", typeCode: "TR", typeDesc: "Trade", description: "Dodgers traded RHP Someone to Marlins.", person: { id: 1, fullName: "Someone" }, fromTeam: { name: "Dodgers" } },
    { id: 3, date: "2027-05-02", typeCode: "SC", description: "" },
  ] });
  assert.deepEqual(items.map((i) => i.id), ["2", "1"]);
  assert.equal(items[1].kind, "il"); assert.equal(items[1].mlbamId, 677951); assert.equal(items[1].team, "KC"); assert.equal(items[1].text.endsWith("."), false);
  assert.equal(ilWords("D10", null), "10-day injured list");
  assert.equal(ilWords("D60", "60-Day IL"), "60-day injured list");
  assert.equal(ilWords(null, "Injured"), "Injured");
});
