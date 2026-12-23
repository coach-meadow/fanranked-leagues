/** A league's Discord server: connect, the five-step setup, members, history and a test post. */
import { Router } from "express";
import { parseMemberMatches, parseSetupChoices, setupHref } from "@shared/hosted/discordSetup";
import { discordForKind } from "@shared/hosted/discord";
import { leagueNumberOf } from "../hosted/fun/leagueNumber";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { hasSeat } from "../hosted/actingFranchise";
import { sendTestPost } from "../hosted/discord";
import { afterServerConnected, connectWithSetup, setupAdds, setupChannels, setupHistory, setupImport, setupMembers } from "../discord/setup";
import { saveMatches } from "../discord/memberMatch";
import { removeImported } from "../discord/historyImport";
import { connectableGuilds, connectGuild, disconnectGuild, GuildError, memberServerStatus, joinLeagueServer, memberDiscordStates } from "../discord/guild";
import { discordLinksReady } from "../discord/link";
import { writeLimiter, loadMembership } from "./hostedFunRequest";
import { memberOrReply, commissionerOrReply } from "./hostedMember";

const router = Router();

const guildErr = (res: any, e: any) => {
  if (e instanceof GuildError) return res.status(e.code === "not_ready" ? 409 : e.code === "bad_request" ? 400 : e.code === "not_manager" ? 403 : e.code === "bot_missing" ? 412 : e.code === "unlinked" ? 428 : 502).json({ error: e.message, code: e.code, ...(e.extra ?? {}) });
  return res.status(500).json({ error: e?.message ?? "failed" });
};

/** Servers the commissioner can connect: linked?, each with whether the bot is in it and an install link. */
const DISCORD_KIND_ERROR = "Discord is for full-season leagues only.";
router.get("/api/hosted/leagues/:id/fun/discord/guilds", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    if (!discordForKind(m.league.kind)) return res.status(403).json({ error: DISCORD_KIND_ERROR });
    // The install link returns to this league's Messages settings, connected. From the Connect a Discord
    // Server flow (`?setup=1`) it returns to the flow's Channels step instead and connects nothing yet.
    const num = leagueNumberOf(m.league);
    const setup = req.query.setup === "1";
    const returnTo = `/leagues/fun/${num ?? m.league.id}${setup ? setupHref("channels") : "?tab=settings&settings=league&group=messages"}`;
    res.json(await connectableGuilds(db as any, req.user.id, { leagueId: m.league.id, returnTo, setup }));
  } catch (e: any) { guildErr(res, e); }
});

/** A member's own view of this league's Discord: the server (if connected), their account link, and whether they are in it. */
router.get("/api/hosted/leagues/:id/fun/discord/mine", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const enabled = discordForKind(m.league.kind) && (await discordLinksReady(db as any));
    if (!enabled) return res.json({ enabled: false, server: null, link: null, inServer: null, isCommissioner: !!m.isCommissioner });
    // A visitor to a public league has no seat: no invite link for them.
    const st = await memberServerStatus(db as any, m.league.id, req.user.id, { invite: hasSeat(m) });
    res.json({ enabled: true, ...st, isCommissioner: !!m.isCommissioner });
  } catch (e: any) { guildErr(res, e); }
});

/** Commissioner: which seated managers have linked Discord and taken their seat in the server. */
router.get("/api/hosted/leagues/:id/fun/discord/members", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    if (!discordForKind(m.league.kind) || !(await discordLinksReady(db as any))) return res.json({ enabled: false, members: [] });
    res.json({ enabled: true, members: await memberDiscordStates(db as any, m.league.id, m.franchises.map((f) => ({ id: f.id, userId: f.userId }))) });
  } catch (e: any) { guildErr(res, e); }
});

/** Seat the member in this league's server under their team name (needs their account link). */
router.post("/api/hosted/leagues/:id/fun/discord/join", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    // A seat, not a look: anyone signed in reads a public league, and the server carries the league's chat.
    if (!m.isMember || !hasSeat(m)) return res.status(403).json({ error: "Only a manager in this league can join its Discord server" });
    if (!discordForKind(m.league.kind)) return res.status(403).json({ error: DISCORD_KIND_ERROR });
    const mine = m.owned.find((f) => f.id === m.mine?.id) ?? m.owned[0] ?? null;
    res.json({ ok: true, ...(await joinLeagueServer(db as any, m.league.id, req.user.id, mine?.name ?? null, !!m.isCommissioner)) });
  } catch (e: any) { guildErr(res, e); }
});

router.post("/api/hosted/leagues/:id/fun/discord/connect", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    if (!discordForKind(m.league.kind)) return res.status(403).json({ error: DISCORD_KIND_ERROR });
    const mode = req.body?.mode === "pick" ? "pick" : "create";
    const conn = await connectGuild(db as any, { id: m.league.id, name: m.league.name }, req.user.id, { guildId: String(req.body?.guildId ?? ""), mode, channels: req.body?.channels ?? undefined });
    // The welcome card, the paired channels, the rules, the seats and the calendar events (setup.ts).
    const { seated } = await afterServerConnected(db as any, m.league, m.franchises.map((f) => ({ userId: f.userId, name: f.name })));
    res.json({ ok: true, seated, guild: { guildId: conn.guildId, guildName: conn.guildName, channels: conn.channels, status: conn.status } });
  } catch (e: any) { guildErr(res, e); }
});

// ── Connect a Discord Server, the five-step flow. Commissioners only. Steps 2 to
// 4 only read; the last step's one call connects, pairs, saves the matches and starts the import. ──

const setupLeague = async (req: any, res: any) => {
  const m = await loadMembership(req.params.id, req.user.id);
  if (!m) { res.status(404).json({ error: "League not found" }); return null; }
  if (!m.isCommissioner) { res.status(403).json({ error: "Commissioner only" }); return null; }
  if (!discordForKind(m.league.kind)) { res.status(403).json({ error: DISCORD_KIND_ERROR }); return null; }
  return m;
};

/** Step 2: the server's text channels, each with what it is suggested (or already set) to be. */
router.get("/api/hosted/leagues/:id/fun/discord/setup/channels", isAuthenticated, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    res.json(await setupChannels(db as any, m.league, req.user.id, String(req.query.guildId ?? "")));
  } catch (e: any) { guildErr(res, e); }
});

/** Step 2, as switches move: what these choices would add to the server, and anything wrong with them. Reads only. */
router.post("/api/hosted/leagues/:id/fun/discord/setup/adds", isAuthenticated, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    const choices = parseSetupChoices(req.body?.channels);
    if (!choices) return res.status(400).json({ error: "channels must be a list" });
    res.json(await setupAdds(db as any, req.user.id, String(req.body?.guildId ?? ""), choices));
  } catch (e: any) { guildErr(res, e); }
});

/** Step 3: the server's members with the team saved or suggested for each. `channels` are the ones set to mirror. */
router.get("/api/hosted/leagues/:id/fun/discord/setup/members", isAuthenticated, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    const ids = String(req.query.channels ?? "").split(",").filter(Boolean).slice(0, 60);
    res.json(await setupMembers(db as any, m.league, req.user.id, String(req.query.guildId ?? ""), ids));
  } catch (e: any) { guildErr(res, e); }
});

/** Match Managers on a league that is already connected: save the commissioner's choices. */
router.put("/api/hosted/leagues/:id/fun/discord/setup/members", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    const members = parseMemberMatches(req.body?.members);
    if (!members) return res.status(400).json({ error: "members must be a list" });
    const how = new Map<string, any>((Array.isArray(req.body?.members) ? req.body.members : []).map((x: any) => [String(x?.id ?? ""), x]));
    const out = await saveMatches(db as any, m.league.id, req.user.id, members.map((x) => ({ ...x, how: how.get(x.id)?.how === "nickname" ? "nickname" : how.get(x.id)?.how === "link" ? "link" : "commissioner", username: typeof how.get(x.id)?.username === "string" ? how.get(x.id).username : null, nickname: typeof how.get(x.id)?.nickname === "string" ? how.get(x.id).nickname : null })));
    if (!out.ready) return res.status(409).json({ error: "Matching opens once the update is applied", code: "not_ready" });
    res.json({ ok: true, saved: out.saved });
  } catch (e: any) { guildErr(res, e); }
});

/** Step 4: the five past-message choices, worded with this league's season start. */
router.get("/api/hosted/leagues/:id/fun/discord/setup/history", isAuthenticated, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    res.json(setupHistory(m.league));
  } catch (e: any) { guildErr(res, e); }
});

/** Where the league's import of past messages stands. */
router.get("/api/hosted/leagues/:id/fun/discord/setup/import", isAuthenticated, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    res.json(await setupImport(db as any, m.league.id));
  } catch (e: any) { guildErr(res, e); }
});

/** Remove Imported Messages: every past message an import brought in goes; lines mirrored live stay. */
router.delete("/api/hosted/leagues/:id/fun/discord/setup/import", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    res.json({ ok: true, ...(await removeImported(db as any, m.league.id)) });
  } catch (e: any) { guildErr(res, e); }
});

/** Step 5: connect with the whole plan. Nothing in Discord or on FanRanked changes before this call. */
router.post("/api/hosted/leagues/:id/fun/discord/setup/connect", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await setupLeague(req, res);
    if (!m) return;
    const channels = parseSetupChoices(req.body?.channels);
    if (!channels) return res.status(400).json({ error: "channels must be a list" });
    const raw: any[] = Array.isArray(req.body?.members) ? req.body.members : [];
    const byId = new Map<string, any>(raw.map((x: any) => [String(x?.id ?? ""), x]));
    const members = (parseMemberMatches(raw) ?? []).map((x) => ({ ...x, how: byId.get(x.id)?.how === "nickname" ? "nickname" : byId.get(x.id)?.how === "link" ? "link" : "commissioner", username: typeof byId.get(x.id)?.username === "string" ? byId.get(x.id).username : null, nickname: typeof byId.get(x.id)?.nickname === "string" ? byId.get(x.id).nickname : null }));
    res.json({ ok: true, summary: await connectWithSetup(db as any, m.league, req.user.id, { guildId: String(req.body?.guildId ?? ""), channels, members, history: req.body?.history }) });
  } catch (e: any) { guildErr(res, e); }
});

router.delete("/api/hosted/leagues/:id/fun/discord/connect", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    await disconnectGuild(db as any, m.league.id);
    res.json({ ok: true });
  } catch (e: any) { guildErr(res, e); }
});

router.post("/api/hosted/leagues/:id/fun/discord/test", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    if (!discordForKind(m.league.kind)) return res.status(403).json({ error: DISCORD_KIND_ERROR });
    res.json(await sendTestPost(db as any, m.league.id, m.league.name));
  } catch (e: any) { res.status(500).json({ error: e?.message ?? "failed" }); }
});

export default router;
