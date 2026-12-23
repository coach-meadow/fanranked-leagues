/** League chat and its channels (task B4; hosted/leagueChat.ts owns the rules), with reports and blocks. */
import { Router } from "express";
import { parseSeen, parseSince } from "@shared/hosted/chatChannels";
import { chatAuthorName } from "@shared/hosted/leagueChat";
import { blockUser, commissionerRemove, hiddenUsersFor, listBlocks, reportContent, unblockUser } from "../hosted/chatSafety";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { sampleVisitorId } from "../hosted/leagueViewer";
import type { Membership } from "../hosted/membership";
import { leagueChatRead, postLeagueChat, reactToLeagueChat } from "../hosted/leagueChat";
import { addChannel, archiveChannel, channelList, updateChannel } from "../hosted/chatChannels";
import { mirrorChannelAdded, mirrorChannelChanged } from "../discord/channelSync";
import { replyFailed } from "./hostedMember";
import { engineErrors, leagueAction } from "./hostedRequest";

const router = Router();

/** Hardening plan 4.5: one of six reactions on a message, toggled per member. */
router.post("/api/hosted/leagues/:id/chat/:msgId/react", isAuthenticated, leagueAction("member", async (m, req) => {
  const { reactions } = await reactToLeagueChat(db as any, { leagueId: m.league.id, messageId: String(req.params.msgId), userId: req.user.id, emoji: req.body?.emoji, on: "toggle", reader: m });
  return { reactions };
}));

// A sample league's viewer: the blocks of the signed-in visitor behind it (leagueViewer.ts sampleVisitorId), if any.
const chatBlocksOf = (m: Membership, req: any) => hiddenUsersFor(db as any, (m.viewer ? sampleVisitorId(req) : null) ?? m.viewUserId ?? req.user.id);

// `?channel=<id>` is one channel's lines (chatChannels.ts, migration 0125); without it, the whole chat as before.
router.get("/api/hosted/leagues/:id/chat", isAuthenticated, leagueAction("member", async (m, req) =>
  ({ messages: await leagueChatRead(db as any, m, { channelId: req.query.channel, hidden: await chatBlocksOf(m, req) }) })));

// The league's channels as this member sees them, with unread counts from the device's own seen times (`?seen=`,
// and `?since=` for a channel the device never opened).
router.get("/api/hosted/leagues/:id/chat/channels", isAuthenticated, leagueAction("member", async (m, req) =>
  channelList(db as any, { league: m.league, isCommissioner: m.isCommissioner, readerId: m.viewUserId ?? req.user.id, seen: parseSeen(req.query.seen), since: parseSince(req.query.since), hidden: await chatBlocksOf(m, req) })));

router.post("/api/hosted/leagues/:id/chat", isAuthenticated, leagueAction("member", (m, req) => postLeagueChat(db as any, m, req.user.id, req.body?.body, { channelId: req.body?.channelId, replyTo: req.body?.replyTo })));

// The commissioner's channels: add a talk channel, rename or move one, archive one (never the main channel).
router.post("/api/hosted/leagues/:id/chat/channels", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const channel = await addChannel(db as any, m.league, req.user.id, req.body ?? {});
  // A league with a Discord server gets the same channel there (best effort, after the answer).
  void mirrorChannelAdded(db as any, m.league.id, channel).catch((e: any) => console.warn("[discord-channels] new channel not made in Discord:", e?.message ?? e));
  return { channel };
}));
router.patch("/api/hosted/leagues/:id/chat/channels/:channelId", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const channel = await updateChannel(db as any, m.league, String(req.params.channelId), req.body ?? {});
  if (req.body?.slug !== undefined || req.body?.name !== undefined || req.body?.topic !== undefined) void mirrorChannelChanged(db as any, m.league.id, channel).catch((e: any) => console.warn("[discord-channels] rename not sent to Discord:", e?.message ?? e));
  return { channel };
}));
router.delete("/api/hosted/leagues/:id/chat/channels/:channelId", isAuthenticated, leagueAction("commissioner", (m, req) => archiveChannel(db as any, m.league, String(req.params.channelId))));

router.delete("/api/hosted/leagues/:id/chat/:msgId", isAuthenticated, leagueAction("commissioner", (m, req) =>
  commissionerRemove(db as any, { leagueId: m.league.id, kind: "league_chat", contentId: String(req.params.msgId), actorUserId: req.user.id })));

// ── Chat safety: reports and blocks (App Review Guideline 1.2, hosted/chatSafety.ts) ─

/** A safety route that belongs to the user, not to a league: unblocking still works after leaving the league. */
function userAction(handler: (req: any) => Promise<unknown>) {
  return async (req: any, res: any) => {
    try {
      res.json(await handler(req));
    } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] chat safety error:", "Action failed"); }
  };
}

// A sample league's signed-in visitor reports and blocks there too (App Review Guideline 1.2, sample.ts SAMPLE_SAFETY_WRITES).
router.post("/api/hosted/leagues/:id/reports", isAuthenticated, leagueAction("reporter", (m, req) => reportContent(db as any, {
  league: m.league, franchises: m.franchises, body: req.body ?? {},
  reporter: { userId: req.user.id, name: chatAuthorName(m), email: req.user.email ?? null },
})));
router.post("/api/hosted/leagues/:id/blocks", isAuthenticated, leagueAction("reporter", (m, req) =>
  blockUser(db as any, { league: m.league, franchises: m.franchises, blockerId: req.user.id, blockedId: req.body?.userId })));
router.get("/api/hosted/blocks", isAuthenticated, userAction((req) => listBlocks(db as any, req.user.id)));
router.delete("/api/hosted/blocks/:userId", isAuthenticated, userAction((req) => unblockUser(db as any, req.user.id, String(req.params.userId))));

export default router;
