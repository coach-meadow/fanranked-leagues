/**
 * League History in parts: the season list and one season's summary, matchups, moves, draft and rosters,
 * each with a version ETag (server/hosted/historyParts.ts), so a repeat read is a probe and a 304. HTTP only: the
 * member check, the edge validation, then the part, in that order.
 *
 * Mounted between the core hosted routes and the fun routes (routes/index.ts). The fun routes' old full-season read
 * (GET /history/:season) that once caught /history/seasons is gone (League History PR 7b, Oct 14 2026); the order
 * stays so no future fun route under /history/ shadows the parts.
 *
 * Who reads what: the season list is members only, like GET /history; a season's parts read for any
 * signed-in visitor of a public league. The teams list, a team's card and the drafts are members only.
 */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { BAD_SEASON_ERROR, leagueChecks, replyFailed } from "./hostedMember";
import { HISTORY_TTL_MS, draftDetailPart, draftListPart, seasonMovesPart, seasonPart, seasonsListPart, teamCardPart, teamsListPart, type HistoryViewer, type VersionedPart } from "../hosted/historyParts";
import { sendVersionedJson } from "../lib/precompressedJson";
import { PRIVATE_REVALIDATE } from "../lib/httpCache";
import { noteCache } from "../lib/serverTiming";
import { parseMovesQuery } from "@shared/hosted/historyMoves";
import { parseSeasonYear } from "@shared/hosted/seasonView";
import { teamKeyOf } from "@shared/hosted/franchiseHistory";
import { draftIdOf } from "@shared/hosted/draftHistory";
import type { HistoryPartName } from "@shared/hosted/historyParts";
import { historyCorrections, saveHistoryCorrections } from "../hosted/franchiseHistory";
import { bumpLeague } from "../hosted/leagueReadCache";

const router = Router();

type MemberCheck = ReturnType<typeof leagueChecks>["memberOrReply"];
const MEMBERS_ONLY: MemberCheck = leagueChecks({ publicReads: false }).memberOrReply;
const PUBLIC_READS: MemberCheck = leagueChecks({ publicReads: true }).memberOrReply;

interface BadRequest { error: string }
const BAD_SEASON: BadRequest = { error: BAD_SEASON_ERROR };
const BAD_MOVES: BadRequest = { error: "Bad moves query" };
const BAD_TEAM: BadRequest = { error: "Bad team" };
const BAD_DRAFT: BadRequest = { error: "Bad draft" };

const seasonOf = (req: any): number | null => parseSeasonYear(req.params.season);

/** Membership, then the part (or a 400 from the edge check), then 404 for a part that does not exist (a season with
 *  nothing stored, a team the league's history does not have), then the body or a 304. */
async function sendPart(req: any, res: any, who: MemberCheck, partFor: (v: HistoryViewer) => Promise<VersionedPart> | BadRequest) {
  try {
    const m = await who(req, res);
    if (!m) return;
    const v: HistoryViewer = { league: m.league, franchises: m.franchises, viewerFranchiseId: m.mine?.id ?? null };
    const part = await partFor(v);
    if ("error" in part) return res.status(400).json({ error: part.error });
    if (!part.exists) return res.status(404).json({ error: part.missing ?? "Season not found" });
    const sent = await sendVersionedJson(req, res, { etag: part.etag, cacheControl: PRIVATE_REVALIDATE, cache: part.cache, ttlMs: HISTORY_TTL_MS, build: part.build });
    if (sent === "not-modified") noteCache("history 304");
  } catch (err) {
    console.error("[history-parts]", err);
    if (res.headersSent) return;
    // The ETag was set for a body that never came; an error must not be revalidated against it.
    res.removeHeader("ETag");
    res.status(500).json({ error: "Failed to load the league's history" });
  }
}

const seasonRoute = (name: HistoryPartName) => (req: any, res: any) =>
  sendPart(req, res, PUBLIC_READS, (v) => {
    const season = seasonOf(req);
    return season == null ? BAD_SEASON : seasonPart(db as any, v, season, name);
  });

const movesRoute = (req: any, res: any) =>
  sendPart(req, res, PUBLIC_READS, (v) => {
    const season = seasonOf(req);
    if (season == null) return BAD_SEASON;
    const q = parseMovesQuery(req.query ?? {});
    return q ? seasonMovesPart(db as any, v, season, q) : BAD_MOVES;
  });

router.get("/api/hosted/leagues/:id/history/seasons", isAuthenticated, (req: any, res) => sendPart(req, res, MEMBERS_ONLY, (v) => seasonsListPart(db as any, v)));
// Above the season routes, so /history/teams/summary never reaches /history/:season/summary.
// History corrections: the commissioner's list of every season's teams and managers, and the save
// that sets who really managed a team in a season and which seasons are left out. Commissioner only.
router.get("/api/hosted/leagues/:id/history/corrections", isAuthenticated, async (req: any, res) => {
  try {
    const m = await MEMBERS_ONLY(req, res);
    if (!m) return;
    if (!m.isCommissioner) return res.status(403).json({ error: "Commissioner only" });
    res.json(await historyCorrections(db as any, m.league, m.franchises));
  } catch (err) { replyFailed(res, err, "[history-corrections]", "Failed to load the league's history"); }
});
router.post("/api/hosted/leagues/:id/history/corrections", isAuthenticated, async (req: any, res) => {
  try {
    const m = await MEMBERS_ONLY(req, res);
    if (!m) return;
    if (!m.isCommissioner) return res.status(403).json({ error: "Commissioner only" });
    await saveHistoryCorrections(db as any, m.league, req.user.id, req.body ?? {});
    bumpLeague(m.league.id);
    res.json(await historyCorrections(db as any, m.league, m.franchises));
  } catch (err) { replyFailed(res, err, "[history-corrections]", "Failed to save the corrections"); }
});
router.get("/api/hosted/leagues/:id/history/teams", isAuthenticated, (req: any, res) => sendPart(req, res, MEMBERS_ONLY, (v) => teamsListPart(db as any, v)));
router.get("/api/hosted/leagues/:id/history/teams/:key", isAuthenticated, (req: any, res) => sendPart(req, res, MEMBERS_ONLY, (v) => { const key = teamKeyOf(req.params.key); return key ? teamCardPart(db as any, v, key) : BAD_TEAM; }));
// The Drafts view: every finished draft, for every member. Above the season routes, as the teams are.
router.get("/api/hosted/leagues/:id/history/drafts", isAuthenticated, (req: any, res) => sendPart(req, res, MEMBERS_ONLY, (v) => draftListPart(db as any, v)));
router.get("/api/hosted/leagues/:id/history/drafts/:draft", isAuthenticated, (req: any, res) => sendPart(req, res, MEMBERS_ONLY, (v) => { const id = draftIdOf(req.params.draft); return id ? draftDetailPart(db as any, v, id) : BAD_DRAFT; }));
router.get("/api/hosted/leagues/:id/history/:season/summary", isAuthenticated, seasonRoute("summary"));
router.get("/api/hosted/leagues/:id/history/:season/matchups", isAuthenticated, seasonRoute("matchups"));
router.get("/api/hosted/leagues/:id/history/:season/draft", isAuthenticated, seasonRoute("draft"));
router.get("/api/hosted/leagues/:id/history/:season/rosters", isAuthenticated, seasonRoute("rosters"));
router.get("/api/hosted/leagues/:id/history/:season/moves", isAuthenticated, movesRoute);

export default router;
