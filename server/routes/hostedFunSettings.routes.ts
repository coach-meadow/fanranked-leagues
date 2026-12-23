/** The commissioner's settings save (name, game and membership), and the playoff field a Playoff Draft reads. */
import { Router } from "express";
import { eq } from "drizzle-orm";
import { validateWaiverSettings, resolveWaiverSettings } from "@shared/hosted/waivers";
import { clampLeagueName, NAME_MIN, nameTooShort } from "@shared/hosted/names";
import { isClaimedOnlyKind } from "@shared/hosted/draftMath";
import { hostedLeagues, hostedLeagueAudit } from "@shared/schema";
import { validateCalendar, normalizeCalendar } from "@shared/hosted/calendar";
import { validateRules, normalizeRules } from "@shared/hosted/rules";
import { validateDiscordSettings, normalizeDiscordSettings } from "@shared/hosted/discord";
import { validateMarketplace } from "@shared/hosted/marketplace";
import { clockNow } from "../lib/clock";
import { assertClean } from "../lib/profanity";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { normalizeGamePatch, normalizeMembershipPatch, gamePatchProblem, rotoCategoriesProblem } from "../hosted/fun/kinds";
import { updateLeagueSettings } from "../hosted/leagueSettings";
import { postSystemMessage } from "../hosted/fun/onboarding";
import { discordInBackground } from "../hosted/discord";
import { postRulesUpdate } from "../hosted/discordFeeds";
import { redactSettings, settingsViewerOf } from "../hosted/leagueApi";
import { setLeagueVisibility, isVisibilityError } from "../hosted/leagueVisibility";
import { engineErrors } from "./hostedFunRequest";
import { commissionerOrReply } from "./hostedMember";
import { addOnGame } from "../hosted/addOnGames";

const router = Router();

router.put("/api/hosted/leagues/:id/fun/settings", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    const { league } = m;
    // League Visibility: first, through its one write path (leagueVisibility.ts), so a bad
    // value is a 400 before anything else is written.
    const vis = req.body?.visibility !== undefined ? await setLeagueVisibility(db as any, league, req.body.visibility, req.user.id) : null;
    const live = league.state === "in_season";
    const cur = (league.settings as any)?.game ?? {};
    // Keys set through their own screens are dropped; "starters" without a roster shape is stored as "all" (normalizeGamePatch).
    const game = req.body?.game && typeof req.body.game === "object" ? normalizeGamePatch(league.kind, cur, req.body.game) : null;
    if (game) {
      // Long Ball takes no in-season moves; a closed season keeps its scoring (kinds.ts gamePatchProblem).
      const gp = gamePatchProblem(league, cur, game);
      if (gp) return res.status(gp.status).json({ error: gp.error });
      const refused = await addOnGame(league.kind)?.patchSettings?.(db as any, league, cur, game);
      if (refused) return res.status(refused.status).json({ error: refused.error });
      const cats = rotoCategoriesProblem(game);
      if (cats) return res.status(400).json({ error: cats });
      // Open seats at draft time: "remove" (default) or "autodraft".
      if (game.openSeats !== undefined) {
        if (game.openSeats !== "remove" && game.openSeats !== "autodraft") return res.status(400).json({ error: "Open seats must be remove or autodraft" });
        if (!isClaimedOnlyKind(league.kind)) delete game.openSeats;
      }
      if (game.promo != null && game.promo.unlockedAt === undefined) game.promo = { ...(cur.promo ?? {}), ...game.promo, unlockedAt: cur.promo?.unlockedAt ?? null };
    }
    const patch: any = {};
    if (game) patch.game = game;
    // League calendar (plan 1.2): every league kind carries key dates.
    if (req.body?.calendar && typeof req.body.calendar === "object") {
      const bad = validateCalendar(req.body.calendar);
      if (bad) return res.status(400).json({ error: bad });
      // The page sends the whole calendar: a date it no longer holds (blanked, or Reset to Defaults) goes as null, so the
      // saved date comes off and its default applies, as on League Settings (settingsDiff.ts).
      const next = normalizeCalendar(req.body.calendar);
      const stored = normalizeCalendar((league.settings as any)?.calendar);
      patch.calendar = { ...Object.fromEntries(Object.keys(stored).filter((k) => !(k in next)).map((k) => [k, null])), ...next };
    }
    // Rules engine (plan 1.3): eligibility thresholds, caps, lineup lock, best ball.
    if (req.body?.rules && typeof req.body.rules === "object") {
      const bad = validateRules(req.body.rules);
      if (bad) return res.status(400).json({ error: bad });
      patch.rules = normalizeRules(req.body.rules);
    }
    // Waiver mode and schedule (plan 2.2).
    if (req.body?.waivers && typeof req.body.waivers === "object") {
      const bad = validateWaiverSettings(req.body.waivers);
      if (bad) return res.status(400).json({ error: bad });
      const cur = (league.settings as any)?.waivers ?? {};
      patch.waivers = { ...resolveWaiverSettings({ waivers: req.body.waivers }, league.kind), lastRunAt: cur.lastRunAt ?? null };
    }
    // Marketplace listing (plan 7.5).
    if (req.body?.marketplace && typeof req.body.marketplace === "object") {
      const bad = validateMarketplace(req.body.marketplace);
      if (bad) return res.status(400).json({ error: bad });
      patch.marketplace = req.body.marketplace;
    }
    // Discord posting (plan 7.3): webhook + event toggles, every kind.
    if (req.body?.discord && typeof req.body.discord === "object") {
      const bad = validateDiscordSettings(req.body.discord);
      if (bad) return res.status(400).json({ error: bad });
      patch.discord = normalizeDiscordSettings(req.body.discord, (league.settings as any)?.discord);
    }
    // Open join for every kind (WP10 10.6); kinds.ts decides which membership keys a kind takes.
    if (req.body?.membership && typeof req.body.membership === "object") patch.membership = normalizeMembershipPatch(league.kind, (league.settings as any)?.membership, req.body.membership);
    if (game?.positionLimits) {
      const pl = game.positionLimits;
      game.positionLimits = { maxPitchers: pl.maxPitchers == null || pl.maxPitchers === "" ? null : Math.max(0, Math.min(40, Number(pl.maxPitchers))), maxHitters: pl.maxHitters == null || pl.maxHitters === "" ? null : Math.max(0, Math.min(40, Number(pl.maxHitters))) };
    }
    let out: any = { ok: true };
    const held = game ? await addOnGame(league.kind)?.beforeSettingsSave?.(db as any, league, cur, game) : null;
    if (held) return res.status(held.status).json({ error: held.error });
    if (Object.keys(patch).length) {
      await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: req.user.id, action: "settings_before", payload: { game: cur, membership: (league.settings as any)?.membership ?? null } });
      out = await updateLeagueSettings(db as any, league.id, patch, req.user.id);
    }
    const name = clampLeagueName(req.body?.name);
    if (req.body?.name != null && name.length < NAME_MIN) return res.status(400).json({ error: nameTooShort("League") });
    if (name) assertClean(name, "That league name");
    if (name && name !== league.name) await db.update(hostedLeagues).set({ name, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
    const changed = [...Object.keys(patch), ...(name && name !== league.name ? ["name"] : [])];
    if (changed.length) await postSystemMessage(db as any, league.id, `The commissioner updated ${changed.join(" and ")}${live && patch.game ? "; standings re-score" : ""}.`).catch(() => {});
    // New rules land in the league server's #rules as a fresh card.
    if (patch.rules || patch.game || patch.roster || patch.waivers || patch.trades) discordInBackground(postRulesUpdate(db as any, { id: league.id, name: name || league.name, settings: out.settings ?? league.settings, leagueType: league.leagueType, teamCount: league.teamCount }));
    if (patch.calendar || name) import("../discord/events").then((ev) => ev.syncEventsInBackground(db as any, league.id)).catch(() => undefined);
    // The saved settings as the commissioner's own GET reads them (redactSettings): other managers' plans, the API hash and Discord stay out.
    res.json({ ok: true, settings: redactSettings(out.settings ?? league.settings, settingsViewerOf(m)), name: name || league.name, visibility: vis?.visibility ?? league.visibility });
  } catch (err) {
    if (isVisibilityError(err)) return res.status(err.status).json({ error: err.message });
    if (!engineErrors(res, err)) { console.error("[hosted-fun] settings error:", err); res.status(500).json({ error: "Failed to save settings" }); }
  }
});

// The playoff field is set by FanRanked (playoffField.ts), never by the commissioner.

export default router;
