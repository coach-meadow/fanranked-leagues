import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedFaabLedgerV2 } from "../../shared/models/hostedFaabLedgerV2";
import { previewRosterImport, applyRosterImport, franchiseFinder } from "./rosterImport";
import { parseRosterImport } from "@shared/hosted/rosterImport";
import { loadContracts } from "./contracts";
import { faabRemaining } from "./transactionEngine";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 1, 1, 12, 0, 0);
let uniq = 9100;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

const CAP = { cap: { enabled: true, capAmount: 100, capFloor: 0, annualRaise: { type: "percent", value: 10 }, deadCap: { enabled: true, currentYearPct: 50, futureYearsPct: 25, taxiCutPct: 25 }, rookies: { enabled: true, years: 3, scale: [{ round: 1, salary: 12, endSalary: 6 }] }, contracts: { enabled: true, evergreen: false, minYears: 1, maxYears: 4 }, draftSalary: 1 } };

async function seed(db: any, settings: any = {}, state = "setup") {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Sheet League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `ri-${uniq++}`, state, settings: { roster: { slots: { C: 1, SS: 1, SP: 1, BN: 1, IR: 1, MiLB: 1 } }, faab: { budget: 100 }, ...settings } }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: i === 0 ? "Big Sticks" : "The Long Haul", abbrev: i === 0 ? "BS" : "TLH", userId: `u${i + 1}`, claimToken: `ri-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await db.execute(`insert into players (id, name, team, positions, is_prospect) values
    ('witt', 'Bobby Witt Jr.', 'KC', '{SS}', false),
    ('jobe', 'Jackson Jobe', 'DET', '{SP}', true),
    ('ramirez', 'José Ramírez', 'CLE', '{3B}', false),
    ('luis-a', 'Luis Garcia', 'WSH', '{2B,SS}', false),
    ('luis-b', 'Luis Garcia', 'HOU', '{SP}', false),
    ('luis-c', 'Luis Garcia', 'LAA', '{RP}', false),
    ('ohtani-h', 'Shohei Ohtani', 'LAD', '{DH}', false)`);
  return { league, ids };
}

test("roster import preview: exact, ambiguous by club and by position class, unmatched, wrong team, over the roster and over the cap", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, CAP);
  const sheet = [
    "Team,Player,Pos,MLB Team,Slot,Salary,Years",
    "Big Sticks,Bobby Witt Jr.,SS,KC,Active,50,3",
    "BS,Jose Ramirez,3B,CLE,Active,40,2",
    "Big Sticks,Luis Garcia,2B,WSH,Active,5,1",
    "Big Sticks,Luis Garcia,SP,,Active,5,1",
    "Big Sticks,Luis Garcia,,,Bench,5,1",
    "The Long Haul,Jackson Jobe,SP,DET,MiLB,3,3",
    "the long haul,Nobody Real,SP,,Active,1,1",
    "Nowhere FC,Shohei Ohtani,DH,LAD,Active,60,2",
    "Big Sticks,Bobby Witt Jr.,SS,KC,Active,45,3",
  ].join("\n");
  const parsed = parseRosterImport(sheet);
  assert.deepEqual(parsed.problems, []);
  const p = await previewRosterImport(d, league, parsed.rows);
  const by = (line: number) => p.rows.find((r) => r.line === line)!;
  assert.equal(by(2).status, "matched"); assert.equal(by(2).playerId, "witt"); assert.equal(by(2).franchiseId, ids[0]);
  assert.equal(by(3).status, "matched"); assert.equal(by(3).playerId, "ramirez", "accents and the abbreviation both match"); assert.equal(by(3).franchiseId, ids[0]);
  assert.equal(by(4).status, "matched"); assert.equal(by(4).playerId, "luis-a", "the club settles a same-name collision");
  assert.equal(by(5).status, "ambiguous", "two pitchers named Luis Garcia and no club: the commissioner picks");
  assert.deepEqual(by(5).candidates.map((c) => c.id).sort(), ["luis-b", "luis-c"]);
  assert.equal(by(6).status, "ambiguous");
  assert.equal(by(6).candidates.length, 3);
  assert.equal(by(7).status, "matched"); assert.equal(by(7).slot, "minors"); assert.equal(by(7).franchiseId, ids[1], "team names match case-insensitively");
  assert.equal(by(8).status, "unmatched"); assert.match(by(8).problem ?? "", /no player named Nobody Real/);
  assert.equal(by(9).status, "problem"); assert.match(by(9).problem ?? "", /no team named Nowhere FC/);
  assert.equal(by(10).status, "problem"); assert.match(by(10).problem ?? "", /already listed on line 2/);
  assert.deepEqual(p.counts, { matched: 4, ambiguous: 2, unmatched: 1, problems: 2 });
  const bs = p.teams.find((t) => t.franchiseId === ids[0])!;
  assert.equal(bs.rows, 3);
  assert.equal(bs.salaries, 95);
  assert.equal(bs.warnings.length, 0, "three active on a four-spot roster under a 100 cap");
  assert.equal(p.limits.active, 4);
  assert.equal(p.limits.cap, 100);
  assert.equal(p.canReplace, true);
  assert.equal(p.inSeason, false);

  // Resolve the ambiguous rows by choice; then push a team over the roster and the cap.
  const chosen = await previewRosterImport(d, league, parsed.rows, { choices: { "5": "luis-b", "6": "luis-c" } });
  assert.equal(chosen.rows.find((r) => r.line === 5)!.playerId, "luis-b");
  assert.equal(chosen.rows.find((r) => r.line === 6)!.playerId, "luis-c");
  const over = chosen.teams.find((t) => t.franchiseId === ids[0])!;
  assert.equal(over.active, 5);
  assert.match(over.warnings.join("|"), /5 active players, the roster holds 4/);
  assert.match(over.warnings.join("|"), /salaries 105 over the cap of 100/);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rows.length, 0, "a preview writes nothing");
});

test("roster import apply: rosters, slots, contracts, FAAB and the audit row; a second sheet updates in place; replace wipes", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, CAP);
  const sheet = [
    "Team,Player,Slot,Salary,Years,Start Season,Type,Raise,FAAB,Round",
    "Big Sticks,Bobby Witt Jr.,Active,45,3,2027,standard,10%,80,1",
    "Big Sticks,Jose Ramirez,IL,40,9,,,,80,",
    "The Long Haul,Jackson Jobe,MiLB,3,3,2027,rookie,none,,4",
    "The Long Haul,Nobody Real,Active,1,1,,,,,",
  ].join("\n");
  const parsed = parseRosterImport(sheet);
  const r = await applyRosterImport(d, league.id, parsed.rows, {}, "c", NOW);
  assert.equal(r.added, 3);
  assert.equal(r.updated, 0);
  assert.equal(r.contracts, 3);
  assert.equal(r.faab, 1);
  assert.equal(r.replaced, false);
  assert.deepEqual(r.skipped.map((s) => [s.line, s.reason]), [[5, "no player named Nobody Real"]]);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const slotOf = Object.fromEntries(rows.map((x: any) => [x.playerId, [x.franchiseId, x.slot, x.acquiredVia]]));
  assert.deepEqual(slotOf, { witt: [ids[0], "bench", "import"], ramirez: [ids[0], "il", "import"], jobe: [ids[1], "minors", "import"] });
  const contracts = new Map((await loadContracts(d, league.id)).map((c) => [c.playerId, c]));
  assert.equal(contracts.get("witt")!.salary, 45);
  // One salary for the season; the sheet's contract years and start season are kept on the row for the contract mode to
  // come. Type and raise are not read: the salary math would read them.
  assert.deepEqual([contracts.get("witt")!.years, contracts.get("witt")!.startSeason, contracts.get("witt")!.acquisitionRound], [3, 2027, 1]);
  assert.deepEqual([contracts.get("ramirez")!.salary, contracts.get("ramirez")!.years, contracts.get("ramirez")!.startSeason], [40, 9, 2027]);
  assert.equal(contracts.get("witt")!.escalator ?? null, null);
  assert.equal(contracts.get("jobe")!.contractType, "standard");
  assert.equal(await faabRemaining(d, league.id, ids[0]), 80);
  assert.equal(await faabRemaining(d, league.id, ids[1]), 100, "no FAAB on the sheet leaves the budget alone");
  const ledger = await d.select().from(hostedFaabLedgerV2).where(eq(hostedFaabLedgerV2.leagueId, league.id));
  assert.equal(ledger.length, 1);
  assert.equal(Number(ledger[0].amount), -20);
  assert.equal(ledger[0].entryType, "import");
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  const row = audit.find((a: any) => a.action === "roster_import");
  assert.ok(row);
  assert.equal(row.payload.added, 3);
  assert.equal(row.payload.contracts, 3);
  assert.equal(row.payload.skipped, 1);
  // Roster stints (migration 0062) are not in the test schema; recordAcquire and closeAll are no-ops here and guarded in prod.
  assert.equal(r.teams.find((t) => t.franchiseId === ids[0])!.salaries, 85);

  // A second sheet: the same player on the same team updates the slot and salary; on another team it is refused; FAAB moves again.
  const again = parseRosterImport("Team,Player,Slot,Salary,FAAB\nBig Sticks,Bobby Witt Jr.,IL,50,90\nThe Long Haul,Jose Ramirez,Active,40,\nTLH,Shohei Ohtani,Active,60,");
  const pv = await previewRosterImport(d, league, again.rows);
  assert.equal(pv.rows[0].update, true);
  assert.equal(pv.rows[1].status, "problem");
  assert.match(pv.rows[1].problem ?? "", /already on Big Sticks/);
  const r2 = await applyRosterImport(d, league.id, again.rows, {}, "c", NOW);
  assert.equal(r2.added, 1);
  assert.equal(r2.updated, 1);
  assert.equal(r2.skipped.length, 1);
  const after = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(after.find((x: any) => x.playerId === "witt").slot, "il");
  assert.equal(after.find((x: any) => x.playerId === "ramirez").franchiseId, ids[0], "the refused row changed nothing");
  assert.equal((await loadContracts(d, league.id)).find((c) => c.playerId === "witt")!.salary, 50);
  assert.equal(await faabRemaining(d, league.id, ids[0]), 90);

  // Replace: everything goes, the sheet is the roster.
  const fresh = parseRosterImport("Team,Player,Salary\nThe Long Haul,Bobby Witt Jr.,20");
  const r3 = await applyRosterImport(d, league.id, fresh.rows, { replace: true }, "c", NOW);
  assert.equal(r3.replaced, true);
  assert.equal(r3.cleared, 4);
  assert.equal(r3.added, 1);
  const final = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.deepEqual(final.map((x: any) => [x.playerId, x.franchiseId]), [["witt", ids[1]]]);
  const cs = await d.select().from(hostedContracts).where(eq(hostedContracts.leagueId, league.id));
  assert.deepEqual(cs.map((c: any) => [c.playerId, Number(c.salary)]), [["witt", 20]]);
});

test("roster import apply: no cap means no contracts; in season it refuses without the override and never replaces", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, {}, "in_season");
  const parsed = parseRosterImport("Team,Player,Salary\nBig Sticks,Bobby Witt Jr.,45");
  assert.equal(await code(applyRosterImport(d, league.id, parsed.rows, {}, "c", NOW)), "bad_state");
  assert.equal(await code(applyRosterImport(d, league.id, parsed.rows, { replace: true, inSeasonOverride: true }, "c", NOW)), "bad_state");
  const pv = await previewRosterImport(d, league, parsed.rows);
  assert.equal(pv.inSeason, true);
  assert.equal(pv.canReplace, false);
  assert.equal(pv.limits.capOn, false);
  const r = await applyRosterImport(d, league.id, parsed.rows, { inSeasonOverride: true }, "c", NOW);
  assert.equal(r.added, 1);
  assert.equal(r.contracts, 0, "salaries are ignored when the league has no cap");
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.equal(rows[0].franchiseId, ids[0]);
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.equal(audit.find((a: any) => a.action === "roster_import").payload.inSeasonOverride, true);
});

test("roster import: a matcher fallback catches names the players table spells differently; franchise finder", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d);
  const parsed = parseRosterImport("Team,Player\nBig Sticks,Bobby Witt Junior");
  const none = await previewRosterImport(d, league, parsed.rows);
  assert.equal(none.rows[0].status, "unmatched");
  const alias = await previewRosterImport(d, league, parsed.rows, { matcher: { match: (name) => (/witt/i.test(name) ? { id: "witt", name: "Bobby Witt Jr." } : null) } });
  assert.equal(alias.rows[0].status, "matched");
  assert.equal(alias.rows[0].playerId, "witt");
  const find = franchiseFinder([{ id: ids[0], name: "Big Sticks", abbrev: "BS" }, { id: ids[1], name: "The Long Haul", abbrev: "TLH" }]);
  assert.equal(find("BIG STICKS"), ids[0]);
  assert.equal(find("tlh"), ids[1]);
  assert.equal(find("Long Haul"), ids[1], "a unique contains match");
  assert.equal(find(ids[0]), ids[0]);
  assert.equal(find("Sticks Haul"), null);
});
