/**
 * The settings writer refuses a 2027-only stat in a league that plays an earlier season, and
 * takes it once the league plays 2027.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { updateLeagueSettings } from "./leagueSettings";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 8100;
async function league(db: any, seasonYear: number, scoring: any) {
  const [l] = await db.insert(hostedLeagues).values({
    name: "Season Gate", commissionerUserId: "commish", teamCount: 4, seasonYear, inviteCode: `sg-${uniq++}`, state: "setup", settings: { scoring },
  }).returning();
  return l;
}

test("a 2026 league cannot add a 2027 stat; a 2027 league can; a saved one is not refused again", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const old = await league(db, 2026, { format: "roto_5x5", categories: ["R", "HR"] });
  await assert.rejects(
    () => updateLeagueSettings(db, old.id, { scoring: { categories: ["R", "HR", "MHG"] } }, "commish"),
    /Multi-Hit Games counts from the 2027 season; this league plays 2026/,
  );
  await assert.rejects(
    () => updateLeagueSettings(db, old.id, { scoring: { customCats: [{ key: "HOLDIT", label: "Hold It", formula: "IR - IRS" }] } as any }, "commish"),
    /your stat HOLDIT/,
  );
  // Math-only stats work in every season.
  await updateLeagueSettings(db, old.id, { scoring: { categories: ["R", "HR", "FIP"] } }, "commish");

  const next = await league(db, 2027, { format: "points", weights: { HR: 4 } });
  const r = await updateLeagueSettings(db, next.id, { scoring: { weights: { HR: 4, GSH: 3, NH: 10 } } }, "commish");
  assert.deepEqual(r.settings.scoring.weights, { HR: 4, GSH: 3, NH: 10 });

  // An imported 2026 league already holding No-Hitters can still save its scoring.
  const imported = await league(db, 2026, { format: "roto_5x5", categories: ["R", "NH"] });
  await updateLeagueSettings(db, imported.id, { scoring: { categories: ["R", "NH", "HR"] } }, "commish");
});

test("a category or point value for a stat nothing scores is refused; a saved one and a league's own stat are not", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const l = await league(db, 2027, { format: "roto_5x5", categories: ["R", "HR"] });
  await assert.rejects(() => updateLeagueSettings(db, l.id, { scoring: { categories: ["R", "HR", "K"] } }, "commish"), /K is not a stat this league can score/);
  await updateLeagueSettings(db, l.id, { scoring: { categories: ["R", "HR", "XAB"], customCats: [{ key: "XAB", label: "XBH per AB", formula: "XBH / AB" }] } as any }, "commish");
  const legacy = await league(db, 2027, { format: "points", weights: { HR: 4, K: 1 } });
  await updateLeagueSettings(db, legacy.id, { scoring: { weights: { HR: 5, K: 1 } } }, "commish");
});
