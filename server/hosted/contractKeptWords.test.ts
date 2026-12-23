/**
 * The words the five-season books and the contract card send in an every-player-kept league, on the
 * pglite test database: Floating, "Locked, Year 1 of 3", Tagged and Minors, as My Team's Contracts panel says them, and a
 * floating player's salary carried across the card's seasons the way the books carry it. A classic league with the same
 * four contracts reads exactly as it always has. The four players are the explainer's (kept-label-gaps, season 2027).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { capBooksPage } from "./capSheetPage";
import { contractCard } from "./contractCard";
import { keptRosterRead } from "./contractMode";
import { termsEscalator } from "@shared/hosted/contractMode";

const SEASON = 2027;
let uniq = 0;
const SALARY_CAP = { enabled: true, amount: 260, dropPct: 50 };
const KEPT = { keepers: { count: 0, costType: "salary", salaryCap: SALARY_CAP, contracts: { enabled: true, model: "kept", maxYears: 5, slotCounts: { 5: 1, 4: 2, 3: 3, 2: 4 }, cutPenaltyPct: 50, floatSharePct: 50, staticRaisePct: 10 } } };
const CLASSIC = { keepers: { count: 0, costType: "salary", salaryCap: SALARY_CAP, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 50 } } };
const FLOAT = termsEscalator({ kind: "floating", rule: "gap", sharePct: 50, down: "holds", limitPct: null });
const LOCK = termsEscalator({ kind: "static", raisePct: 10 });

/** One team holding the explainer's four players; the classic league's rows carry no salary terms, as before Dec 1. */
async function seed(settings: any) {
  const { db } = await createTestDb();
  const d: any = db;
  resetSchemaProbe();
  const kept = settings === KEPT;
  const [league] = await d.insert(hostedLeagues).values({ name: "Words", leagueType: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: SEASON, inviteCode: `words-${uniq++}`, state: "in_season", settings }).returning();
  const [A] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "T1", userId: "u1", claimToken: `words-ct-${uniq++}`, draftPosition: 1 }).returning();
  await d.insert(hostedFranchises).values({ leagueId: league.id, name: "T2", userId: "u2", claimToken: `words-ct-${uniq++}`, draftPosition: 2 });
  await d.execute(sql`INSERT INTO players (id, name, positions) VALUES ('rasmussen', 'Drew Rasmussen', ARRAY['SP']), ('ramirez', 'Jose Ramirez', ARRAY['3B']), ('moreno', 'Gabriel Moreno', ARRAY['C']), ('bonemer', 'Caleb Bonemer', ARRAY['3B', 'SS']) ON CONFLICT DO NOTHING`);
  const sign = async (playerId: string, salary: number, years: number, contractType: string, escalator: unknown, slot: string) => {
    await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: A.id, playerId, slot });
    await d.insert(hostedContractsV2).values({ leagueId: league.id, franchiseId: A.id, playerId, salary: String(salary), years, startSeason: SEASON, contractType, escalator: kept ? escalator : null });
  };
  await sign("rasmussen", 7, 1, "standard", FLOAT, "SP");
  await sign("ramirez", 20, 3, "standard", LOCK, "3B");
  await sign("moreno", 30, 1, "franchise", null, "C");
  await sign("bonemer", 1, 1, "rookie", FLOAT, "minors");
  return { d, league, A: A.id as string };
}

const PLAYERS = ["rasmussen", "ramirez", "moreno", "bonemer"];

async function booksWords(d: any, league: any) {
  const page = await capBooksPage(d, league);
  const mine = page.teams.find((t) => t.name === "T1")!;
  return Object.fromEntries(PLAYERS.map((id) => { const p = mine.players.find((x) => x.playerId === id)!; return [id, [p.typeLabel, p.yearsText, p.term]]; }));
}

async function cards(d: any, league: any, A: string) {
  const out: Record<string, { words: string[]; seasons: (number | null)[] }> = {};
  for (const id of PLAYERS) {
    const c = await contractCard(d, league, id, { franchiseId: A, commissioner: false });
    out[id] = { words: [c.contract!.typeLabel, c.contract!.yearsText, c.contract!.term], seasons: c.seasons.map((s) => s.salary) };
  }
  return out;
}

test("the books in a kept league say Floating, Locked, Tagged and Minors, as My Team's Contracts panel does", async () => {
  const { d, league, A } = await seed(KEPT);
  assert.deepEqual(await booksWords(d, league), {
    rasmussen: ["Floating", "Kept Year to Year", "Free to Cut"],
    ramirez: ["Locked, Year 1 of 3", "3 Years Left", "3 Years, 2027 to 2029"],
    moreno: ["Tagged", "1 Season", "1 Year, 2027"],
    bonemer: ["Minors", "Drafted Prospect", "Free to Cut"],
  });
  // The panel's chips for the same four players match the books' types.
  const panel = await keptRosterRead(d, league, A);
  assert.deepEqual(Object.fromEntries(panel.rows.map((r) => [r.playerId, r.label])), { moreno: "Tagged", ramirez: "Locked, Year 1 of 3", rasmussen: "Floating", bonemer: "Minors" });
  assert.deepEqual(panel.filters.map((f) => f.key), ["all", "floating", "locked"]);
  assert.equal(panel.kpis[3].note, "Free to cut any time");
});

test("the contract card in a kept league: My Team's words, and a floating player's salary carried as the books carry it", async () => {
  const { d, league, A } = await seed(KEPT);
  assert.deepEqual(await cards(d, league, A), {
    rasmussen: { words: ["Floating", "Kept Year to Year", "Free to Cut"], seasons: [7, 7, 7, 7, 7] },
    ramirez: { words: ["Locked, Year 1 of 3", "3 Years Left", "3 Years, 2027 to 2029"], seasons: [20, 20, 20, null, null] },
    moreno: { words: ["Tagged", "1 Season", "1 Year, 2027"], seasons: [30, null, null, null, null] },
    bonemer: { words: ["Minors", "Drafted Prospect", "Free to Cut"], seasons: [1, 1, 1, 1, 1] },
  });
  // The card's seasons cover what the books' cells cover.
  const books = (await capBooksPage(d, league)).teams.find((t) => t.name === "T1")!;
  for (const id of PLAYERS) {
    const card = await contractCard(d, league, id, { franchiseId: A, commissioner: false });
    assert.deepEqual(card.seasons.map((s) => s.salary != null), books.players.find((p) => p.playerId === id)!.seasons.map((c) => c.hit != null), id);
  }
});

test("a classic league with the same four contracts reads exactly as it always has", async () => {
  const { d, league, A } = await seed(CLASSIC);
  assert.deepEqual(await booksWords(d, league), {
    rasmussen: ["Standard", "Final Year", "1 Year, 2027"],
    ramirez: ["Standard", "3 Years Left", "3 Years, 2027 to 2029"],
    moreno: ["Franchise Tag", "Final Year", "1 Year, 2027"],
    bonemer: ["Rookie", "Final Year", "1 Year, 2027"],
  });
  assert.deepEqual(await cards(d, league, A), {
    rasmussen: { words: ["Standard", "Final Year", "1 Year, 2027"], seasons: [7, null, null, null, null] },
    ramirez: { words: ["Standard", "3 Years Left", "3 Years, 2027 to 2029"], seasons: [20, 20, 20, null, null] },
    moreno: { words: ["Franchise Tag", "Final Year", "1 Year, 2027"], seasons: [30, null, null, null, null] },
    bonemer: { words: ["Rookie", "Final Year", "1 Year, 2027"], seasons: [1, null, null, null, null] },
  });
  assert.equal((await keptRosterRead(d, league, A)).on, false, "My Team's panel shows nothing in a classic league");
});
