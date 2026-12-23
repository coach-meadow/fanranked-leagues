/**
 * A swap between a reserve player and an active one is the same move from either side (Cleveland Rocks, Dec 5-6 2026).
 * Started from the minors player, the lineup move read it as a plain call-up: the starter went to automatic seating (the
 * bench), the active count rose by one and a full team was refused with "Every active spot is taken". Now the starter
 * takes the minors spot, the count holds and the swap goes through; a starter who does not fit the spot is refused with
 * that reason. On the pglite test database, with MLB's 40-man feed stood in for by a fetch mock.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { resetSchemaProbe } from "../schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { resetAvailabilityCache } from "../availability";
import { runWithClock } from "../../lib/clock";
import { loadMembership } from "../membership";
import { rosterSlotMove } from "./slotMove";

const NOW = Date.parse("2026-06-10T12:00:00-04:00");

/** MLB's 40-man feed: RM = optioned to the minors, A = active. */
function feed(codes: Record<number, string>) {
  resetAvailabilityCache();
  mock.method(globalThis, "fetch", async (url: any) => {
    const u = String(url);
    const body = u.includes("/teams?") ? { teams: [{ id: 1 }] }
      : u.includes("/roster") ? { roster: Object.entries(codes).map(([id, code]) => ({ person: { id: Number(id) }, status: { code, description: code } })) }
      : { dates: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
}

/** One team, every active spot taken (SS and one bench spot of 2), with `rows` as player id -> stored slot. */
async function fullTeam(name: string, rows: Record<string, string>) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions, age, mlbam_id) VALUES
    ('kid','Young Kid','CLE','{SS}',22,9201), ('kid2','Other Kid','CLE','{SS}',22,9202), ('prosp','Prospect Starter','CLE','{SS}',23,9203),
    ('star','Veteran Star','CLE','{SS}',31,9204), ('bat','Bench Bat','CLE','{SS}',29,9205)`);
  const settings = { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { SS: 1, BN: 1, MiLB: 2 } }, rules: { roster: { minors: { ageMax: 26 } } } };
  const [league] = await d.insert(hostedLeagues).values({ name, kind: "dynasty", commissionerUserId: "c", teamCount: 1, seasonYear: 2026, inviteCode: `swap-${name}`, state: "in_season", settings }).returning();
  const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Cleveland", userId: "u1", claimToken: `swap-ct-${name}`, draftPosition: 1 }).returning();
  await d.insert(hostedRosters).values(Object.entries(rows).map(([playerId, slot]) => ({ leagueId: league.id, franchiseId: f.id, playerId, slot, acquiredVia: "draft" })));
  const m = await loadMembership(d, league.id, "u1");
  // A bench row reads "bench" until a lineup move pins it, then "BN": both are the bench.
  const slotOf = async (id: string) => { const s = (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, id))))[0].slot; return s === "bench" ? "BN" : s; };
  const move = (body: any) => rosterSlotMove(d, m, body, { actor: "u1" }).catch((e: any) => ({ status: e.status, body: { error: e.message }, code: undefined }));
  return { slotOf, move, close: () => client.close?.() };
}

const CODES = { 9201: "RM", 9202: "RM", 9203: "RM", 9204: "A", 9205: "A" };

test("a minors player swapped with a starter from his own side: the starter takes the minors spot on a full team", () => runWithClock(NOW, async () => {
  feed(CODES);
  try {
    const t = await fullTeam("Starter", { prosp: "SS", bat: "bench", kid: "minors" });
    const out = await t.move({ playerId: "kid", slot: "SS", displace: "prosp" });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual([await t.slotOf("kid"), await t.slotOf("prosp"), await t.slotOf("bat")], ["SS", "minors", "BN"]);
    await t.close();
  } finally {
    mock.restoreAll(); resetAvailabilityCache();
  }
}));

test("a minors player swapped with a bench player from his own side: the bench player takes the minors spot", () => runWithClock(NOW, async () => {
  feed(CODES);
  try {
    const t = await fullTeam("Bench", { bat: "SS", kid2: "bench", kid: "minors" });
    const out = await t.move({ playerId: "kid", slot: "BN", displace: "kid2" });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual([await t.slotOf("kid"), await t.slotOf("kid2"), await t.slotOf("bat")], ["BN", "minors", "SS"]);
    await t.close();
  } finally {
    mock.restoreAll(); resetAvailabilityCache();
  }
}));

test("a starter who does not fit the minors spot: a full team's swap is refused with that reason, and nothing moves", () => runWithClock(NOW, async () => {
  feed(CODES);
  try {
    const t = await fullTeam("Veteran", { star: "SS", bat: "bench", kid: "minors" });
    const out = await t.move({ playerId: "kid", slot: "SS", displace: "star" });
    assert.equal(out.status, 409, JSON.stringify(out.body));
    assert.equal(out.code, "bad_move");
    assert.match(out.body.error, /minors spot, so Veteran Star cannot take Young Kid's spot\. Every active spot is taken \(2 of 2\)/);
    assert.deepEqual([await t.slotOf("kid"), await t.slotOf("star"), await t.slotOf("bat")], ["minors", "SS", "BN"]);
    await t.close();
  } finally {
    mock.restoreAll(); resetAvailabilityCache();
  }
}));
