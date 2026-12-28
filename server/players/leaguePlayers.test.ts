import { mock, test } from "node:test";
import assert from "node:assert/strict";

mock.module("../db.ts", { namedExports: { db: {} } });
const { loadSteps, orgNow, owesStep, playersToday } = await import("./leaguePlayers");
const { isLoading, NEVER_LOADED, resumableSteps } = await import("./loadProgress");

const listed = (mlbamId: number, org: string | null, level: string) => ({ mlbamId, name: `P${mlbamId}`, birthDate: null, position: "OF", level, org, affiliate: "" }) as any;

test("a club's 40-man roster says where a player is; one no club lists is a free agent", () => {
  const on40 = new Map([[1, { player: listed(1, "NYY", "MLB"), injury: "Injured 60-Day" }]]);
  assert.deepEqual(playersToday(new Map([[1, listed(1, "BOS", "AAA")], [2, listed(2, "SEA", "AA")], [3, listed(3, "PHI", "MLB")]]), on40, new Map([[3, null]])), [
    { mlbamId: 1, team: "NYY", org: "NYY", level: "AAA", injury: "Injured 60-Day" },
    { mlbamId: 2, team: "SEA", org: "SEA", level: "AA", injury: null },
    { mlbamId: 3, team: "FA", org: null, level: "MLB", injury: null },
  ]);
});

test("roster history: the entry he is active on gives his organization, an affiliate's by its parent club; none means a free agent", () => {
  const clubs = new Map([[142, "MIN"]]);
  assert.equal(orgNow([{ isActive: false, team: { id: 142 } }], clubs), null);
  assert.equal(orgNow([{ isActive: true, team: { id: 1960, parentOrgId: 142 } }, { isActive: false, team: { id: 142 } }], clubs), "MIN");
  assert.equal(orgNow(undefined, clubs), null);
});

const keys = (today: string, settled: string[] = []) => loadSteps(today, settled).map((s) => s.key);

test("a season that is over is read once; the first-year class and the amateurs again on Mondays", () => {
  const all = ["rosters", "stats-2026", "positions-2026", "stats-2027", "positions-2027", "eligibility", "classes", "amateurs"];
  assert.deepEqual(keys("2027-05-11"), all);
  const settled = ["stats-2026", "positions-2026", "classes", "amateurs"];
  assert.deepEqual(keys("2027-05-11", settled), ["rosters", "stats-2027", "positions-2027", "eligibility"]);
  assert.deepEqual(keys("2027-05-10", settled).slice(-2), ["classes", "amateurs"]);
  // A site that was up before amateurs were loaded gets them with its next load, whatever the day.
  assert.equal(keys("2027-05-11", settled.slice(0, 3)).at(-1), "amateurs");
  assert.deepEqual(loadSteps("2027-05-11", []).filter((s) => s.settles).map((s) => s.key), settled);
});

test("a site whose update added a step reads it at its next start; one with nothing new waits for the day's load", () => {
  const settled = ["stats-2026", "positions-2026", "classes"];
  assert.equal(owesStep("2027-05-11", settled), true);
  assert.equal(owesStep("2027-05-11", [...settled, "amateurs"]), false);
  assert.equal(owesStep("2027-05-10", [...settled, "amateurs"]), false, "a Monday reads the weekly steps in the day's load");
});

test("a stopped load goes on from its step; a finished or old one starts over", () => {
  const at = Date.parse("2027-05-11T10:00:00Z");
  const p = { ...NEVER_LOADED, status: "running" as const, startedAt: "2027-05-11T09:30:00Z", heardAt: "2027-05-11T09:59:30Z", finished: ["rosters"] };
  assert.equal(isLoading(p, at), true);
  assert.equal(isLoading(p, at + 60_000), false);
  assert.deepEqual(resumableSteps({ ...p, status: "failed" }, at), ["rosters"]);
  assert.deepEqual(resumableSteps({ ...p, status: "done" }, at), []);
  assert.deepEqual(resumableSteps(p, at + 24 * 3_600_000), []);
});
