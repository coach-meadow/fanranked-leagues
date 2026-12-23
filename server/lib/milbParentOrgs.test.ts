import { test } from "node:test";
import assert from "node:assert/strict";
import { buildParentOrgIdMap, buildParentOrgMap } from "./milbParentOrgs";

test("affiliates map to their parent org by name and abbreviation; MLB clubs map to themselves", () => {
  const map = buildParentOrgMap([
    { id: 140, name: "Texas Rangers", abbreviation: "TEX", sport: { id: 1 } },
    { id: 120, name: "Washington Nationals", abbreviation: "WSH", sport: { id: 1 } },
    { id: 448, name: "Hickory Crawdads", abbreviation: "HIC", parentOrgId: 140, sport: { id: 13 } },
    { id: 540, name: "Frisco RoughRiders", abbreviation: "FRI", parentOrgName: "Texas Rangers", sport: { id: 12 } },
    { id: 534, name: "Rochester Red Wings", abbreviation: "ROC", parentOrgId: 120, sport: { id: 11 } },
    { id: 9999, name: "Indy Club", abbreviation: "IND", sport: { id: 23 } },
  ]);
  assert.equal(map.get("Hickory Crawdads"), "TEX");
  assert.equal(map.get("HIC"), "TEX");
  assert.equal(map.get("Frisco RoughRiders"), "TEX");
  assert.equal(map.get("Rochester Red Wings"), "WAS");
  assert.equal(map.get("Texas Rangers"), "TEX");
  assert.equal(map.get("Indy Club"), undefined);
});

test("the same lookup by team id: a renamed affiliate still finds its parent", () => {
  const ids = buildParentOrgIdMap([
    { id: 147, name: "New York Yankees", abbreviation: "NYY", sport: { id: 1 } },
    { id: 531, name: "Scranton/Wilkes-Barre RailRiders", abbreviation: "SWB", parentOrgId: 147, sport: { id: 11 } },
    { id: 9999, name: "Indy Club", abbreviation: "IND", sport: { id: 23 } },
  ]);
  assert.equal(ids.get(531), "NYY");
  assert.equal(ids.get(147), "NYY");
  assert.equal(ids.get(9999), undefined);
});
