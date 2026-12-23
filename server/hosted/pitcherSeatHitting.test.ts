/**
 * R8: "A player shouldn't be able to hit from a pitcher's seat. Hitting shouldn't accumulate from a
 * pitcher's seat." A line seated in SP, RP or P counts its pitching (and fielding) only, for every player, two-way
 * players included; a two-way player's pitching from a hitter seat still counts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedLineups } from "../../shared/models/hostedRosters";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { previewWeek, resetDayTotalsCache, teamCountedLines } from "./seasonEngine";
import { dayKey } from "./dayLineups";
import { etDate } from "./scoring/statSync";
import { resetSchemaProbe } from "./schemaProbe";
import { pointsScore, sumStatLines } from "../../shared/hosted/scoringFormats";
import { seatedLine, bestBallLineup } from "../../shared/hosted/rules";
import { isPitcherSeat } from "../../shared/hosted/rosterSlots";
import { TWO_WAY_PLAYERS } from "../lib/twoWayPlayers";

const O = TWO_WAY_PLAYERS[0];
let uniq = 80800;
const shift = (iso: string, days: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };

test("seatedLine: a pitcher seat keeps pitching and fielding, a hitter seat keeps the whole line", () => {
  const line = { HR: 1, H: 2, OUTS: 18, K_P: 7, GS: 1, PO: 1 };
  assert.deepEqual(seatedLine(line, true), { OUTS: 18, K_P: 7, GS: 1, PO: 1 });
  assert.deepEqual(seatedLine(line, false), line);
  assert.deepEqual(seatedLine({ H: 1, R: 1 }, true), {});
  assert.ok(isPitcherSeat("SP") && isPitcherSeat("RP") && isPitcherSeat("P"));
  assert.ok(!isPitcherSeat("UTIL") && !isPitcherSeat("DH") && !isPitcherSeat(null));
  assert.ok(isPitcherSeat("X1", [{ key: "X1", label: "Arms", eligible: ["SP", "RP"], count: 1 } as any]));
  assert.ok(!isPitcherSeat("X1", [{ key: "X1", label: "Any", eligible: ["UTIL", "P"], count: 1 } as any]));
});

test("best ball: a two-way player is worth his pitching only in a pitcher seat, so the pick weighs both sides", () => {
  // Ohtani is worth 10 from UTIL (6 hitting + 4 pitching) but 4 from SP. With a 7-point bat for UTIL, SP + UTIL (4 + 7)
  // beats UTIL alone (10).
  const players = [
    { id: "ohtani", positions: ["DH", "SP"], value: 10, pitcherSeatValue: 4 },
    { id: "bat", positions: ["DH"], value: 7 },
  ];
  const pick = bestBallLineup(players, { UTIL: 1, SP: 1 });
  assert.deepEqual(pick.bySlot, { SP: ["ohtani"], UTIL: ["bat"] });
  // With no bat, he hits from UTIL, where both lines count.
  assert.deepEqual(bestBallLineup(players.slice(0, 1), { UTIL: 1, SP: 1 }).bySlot, { UTIL: ["ohtani"] });
  // A pitcher who only fits pitcher seats is worth his pitching: a 3-point arm with a 2-point stray hit (5) loses SP to a 4.
  const arms = bestBallLineup([{ id: "stray", positions: ["SP"], value: 5, pitcherSeatValue: 3 }, { id: "ace", positions: ["SP"], value: 4 }], { SP: 1 });
  assert.deepEqual(arms.starters, ["ace"]);
});

for (const caps of [false, true]) {
  test(`week scoring${caps ? " under caps" : ""}: hitting from a pitcher seat counts zero, a two-way player's and a stray pitcher hit alike`, async () => {
    resetSchemaProbe();
    resetDayTotalsCache();
    const { db, client } = await createTestDb();
    const d: any = db;
    await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
    await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('${O.hitterId}', 'Ohtani DH', 'LAD', '{DH}'), ('${O.pitcherId}', 'Ohtani SP', 'LAD', '{SP}'), ('ps-arm', 'Stray Arm', 'NYM', '{SP}'), ('ps-bat', 'Bat', 'SEA', '{OF}')`);
    const today = etDate(Date.now());
    const d1 = shift(today, -3), d2 = shift(today, -2);
    const rules = caps ? { startsMax: 9, ipMax: 300 } : {};
    const weights = { HR: 4, H: 1, OUTS: 1, K_P: 1 };
    const [league] = await d.insert(hostedLeagues).values({
      name: "Pitcher Seats", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `ps-${uniq++}`, state: "in_season",
      settings: { scoring: { format: "h2h_points", weights }, roster: { slots: { UTIL: 1, SP: 1, P: 1, BN: 2 } }, rules },
    }).returning();
    const [A, B] = await d.insert(hostedFranchises).values([
      { leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `ps-a-${uniq}`, draftPosition: 1 },
      { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `ps-b-${uniq}`, draftPosition: 2 },
    ]).returning();
    await d.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: A.id, playerId: O.hitterId, slot: "SP", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: A.id, playerId: "ps-arm", slot: "P", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: B.id, playerId: "ps-bat", slot: "UTIL", acquiredVia: "draft" },
    ]);
    // d1: Ohtani starts in SP; d2: he hits from UTIL. The stray arm sits in P both days.
    await d.insert(hostedLineups).values([
      { leagueId: league.id, franchiseId: A.id, periodKey: dayKey(d1), assignments: { SP: [O.hitterId], P: ["ps-arm"], UTIL: [] } },
      { leagueId: league.id, franchiseId: A.id, periodKey: dayKey(d2), assignments: { UTIL: [O.hitterId], P: ["ps-arm"], SP: [] } },
      { leagueId: league.id, franchiseId: B.id, periodKey: dayKey(d1), assignments: { UTIL: ["ps-bat"] } },
      { leagueId: league.id, franchiseId: B.id, periodKey: dayKey(d2), assignments: { UTIL: ["ps-bat"] } },
    ]);
    await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: d1, endsOn: d2, status: "scheduled" });
    const ev = (pid: string, date: string, stat: string, value: string, gamePk = 1) => ({ sourceEventKey: `${gamePk}:${pid}:${stat}:${date}`, gameDate: date, gamePk, playerId: pid, stat, value });
    await d.insert(hostedScoringEvents).values([
      // d1, Ohtani in SP: his homer and hit (hitter record) count zero; his 18 outs and 7 strikeouts count.
      ev(O.hitterId, d1, "HR", "1"), ev(O.hitterId, d1, "H", "2"), ev(O.pitcherId, d1, "OUTS", "18"), ev(O.pitcherId, d1, "K_P", "7"), ev(O.pitcherId, d1, "GS", "1"),
      // The stray arm's single from P counts zero; his 15 outs count, both days.
      ev("ps-arm", d1, "OUTS", "15"), ev("ps-arm", d1, "H", "1"), ev("ps-arm", d2, "H", "1", 2), ev("ps-arm", d2, "OUTS", "3", 2),
      // d2, Ohtani in UTIL: his homer counts and so does his relief inning (pitching from a hitter seat still scores).
      ev(O.hitterId, d2, "HR", "1", 2), ev(O.pitcherId, d2, "OUTS", "3", 2),
      ev("ps-bat", d1, "HR", "1"),
    ]);
    const expected = (18 + 7) + 15 + 3 + 4 + 3; // 50
    const [row] = await previewWeek(d, league.id, 1);
    assert.equal(row.result.a, expected, "the matchup counts no hitting from SP or P");
    assert.equal(row.result.b, 4);
    const { lines } = await teamCountedLines(d, league, A.id, [d1, d2], today);
    assert.equal(pointsScore(sumStatLines(Array.from(lines.values())), weights), expected, "My Team totals agree with the matchup");
    assert.deepEqual(lines.get("ps-arm"), { OUTS: 18 }, "the stray pitcher keeps only his pitching");
    assert.deepEqual(lines.get(O.hitterId), { HR: 1 }, "Ohtani's d1 hitting from SP is gone, his d2 homer from UTIL stays");
    await client.close?.();
  });
}
