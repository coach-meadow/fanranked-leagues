/**
 * Posting on the league message board, as every caller posts (the website's POST /api/hosted/leagues/:id/board and
 * .../board/:postId/reply, the app's POST /api/app/v1/leagues/:id/board and .../replies): the chat word filter over
 * every word the post puts on the board (chatSafetyError.ts assertChatClean), the board's own save (board.ts, which
 * refuses a suspended member), then the Discord copy in the background.
 *
 * Apart from board.ts because board.ts is on chat safety's import path (chatSafety.ts removes a reported post through
 * it) and the Discord copy imports back into chat safety through discord/post.ts and chatChannels.ts.
 */
import { postWords } from "@shared/hosted/board";
import { chatAuthorName } from "@shared/hosted/leagueChat";
import { assertChatClean } from "./chatSafetyError";
import { createThread, reply, type Actor, type PostAt } from "./board";
import { discordInBackground, mirrorBoardReply, mirrorBoardThread } from "./discord";
import type { HostedDb } from "./core/db";
import type { Membership } from "./membership";

/** Who posts: the signed-in member, under the name their chat lines go out with. */
export const boardActorOf = (m: Membership, userId: string): Actor => ({ userId, displayName: chatAuthorName(m), isCommissioner: !!m.isCommissioner });

/** A new thread, with or without a poll. `at.id`: the id to save it under (board.ts PostAt). */
export async function postBoardThread(db: HostedDb, leagueId: string, actor: Actor, input: any, at: PostAt = {}) {
  assertChatClean(postWords(input));
  const out = await createThread(db, leagueId, actor, input ?? {}, at);
  discordInBackground(mirrorBoardThread(db, leagueId, { id: out?.id ?? null, title: out?.title ?? input?.title, body: input?.body, author: actor.displayName, poll: out?.poll ?? input?.poll ?? null }));
  return out;
}

/** A reply on a thread. A reply copied in from Discord (`fromDiscord`) is not copied back out. */
export async function postBoardReply(db: HostedDb, leagueId: string, postId: string, actor: Actor, input: any, at: PostAt = {}) {
  assertChatClean(postWords(input));
  const out = await reply(db, leagueId, postId, actor, input ?? {}, at);
  if (!input?.fromDiscord) discordInBackground(mirrorBoardReply(db, leagueId, postId, actor.displayName, String(input?.body ?? "")));
  return out;
}
