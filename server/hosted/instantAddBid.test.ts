/**
 * A first come add has no bid. In a salary-cap league whose pickups sign by the bid, the
 * add a manager makes at once used to sign at whatever `bid` the request carried: the Waivers panel's claim sheet sent
 * its bid box in a league that adds free agents at once, so a "$25 claim" was an add at once on a $25 contract instead
 * of the league's pickup salary. Only a bid a run decided prices a pickup; a commissioner's add for a team may name one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { dynastyRosterMove } from "./fun/rosterMove";
import { runWithClock } from "../lib/clock";

const NOW = Date.UTC(2027, 3, 1, 18, 0, 0);
const SETTINGS = {
  keepers: { count: 5, costType: "salary", salaryCap: { enabled: true, amount: 260, dropPct: 25 }, salarySource: { pickup: "faab", faabRatio: 1 } },
  faab: { budget: 100 },
  waivers: { mode: "faab", freeAgents: "instant", postDropDays: 0 },
};

test("an add at once signs at the league's pickup salary, whatever bid the request carries; the commissioner may still name one", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb({ contractHistory: true });
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Adds", leagueType: "dynasty", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "iab-1", state: "in_season", settings: { calendar: { rollover: "2027-11-01" }, ...SETTINGS } }).returning();
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "ua", claimToken: "iab-a", draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "ub", claimToken: "iab-b", draftPosition: 2 }]).returning();
  await d.execute(sql`INSERT INTO players (id, name) VALUES ('iab1', 'Free One'), ('iab2', 'Free Two'), ('iab3', 'Free Three') ON CONFLICT DO NOTHING`);
  const salaryOf = async (playerId: string) => Number((await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, playerId))))[0]?.salary);
  const move = (playerId: string, bid: number | undefined, byCommissioner = false) => runWithClock(NOW, () => dynastyRosterMove(d, league, { id: A.id, name: A.name }, byCommissioner ? "c" : "ua", { add: playerId, drop: null, bid }, { byCommissioner }));

  const plain = await move("iab1", undefined);
  assert.ok("added" in plain && plain.added === "iab1", JSON.stringify(plain));
  const flat = await salaryOf("iab1");

  await move("iab2", 25);
  assert.equal(await salaryOf("iab2"), flat, "a bid sent with an add at once does not price him: no run decided it");

  await move("iab3", 60, true);
  assert.equal(await salaryOf("iab3"), 60, "a commissioner's add for a team may still price him by a bid");
  assert.equal((await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id))).length, 3);
});
