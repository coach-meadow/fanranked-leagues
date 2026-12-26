import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { cloneLeague, renewLeague, renewalOf, unlinkRenewal, withNewLeagueStamps } from "./renewClone";
import { deleteLeague } from "./fun/commish";
import { seasonHistory } from "./rollover";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { resetSchemaProbe } from "./schemaProbe";
import { pickOpenFranchise } from "../../shared/hosted/join";
import { applySeasonPlan, seasonPlanProblem, DEFAULT_SEASON_PLAN } from "../../shared/hosted/seasonPlan";

let uniq = 10040;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("clone of a dynasty league leaves the old league's import, history, ledgers and locks behind and moves divisions to the new teams", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Keeper Dynasty", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "in_season", settings: {} }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "c", claimToken: `rc-da-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `rc-db-${uniq}`, draftPosition: 2 }]).returning();
  const settings = {
    keepers: { count: 3 }, importedFrom: { provider: "fantrax", leagueId: "fx1" }, history: { lastRollover: { season: 2025 } },
    keeperLedger: { p1: { seasons: 2 } }, contractNotices: { "2026": "2026-09-01" }, teamLocks: { [A.id]: { at: "2026-06-01" } },
    dues: { amount: 50, perTeam: { [A.id]: 25 }, partial: { [A.id]: 10 }, stripeAccountId: "acct_1ABCdef" },
    divisions: { names: ["East", "West"], assignments: { [A.id]: 0, [B.id]: 1 } },
  };
  await d.update(hostedLeagues).set({ settings }).where(eq(hostedLeagues.id, league.id));
  const c = await cloneLeague(d, { ...league, settings }, "c", { name: "Keeper Dynasty II", withTeams: true });
  const copy = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, c.id)))[0];
  for (const k of ["importedFrom", "history", "keeperLedger", "contractNotices", "teamLocks"]) assert.equal(copy.settings[k], undefined, k);
  assert.equal(copy.settings.keepers.count, 3);
  // KE12: the copy saves its own empty split and pays the final finish, as a new league does (newLeagueDues).
  assert.deepEqual(copy.settings.dues, { amount: 50, payouts: [], placesPay: "finish" }, "per-team amounts and the Stripe account stay behind");
  assert.equal(copy.settings.dues.stripeAccountId, undefined);
  const fr = await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, c.id)).orderBy(hostedFranchises.draftPosition);
  assert.deepEqual(copy.settings.divisions.names, ["East", "West"]);
  assert.deepEqual(copy.settings.divisions.assignments, { [fr[0].id]: 0, [fr[1].id]: 1 });
});

test("clone of a guillotine league into a new year drops last season's typed period dates; a same-year copy keeps them (X04)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const ranges = [{ startsOn: "2027-03-29", endsOn: "2027-06-27" }, { startsOn: "2027-06-28", endsOn: "2027-09-26" }];
  const settings = { guillotine: { enabled: true, ipPerWeek: 12, ranges }, calendar: { openingDay: "2027-03-29", seasonEnd: "2027-09-26" } };
  const [league] = await db.insert(hostedLeagues).values({ name: "Chopping Block", kind: "dynasty", leagueType: "redraft", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `rc-${uniq++}`, state: "offseason", settings }).returning();
  const copyOf = async (seasonYear: number) => {
    const c = await cloneLeague(db as unknown as HostedDb, league, "c", { name: `Chopping Block ${seasonYear}`, withTeams: false, seasonYear });
    return (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, c.id)))[0].settings as Record<string, unknown>;
  };
  const next = await copyOf(2028);
  assert.deepEqual(next.guillotine, { enabled: true, ipPerWeek: 12 });
  assert.deepEqual(next.calendar, { openingDay: "2028-03-29", seasonEnd: "2028-09-26" });
  assert.deepEqual((await copyOf(2027)).guillotine, settings.guillotine);
});

test("delete unlinks the renewal partner (WP10 10.10): the surviving league's renewedFrom or renewedTo pointing at the deleted one goes", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Bombs Away", kind: "long_ball", mode: "season", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings: { game: { kind: "long_ball" } } }).returning();
  await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "c", claimToken: `rc-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `rc-b-${uniq}`, draftPosition: 2 }]);
  const r = await renewLeague(d, league, "c");
  const old = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(renewalOf(old.settings).to?.id, r.id);
  // A partner whose link points elsewhere is left alone.
  assert.deepEqual(await unlinkRenewal(d, { id: "someone-else", settings: { renewedTo: { id: r.id, name: "x", seasonYear: 2027 } } }), []);
  assert.equal(renewalOf((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, r.id)))[0].settings).from?.id, league.id);
  // Deleting the old league clears renewedFrom on the new one; the new league itself stays.
  await deleteLeague(d, old, "c");
  assert.equal((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id))).length, 0);
  const next = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, r.id)))[0];
  assert.ok(next, "the renewed league survives");
  assert.equal(renewalOf(next.settings).from, null);
  assert.equal(next.settings.renewedFrom, undefined);
});

test("clone without teams (L-S6): a pick kind starts with the commissioner alone and grows on join", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Daily Picks", kind: "one_and_done", mode: "postseason", commissionerUserId: "c", teamCount: 5, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings: { game: {} } }).returning();
  const c = await cloneLeague(d, league, "c", { name: "Daily Picks II", withTeams: false });
  assert.equal(c.teams, 1);
});

test("clone without teams (L-S6): a legacy league with no kind is a dynasty league and keeps its seats", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Old Keepers", kind: "dynasty", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings: {} }).returning();
  // An older row read before kind had a default arrives without one; the copy takes the column default (dynasty).
  const c = await cloneLeague(d, { ...league, kind: undefined }, "c", { name: "Old Keepers II", withTeams: false });
  assert.equal(c.teams, 3);
  const fr = await d.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, c.id)).orderBy(hostedFranchises.draftPosition);
  assert.equal(pickOpenFranchise(fr).ok, true, "the copy is joinable");
});

test("clone is one transaction (LC-05): a team that fails to copy leaves no half-made league behind", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Halfway", kind: "playoff_draft", mode: "postseason", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings: { game: {} } }).returning();
  await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "c", claimToken: `rc-h1-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Boom", userId: "u2", claimToken: `rc-h2-${uniq}`, draftPosition: 2 }]);
  await client.exec(`create function refuse_boom() returns trigger language plpgsql as $$ begin if new.name = 'Boom' and new.league_id <> '${league.id}' then raise exception 'boom'; end if; return new; end $$;
    create trigger refuse_boom before insert on hosted_franchises for each row execute function refuse_boom();`);
  await assert.rejects(cloneLeague(d, league, "c", { name: "Halfway II", withTeams: true }), /boom/);
  assert.deepEqual((await d.select({ name: hostedLeagues.name }).from(hostedLeagues)).map((l: any) => l.name), ["Halfway"], "no copy league");
  assert.equal((await d.select().from(hostedFranchises)).length, 2, "no copied teams");
});

test("clone keeps the playoff setup and clears last season's bracket (KE5)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const playoffs = { teams: 6, weeksPerRound: 1, reseed: true, consolation: true, seeds: { x: 1 }, champion: "x", runnerUp: "y", places: { x: 1 }, sidePending: true };
  const [league] = await d.insert(hostedLeagues).values({ name: "Bracket League", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings: { scoring: { format: "h2h_categories" }, playoffs } }).returning();
  const c = await cloneLeague(d, league, "c", { name: "Bracket League II", withTeams: false, seasonYear: 2027 });
  const copy = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, c.id)))[0];
  assert.equal(copy.settings.playoffs.teams, 6, "the copy starts a bracket");
  assert.equal(copy.settings.playoffs.weeksPerRound, 1);
  assert.equal(copy.settings.playoffs.reseed, true);
  assert.equal(copy.settings.playoffs.consolation, true);
  assert.deepEqual([copy.settings.playoffs.seeds, copy.settings.playoffs.champion, copy.settings.playoffs.runnerUp, copy.settings.playoffs.places, copy.settings.playoffs.sidePending], [{}, null, null, {}, false]);
});

test("clone copies the league's rules from an allow-list, runs today's new-league rules, and leaves per-team state behind (KE12)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Old Rules", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings: {} }).returning();
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "c", claimToken: `rc-ka-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `rc-kb-${uniq}`, draftPosition: 2 }]).returning();
  const settings = {
    scoring: { format: "roto_5x5" }, roster: { slots: { C: 1, BN: 3 } }, rules: { roster: { twoWay: "one" } }, waivers: { mode: "faab", lastRunAt: "2026-09-01" },
    keepers: { count: 2, cutSeason: 2026, cutAt: "2026-03-01", releaseSeason: 2026 }, cap: { luxuryTaxBooked: { "2026": true } },
    legality: { enforcement: { roster_over: "block_moves" }, allowIllegal: true, issues: [{ franchiseId: A.id }], notifiedOn: { [A.id]: "2026-09-01" }, marks: { "2026-09-01": {} } },
    season: { offseasonAdds: true, manual: { mode: "offseason" } }, autoStart: { default: true, [A.id]: false }, setup: { via: "wizard", rosters: "draft", at: "2026-01-01" },
    cantDrop: { players: [{ playerId: "p1" }] }, commissioners: { co: ["u2"] }, waiverOrder: [A.id], tradeBlock: { [A.id]: { players: ["p1"] } }, watchlists: { "team:x": ["p1"] },
    demo: { kind: "demo" }, testDraft: true, draftStart: { nudges: { unscheduled: ["2026-10-01"] } }, injuryTags: { p1: { key: "suspended" } }, ruleHistory: { x: [] },
  };
  const c = await cloneLeague(d, { ...league, settings }, "c", { name: "Old Rules II", withTeams: true, withManagers: false });
  const s = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, c.id)))[0].settings;
  assert.deepEqual([s.scoring, s.roster], [settings.scoring, settings.roster]);
  for (const k of ["cantDrop", "commissioners", "waiverOrder", "tradeBlock", "watchlists", "demo", "testDraft", "draftStart", "injuryTags", "ruleHistory"]) assert.equal(s[k], undefined, k);
  assert.deepEqual(s.legality, { enforcement: { roster_over: "block_moves" }, allowIllegal: true }, "the commissioner's enforcement, not the sweep's books");
  assert.deepEqual(s.season, { offseasonAdds: true });
  assert.deepEqual(s.autoStart, { default: true });
  assert.deepEqual(s.setup, { via: "wizard", rosters: "draft" });
  assert.deepEqual(s.keepers, { count: 2 }, "last season's cut marks stay behind");
  assert.deepEqual(s.cap, {}, "the luxury-tax book stays behind");
  // Today's new-league rules (newLeagueRules, NEW_LEAGUE_REVIEW, newLeagueDues).
  assert.equal(s.rules.roster.twoWay, "one", "the league's own Two-Way Players rule carries, as its rosters do");
  assert.equal(withNewLeagueStamps({ rules: {} }).rules.roster.twoWay, "one", "a league that never stored the rule reads as one player and renews as one");
  assert.equal(withNewLeagueStamps({ rules: { roster: { twoWay: "two" } } }).rules.roster.twoWay, "two");
  assert.deepEqual([s.rules.roster.na, s.rules.roster.taxi], [{ fits: "inactive_list" }, { fits: "called_up_rookie" }]);
  assert.deepEqual(s.trades, { review: "window", windowHours: 24 });
  assert.deepEqual(s.dues, { payouts: [], placesPay: "finish" });
  // Co-commissioners carry with the managers they are.
  const withManagers = await cloneLeague(d, { ...league, settings }, "c", { name: "Old Rules III", withTeams: true, withManagers: true });
  assert.deepEqual((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, withManagers.id)))[0].settings.commissioners, { co: ["u2"] });
  // A stored trade review stays as the league set it.
  const kept = await cloneLeague(d, { ...league, settings: { ...settings, trades: { review: "none" } } }, "c", { name: "Old Rules IV", withTeams: false });
  assert.deepEqual((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, kept.id)))[0].settings.trades, { review: "none" });
});

test("clone into a new year moves the plan's custom dates and applies the plan for that year (KE10)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const plan = { ...DEFAULT_SEASON_PLAN, end: "custom", endDate: "2026-09-13" };
  const base = { scoring: { format: "h2h_points" }, playoffs: { teams: 2, weeksPerRound: 1 }, schedule: { plan } };
  const settings = { ...base, calendar: (applySeasonPlan(base, 2026) as any).sections.calendar };
  const [league] = await d.insert(hostedLeagues).values({ name: "Planned", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `rc-${uniq++}`, state: "offseason", settings }).returning();
  const c = await cloneLeague(d, league, "c", { name: "Planned II", withTeams: false, seasonYear: 2027 });
  const s = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, c.id)))[0].settings;
  assert.equal(s.schedule.plan.endDate, "2027-09-13");
  assert.equal(seasonPlanProblem(s.schedule.plan, s.playoffs, 2027, { h2h: true }), null, "the copy's plan saves in 2027");
  assert.deepEqual(s.calendar, { ...settings.calendar, ...(applySeasonPlan({ ...base, schedule: { plan: { ...plan, endDate: "2027-09-13" } } }, 2027) as any).sections.calendar });
});
