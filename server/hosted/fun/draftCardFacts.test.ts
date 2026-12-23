/** The player card inside a draft: who drafted him, the move hold, tags and his next postseason game. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections } from "../../../shared/models/hostedLeagues";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import { defaultGameSettings } from "./kinds";
import { draftCardFacts, holdsMoves, nextGameFor, pickLabel, roundWords, type DraftCardFacts } from "./draftCardFacts";
import { draftOwnership } from "./playerProfile";

let uniq = 9300;
async function seed(db: any, kind = "playoff_draft", status = "active") {
  const [league] = await db.insert(hostedLeagues).values({
    name: "CSCC Test", commissionerUserId: "host", teamCount: 3, seasonYear: 2026, inviteCode: `dc-${uniq++}`, state: "predraft", kind, mode: "postseason",
    settings: { game: defaultGameSettings(kind as any, "postseason") },
  }).returning();
  const frs = await db.insert(hostedFranchises).values([
    { leagueId: league.id, name: "The Duke", userId: "a", claimToken: `c-${uniq++}`, draftPosition: 1 },
    { leagueId: league.id, name: "T2theC", userId: "b", claimToken: `c-${uniq++}`, draftPosition: 2 },
    { leagueId: league.id, name: "Mrnak", userId: "c", claimToken: `c-${uniq++}`, draftPosition: 3 },
  ]).returning();
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "live", status, rounds: 12, pickClockSeconds: 60, draftOrder: frs.map((f: any) => f.id) }).returning();
  return { league, frs, draft };
}

test("pure: pick label, round words, the move hold by kind and status", () => {
  assert.equal(pickLabel(2, 3), "2.03");
  assert.equal(pickLabel(12, 11), "12.11");
  assert.equal(roundWords("WC"), "Wild Card");
  assert.equal(roundWords(null), null);
  assert.equal(holdsMoves("playoff_draft", "scheduled"), true, "a Playoff Draft league has no free agents before its draft");
  assert.equal(holdsMoves("playoff_draft", "complete"), false);
  assert.equal(holdsMoves("dynasty", "scheduled"), false, "a dynasty league with a rookie draft on the calendar still adds");
  assert.equal(holdsMoves("dynasty", "active"), true);
});

test("pure: next game prefers the postseason game and names the opposing probable", () => {
  const rows: any[] = [
    { gamePk: 1, gameDate: "2026-09-30", gameType: "F", seriesRound: "WC", homeTeamId: 135, awayTeamId: 147, homeAbbrev: "SD", awayAbbrev: "NYY", startUtc: new Date("2026-09-30T23:08:00Z"), status: "Scheduled", homeProbableMlbam: 605483, awayProbableMlbam: 608331 },
    { gamePk: 2, gameDate: "2026-09-29", gameType: "F", seriesRound: "WC", homeTeamId: 135, awayTeamId: 147, homeAbbrev: "SD", awayAbbrev: "NYY", startUtc: new Date("2026-09-29T23:08:00Z"), status: "Final", homeProbableMlbam: null, awayProbableMlbam: null },
  ];
  const g = nextGameFor(rows, 147, new Map([["605483", "Michael King"]]));
  assert.equal(g?.round, "WC"); assert.equal(g?.opp, "SD"); assert.equal(g?.home, false);
  assert.equal(g?.probable, "Michael King", "the card names the pitcher he faces, not his own starter");
  assert.equal(g?.date, "2026-09-30", "a final game is skipped");
  assert.equal(nextGameFor(rows, null, new Map()), null);
});

test("card ownership: draft picks stand in for owners, the hold turns Add off, a rostered player keeps his owner", () => {
  const facts = (picks: any[], inProgress = true): DraftCardFacts => ({ draftId: "d", status: inProgress ? "active" : "complete", inProgress, picks, tags: { onIl: false, prospect: false }, nextGame: null });
  const empty = { owners: [], owner: null, canAdd: true };
  const pk = (id: string, name: string) => ({ franchiseId: id, franchiseName: name, round: 1, slotInRound: 1, pickNo: 1, madeBy: "user" });
  const a = draftOwnership(empty, facts([pk("f2", "T2theC")]), "f1");
  assert.equal(a.owner?.franchiseName, "T2theC"); assert.equal(a.canAdd, false);
  const mine = draftOwnership(empty, facts([pk("f2", "T2theC"), pk("f1", "The Duke")]), "f1");
  assert.equal(mine.owner?.franchiseId, "f1", "with copies the viewer's own pick leads");
  assert.equal(draftOwnership(empty, facts([]), "f1").canAdd, false, "an available player is not added off the card mid-draft");
  assert.equal(draftOwnership(empty, facts([], false), "f1").canAdd, true);
  const rostered = { owners: [{ franchiseId: "f3", franchiseName: "Mrnak", slot: "bench" }], owner: { franchiseId: "f3", franchiseName: "Mrnak", slot: "bench" }, canAdd: false };
  assert.equal(draftOwnership(rostered, facts([pk("f2", "T2theC")], false), "f1").owner?.franchiseId, "f3");
  assert.deepEqual(draftOwnership(empty, null, "f1"), empty, "no draft, no change");
});
