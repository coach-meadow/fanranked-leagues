/**
 * Discord account link routes (integration phase 1, Sep 21 2026).
 *   GET  /api/discord/config     what the client may show: linking on or off
 *   GET  /api/discord/me         the signed-in member's link, if any
 *   POST /api/discord/link/start  a one-time authorize URL the browser navigates to
 *   GET  /api/discord/callback   Discord returns here; stores the link and bounces to returnTo
 *   DELETE /api/discord/link     unlink
 * The callback is the only unauthenticated route; the signed state carries the user, and an account
 * link also needs the fr_discord_link cookie that /link/start set in the same browser.
 */
import { Router } from "express";
import { isAuthenticated } from "../auth";
import { db } from "../db";
import { discordConfig, exchangeActivityCode, fetchMe } from "../discord/api";
import { leagueNumberOf } from "../hosted/fun/leagueNumber";
import { mintActivityToken } from "../discord/activitySession";
import { discordLinksReady, linkForUser, linkStartUrl, completeLink, unlink, verifyState, safeReturnTo, LinkError, LINK_COOKIE, LINK_COOKIE_PATH, LINK_COOKIE_TTL_MS, newLinkNonce, linkCookieMatches } from "../discord/link";
import { bindingCookieValue } from "../lib/browserBindingCookie";
import { isProduction } from "../config";

const router = Router();

router.get("/api/discord/config", async (_req, res) => {
  res.json({ enabled: await discordLinksReady(db as any), clientId: discordConfig()?.clientId ?? null });
});

/** Activity spike (phase 4): the iframe hands over its authorize() code; we swap it, read the Discord user,
 *  and say whether that account is linked and which leagues it has. No FanRanked session is minted yet. */
router.post("/api/discord/activity/token", async (req: any, res) => {
  const cfg = discordConfig();
  if (!cfg) return res.status(409).json({ error: "Discord is not configured" });
  const code = String(req.body?.code ?? "");
  if (!code) return res.status(400).json({ error: "code required" });
  try {
    const tokens = await exchangeActivityCode(cfg, code);
    const me = await fetchMe(tokens.access_token);
    const { linkForDiscordUser } = await import("../discord/link");
    const link = await linkForDiscordUser(db as any, me.id);
    let leagues: any[] = [];
    if (link) {
      const { leaguesFor } = await import("../discord/actions");
      const { hostedLeagues } = await import("../../shared/models/hostedLeagues");
      const { inArray } = await import("drizzle-orm");
      const list = await leaguesFor(db as any, link.userId);
      const rows = list.length ? await (db as any).select({ id: hostedLeagues.id, settings: hostedLeagues.settings }).from(hostedLeagues).where(inArray(hostedLeagues.id, list.map((l) => l.id))) : [];
      const num = new Map<string, number | null>(rows.map((r: any) => [r.id, leagueNumberOf(r)]));
      // Which of them have a server connected: Discord sometimes launches the Activity in the app's DM
      // (no guildId), and a member with one connected league should still land in it.
      const { hostedDiscordGuilds } = await import("../../shared/models/hostedDiscord");
      const { guildsReady } = await import("../discord/guild");
      const { eq } = await import("drizzle-orm");
      const connected = new Set<string>();
      if (list.length && (await guildsReady(db as any))) {
        const gs = await (db as any).select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.status, "connected"));
        for (const g of gs) connected.add(g.leagueId);
      }
      leagues = list.map((l) => ({ id: l.id, name: l.name, kind: l.kind, seasonYear: l.seasonYear, number: num.get(l.id) ?? null, connected: connected.has(l.id) }));
    }
    // The league connected to the server the Activity was launched in, so the shell can open straight into it.
    let guildLeague: { id: string; number: number | null; name: string } | null = null;
    const guildId = String(req.body?.guildId ?? "");
    if (link && /^\d{5,32}$/.test(guildId)) {
      const { hostedDiscordGuilds } = await import("../../shared/models/hostedDiscord");
      const { hostedLeagues } = await import("../../shared/models/hostedLeagues");
      const { guildsReady } = await import("../discord/guild");
      const { eq, and } = await import("drizzle-orm");
      if (await guildsReady(db as any)) {
        const [g] = await (db as any).select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(and(eq(hostedDiscordGuilds.guildId, guildId), eq(hostedDiscordGuilds.status, "connected"))).limit(1);
        if (g && leagues.some((l) => l.id === g.leagueId)) {
          const [row] = await (db as any).select({ id: hostedLeagues.id, name: hostedLeagues.name, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, g.leagueId));
          if (row) guildLeague = { id: row.id, number: leagueNumberOf(row), name: row.name };
        }
      }
    }
    res.json({ access_token: tokens.access_token, discord: { id: me.id, username: me.username, globalName: me.global_name ?? null }, linked: !!link, leagues, activityToken: link ? mintActivityToken(link.userId, me.id) : null, guildLeague });
  } catch (e: any) {
    console.warn("[discord-activity] token exchange failed:", e?.message ?? e);
    res.status(502).json({ error: e?.message ?? "Discord token exchange failed" });
  }
});

router.get("/api/discord/me", isAuthenticated, async (req: any, res) => {
  try {
    const link = await linkForUser(db as any, req.user.id);
    res.json({ enabled: await discordLinksReady(db as any), link: link ? { username: link.username, globalName: link.globalName, avatarUrl: link.avatarUrl, linkedAt: link.linkedAt, dmClosed: !!link.dmClosedAt } : null });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? "failed" }); }
});

router.post("/api/discord/link/start", isAuthenticated, async (req: any, res) => {
  if (!(await discordLinksReady(db as any))) return res.status(409).json({ error: "Discord linking is not ready yet" });
  const nonce = newLinkNonce();
  const url = linkStartUrl(req.user.id, safeReturnTo(req.body?.returnTo), discordConfig(), nonce);
  if (!url) return res.status(409).json({ error: "Discord is not configured" });
  res.cookie(LINK_COOKIE, bindingCookieValue(nonce), { httpOnly: true, secure: isProduction, sameSite: "lax", path: LINK_COOKIE_PATH, maxAge: LINK_COOKIE_TTL_MS });
  res.json({ url });
});

router.get("/api/discord/callback", async (req: any, res) => {
  const site = discordConfig()?.siteUrl ?? "";
  const st = verifyState(String(req.query.state ?? ""));
  const bounce = (to: string, q: string) => res.redirect(302, `${site}${to}${to.includes("?") ? "&" : "?"}discord=${q}`);
  if (!st) { res.clearCookie(LINK_COOKIE, { path: LINK_COOKIE_PATH }); return bounce("/leagues", "expired"); }
  if (req.query.error) return bounce(st.returnTo, st.leagueId ? "server_denied" : "denied");
  const code = String(req.query.code ?? "");
  if (!code) return bounce(st.returnTo, "denied");
  // A bot install that started from a league's settings (state carries the league) comes back with guild_id:
  // connect that server to the league right here, so the commissioner never has to return and press Connect.
  const guildId = String(req.query.guild_id ?? "");
  if (st.leagueId && /^\d{5,32}$/.test(guildId)) {
    try {
      const { hostedLeagues } = await import("../../shared/models/hostedLeagues");
      const { eq } = await import("drizzle-orm");
      const { isCoCommissioner } = await import("../hosted/fun/gaps");
      const { discordForKind } = await import("../../shared/hosted/discord");
      const { connectGuild } = await import("../discord/guild");
      const { afterServerConnected } = await import("../discord/setup");
      const [league] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, st.leagueId));
      if (!league || !discordForKind(league.kind)) return bounce(st.returnTo, "server_failed");
      if (league.commissionerUserId !== st.userId && !isCoCommissioner(league, st.userId)) return bounce(st.returnTo, "server_failed");
      // The Connect a Discord Server flow started this install: the app is in the server now, and the flow goes on at
      // its Channels step with that server picked. Nothing is connected until the flow's last step.
      if (st.setup) return res.redirect(302, `${site}${st.returnTo}${st.returnTo.includes("?") ? "&" : "?"}guild=${guildId}`);
      await connectGuild(db as any, { id: league.id, name: league.name }, st.userId, { guildId, mode: "create" });
      await afterServerConnected(db as any, league);
      return bounce(st.returnTo, "server");
    } catch (e: any) {
      console.warn("[discord-link] server connect on return failed:", e?.message ?? e);
      return bounce(st.returnTo, "server_failed");
    }
  }
  // A bot install that came back without a server id has nothing to link (its token is bot-scoped).
  if (st.leagueId) return bounce(st.returnTo, "server_failed");
  // The account link: only in the browser that pressed Connect (the cookie /link/start set for this nonce).
  const sameBrowser = linkCookieMatches(req.headers.cookie, st.nonce);
  res.clearCookie(LINK_COOKIE, { path: LINK_COOKIE_PATH });
  if (!sameBrowser) {
    console.warn("[discord-link] callback without the matching browser cookie; not linking");
    return bounce(st.returnTo, "expired");
  }
  try {
    const was = await linkForUser(db as any, st.userId).catch(() => null);
    const link = await completeLink(db as any, st.userId, code);
    const { joinConnectedLeagues, leaveConnectedLeagues } = await import("../discord/guild");
    // Another Discord account than before: the old one loses the league roles, which nothing could take back later.
    if (was && was.discordUserId !== link.discordUserId) await leaveConnectedLeagues(db as any, st.userId, was.discordUserId).catch(() => 0);
    // Seat them in every connected server of a league they are in, under their team name.
    await joinConnectedLeagues(db as any, st.userId).catch(() => 0);
    return bounce(st.returnTo, "linked");
  } catch (e: any) {
    const code = e instanceof LinkError ? e.code : "discord";
    console.warn("[discord-link] callback failed:", e?.message ?? e);
    return bounce(st.returnTo, code);
  }
});

router.delete("/api/discord/link", isAuthenticated, async (req: any, res) => {
  try {
    const was = await linkForUser(db as any, req.user.id);
    await unlink(db as any, req.user.id);
    // The account let go loses the league roles now, while its id is known: nothing could take them back later.
    if (was) {
      const { leaveConnectedLeagues } = await import("../discord/guild");
      await leaveConnectedLeagues(db as any, req.user.id, was.discordUserId).catch((e: any) => console.warn("[discord-link] roles not taken back on unlink:", e?.message ?? e));
    }
    res.json({ ok: true });
  }
  catch (e: any) { res.status(500).json({ error: e?.message ?? "failed" }); }
});

export default router;
