/**
 * One draft for veterans and minor leaguers after a big keep: 24
 * keepers and up to five prospects on top, each keeper taking one of the team's last picks, so a team that keeps 24
 * makes nine picks and one that keeps all 29 makes four. The full draft runs through the real keeper save, draft setup,
 * start and pick paths on an in-memory Postgres.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { applyPick, ownerForPick } from "./draftEngine";
import { createDraftForLeague } from "./draftSetup";
import { launchDraft } from "./draftLaunch";
import { generatePicks } from "./picks";
import { declareKeepers } from "./rollover";
import { runWithClock } from "../lib/clock";

const NOW = Date.UTC(2027, 2, 10, 16, 0, 0);
const TEAMS = 12, ROUNDS = 33, KEEP = 24;
const SETTINGS = {
  keepers: { count: KEEP + 5, prospectSpots: 5, costType: "none" }, calendar: { keeperDeadline: "2027-03-09" },
  roster: { slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 5, UTIL: 2, SP: 6, RP: 4, BN: 6, MiLB: 5 } },
};

test("a 12-team league keeps 24 to 29, then drafts nine rounds of veterans and minor leaguers together", async () => {
  await runWithClock(NOW, async () => {
    resetSchemaProbe();
    const { db, client } = await createTestDb();
    const d: any = db;
    const [league] = await d.insert(hostedLeagues).values({ name: "Combined", leagueType: "dynasty", kind: "dynasty", commissionerUserId: "c", teamCount: TEAMS, seasonYear: 2027, inviteCode: "combined-1", state: "predraft", settings: SETTINGS }).returning();
    const teams: any[] = [];
    for (let i = 0; i < TEAMS; i++) teams.push((await d.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `cb-${i}`, draftPosition: i + 1 }).returning())[0]);
    const ids: string[] = teams.map((t) => t.id);
    // Each team holds 30 veterans and seven prospects; 60 veterans and 90 minor leaguers are on nobody's roster.
    const vets = (t: number) => Array.from({ length: 30 }, (_, i) => `v${t}-${i}`), kids = (t: number) => Array.from({ length: 7 }, (_, i) => `m${t}-${i}`);
    const freeVets = Array.from({ length: 60 }, (_, i) => `fv${i}`), freeKids = Array.from({ length: 90 }, (_, i) => `fm${i}`);
    const all = [...ids.flatMap((_, t) => [...vets(t), ...kids(t)]), ...freeVets, ...freeKids];
    const minor = (id: string) => /^f?m/.test(id);
    await client.exec(`INSERT INTO players (id, name, team, positions, is_prospect) VALUES ${all.map((id) => `('${id}','Player ${id}','SEA','{OF}',${minor(id)})`).join(", ")}`);
    await d.insert(hostedRosters).values(ids.flatMap((franchiseId, t) => [...vets(t), ...kids(t)].map((playerId) => ({ leagueId: league.id, franchiseId, playerId, slot: minor(playerId) ? "minors" : "bench", acquiredVia: "draft" }))));
    await generatePicks(d, league.id, [2027], ROUNDS, "c");
    // Team 2's first pick went to Team 1 last season.
    await d.update(hostedDraftPicks).set({ currentFranchiseId: ids[0] }).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[1])));

    // A 25th veteran is refused, and so is a 30th keeper.
    const declare = (t: number, veterans: number, prospects: number) => declareKeepers(d, league, ids[t], [...vets(t).slice(0, veterans), ...kids(t).slice(0, prospects)], NOW, { commissioner: true });
    await assert.rejects(declare(0, 25, 0), (e: Error) => { assert.match(e.message, /24/); return true; });
    await assert.rejects(declare(0, 24, 6));
    /** Prospects each team keeps on top of its 24 veterans. */
    const prospects = ids.map((_, t) => (t === 0 ? 0 : t === 1 ? 5 : t % 6));
    for (let t = 0; t < TEAMS; t++) await declare(t, KEEP, prospects[t]);

    const { draft } = await createDraftForLeague(d, { league, franchises: teams, actorUserId: "c" } as any, { type: "startup", mode: "slow", rounds: ROUNDS, draftOrder: ids, pickClockSeconds: 3600 });
    await launchDraft(d, draft.id, "c", NOW);
    const row = async () => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id)))[0];
    // Everyone let go is back in the pool with the free agents. Teams alternate veterans and minor leaguers.
    const poolVets = [...freeVets, ...ids.flatMap((_, t) => vets(t).slice(KEEP))], poolKids = [...freeKids, ...ids.flatMap((_, t) => kids(t).slice(prospects[t]))];
    let n = 0;
    for (let r = await row(); r.status === "active"; r = await row()) {
      const owner = await ownerForPick(d, r, r.currentPickNo);
      const playerId = (n++ % 2 ? poolKids : poolVets).shift()!;
      await applyPick(d, { draftId: draft.id, pickNo: r.currentPickNo, playerId, franchiseId: owner.franchiseId, madeBy: "user" }, NOW);
      assert.ok(n <= TEAMS * ROUNDS, "the draft ends");
    }
    assert.equal((await row()).status, "complete");

    const sels: any[] = await d.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id));
    const made = ids.map((id) => sels.filter((s) => s.franchiseId === id && s.madeBy !== "keeper").length);
    // Nine picks, one fewer for each prospect kept; Team 1 holds Team 2's first pick as well.
    assert.deepEqual(made, prospects.map((p, t) => 9 - p + (t === 0 ? 1 : t === 1 ? -1 : 0)));
    assert.equal(made[0], 10);
    assert.equal(made[1], 3, "29 kept is four picks, less the one traded away");
    const picked = sels.filter((s) => s.madeBy !== "keeper").map((s) => String(s.playerId));
    assert.ok(picked.some(minor) && picked.some((id) => !minor(id)), "one pool, veterans and minor leaguers");
    assert.ok(Math.max(...sels.filter((s) => s.madeBy !== "keeper").map((s) => s.round)) <= 10, "nobody waits through rounds of keepers");
    const rosters: any[] = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
    assert.deepEqual(ids.map((id) => rosters.filter((r) => r.franchiseId === id).length), ids.map((_, t) => (t === 0 ? 34 : t === 1 ? 32 : 33)));
    assert.equal(new Set(rosters.map((r) => r.playerId)).size, rosters.length, "nobody is on two teams");
    await client.close?.();
  });
});
