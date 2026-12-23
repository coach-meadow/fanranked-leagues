import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resetSchemaProbe } from "./schemaProbe";
import { setWatchlist, watchlistOf, teamKey } from "./fun/watchlists";
import { dropPlayer } from "./rosterEngine";
import { trophyCase } from "./fun/trophies";

let uniq = 0;

test("a drop reaches everyone watching the player, except the manager who dropped him (hardening plan 5.4)", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  uniq++;
  await client.exec(`INSERT INTO players (id, name, team, positions, is_prospect) VALUES ('w-1', 'Watched Guy', 'NYY', ARRAY['OF'], false) ON CONFLICT (id) DO NOTHING`);
  const [league] = await db.insert(hostedLeagues).values({ name: "Watch League", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `watch-${uniq}`, state: "in_season", kind: "dynasty", settings: {} } as any).returning();
  const [a] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "u1", claimToken: `w-ct-${uniq}-1`, draftPosition: 1 }).returning();
  await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: `w-ct-${uniq}-2`, draftPosition: 2 });
  await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Cats", userId: "u3", claimToken: `w-ct-${uniq}-3`, draftPosition: 3 });
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: a.id, playerId: "w-1", slot: "bench" });
  assert.deepEqual(await setWatchlist(db as any, league.id, "u1", ["w-1", "w-1", " "]), ["w-1"], "the list is cleaned");
  await setWatchlist(db as any, league.id, "u2", ["w-1", "other"]);
  await setWatchlist(db as any, league.id, "u3", ["other"]);
  const [after] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(watchlistOf(after.settings, "u2"), ["w-1", "other"]);
  await dropPlayer(db as any, league.id, a.id, "w-1", 2027, "u1");
  const rows = await db.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "watch_drop")));
  assert.deepEqual(rows.map((r: any) => r.userId), ["u2"], "only the other watcher hears about it");
  assert.match(String((rows[0].payload as any).text), /Watched Guy was dropped by Aces\./);
});

test("the trophy case reads awards and past titles and never shows a projected champion mid-season", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  uniq++;
  const [league] = await db.insert(hostedLeagues).values({ name: "Trophy League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `trophy-${uniq}`, state: "in_season", kind: "dynasty", settings: {} } as any).returning();
  const [a] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "u1", claimToken: `t-ct-${uniq}-1`, draftPosition: 1 }).returning();
  await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: `t-ct-${uniq}-2`, draftPosition: 2 });
  const tc = await trophyCase(db as any, league, a.id);
  assert.equal(tc.name, "Aces");
  assert.equal(tc.titles, 0);
  assert.ok(!tc.current.some((t) => t.key === "champion"), "no champion while the season runs and the playoffs are undecided");
  assert.equal(tc.past.length, 0);
});

test("watchlists are per team: an old per-person list becomes the first team's, and a drop names the watching team", async () => {
  const { db, client } = await createTestDb();
  resetSchemaProbe();
  uniq++;
  await client.exec(`INSERT INTO players (id, name, team, positions, is_prospect) VALUES ('w-2', 'Second Guy', 'BOS', ARRAY['SS'], false) ON CONFLICT (id) DO NOTHING`);
  // u1 runs Aces (pick 2, first by draft position) and Zeds (pick 3); the old per-person list is u1's.
  const [league] = await db.insert(hostedLeagues).values({ name: "Multi Watch", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `mwatch-${uniq}`, state: "in_season", kind: "dynasty", settings: { membership: { multiTeam: true }, watchlists: { u1: ["old-1"] } } } as any).returning();
  const [bats] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: `mw-ct-${uniq}-1`, draftPosition: 1 }).returning();
  const [aces] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "u1", claimToken: `mw-ct-${uniq}-2`, draftPosition: 2 }).returning();
  const [zeds] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Zeds", userId: "u1", claimToken: `mw-ct-${uniq}-3`, draftPosition: 3 }).returning();
  const first = { franchiseId: aces.id, isFirstTeam: true }, second = { franchiseId: zeds.id, isFirstTeam: false };
  // Migrate on read: the first team sees the old list, the second starts empty.
  assert.deepEqual(watchlistOf(league.settings, "u1", first), ["old-1"]);
  assert.deepEqual(watchlistOf(league.settings, "u1", second), []);
  // The second team saves its own list; the first team still reads the old one.
  await setWatchlist(db as any, league.id, "u1", ["w-2"], second);
  let [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(watchlistOf(row.settings, "u1", second), ["w-2"]);
  assert.deepEqual(watchlistOf(row.settings, "u1", first), ["old-1"]);
  // The first team saves: its list moves to the team key and the old per-person key is gone.
  await setWatchlist(db as any, league.id, "u1", ["old-1", "x"], first);
  [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual((row.settings as any).watchlists[teamKey(aces.id)], ["old-1", "x"]);
  assert.equal((row.settings as any).watchlists.u1, undefined);
  assert.deepEqual(watchlistOf(row.settings, "u1", first), ["old-1", "x"]);
  // A commissioner with no team keeps a per-person list.
  await setWatchlist(db as any, league.id, "c", ["x"], null);
  [row] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(watchlistOf(row.settings, "c", null), ["x"]);
  // Bats drops Second Guy: u1 hears once, about the Zeds watchlist.
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: bats.id, playerId: "w-2", slot: "bench" });
  await dropPlayer(db as any, league.id, bats.id, "w-2", 2027, "u2");
  const rows = await db.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "watch_drop")));
  assert.deepEqual(rows.map((r: any) => r.userId), ["u1"]);
  assert.match(String((rows[0].payload as any).text), /Second Guy was dropped by Bats\. He is on the Zeds watchlist\./);
  assert.equal((rows[0].payload as any).forTeam, "Zeds");
});
