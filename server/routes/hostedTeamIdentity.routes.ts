/**
 * What a team and a league look like (names, logos, colors, chat images), leaving, a room's house-team vote, and each
 * member's page and notice choices.
 */
import express, { Router } from "express";
import { readTeamColorInput } from "../../shared/hosted/teamColor";
import { prefsPatchOf, setPrefs } from "../hosted/fun/notifyPrefs";
import { setLeaguePage, setTeamRail } from "../hosted/leaguePage";
import { memberEmails, readsMemberEmails, setShowEmail } from "../hosted/memberEmail";
import { houseVoteFor, voteHouseTeams } from "../hosted/publicRooms";
import { leaveLeague, leaveRefusalStatus } from "../hosted/leaveLeague";
import { readTeamRename, renameOpenTeam, renameTeam, setTeamLogo } from "../hosted/teamIdentity";
import { imageContentType, LEAGUE_IMAGE_BODY_LIMIT, storeLeagueImage } from "../hosted/leagueImages";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { patchLeagueSettings } from "../hosted/leagueSettings";
import { hasSeat } from "../hosted/actingFranchise";
import { setTeamColor } from "../hosted/teamColor";
import { engineErrors, loadMembership } from "./hostedFunRequest";
import { memberOrReply, commissionerOrReply, teamOrReply, replyFailed } from "./hostedMember";

const router = Router();

/** The upload in the image store the app's uploads share (hosted/leagueImages.ts), under the uploader's email. */
const storeLogo = (req: any): Promise<string> =>
  storeLeagueImage(db as any, { contentType: imageContentType(req.headers["content-type"]), body: req.body, createdBy: req.user?.email ?? null });
const imageBody = express.raw({ type: "image/*", limit: LEAGUE_IMAGE_BODY_LIMIT });

/** Hardening plan 4.5: an image pasted into chat lands in the image store and posts as a picture message. */
router.post("/api/hosted/leagues/:id/fun/chat/image", isAuthenticated, imageBody, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember || !hasSeat(m)) return res.status(403).json({ error: "Not a member of this league" });
    const url = await storeLogo(req);
    res.json({ url });
  } catch (err: any) {
    if (err instanceof DraftEngineError) return res.status(400).json({ error: err.message });
    res.status(500).json({ error: "The image could not be saved" });
  }
});

router.put("/api/hosted/leagues/:id/fun/team", isAuthenticated, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    // The rules and the write are hosted/teamIdentity.ts, which the app's rename runs too.
    const read = readTeamRename(req.body, m.mine.name);
    if (!read.ok) return res.status(400).json({ error: read.error });
    await renameTeam(db as any, m.mine.id, read.rename);
    res.json({ ok: true, name: read.rename.name, abbrev: read.rename.abbrev ?? m.mine.abbrev ?? null });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] team rename error:", "Failed to rename team"); }
});

/** The commissioner names a team nobody manages yet; a team with a manager is named by its manager above. */
router.put("/api/hosted/leagues/:id/fun/franchises/:fid/name", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    const read = await renameOpenTeam(db as any, m.league.id, req.params.fid, req.body);
    if (!read.ok) return res.status(400).json({ error: read.error });
    res.json({ ok: true, name: read.rename.name });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] open team rename error:", "Failed to rename team"); }
});

/** Team color (Team Page Views, Oct 29 2026): the member's own team, like the name. `color` "#RRGGBB" sets it, null clears it. */
router.put("/api/hosted/leagues/:id/fun/team/color", isAuthenticated, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    const input = readTeamColorInput(req.body?.color);
    if (!input.ok) return res.status(400).json({ error: input.error });
    await setTeamColor(db as any, m.mine.id, input.color);
    res.json({ ok: true, color: input.color });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] team color error:", "Failed to save the team color"); }
});

/** Leave the league (usability plan piece 6): the seat opens, the team and roster stay. The commissioner hands off first. */
router.post("/api/hosted/leagues/:id/fun/leave", isAuthenticated, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    // The commissioner hands off first; a full public room refuses, checked under the room's locks (leaveLeague.ts).
    const refusal = await leaveLeague(db as any, m.league, m.mine, req.user.id);
    if (refusal) return res.status(leaveRefusalStatus(refusal.code)).json({ error: refusal.message });
    res.json({ ok: true });
  } catch (err) { replyFailed(res, err, "[hosted-fun] leave error:", "Failed to leave the league"); }
});

/**
 * House teams by vote (Best Ball 40 plan E7): a room member reads the vote, asks to fill the empty seats with house
 * teams, says yes, or withdraws their yes. The rooms owner decides who may vote and when it passes.
 */
const roomMember = (fn: (leagueId: string, userId: string) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    res.json(await fn(m.league.id, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] house teams error:", "Request failed"); }
};
router.get("/api/hosted/leagues/:id/room/house-teams", isAuthenticated, roomMember((id, userId) => houseVoteFor(db as any, id, userId)));
router.post("/api/hosted/leagues/:id/room/house-teams/ask", isAuthenticated, roomMember((id, userId) => voteHouseTeams(db as any, id, userId, "ask")));
router.post("/api/hosted/leagues/:id/room/house-teams/yes", isAuthenticated, roomMember((id, userId) => voteHouseTeams(db as any, id, userId, "yes")));
router.post("/api/hosted/leagues/:id/room/house-teams/withdraw", isAuthenticated, roomMember((id, userId) => voteHouseTeams(db as any, id, userId, "withdraw")));

router.post("/api/hosted/leagues/:id/fun/team/logo", isAuthenticated, imageBody, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    const url = await storeLogo(req);
    await setTeamLogo(db as any, m.league.id, m.mine.id, url);
    res.json({ ok: true, url });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] team logo error:", "Failed to save logo"); }
});

router.delete("/api/hosted/leagues/:id/fun/team/logo", isAuthenticated, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    await setTeamLogo(db as any, m.league.id, m.mine.id, null);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: "Failed to remove logo" }); }
});

router.post("/api/hosted/leagues/:id/fun/league/logo", isAuthenticated, imageBody, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    const url = await storeLogo(req);
    await patchLeagueSettings(db as any, m.league.id, (s) => ({ ...s, logoUrl: url }));
    res.json({ ok: true, url });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] league logo error:", "Failed to save logo"); }
});

// Customize Your League Page: the member's own desktop League tab layout; `layout: null` resets it.
router.put("/api/hosted/leagues/:id/fun/league-page", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    if (!hasSeat(m)) return res.status(403).json({ error: "Not a member of this league" });
    const raw = req.body?.layout;
    if (raw != null && typeof raw !== "object") return res.status(400).json({ error: "layout must be an object or null" });
    const layout = await setLeaguePage(db as any, m.league.id, req.user.id, raw ?? null);
    res.json({ ok: true, layout });
  } catch (err) { replyFailed(res, err, "[hosted] league page layout error:", "Failed to save the page layout"); }
});

/** The member's My Team rail order and hidden cards; null or an empty value resets to the default rail. */
router.put("/api/hosted/leagues/:id/fun/team-rail", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    if (!hasSeat(m)) return res.status(403).json({ error: "Not a member of this league" });
    const raw = req.body?.prefs;
    if (raw != null && typeof raw !== "object") return res.status(400).json({ error: "prefs must be an object or null" });
    res.json({ ok: true, prefs: await setTeamRail(db as any, m.league.id, req.user.id, raw ?? null) });
  } catch (err) { replyFailed(res, err, "[hosted] team rail prefs error:", "Failed to save the rail"); }
});

/** The emails members chose to show this league; hosted/memberEmail.ts decides who receives them. */
router.get("/api/hosted/leagues/:id/fun/member-emails", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    res.set("Cache-Control", "private, no-store");
    res.json(await memberEmails(db as any, m, req.user.id));
  } catch (err) { replyFailed(res, err, "[hosted] member emails error:", "Failed to load the emails"); }
});

/** Show My Email to This League: the signed-in member's own choice, never anyone else's. */
router.put("/api/hosted/leagues/:id/fun/show-email", isAuthenticated, async (req: any, res) => {
  try {
    const m = await teamOrReply(req, res);
    if (!m) return;
    if (!readsMemberEmails(m)) return res.status(403).json({ error: "Not a member of this league" });
    if (typeof req.body?.show !== "boolean") return res.status(400).json({ error: "show must be true or false" });
    await setShowEmail(db as any, m.league.id, req.user.id, req.body.show);
    res.json({ ok: true, showing: req.body.show });
  } catch (err) { replyFailed(res, err, "[hosted] show email error:", "Failed to save your choice"); }
});

router.put("/api/hosted/leagues/:id/fun/notify-prefs", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember || !hasSeat(m)) return res.status(403).json({ error: "Not a member of this league" });
    const prefs = await setPrefs(db as any, m.league, req.user.id, prefsPatchOf(req.body));
    res.json({ ok: true, prefs });
  } catch (err) { res.status(500).json({ error: "Failed to save preferences" }); }
});

export default router;
