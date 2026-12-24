/**
 * League chat's I/O (server/hosted/leagueChat.ts) on the pglite test database: a reaction set that loses a race to
 * another member's write reads again rather than writing over it, the website's toggle writes as it always has, and a
 * message saved under a caller's id. Nothing here touches the real database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { LEAGUE_CHAT_REACTIONS } from "../../shared/hosted/leagueChat";
import { loadMembership } from "./membership";
import { chatMessage, leagueChatRead, postLeagueChat, reactToLeagueChat } from "./leagueChat";

const { db, client } = await createTestDb();
const d: any = db;
const [UP] = LEAGUE_CHAT_REACTIONS;
const rows = (r: any): any[] => r?.rows ?? r ?? [];

const leagueId = rows(await d.execute(sql`insert into hosted_leagues (name, commissioner_user_id, team_count, season_year, invite_code, state, settings)
  values ('Chat Unit', 'commish', 2, 2026, 'chat-unit', 'in_season', '{}'::jsonb) returning id`))[0].id as string;
for (const [i, owner] of ["sam", "bob"].entries()) {
  await d.execute(sql`insert into hosted_franchises (league_id, name, user_id, claim_token, draft_position) values (${leagueId}::uuid, ${`Team ${owner}`}, ${owner}, ${`unit-${i}`}, ${i + 1})`);
}
const line = async (body: string) => rows(await d.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body) values (${leagueId}::uuid, 'bob', 'Team bob', ${body}) returning id`))[0].id as string;
const reactionsOf = async (id: string) => rows(await d.execute(sql`select reactions from hosted_league_chat where id = ${id}::uuid`))[0].reactions;

/** The test database with one write slipped in just before the next chat update: another member reacting at that moment. */
function racingDb(messageId: string, reactions: Record<string, string[]>) {
  let pending = true;
  return new Proxy(d, {
    get(target, key) {
      if (key === "update" && pending) {
        pending = false;
        // Queued on the same client ahead of the update about to be built, so it lands between the read and the write.
        void client.query("update hosted_league_chat set reactions = $1::jsonb where id = $2", [JSON.stringify(reactions), messageId]);
      }
      const v = target[key];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

test("a set that loses a race reads again: both reactions land", async () => {
  const id = await line("race me");
  const out = await reactToLeagueChat(racingDb(id, { [UP]: ["bob"] }), { leagueId, messageId: id, userId: "sam", emoji: UP, on: true });
  assert.deepEqual(out, { reactions: { [UP]: ["bob", "sam"] }, changed: true });
  assert.deepEqual(await reactionsOf(id), { [UP]: ["bob", "sam"] });
});

test("a set that finds the race already did its work writes nothing more", async () => {
  const id = await line("already there");
  const out = await reactToLeagueChat(racingDb(id, { [UP]: ["sam"] }), { leagueId, messageId: id, userId: "sam", emoji: UP, on: true });
  assert.deepEqual(out, { reactions: { [UP]: ["sam"] }, changed: false });
});

test("the website's toggle writes what it read and flipped, as it always has", async () => {
  const id = await line("toggle me");
  const out = await reactToLeagueChat(d, { leagueId, messageId: id, userId: "sam", emoji: UP, on: "toggle" });
  assert.deepEqual(out.reactions, { [UP]: ["sam"] });
  assert.deepEqual((await reactToLeagueChat(d, { leagueId, messageId: id, userId: "sam", emoji: UP, on: "toggle" })).reactions, {});
  assert.deepEqual(await reactionsOf(id), {});
});

test("a message saves under the caller's id, signed with the team name, and reads back only in its league", async () => {
  const m = (await loadMembership(d, leagueId, "sam"))!;
  const id = randomUUID();
  const { message } = await postLeagueChat(d, m, "sam", "  saved under my id  ", { id });
  assert.deepEqual([message.id, message.body, message.displayName, message.userId], [id, "saved under my id", "Team sam", "sam"]);
  assert.equal((await chatMessage(d, leagueId, id))?.body, "saved under my id");
  assert.equal(await chatMessage(d, randomUUID(), id), null, "another league reads it as not there");
});

test("the website's read names each line's team, so the chat shows its picture; Fantasy Baseball Leagues's lines and strangers have none", async () => {
  const m = (await loadMembership(d, leagueId, "sam"))!;
  const teamOf = (owner: string) => m.franchises.find((f) => f.userId === owner)!.id;
  await d.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body) values (${leagueId}::uuid, 'system', 'Fantasy Baseball Leagues', 'a result'), (${leagueId}::uuid, 'gone', 'Old Team', 'left the league')`);
  const bob = await line("from bob");
  const read = await leagueChatRead(d, m);
  assert.equal(read.find((r) => r.id === bob)!.franchiseId, teamOf("bob"));
  assert.equal(read.find((r) => r.userId === "sam")!.franchiseId, teamOf("sam"));
  assert.deepEqual(read.filter((r) => ["system", "gone"].includes(r.userId)).map((r) => r.franchiseId), [null, null]);
});
