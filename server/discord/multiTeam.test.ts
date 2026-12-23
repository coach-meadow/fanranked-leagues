import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../hosted/testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { resetSchemaProbe } from "../hosted/schemaProbe";
import { blockOf } from "../hosted/tradeBlock";
import { eq } from "drizzle-orm";
import { runCommand, runComponent, matchOwnedTeam, TEAM_COMMANDS } from "./actions";
import { COMMANDS } from "./commands";

test("every command that acts for a team takes an optional team option, after the required ones", () => {
  for (const name of TEAM_COMMANDS) {
    const c = COMMANDS.find((x) => x.name === name) as any;
    assert.ok(c, name);
    const opts: any[] = c.options ?? [];
    const team = opts.find((o) => o.name === "team");
    assert.ok(team, `${name} has a team option`);
    assert.equal(team.required, false);
    // Discord rejects a required option after an optional one.
    const firstOptional = opts.findIndex((o) => !o.required);
    assert.ok(opts.slice(firstOptional).every((o) => !o.required), name);
  }
  // /roster's team option is any team in the league, and stays as it was.
  assert.equal((COMMANDS.find((c) => c.name === "roster") as any).options[0].name, "team");
});

test("matchOwnedTeam: exact name, then partial, ignoring case, or the id; nothing for someone else's team", () => {
  const owned = [{ id: "f1", name: "Aces" }, { id: "f2", name: "Zeds of Summer" }];
  assert.equal(matchOwnedTeam(owned, "aces")?.id, "f1");
  assert.equal(matchOwnedTeam(owned, "summer")?.id, "f2");
  assert.equal(matchOwnedTeam(owned, "f2")?.id, "f2");
  assert.equal(matchOwnedTeam(owned, "Bats"), null);
  assert.equal(matchOwnedTeam(owned, "  "), null);
});

test("Discord commands: a manager with two teams is asked which, names one with team:, and the card's buttons act for it", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await (db as any).insert(hostedLeagues).values({
    name: "Two Team Dynasty", kind: "dynasty", commissionerUserId: "commish", teamCount: 3, seasonYear: 2027,
    inviteCode: "disc-multi-1", state: "in_season", visibility: "private", settings: { membership: { multiTeam: true } },
  }).returning();
  const [aces] = await (db as any).insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "u1", claimToken: "dm-1", draftPosition: 1 }).returning();
  const [zeds] = await (db as any).insert(hostedFranchises).values({ leagueId: league.id, name: "Zeds", userId: "u1", claimToken: "dm-2", draftPosition: 2 }).returning();
  await (db as any).insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: "dm-3", draftPosition: 3 });
  const ctx = (data: any, message?: any) => ({
    db: db as any, site: "https://league.example.com", guildLeagueId: league.id,
    link: { userId: "u1", discordUserId: "d1", username: "jd", globalName: null, avatarUrl: null, dmChannelId: null, dmClosedAt: null, linkedAt: new Date() },
    discordUser: { id: "d1", username: "jd" },
    interaction: { id: "i", token: "t", type: 2, application_id: "a", guild_id: "g", data, message } as any,
  });

  // No team named: the reply lists both teams and how to pick.
  const ask = await runCommand(ctx({ name: "block", options: [] }) as any);
  assert.match(String(ask.content), /You run 2 teams in Two Team Dynasty: Aces, Zeds\. Run \/block again with team:/);

  // A team that is not theirs: refused with their own names.
  const miss = await runCommand(ctx({ name: "block", options: [{ name: "team", type: 3, value: "Bats" }] }) as any);
  assert.match(String(miss.content), /do not run a team called "Bats".*Your teams: Aces, Zeds\./);

  // team: Zeds opens Zeds's block.
  const card = await runCommand(ctx({ name: "block", options: [{ name: "team", type: 3, value: "zeds" }] }) as any);
  assert.equal(card.embeds?.[0]?.title, "Zeds: trade block");

  // The card's Wants submit writes to Zeds, not the first team.
  const res = await runComponent(ctx({ custom_id: `block:wants:${league.id}`, components: [{ components: [{ custom_id: "wants", value: "A closer" }] }] }) as any, { kind: "block", action: "wants", id: league.id });
  assert.equal(res.edit?.embeds?.[0]?.title, "Zeds: trade block");
  const [row] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(blockOf(row.settings, zeds.id).wants, "A closer");
  assert.equal(blockOf(row.settings, aces.id).wants, "");

  // Standings is league-wide: no question asked.
  const standings = await runCommand(ctx({ name: "standings", options: [] }) as any);
  assert.doesNotMatch(String(standings.content ?? ""), /You run 2 teams/);
});

test("Discord commands: a co-manager acts for the team they help run, as on the website and in the app", async () => {
  const { db } = await createTestDb({ coManagers: true });
  resetSchemaProbe();
  const { hostedTeamManagers } = await import("../../shared/models/hostedTeamManagers");
  const [league] = await (db as any).insert(hostedLeagues).values({
    name: "Co-Managed Dynasty", kind: "dynasty", commissionerUserId: "commish", teamCount: 2, seasonYear: 2027,
    inviteCode: "disc-co-1", state: "in_season", visibility: "private", settings: {},
  }).returning();
  const [aces] = await (db as any).insert(hostedFranchises).values({ leagueId: league.id, name: "Aces", userId: "owner", claimToken: "dc-1", draftPosition: 1 }).returning();
  await (db as any).insert(hostedFranchises).values({ leagueId: league.id, name: "Bats", userId: "u2", claimToken: "dc-2", draftPosition: 2 });
  await (db as any).insert(hostedTeamManagers).values({ leagueId: league.id, franchiseId: aces.id, userId: "helper", addedBy: "owner" });
  const ctx = (data: any) => ({
    db: db as any, site: "https://league.example.com", guildLeagueId: league.id,
    link: { userId: "helper", discordUserId: "d9", username: "helper", globalName: null, avatarUrl: null, dmChannelId: null, dmClosedAt: null, linkedAt: new Date() },
    discordUser: { id: "d9", username: "helper" },
    interaction: { id: "i", token: "t", type: 2, application_id: "a", guild_id: "g", data } as any,
  });
  const card = await runCommand(ctx({ name: "block", options: [] }) as any);
  assert.equal(card.embeds?.[0]?.title, "Aces: trade block", String(card.content ?? ""));
});
