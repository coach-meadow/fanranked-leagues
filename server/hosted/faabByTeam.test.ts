/**
 * faabByTeam answers every team in one ledger read: on random ledgers it must say what faabRemaining, the
 * sum a bid is checked against, says for each team one at a time, and its queries must not grow with the teams.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { countQueries, createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { faabByTeam, faabInsert, faabRemaining } from "./faab";

const SEASON = 2027;
let uniq = 0;
let state = 7;
const rand = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

async function seed(d: any, teams: number, settings: Record<string, unknown>) {
  const [league] = await d.insert(hostedLeagues).values({ name: "FAAB", commissionerUserId: "c", teamCount: teams, seasonYear: SEASON, inviteCode: `fbt-${uniq++}`, state: "in_season", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < teams; i++) ids.push(await addTeam(d, league.id, i + 1));
  return { league, ids };
}
async function addTeam(d: any, leagueId: string, n: number): Promise<string> {
  const [f] = await d.insert(hostedFranchises).values({ leagueId, name: `T${n}`, userId: `u${n}`, claimToken: `fbt-c${uniq++}`, draftPosition: n }).returning();
  return f.id;
}
/** Bids, refunds and commissioner changes in cents, and trades that move dollars between two teams, in any season or none. */
const randomRows = (leagueId: string, ids: string[], n: number) => Array.from({ length: n }, () => {
  const season = pick([null, SEASON - 1, SEASON, SEASON, SEASON + 1, SEASON + 2]), amount = Math.round(rand() * 5000) / 100;
  const row = (franchiseId: string, a: number, entryType: string) => ({ leagueId, franchiseId, amount: a, entryType, ref: {}, season });
  const kind = pick(["bid", "refund", "adjustment", "trade"]);
  return kind === "trade" ? [row(pick(ids), -amount, kind), row(pick(ids), amount, kind)] : [row(pick(ids), kind === "refund" ? amount : -amount, kind)];
}).flat();
const oneAtATime = async (d: any, leagueId: string, ids: string[]) => {
  const teams = [];
  for (const franchiseId of ids) teams.push({ franchiseId, thisSeason: await faabRemaining(d, leagueId, franchiseId, SEASON), nextSeason: await faabRemaining(d, leagueId, franchiseId, SEASON + 1) });
  return { season: SEASON, nextSeason: SEASON + 1, teams };
};

for (const withSeason of [true, false]) {
  test(`every team at once matches each team alone on random ledgers (${withSeason ? "season column" : "before 0077"})`, async () => {
    resetSchemaProbe();
    const { db, client } = await createTestDb();
    const d: any = db;
    if (!withSeason) await client.exec("ALTER TABLE hosted_faab_ledger DROP COLUMN season");
    const other = await seed(d, 2, {});
    await faabInsert(d, randomRows(other.league.id, other.ids, 20));
    for (const n of [0, 1, 8, 60]) {
      const { league, ids } = await seed(d, 6, pick([{}, { faab: { budget: 250 } }, { faab: { budget: 0 } }]));
      // The last team has no rows; one more team joins after the ledger has some.
      await faabInsert(d, randomRows(league.id, ids.slice(0, 5), n));
      ids.push(await addTeam(d, league.id, 7));
      assert.deepEqual(await faabByTeam(d, league.id), await oneAtATime(d, league.id, ids), `${n} moves`);
    }
    resetSchemaProbe();
  });
}

test("the reads do not grow with the teams", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const small = await seed(d, 2, {}), big = await seed(d, 20, {});
  await faabInsert(d, [...randomRows(small.league.id, small.ids, 10), ...randomRows(big.league.id, big.ids, 100)]);
  const n = countQueries(client);
  await faabByTeam(d, small.league.id);
  const few = n.q; n.q = 0;
  await faabByTeam(d, big.league.id);
  assert.deepEqual([few, n.q], [3, 3]);
});
