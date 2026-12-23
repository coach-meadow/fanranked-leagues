import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { rolloverSeason, rolloverPreview } from "./rollover";
import { listBackups } from "./leagueBackup";
import { runWithClock } from "../lib/clock";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { rolloverEarlyReason } from "../../shared/hosted/seasonOver";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

test("rollover refuses while a started bracket has no champion", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Mid Bracket", kind: "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2026, inviteCode: "rg-1", state: "in_season", settings: { playoffs: { teams: 4 } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "c", claimToken: "rg-a", draftPosition: 1 }, { leagueId: league.id, name: "B", userId: null, claimToken: "rg-b", draftPosition: 2 }]).returning();
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 5, franchiseA: A.id, franchiseB: B.id, startsOn: "2026-09-28", endsOn: "2026-10-04", status: "scheduled", playoffRound: 1 });
  let code: string | null = null;
  try { await rolloverSeason(d, league.id, "c"); } catch (e) { code = e instanceof DraftEngineError ? e.code : String(e); }
  assert.equal(code, "bad_state");
});

// COMM-5: the regular season too. A rollover before the last scored day needs force (the sheet sends it
// only after the league name is typed), and every rollover first takes a Before Rollover backup.
test("rollover refuses mid-season without force; with force it backs the league up first, then rolls over", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Mid Season", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "rg-2", state: "in_season", settings: {} }).returning();
  await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "c", claimToken: "rg2-a", draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "u2", claimToken: "rg2-b", draftPosition: 2 }]);
  const JUNE = Date.UTC(2027, 5, 1, 12);
  const seasonEnd = resolveCalendar(undefined, 2027).seasonEnd;
  let refused: DraftEngineError | null = null;
  try { await rolloverSeason(d, league.id, "c", {}, JUNE); } catch (e) { refused = e instanceof DraftEngineError ? e : null; }
  assert.equal(refused?.code, "season_not_over");
  assert.equal(refused?.message, `The season is not over yet. The season runs through ${seasonEnd}. Rolling over now ends it early.`);
  assert.equal((await runWithClock(JUNE, () => rolloverPreview(d, league.id))).earlyReason, refused?.message, "the preview asks the same question");
  assert.equal((await listBackups(d, league.id)).length, 0, "nothing was backed up or changed");
  const r = await rolloverSeason(d, league.id, "c", { force: true }, JUNE);
  assert.equal(r.nextSeason, 2028);
  const backups = await listBackups(d, league.id);
  assert.deepEqual(backups.map((b) => [b.kind, b.createdBy]), [["pre_rollover", "c"]]);
});

test("rolloverEarlyReason: only an in-season league before its last scored day", () => {
  assert.equal(rolloverEarlyReason({ state: "offseason", today: "2027-06-01", seasonEnd: "2027-09-26" }), null);
  assert.equal(rolloverEarlyReason({ state: "in_season", today: "2027-09-27", seasonEnd: "2027-09-26" }), null);
  assert.equal(rolloverEarlyReason({ state: "in_season", today: "2027-09-26", seasonEnd: "2027-09-26" }), "The season is not over yet. The season runs through 2027-09-26. Rolling over now ends it early.");
});
