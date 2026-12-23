/**
 * A season played on Fantasy Baseball Leagues. The archive
 * keeps a line per team and no more, so the finished standings read the seeds the playoffs started with and the moves
 * the league made. A season with neither on record still shows no count rather than a row of zeros.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { closeSeason } from "./fun/commish";
import { archivedSeasonDetail, rolloverSeason } from "./rollover";
import { resetSchemaProbe } from "./schemaProbe";
import { buildSeasonSummary } from "../../shared/hosted/historyParts";

const reload = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
const KINDS = ["standings", "matchups", "transactions"] as const;

async function playedSeason(d: any, code: string) {
  const [league] = await d.insert(hostedLeagues).values({ name: "Played Here", commissionerUserId: "commish", teamCount: 3, seasonYear: 2026, inviteCode: code, state: "in_season", settings: {} }).returning();
  const teams: any[] = [];
  for (const i of [1, 2, 3]) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i}`, userId: `u${i}`, claimToken: `${code}-${i}`, draftPosition: i }).returning();
    teams.push(f);
  }
  const standings = teams.map((f, i) => ({ rank: i + 1, franchiseId: f.id, name: f.name, userId: f.userId, total: 10 - i }));
  await closeSeason(d, await reload(d, league.id), "commish", standings, { nowMs: Date.UTC(2026, 8, 28) });
  return { league, teams };
}

const lines = async (d: any, leagueId: string) => {
  const out: any = await archivedSeasonDetail(d, leagueId, 2026, { kinds: [...KINDS] });
  const summary = buildSeasonSummary({ season: 2026, archive: out.archive ?? null, standings: out.standings, matchups: out.matchups, transactions: out.transactions, movesByTeam: out.movesByTeam, fromArchive: out.fromArchive }, { playoffTeams: 2, leagueH2H: true, kinds: [], source: null });
  return new Map(summary.lines.map((l) => [l.teamKey, l]));
};

test("a played season's standings show the seeds the playoffs started with and each team's moves", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, teams } = await playedSeason(d, "played-here");
  const [a, b, c] = teams;
  await d.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "playoffs_started", payload: { teams: 2, seeds: { [a.id]: 2, [b.id]: 1 }, round1: 1 }, createdAt: new Date(Date.UTC(2026, 8, 1)) });
  const move = (kind: string, franchiseId: string, at: number, payload: any = {}) => ({ leagueId: league.id, kind, status: "executed", franchiseId, payload, executedAt: new Date(at) });
  await d.insert(hostedTransactions).values([
    move("add", a.id, Date.UTC(2026, 4, 1)),
    move("waiver", a.id, Date.UTC(2026, 5, 1)),
    move("trade", a.id, Date.UTC(2026, 6, 1), { assets: [{ from: a.id, to: c.id }, { from: c.id, to: a.id }] }),
    move("commissioner", a.id, Date.UTC(2026, 6, 2)),
    move("add", b.id, Date.UTC(2026, 11, 8)),
  ]);
  await rolloverSeason(d, league.id, "commish", { force: true }, Date.UTC(2026, 9, 12));

  const byTeam = await lines(d, league.id);
  assert.deepEqual([byTeam.get(a.id)?.seed, byTeam.get(b.id)?.seed, byTeam.get(c.id)?.seed], [2, 1, null], "the real seeds, and none for the team that missed");
  assert.equal(byTeam.get(a.id)?.moves, 3, "an add, a claim and a trade; a commissioner edit is not a move");
  assert.equal(byTeam.get(c.id)?.moves, 1, "a trade counts for both teams");
  assert.equal(byTeam.get(b.id)?.moves, 0, "a December move after the rollover belongs to the next season");
});

test("a season with no moves or seeds on record shows no count, never a row of zeros", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league, teams } = await playedSeason(d, "nothing-here");
  const byTeam = await lines(d, league.id);
  assert.deepEqual([byTeam.get(teams[0].id)?.moves, byTeam.get(teams[0].id)?.seed], [null, null]);
});
