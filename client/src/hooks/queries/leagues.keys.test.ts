/**
 * Pins the exact URL strings (query-string order included) the league hooks
 * issue. These MUST stay byte-identical to what the call sites built by hand
 * before hooks/queries existed — the cache key IS the URL, so a drift here
 * silently splits caches or breaks prefix invalidations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { leagueKeys, leagueUrls, leagueKeyPredicates } from "./leagues.keys";

const ID = "3f1c2a9e-0000-4000-8000-abcdefabcdef";

test("list/grades/detail keys are the bare URLs", () => {
  assert.deepEqual(leagueKeys.list(), ["/api/leagues"]);
  assert.deepEqual(leagueKeys.grades(), ["/api/leagues/grades"]);
  assert.deepEqual(leagueKeys.detail(ID), [`/api/leagues/${ID}`]);
});

test("per-league resource keys", () => {
  assert.deepEqual(leagueKeys.roster(ID), [`/api/leagues/${ID}/roster`]);
  assert.deepEqual(leagueKeys.myRoster(ID), [`/api/leagues/${ID}/my-roster`]);
  assert.deepEqual(leagueKeys.rosteredPlayers(ID), [`/api/leagues/${ID}/rostered-players`]);
  assert.deepEqual(leagueKeys.tradeRoster(ID), [`/api/leagues/${ID}/trade-roster`]);
  assert.deepEqual(leagueKeys.cap(ID), [`/api/leagues/${ID}/cap`]);
  assert.deepEqual(leagueKeys.draftSetup(ID), [`/api/leagues/${ID}/draft-setup`]);
  // The live draft feed: the same key as ever, and its own key for an admin's free preview.
  assert.deepEqual(leagueKeys.liveDraft(ID), [`/api/leagues/${ID}/live-draft`]);
  assert.deepEqual(leagueKeys.liveDraft(ID, true), [`/api/leagues/${ID}/live-draft?asFree=1`]);
  // An admin's DraftMachine Preview off switch, alone and with the free preview.
  assert.deepEqual(leagueKeys.liveDraft(ID, false, true), [`/api/leagues/${ID}/live-draft?previewOff=1`]);
  assert.deepEqual(leagueKeys.liveDraft(ID, true, true), [`/api/leagues/${ID}/live-draft?asFree=1&previewOff=1`]);
  assert.deepEqual(leagueKeys.trades(ID), [`/api/leagues/${ID}/trades`]);
  assert.deepEqual(leagueKeys.assessment(ID), [`/api/leagues/${ID}/assessment`]);
  assert.deepEqual(leagueKeys.tradeGrades(ID), [`/api/leagues/${ID}/trade-grades`]);
  assert.deepEqual(leagueKeys.standings(ID), [`/api/leagues/${ID}/standings`]);
  assert.deepEqual(leagueKeys.categoryRankings(ID), [`/api/leagues/${ID}/category-rankings`]);
  assert.deepEqual(leagueKeys.syncStatus(ID), [`/api/leagues/${ID}/sync-status`]);
  assert.deepEqual(leagueKeys.morningBrief(ID), [`/api/leagues/${ID}/morning-brief`]);
  assert.deepEqual(leagueKeys.playoffOdds(ID), [`/api/leagues/${ID}/playoff-odds`]);
  assert.deepEqual(leagueKeys.waiverAssistant(ID), [`/api/leagues/${ID}/waiver-assistant`]);
  assert.deepEqual(leagueKeys.historyTeams(ID), [`/api/leagues/${ID}/history/teams`]);
  assert.deepEqual(leagueKeys.historyBackfillStatus(ID), [`/api/leagues/${ID}/history/backfill-status`]);
  assert.deepEqual(leagueKeys.draftProfiles(ID), [`/api/leagues/${ID}/draft-profiles`]);
  assert.equal(leagueUrls.draftProfilesRefit(ID), `/api/leagues/${ID}/draft-profiles/refit`);
});

test("query-string builders keep the pre-hook param order", () => {
  assert.deepEqual(leagueKeys.powerRankings(ID, "consensus_dynasty"), [`/api/leagues/${ID}/power-rankings?mode=consensus_dynasty`]);
  // PowerRankingsBarChart: `&topN=` only when topN > 0
  assert.deepEqual(leagueKeys.powerRankings(ID, "consensus_dynasty", 0), [`/api/leagues/${ID}/power-rankings?mode=consensus_dynasty`]);
  assert.deepEqual(leagueKeys.powerRankings(ID, "consensus_dynasty", 8), [`/api/leagues/${ID}/power-rankings?mode=consensus_dynasty&topN=8`]);
  assert.deepEqual(leagueKeys.positionPowerRankings(ID, "consensus_redraft"), [`/api/leagues/${ID}/power-rankings/positions?mode=consensus_redraft`]);
  assert.deepEqual(leagueKeys.categoryBreakdown(ID, "t1", "R (a/b)"), [`/api/leagues/${ID}/category-breakdown?teamId=t1&category=R%20(a%2Fb)`]);
  assert.deepEqual(leagueKeys.projections(ID, { lineup: "optimal", streaming: "off" }), [`/api/leagues/${ID}/projections?lineup=optimal&streaming=off`]);
  assert.deepEqual(leagueKeys.recordBook(ID, false), [`/api/leagues/${ID}/record-book?includeIrregular=false`]);
  assert.deepEqual(leagueKeys.historyPowerRankings(ID, "consensus_dynasty"), [`/api/leagues/${ID}/history/power-rankings?mode=consensus_dynasty`]);
  assert.deepEqual(leagueKeys.historyRosterDates(ID, "Team%20A"), [`/api/leagues/${ID}/history/roster/Team%20A/dates`]);
  assert.deepEqual(leagueKeys.historyRosterSnapshot(ID, "Team%20A", "2026-08-01"), [`/api/leagues/${ID}/history/roster/Team%20A?date=2026-08-01`]);
  assert.deepEqual(leagueKeys.historyRosterDiff(ID, "Team%20A", "2026-07-01", "2026-08-01"), [`/api/leagues/${ID}/history/roster/Team%20A/diff?from=2026-07-01&to=2026-08-01`]);
  // The league look's reads: no week = the current week; the team key is encoded.
  assert.deepEqual(leagueKeys.matchups(ID), [`/api/leagues/${ID}/matchups`]);
  assert.deepEqual(leagueKeys.matchups(ID, 22), [`/api/leagues/${ID}/matchups?week=22`]);
  assert.deepEqual(leagueKeys.teamStats(ID, "469.l.1.t.3", "last14"), [`/api/leagues/${ID}/team-stats?team=469.l.1.t.3&span=last14`]);
});

test("free-agents: canonical order sortBy,page,limit[,excludeDraftees]", () => {
  // FreeAgents.tsx list (defaults)
  assert.deepEqual(leagueKeys.freeAgents(ID, { page: 2 }), [`/api/leagues/${ID}/free-agents?sortBy=dynastyRank&page=2&limit=25`]);
  // ActionCenter
  assert.deepEqual(leagueKeys.freeAgents(ID, { limit: 50 }), [`/api/leagues/${ID}/free-agents?sortBy=dynastyRank&page=1&limit=50`]);
  // FreeAgents.tsx prefetch with FYPD guard
  assert.deepEqual(
    leagueKeys.freeAgents(ID, { sortBy: "adp", page: 3, limit: 25, excludeDraftees: true }),
    [`/api/leagues/${ID}/free-agents?sortBy=adp&page=3&limit=25&excludeDraftees=1`],
  );
  // WaiverPanel (was `sortBy,limit,page`; converged onto the canonical order)
  assert.deepEqual(leagueKeys.freeAgents(ID, { sortBy: "dynastyRank", limit: 8, page: 1 }), [`/api/leagues/${ID}/free-agents?sortBy=dynastyRank&page=1&limit=8`]);
  assert.deepEqual(leagueKeys.freeAgents(ID, { limit: 8, excludeDraftees: false }), [`/api/leagues/${ID}/free-agents?sortBy=dynastyRank&page=1&limit=8`]);
  // Server-side search and filters: appended after the canonical params, only when set
  assert.deepEqual(
    leagueKeys.freeAgents(ID, { q: "", position: "all", team: "all" }),
    [`/api/leagues/${ID}/free-agents?sortBy=dynastyRank&page=1&limit=25`],
  );
  assert.deepEqual(
    leagueKeys.freeAgents(ID, { sortBy: "staffRank", excludeDraftees: true, q: "de la cruz", position: "SS", team: "CIN", mlbLeague: "NL", prospectFilter: "non-prospects" }),
    [`/api/leagues/${ID}/free-agents?sortBy=staffRank&page=1&limit=25&excludeDraftees=1&q=de%20la%20cruz&position=SS&team=CIN&mlbLeague=NL&prospectFilter=non-prospects`],
  );
});

test("mutation URLs", () => {
  assert.equal(leagueUrls.sync(ID), `/api/leagues/${ID}/sync`);
  assert.equal(leagueUrls.makeDefault(ID), `/api/leagues/${ID}/default`);
  assert.equal(leagueUrls.setType(ID), `/api/leagues/${ID}/type`);
  assert.equal(leagueUrls.setUserTeam(ID, "r9"), `/api/leagues/${ID}/roster/r9/set-user-team`);
  assert.equal(leagueUrls.scoringSettings(ID), `/api/leagues/${ID}/scoring-settings`);
  assert.equal(leagueUrls.historyBackfill(ID), `/api/leagues/${ID}/history/backfill`);
  assert.equal(leagueUrls.historySync(ID), `/api/leagues/${ID}/history/sync`);
  assert.equal(leagueUrls.yahooAddUrl(ID, "p 1", "Ohtani, S"), `/api/leagues/${ID}/yahoo-add-url?playerId=p%201&name=Ohtani%2C%20S`);
  assert.equal(leagueUrls.capSettings(ID), `/api/leagues/${ID}/cap/settings`);
  assert.equal(leagueUrls.capKeepers(ID), `/api/leagues/${ID}/cap/keepers`);
  assert.equal(leagueUrls.capContracts(ID), `/api/leagues/${ID}/cap/contracts`);
  assert.equal(leagueUrls.capContract(ID, "c1"), `/api/leagues/${ID}/cap/contracts/c1`);
  assert.equal(leagueUrls.capContractCut(ID, "c1"), `/api/leagues/${ID}/cap/contracts/c1/cut`);
  assert.equal(leagueUrls.capAdjustments(ID), `/api/leagues/${ID}/cap/adjustments`);
  assert.equal(leagueUrls.capAdjustment(ID, "a1"), `/api/leagues/${ID}/cap/adjustments/a1`);
  assert.equal(leagueUrls.capAdvance(ID), `/api/leagues/${ID}/cap/advance`);
  assert.equal(leagueUrls.capAudit(ID), `/api/leagues/${ID}/cap/audit?limit=100`);
  assert.equal(leagueUrls.capAudit(ID, 50), `/api/leagues/${ID}/cap/audit?limit=50`);
});

test("keys are the URL as a one-element tuple (default queryFn contract)", () => {
  for (const [name, fn] of Object.entries(leagueKeys)) {
    const k = (fn as (...a: string[]) => readonly string[])(ID, "x", "y", "z");
    assert.equal(k.length, 1, `${name} must be a 1-tuple`);
    assert.equal(typeof k[0], "string", `${name}[0] must be a URL string`);
    assert.ok(k[0].startsWith("/api/leagues"), `${name} must live under /api/leagues`);
  }
});

test("prefix predicates match what the inline predicates matched", () => {
  const other = "0e0e0e0e-1111-4222-8333-444444444444";
  assert.equal(leagueKeyPredicates.any(["/api/leagues"]), true);
  assert.equal(leagueKeyPredicates.any(["/api/leagues/grades"]), true);
  assert.equal(leagueKeyPredicates.any([`/api/leagues/${ID}/roster`]), true);
  assert.equal(leagueKeyPredicates.any(["/api/players?mode=dynasty"]), false);
  assert.equal(leagueKeyPredicates.any([{ not: "a string" }]), false);

  const mine = leagueKeyPredicates.league(ID);
  assert.equal(mine([`/api/leagues/${ID}`]), true);
  assert.equal(mine([`/api/leagues/${ID}/power-rankings?mode=consensus_dynasty`]), true);
  assert.equal(mine(["/api/leagues"]), false);
  assert.equal(mine([`/api/leagues/${other}/roster`]), false);

  const hist = leagueKeyPredicates.leagueHistory(ID);
  assert.equal(hist([`/api/leagues/${ID}/history/teams`]), true);
  assert.equal(hist([`/api/leagues/${ID}/history/backfill-status`]), true);
  assert.equal(hist([`/api/leagues/${ID}/sync-status`]), false);

  const proj = leagueKeyPredicates.leagueProjections(ID);
  assert.equal(proj([`/api/leagues/${ID}/projections?lineup=optimal&streaming=off`]), true);
  assert.equal(proj([`/api/leagues/${ID}/playoff-odds`]), false);
});
