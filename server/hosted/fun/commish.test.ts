import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications, hostedDrafts, hostedDraftSelections, hostedLeagueAudit } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedLeagueChat } from "../../../shared/models/hostedLeagueChat";
import { defaultGameSettings } from "./kinds";
import { correctionsLog, correctionRowsForDisplay, setNote, messageLeague, recordInvites, positionLimitViolation, resetDraft, closeSeason, deleteLeague, activityFeed, auditTrail, commishLog, commissionerRosterMove, resolveCommissionerOverride, auditCommissionerOverride } from "./commish";
import { plugInSideGames } from "../games";
import { savePrizes } from "../prizeBoard";
import { hostedSeasonArchive } from "../../../shared/models/hostedSeasonArchive";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { DraftEngineError } from "../core/errors";
import { renderNotificationEmail } from "../notifySender";

plugInSideGames();

let uniq = 7100;
async function seed(db: any, kind: string, state = "in_season") {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Commish League", commissionerUserId: "host", teamCount: 2, seasonYear: 2026, inviteCode: `cm-${uniq++}`, state, kind,
    settings: { game: defaultGameSettings(kind as any, kind === "playoff_draft" ? "postseason" : "season") },
  }).returning();
  const frs = await db.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Host", userId: "host", claimToken: `c-${uniq++}`, draftPosition: 1 },
    { leagueId: league.id, name: "Bob", userId: "bob", claimToken: `c-${uniq++}`, draftPosition: 2 },
  ]).returning();
  return { league, frs };
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("corrections log reads in league terms: Statcast keys as words, one row per Long Ball correction (L-P8)", () => {
  const row = (stat: string, from: number, to: number) => ({ gameDate: "2026-08-01", playerId: "p1", playerName: "Aaron Judge", stat, from, to });
  const out = correctionRowsForDisplay([row("HR_DIST", 812, 798), row("HR_MAX", 431, 417), row("HR_N", 2, 2), row("RBI", 3, 2)]);
  assert.deepEqual(out.map((r) => [r.stat, r.from, r.to]), [["HR Feet", 812, 798], ["HR", 2, 2], ["RBI", 3, 2]]);
});

test("position limits: pure check counts pitchers and hitters", () => {
  const roster = [["SP"], ["RP"], ["OF"], ["1B", "OF"]];
  assert.equal(positionLimitViolation(roster, ["SP"], { maxPitchers: 3 }), null);
  assert.match(positionLimitViolation(roster, ["SP"], { maxPitchers: 2 }) ?? "", /Pitcher limit is 2/);
  assert.match(positionLimitViolation(roster, ["C"], { maxHitters: 2 }) ?? "", /Hitter limit is 2/);
  assert.equal(positionLimitViolation(roster, ["C"], { maxHitters: 3 }), null);
  assert.equal(positionLimitViolation(roster, ["SP"], null), null);
  assert.equal(positionLimitViolation(roster, ["SP", "OF"], { maxPitchers: 0 }), null); // two-way counts as hitter
});

// Edit a Roster in a cap league ends and signs contracts ─────────────────

test("roster edit in a cap league: the drop ends his contract and books dead money, the add signs a pickup deal, and a reversal puts the contract back", async () => {
  const { db, client } = await createTestDb();
  const { hostedContracts, hostedCapLedger } = await import("../../../shared/models/hostedRosters");
  const { loadContracts } = await import("../contracts");
  const { listTransactions, reverseRosterMove } = await import("../transactions");
  const { addPlayer } = await import("../rosterEngine");
  const settings = {
    keepers: { count: 3, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 200, overCap: "blocked", dropPct: 50, minorsPct: 0 } },
    roster: { slots: { BN: 5 } },
    keeperLedger: { vet: { via: "keeper", round: null, season: 2025, kept: 1, keptTotal: 1, lockedRound: null, at: "2025-03-01T00:00:00Z", source: "lock" } },
  };
  const [league] = await db.insert(hostedLeagues).values({ name: "Cap Edit", commissionerUserId: "host", teamCount: 2, seasonYear: 2026, inviteCode: `cm-${uniq++}`, state: "in_season", kind: "dynasty", settings }).returning();
  const frs = await db.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Host", userId: "host", claimToken: `c-${uniq++}`, draftPosition: 1 },
    { leagueId: league.id, name: "Bob", userId: "bob", claimToken: `c-${uniq++}`, draftPosition: 2 },
  ]).returning();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('vet', 'Vet Bat', 'NYM', ARRAY['OF']), ('fa1', 'Free One', 'NYY', ARRAY['OF']) ON CONFLICT (id) DO NOTHING`);
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: frs[0].id, playerId: "vet", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2025-03-01") });
  await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId: frs[0].id, playerId: "vet", salary: "20", years: 1, startSeason: 2026 });

  await commissionerRosterMove(db as any, league, "host", frs[0].id, { drop: "vet" });
  assert.equal((await loadContracts(db as any, league.id)).filter((c) => c.playerId === "vet").length, 0, "his contract left the old team's books");
  const dead = await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id));
  assert.deepEqual(dead.map((r: any) => [r.franchiseId, r.entryType, Number(r.amount)]), [[frs[0].id, "dead_cap", 10]], "the kept player's drop books half his salary, as a manager's drop does");
  // Before the fix the leftover contract made this add fail on the one-contract-per-player index.
  await addPlayer(db as any, league.id, frs[1].id, "vet", { season: 2026, via: "waiver" });
  assert.equal((await loadContracts(db as any, league.id)).find((c) => c.playerId === "vet")?.franchiseId, frs[1].id);

  await commissionerRosterMove(db as any, league, "host", frs[0].id, { add: "fa1" });
  const signed = (await loadContracts(db as any, league.id)).find((c) => c.playerId === "fa1");
  assert.ok(signed && signed.franchiseId === frs[0].id && signed.salary > 0, "the commissioner's add carries a salary");

  // The drop's ledger row keeps the contract, so reversing the edit restores it and lifts the dead money.
  await db.delete(hostedRosters).where(eq(hostedRosters.playerId, "vet"));
  await db.delete(hostedContracts).where(eq(hostedContracts.playerId, "vet"));
  const edit = (await listTransactions(db as any, league.id)).find((t: any) => t.kind === "commissioner" && t.payload?.drop === "vet");
  assert.equal(Number(edit.payload.contract.salary), 20);
  await reverseRosterMove(db as any, edit.id, "host");
  assert.equal((await loadContracts(db as any, league.id)).find((c) => c.playerId === "vet")?.salary, 20);
  const left = await db.select().from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, league.id));
  assert.deepEqual(left.filter((r: any) => r.entryType === "dead_cap"), [], JSON.stringify(left));
});
