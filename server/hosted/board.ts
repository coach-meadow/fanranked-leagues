/**
 * League message board and polls (dynasty build plan 7.1). Threads with
 * replies, pinned threads first, an optional poll on a thread with one or
 * many votes per member, commissioner pin and delete. Probed on 0070.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedBoardPosts, hostedBoardVotes, BOARD_TABLE } from "../../shared/models/hostedBoard";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { assertMayPost } from "./chatSuspension";
import { validatePost, normalizePoll, pollOpen, tallyPoll, type Poll } from "@shared/hosted/board";

export const boardOn = (db: HostedDb) => tableExists(db, BOARD_TABLE);

const NO_ONE: ReadonlySet<string> = new Set();

export interface Actor { userId: string; displayName: string | null; isCommissioner: boolean }

export interface ThreadRow { id: string; title: string | null; body: string; userId: string; displayName: string | null; pinned: boolean; poll: (Poll & { open: boolean; tally: ReturnType<typeof tallyPoll> }) | null; replies: number; lastAt: string; createdAt: string }

async function pollView(db: HostedDb, post: typeof hostedBoardPosts.$inferSelect, me: string | null, nowMs: number) {
  if (!post.poll) return null;
  const votes = await db.select({ userId: hostedBoardVotes.userId, optionIdx: hostedBoardVotes.optionIdx }).from(hostedBoardVotes).where(eq(hostedBoardVotes.postId, post.id));
  const poll = post.poll as Poll;
  return { ...poll, open: pollOpen(poll, nowMs), tally: tallyPoll(poll, votes, me) };
}

/** Threads, pinned first then newest activity. `hidden` is who the reader blocked (chatSafety.ts): their threads and replies stay out. */
export async function listThreads(db: HostedDb, leagueId: string, me: string | null, nowMs = clockNow(), hidden: ReadonlySet<string> = NO_ONE): Promise<{ on: boolean; threads: ThreadRow[] }> {
  if (!(await boardOn(db))) return { on: false, threads: [] };
  const rows = await db.select().from(hostedBoardPosts).where(and(eq(hostedBoardPosts.leagueId, leagueId), isNull(hostedBoardPosts.parentId))).orderBy(desc(hostedBoardPosts.createdAt));
  const posts = rows.filter((p) => !hidden.has(p.userId));
  if (posts.length === 0) return { on: true, threads: [] };
  const allReplies = await db.select({ parentId: hostedBoardPosts.parentId, userId: hostedBoardPosts.userId, createdAt: hostedBoardPosts.createdAt }).from(hostedBoardPosts).where(inArray(hostedBoardPosts.parentId, posts.map((p) => p.id)));
  const replies = allReplies.filter((r) => !hidden.has(r.userId)) as (typeof allReplies[number] & { parentId: string })[]; // read by parent id, so each has one
  const count = new Map<string, number>(); const last = new Map<string, number>();
  for (const r of replies) { count.set(r.parentId, (count.get(r.parentId) ?? 0) + 1); last.set(r.parentId, Math.max(last.get(r.parentId) ?? 0, new Date(r.createdAt).getTime())); }
  const threads: ThreadRow[] = [];
  for (const p of posts) {
    const lastAt = new Date(Math.max(new Date(p.createdAt).getTime(), last.get(p.id) ?? 0)).toISOString();
    threads.push({ id: p.id, title: p.title, body: p.body, userId: p.userId, displayName: p.displayName, pinned: !!p.pinned, poll: await pollView(db, p, me, nowMs), replies: count.get(p.id) ?? 0, lastAt, createdAt: new Date(p.createdAt).toISOString() });
  }
  return { on: true, threads: threads.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastAt.localeCompare(a.lastAt)) };
}

export async function thread(db: HostedDb, leagueId: string, postId: string, me: string | null, nowMs = clockNow(), hidden: ReadonlySet<string> = NO_ONE) {
  if (!(await boardOn(db))) throw err("bad_state", "the board needs the database update");
  const [p] = await db.select().from(hostedBoardPosts).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId), isNull(hostedBoardPosts.parentId)));
  if (!p || hidden.has(p.userId)) throw err("not_found", "no such thread");
  const rows = await db.select().from(hostedBoardPosts).where(eq(hostedBoardPosts.parentId, postId)).orderBy(asc(hostedBoardPosts.createdAt));
  const replies = rows.filter((r) => !hidden.has(r.userId));
  return { id: p.id, title: p.title, body: p.body, userId: p.userId, displayName: p.displayName, pinned: !!p.pinned, createdAt: new Date(p.createdAt).toISOString(), poll: await pollView(db, p, me, nowMs), replies: replies.map((r) => ({ id: r.id, body: r.body, userId: r.userId, displayName: r.displayName, createdAt: new Date(r.createdAt).toISOString() })) };
}

/**
 * Where a post is saved: `id`, when given, is the row's id (the app saves a phone's retry under one id made from its
 * clientId, server/mobile/appBoard.ts); left out, the database picks one.
 */
export interface PostAt { id?: string }

/** A new thread. A suspended member's is refused (403 suspended, chatSuspension.ts), as is their reply below. */
export async function createThread(db: HostedDb, leagueId: string, actor: Actor, input: any, at: PostAt = {}) {
  if (!(await boardOn(db))) throw err("bad_state", "the board needs the database update");
  await assertMayPost(db, actor.userId);
  const problem = validatePost(input, true);
  if (problem) throw err("bad_post", problem);
  const poll = input.poll != null ? normalizePoll(input.poll) : null;
  const [row] = await db.insert(hostedBoardPosts).values({ ...(at.id ? { id: at.id } : {}), leagueId, parentId: null, userId: actor.userId, displayName: actor.displayName, title: String(input.title ?? "").trim() || (poll ? poll.question : null), body: String(input.body ?? "").trim(), poll }).returning();
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId: actor.userId, action: "board_thread", payload: { postId: row.id, title: row.title, poll: !!poll } });
  return row;
}

export async function reply(db: HostedDb, leagueId: string, postId: string, actor: Actor, input: any, at: PostAt = {}) {
  if (!(await boardOn(db))) throw err("bad_state", "the board needs the database update");
  await assertMayPost(db, actor.userId);
  const problem = validatePost(input, false);
  if (problem) throw err("bad_post", problem);
  const [p] = await db.select({ id: hostedBoardPosts.id }).from(hostedBoardPosts).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId), isNull(hostedBoardPosts.parentId)));
  if (!p) throw err("not_found", "no such thread");
  const [row] = await db.insert(hostedBoardPosts).values({ ...(at.id ? { id: at.id } : {}), leagueId, parentId: postId, userId: actor.userId, displayName: actor.displayName, title: null, body: String(input.body).trim() }).returning();
  await db.update(hostedBoardPosts).set({ updatedAt: new Date(clockNow()) }).where(eq(hostedBoardPosts.id, postId));
  return row;
}

/** Vote on a thread's poll. Single-choice polls replace; multi polls toggle. */
export async function vote(db: HostedDb, leagueId: string, postId: string, userId: string, optionIdx: number, nowMs = clockNow()) {
  if (!(await boardOn(db))) throw err("bad_state", "the board needs the database update");
  const [p] = await db.select().from(hostedBoardPosts).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId)));
  if (!p || !p.poll) throw err("not_found", "no poll on that thread");
  const poll = p.poll as Poll;
  if (!pollOpen(poll, nowMs)) throw err("closed", "that poll has closed");
  if (!Number.isInteger(optionIdx) || optionIdx < 0 || optionIdx >= poll.options.length) throw err("bad_option", "pick an option");
  const mine = await db.select().from(hostedBoardVotes).where(and(eq(hostedBoardVotes.postId, postId), eq(hostedBoardVotes.userId, userId)));
  if (poll.multi) {
    const had = mine.find((v) => v.optionIdx === optionIdx);
    if (had) await db.delete(hostedBoardVotes).where(eq(hostedBoardVotes.id, had.id));
    else await db.insert(hostedBoardVotes).values({ postId, userId, optionIdx });
  } else {
    if (mine.length) await db.delete(hostedBoardVotes).where(and(eq(hostedBoardVotes.postId, postId), eq(hostedBoardVotes.userId, userId)));
    if (!mine.some((v) => v.optionIdx === optionIdx)) await db.insert(hostedBoardVotes).values({ postId, userId, optionIdx });
  }
  return pollView(db, p, userId, nowMs);
}

/**
 * The reader's vote on one option set on or off, never flipped, so the same call again changes nothing (`changed`
 * false): what the phone asks for (server/mobile/appBoard.ts). A change goes through `vote` above, so a single-choice
 * poll still replaces and a closed poll still refuses.
 */
export async function setVote(db: HostedDb, leagueId: string, postId: string, userId: string, optionIdx: number, on: boolean, nowMs = clockNow()) {
  if (!(await boardOn(db))) throw err("bad_state", "the board needs the database update");
  const [p] = await db.select().from(hostedBoardPosts).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId)));
  if (!p || !p.poll) throw err("not_found", "no poll on that thread");
  const options = (p.poll as Poll).options.length;
  const mine = await db.select({ optionIdx: hostedBoardVotes.optionIdx }).from(hostedBoardVotes).where(and(eq(hostedBoardVotes.postId, postId), eq(hostedBoardVotes.userId, userId)));
  const has = mine.some((v) => v.optionIdx === optionIdx);
  if (Number.isInteger(optionIdx) && optionIdx >= 0 && optionIdx < options && has === on) return { poll: await pollView(db, p, userId, nowMs), changed: false };
  return { poll: await vote(db, leagueId, postId, userId, optionIdx, nowMs), changed: true };
}

/** One post in this league, thread or reply, as saved; null when there is none, or no board yet. */
export async function boardPostRow(db: HostedDb, leagueId: string, postId: string): Promise<{ id: string; parentId: string | null; userId: string } | null> {
  if (!(await boardOn(db))) return null;
  const [p] = await db.select({ id: hostedBoardPosts.id, parentId: hostedBoardPosts.parentId, userId: hostedBoardPosts.userId }).from(hostedBoardPosts).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId)));
  return p ?? null;
}

export async function pinThread(db: HostedDb, leagueId: string, postId: string, pinned: boolean, actor: Actor) {
  if (!actor.isCommissioner) throw err("not_allowed", "commissioner only");
  const [row] = await db.update(hostedBoardPosts).set({ pinned, updatedAt: new Date(clockNow()) }).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId), isNull(hostedBoardPosts.parentId))).returning({ id: hostedBoardPosts.id, title: hostedBoardPosts.title });
  if (!row) throw err("not_found", "no such thread");
  // The commissioner log (website and app both pin through here); the activity feed leaves board_pinned out.
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId: actor.userId, action: "board_pinned", payload: { postId, title: row.title ?? null, pinned } });
  return { pinned };
}

/** Author or commissioner removes a post; removing a thread removes its replies and votes. */
export async function removePost(db: HostedDb, leagueId: string, postId: string, actor: Actor) {
  const [p] = await db.select().from(hostedBoardPosts).where(and(eq(hostedBoardPosts.id, postId), eq(hostedBoardPosts.leagueId, leagueId)));
  if (!p) throw err("not_found", "no such post");
  if (p.userId !== actor.userId && !actor.isCommissioner) throw err("not_allowed", "only the author or the commissioner");
  if (!p.parentId) { await db.delete(hostedBoardPosts).where(eq(hostedBoardPosts.parentId, postId)); await db.delete(hostedBoardVotes).where(eq(hostedBoardVotes.postId, postId)); }
  await db.delete(hostedBoardPosts).where(eq(hostedBoardPosts.id, postId));
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId: actor.userId, action: "board_removed", payload: { postId, thread: !p.parentId } });
  if (!p.parentId) {
    const { retireBoardCard, discordInBackground } = await import("./discord");
    discordInBackground(retireBoardCard(db, leagueId, postId).then((edited) => ({ sent: edited })));
  }
  return { removed: true };
}
