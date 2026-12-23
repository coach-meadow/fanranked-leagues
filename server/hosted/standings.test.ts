import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { generateSchedule, setCustomSchedule, h2hStandings } from "./seasonEngine";
import { and, eq } from "drizzle-orm";

let uniq = 1500;
async function seed(db: any, settings: any, teams = 4) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Div League", commissionerUserId: "c", teamCount: teams, seasonYear: 2027, inviteCode: `div-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `D${i + 1}`, userId: `u${i + 1}`, claimToken: `div-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}
const iso = (base: string, plus: number) => { const d = new Date(`${base}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + plus); return d.toISOString().slice(0, 10); };
const windows = (n: number) => Array.from({ length: n }, (_, i) => ({ week: i + 1, startsOn: iso("2027-04-05", i * 7), endsOn: iso("2027-04-05", i * 7 + 6) }));

test("division weeks pair rivals; custom schedule replaces a week; most-categories mode counts one game per week", async () => {
  const { db } = await createTestDb();
  const base = { scoring: { format: "h2h_categories", categories: ["HR", "SB", "W"], h2hMode: "most_categories" } };
  const { league, franchises } = await seed(db, base);
  const [a, b, c, d] = franchises.map((f) => f.id);
  const settings = { ...base, divisions: { names: ["East", "West"], assignments: { [a]: 0, [b]: 0, [c]: 1, [d]: 1 } }, tiebreakers: ["points_for"] };
  await db.update(hostedLeagues).set({ settings }).where(eq(hostedLeagues.id, league.id));
  const r = await generateSchedule(db, league.id, windows(4), { divisionWeeks: 1 });
  assert.equal(r.inserted, 8);
  const week4 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, 4)));
  assert.equal(week4.length, 2);
  const asg: Record<string, number> = settings.divisions.assignments;
  for (const m of week4) assert.equal(asg[m.franchiseA], asg[m.franchiseB as string]);

  // Commissioner rewrites week 2 by hand.
  await setCustomSchedule(db, league.id, [{ week: 2, a, b: c }, { week: 2, a: b, b: d }]);
  const week2 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, 2)));
  assert.equal(week2.length, 2);
  assert.ok(week2.some((m: any) => m.franchiseA === a && m.franchiseB === c));
  assert.equal(week2[0].startsOn, "2027-04-12");

  // Finalize week 1 with category results: a beats its opponent 2-1, the other game ties 1-1-1.
  const week1 = await db.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.week, 1)));
  for (const m of week1) {
    const aWins = m.franchiseA === a || m.franchiseB === a ? { wins: m.franchiseA === a ? 2 : 1, losses: m.franchiseA === a ? 1 : 2, ties: 0 } : { wins: 1, losses: 1, ties: 1 };
    await db.update(hostedMatchups).set({ status: "final", result: { kind: "h2h_categories", ...aWins, perCategory: [] } }).where(eq(hostedMatchups.id, m.id));
  }
  const table = await h2hStandings(db, league.id);
  const rowA = table.find((x: any) => x.franchiseId === a)!;
  assert.equal(rowA.w, 1);
  assert.equal(rowA.l, 0);
  assert.equal(rowA.catWins, 2);
  assert.equal(table[0].franchiseId, a);
  const tied = table.filter((x: any) => x.t === 1);
  assert.equal(tied.length, 2);
  assert.equal(rowA.division, 0);
});
