import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { sql } from "drizzle-orm";
import { playerCard } from "./playerCard";
import { resetSchemaProbe } from "../schemaProbe";

test("the player card answers for a rostered player and a free agent (hardening plan 4.1)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Card League", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "card-1", state: "in_season", settings: { scoring: { format: "h2h_categories", categories: ["HR", "AVG"] }, roster: { slots: { C: 1, BN: 2, IR: 1 } } } }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Cards", userId: "u1", claimToken: "card-ct-1", draftPosition: 1 }).returning();
  await db.execute(sql`insert into players (id, name, team, positions) values ('card-p1', 'Card One', 'NYY', '{C}'), ('card-p2', 'Card Two', 'BOS', '{OF}')`);
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: "card-p1", slot: "bench", acquiredVia: "draft" });
  const mine = await playerCard(db, league, "card-p1", f.id);
  assert.ok(mine, "card for a rostered player");
  assert.equal(mine!.owner?.franchiseId, f.id);
  assert.deepEqual(mine!.cats, ["HR", "AVG"]);
  const free = await playerCard(db, league, "card-p2", f.id);
  assert.ok(free);
  assert.equal(free!.owner, null);
  assert.equal(await playerCard(db, league, "nobody", f.id), null);
});

test("the card's Season, Last 7 and Last 14 cells compute custom categories from the value line", async () => {
  const { cardLineFrom } = await import("./playerCard");
  const { scoringContext } = await import("../../../shared/hosted/scoringFormats");
  const settings = { scoring: { format: "h2h_categories", categories: ["HR", "RUNS_PROD"], customCats: [
    { key: "RUNS_PROD", label: "Runs Produced", formula: "R + RBI - HR" },
    { key: "KMBB", label: "K Minus BB", formula: "K_P - BB_P", pitcher: true },
  ] } };
  const sctx = scoringContext(settings);
  const bat = cardLineFrom({ stats: { games: 7, ab: 25, hits: 8, hr: 2, runs: 5, rbi: 6 } }, null, ["HR", "RUNS_PROD"], {}, sctx)!;
  assert.equal(bat.cats.HR, 2);
  assert.equal(bat.cats.RUNS_PROD, 9, "R 5 + RBI 6 - HR 2");
  assert.equal(bat.cats.G, 7);
  const arm = cardLineFrom(null, { stats: { games: 2, ip: 12, so: 14, bb: 3 } }, ["KMBB"], {}, sctx)!;
  assert.equal(arm.cats.KMBB, 11);
  // A points league weighting a custom category counts it too.
  assert.equal(cardLineFrom({ stats: { hr: 1, runs: 2, rbi: 3 } }, null, [], { RUNS_PROD: 2 }, sctx)!.points, 8);
  // Without the league's formulas the cell stays empty, as before.
  assert.equal(cardLineFrom({ stats: { hr: 1 } }, null, ["RUNS_PROD"], {}, null)!.cats.RUNS_PROD, null);
});

test("club: the card says where a college or overseas player plays; a club's player and a free agent with no level carry null", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Club League", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "card-club-1", state: "in_season", settings: { scoring: { format: "h2h_categories", categories: ["HR", "AVG"] }, roster: { slots: { C: 1, BN: 2, IR: 1 } } } }).returning();
  await db.execute(sql`insert into players (id, name, team, positions, level, affiliation) values
    ('club-mlb', 'Big Leaguer', 'NYY', '{C}', 'MLB', null),
    ('club-ncaa', 'College Bat', 'FA', '{SS}', 'NCAA', 'Vanderbilt'),
    ('club-npb', 'Overseas Arm', 'FA', '{SP}', 'NPB', 'Hanshin Tigers'),
    ('club-hs', 'Prep Arm', 'FA', '{SP}', 'HS', null),
    ('club-vet', 'Unsigned Veteran', 'FA', '{OF}', null, null)`);
  const clubOf = async (id: string) => (await playerCard(db, league, id, null))!.player.club;
  assert.equal(await clubOf("club-mlb"), null);
  assert.equal(await clubOf("club-ncaa"), "Vanderbilt");
  assert.equal(await clubOf("club-npb"), "Hanshin Tigers");
  assert.equal(await clubOf("club-hs"), "High School");
  assert.equal(await clubOf("club-vet"), null);
  assert.equal((await playerCard(db, league, "club-ncaa", null))!.player.team, "FA", "the team field is unchanged");
});
