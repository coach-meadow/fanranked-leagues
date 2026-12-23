/**The invite page gives the league's Discord server invite only to a signed-in reader who
 * runs a team in the league. The page is public and a public league lists its code, so a stranger, a signed-out reader
 * or someone about to join reads no invite. The Discord connection is mocked (server/discord/guild.ts with every real
 * export kept), as a connected server with an invite.
 *
 * Run with --experimental-test-module-mocks.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";

const real = await import("../discord/guild");
let asked = 0;
mock.module("../discord/guild.ts", {
  namedExports: {
    ...real,
    guildConnection: async () => ({ status: "connected", guildName: "Pine Tar Server", channels: { league: "1" } }),
    ensureInviteUrl: async () => { asked++; return "https://discord.gg/abc123"; },
  },
});

const { hostedLeagues, hostedFranchises } = await import("../../shared/models/hostedLeagues");
const { hostedTeamManagers } = await import("../../shared/models/hostedTeamManagers");
const { invitePreview } = await import("./invitePreview");
const { resetSchemaProbe } = await import("./schemaProbe");

test("the Discord invite reaches a reader who runs a team here (owner or co-manager), never a stranger or a signed-out reader", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb({ coManagers: true });
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Discord League", kind: "dynasty", leagueType: "keeper", commissionerUserId: "owner", teamCount: 3, seasonYear: 2027, inviteCode: "disc-ij4", state: "predraft", visibility: "public", settings: {} }).returning();
  const fr = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Owner Team", userId: "owner", claimToken: "ij4-1", draftPosition: 1 },
    { leagueId: league.id, name: "Bob Team", userId: "bob", claimToken: "ij4-2", draftPosition: 2 },
    { leagueId: league.id, name: "Open Team", userId: null, claimToken: "ij4-3", draftPosition: 3 },
  ]).returning();
  await d.insert(hostedTeamManagers).values({ leagueId: league.id, franchiseId: fr[1].id, userId: "cora", addedBy: "bob" });

  asked = 0;
  assert.equal((await invitePreview(d, league, {})).discord, null, "signed out");
  assert.equal((await invitePreview(d, league, { userId: "stranger" })).discord, null, "a signed-in stranger");
  assert.equal((await invitePreview(d, league, { userId: "stranger", claimToken: "ij4-3" })).discord, null, "on an open team's claim link");
  assert.equal(asked, 0, "no invite is even looked up for them");
  assert.deepEqual((await invitePreview(d, league, { userId: "bob" })).discord, { guildName: "Pine Tar Server", inviteUrl: "https://discord.gg/abc123" });
  assert.deepEqual((await invitePreview(d, league, { userId: "cora" })).discord?.inviteUrl, "https://discord.gg/abc123", "a co-manager runs the team too");
});
