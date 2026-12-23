import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { saveRosterColumnValue } from "./rosterColumnValues";
import { exportDataset } from "./exports";
import { updateLeagueSettings, validateSettingsSections } from "./leagueSettings";
import { redactSettings } from "./leagueApi";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 20260926;

test("roster columns: the commissioner and a flagged manager save values keyed by player; values follow him and reach the export", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('rc-soto', 'Juan Soto', 'NYM', '{OF}'), ('rc-witt', 'Bobby Witt Jr.', 'KC', '{SS}') ON CONFLICT (id) DO NOTHING`);
  const columns = [
    { id: "c1", label: "Notes", kind: "text", visibility: "league", managerEdit: true },
    { id: "c2", label: "Max Bid", kind: "number", visibility: "commissioner", managerEdit: false },
    { id: "c3", label: "Signed", kind: "date", visibility: "league", managerEdit: false },
  ];
  const [league] = await d.insert(hostedLeagues).values({ name: "Columns", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `rc-${uniq++}`, state: "in_season", settings: { roster: { slots: { OF: 1, SS: 1 }, columns } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `rc-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `rc-b-${uniq}`, draftPosition: 2 }]).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "rc-soto", slot: "bench", acquiredVia: "draft" }, { leagueId: league.id, franchiseId: B.id, playerId: "rc-witt", slot: "bench", acquiredVia: "draft" }]);
  const load = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  const alpha = { userId: "u1", isCommissioner: false, franchiseId: A.id };
  const commish = { userId: "c", isCommissioner: true, franchiseId: null };

  // Manager on his own player, in a manager column.
  assert.deepEqual(await saveRosterColumnValue(d, await load(), alpha, { playerId: "rc-soto", columnId: "c1", value: " keep forever " }), { playerId: "rc-soto", columnId: "c1", value: "keep forever" });
  // Not his player, not a manager column, a commissioner column: all refused.
  await assert.rejects(saveRosterColumnValue(d, await load(), alpha, { playerId: "rc-witt", columnId: "c1", value: "x" }), /commissioner or the player's manager/);
  await assert.rejects(saveRosterColumnValue(d, await load(), alpha, { playerId: "rc-soto", columnId: "c3", value: "2027-03-01" }), /Only the commissioner/);
  await assert.rejects(saveRosterColumnValue(d, await load(), alpha, { playerId: "rc-soto", columnId: "c2", value: 5 }), /Only the commissioner/);
  // A locked team's manager cannot edit either.
  await assert.rejects(saveRosterColumnValue(d, await load(), { ...alpha, teamLocked: true }, { playerId: "rc-soto", columnId: "c1", value: "x" }), /manager/);
  // The commissioner edits anything; bad values are refused; unknown columns are not found.
  await saveRosterColumnValue(d, await load(), commish, { playerId: "rc-soto", columnId: "c2", value: "40" });
  await saveRosterColumnValue(d, await load(), commish, { playerId: "rc-witt", columnId: "c3", value: "2027-03-01" });
  await assert.rejects(saveRosterColumnValue(d, await load(), commish, { playerId: "rc-witt", columnId: "c3", value: "soon" }), /YYYY-MM-DD/);
  await assert.rejects(saveRosterColumnValue(d, await load(), commish, { playerId: "rc-witt", columnId: "c9", value: "x" }), /does not exist/);
  let lg = await load();
  assert.deepEqual(lg.settings.rosterColumnValues, { "rc-soto": { c1: "keep forever", c2: 40 }, "rc-witt": { c3: "2027-03-01" } });
  assert.equal(redactSettings(lg.settings).rosterColumnValues, undefined, "values never ride along with the settings members read");

  // The values follow the player: Soto is traded to Beta and keeps his notes; Beta's manager can now edit them.
  await d.update(hostedRosters).set({ franchiseId: B.id }).where(eq(hostedRosters.playerId, "rc-soto"));
  lg = await load();
  const out = await exportDataset(d, lg, "rosters");
  const soto = out.records.find((r) => r.player === "Juan Soto")!;
  assert.equal(soto.team, "Beta"); assert.equal(soto.notes, "keep forever"); assert.equal(soto.signed, null);
  assert.ok(!out.columns.includes("max_bid"), "a member's export leaves the commissioner column out");
  const full = await exportDataset(d, lg, "rosters", { commissioner: true });
  assert.equal(full.records.find((r) => r.player === "Juan Soto")!.max_bid, 40);
  assert.equal(full.records.find((r) => r.player === "Bobby Witt Jr.")!.signed, "2027-03-01");
  await saveRosterColumnValue(d, lg, { userId: "u2", isCommissioner: false, franchiseId: B.id }, { playerId: "rc-soto", columnId: "c1", value: "" });
  assert.deepEqual((await load()).settings.rosterColumnValues["rc-soto"], { c2: 40 }, "an empty value clears it");

  // Removing a column through settings takes its values with it; bad column settings are refused.
  await updateLeagueSettings(d, league.id, { roster: { columns: columns.filter((c) => c.id !== "c2") } } as any, "c");
  assert.deepEqual((await load()).settings.rosterColumnValues, { "rc-witt": { c3: "2027-03-01" } });
  assert.throws(() => validateSettingsSections({ roster: { columns: [{ id: "c1", label: "", kind: "text" }] } }), /needs a label/);
  assert.throws(() => validateSettingsSections({ roster: { customSlots: [{ key: "X1", label: "Flex", eligible: ["BN"], count: 1 }] } }), /not a starting position/);
  await client.close?.();
});
