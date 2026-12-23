import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { listIntl, addIntl, updateIntl, removeIntl, linkIntl, intlLinkedIds } from "./intl";
import { rosterStatusFor } from "./rosterStatus";
import { resetSchemaProbe } from "./schemaProbe";
import { DraftEngineError } from "./core/errors";

let uniq = 9500;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, client: any) {
  resetSchemaProbe();
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id INTEGER, injury_status VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('mura', 'Munetaka Murakami', 'CWS', '{"1B","3B"}'), ('jr1', 'Jose Ramirez', 'CLE', '{"3B"}'), ('jr2', 'José Ramírez', 'FA', '{"SS"}') ON CONFLICT DO NOTHING`);
  const [league] = await db.insert(hostedLeagues).values({ name: "Intl League", commissionerUserId: "c", teamCount: 1, seasonYear: 2027, inviteCode: `intl-${uniq++}`, state: "in_season", settings: { rules: { roster: { minors: { rule: "prospect" } } } } }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "I1", userId: "u1", claimToken: `intl-ct-${uniq}`, draftPosition: 1 }).returning();
  return { league, f };
}

test("overseas board: add, link by name once the player exists, flag as prospect, edit, remove", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, f } = await seed(d, client);
  const empty = await listIntl(d, league.id);
  assert.equal(empty.on, true); assert.equal(empty.rows.length, 0);
  assert.equal(await code(addIntl(d, league.id, { name: "M" }, "c")), "bad_entry");
  const kona = await addIntl(d, league.id, { name: "Kona Takahashi", origin: "NPB", club: "Seibu Lions", positions: ["sp"], postingYear: 2027 }, "c");
  assert.equal(kona.playerId, null, "not in the database yet");
  assert.equal(await code(addIntl(d, league.id, { name: "KONA TAKAHASHI" }, "c")), "duplicate");
  const mura = await addIntl(d, league.id, { name: "Munetaka Murakami", origin: "NPB", positions: ["3B"] }, "c");
  const list = await listIntl(d, league.id);
  const m = list.rows.find((r) => r.id === mura.id)!;
  assert.equal(m.playerId, "mura", "linked on add");
  assert.equal(m.player?.team, "CWS");
  assert.equal(m.rosteredBy, null);
  const ambiguous = await addIntl(d, league.id, { name: "Jose Ramirez", origin: "KBO" }, "c");
  assert.equal((await listIntl(d, league.id)).rows.find((r) => r.id === ambiguous.id)!.playerId, null, "two database rows collide, so no link");
  // Now the database gets Kona: the next link pass finds him.
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('kona', 'Kona Takahashi', 'BOS', '{"SP"}')`);
  const r = await linkIntl(d, league.id);
  assert.equal(r.linked, 1);
  const linked = await intlLinkedIds(d, league.id);
  assert.deepEqual(Array.from(linked).sort(), ["kona", "mura"]);
  // Rostered in the minors slot: a flagged prospect even without the database flag.
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId: "mura", slot: "minors" });
  const st = await rosterStatusFor(d, { id: league.id, settings: (await d.select().from(hostedLeagues))[0].settings }, [{ playerId: "mura", slot: "minors" }], { today: "2027-06-01" });
  assert.equal(st.get("mura")!.prospect, true);
  assert.equal(st.get("mura")!.minorsOk, true);
  assert.equal((await listIntl(d, league.id)).rows.find((r) => r.id === mura.id)!.rosteredBy, f.id);
  await updateIntl(d, league.id, kona.id, { name: "Kona Takahashi", origin: "NPB", club: "Boston", positions: ["SP"] }, "c");
  assert.equal((await listIntl(d, league.id)).rows.find((r) => r.id === kona.id)!.club, "Boston");
  await removeIntl(d, league.id, ambiguous.id, "c");
  assert.equal((await listIntl(d, league.id)).rows.length, 2);
  assert.equal(await code(removeIntl(d, league.id, ambiguous.id, "c")), "not_found");
});
