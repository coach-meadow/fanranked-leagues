/**
 * Whether rosters are legal and what the season allows (plan 2.5):
 */
import { Router } from "express";
import { hostedLeagueAudit } from "@shared/schema";
import { normalizeSeasonPatch } from "@shared/hosted/seasonMode";
import { normalizeEnforcementPatch } from "@shared/hosted/legalityEnforcement";
import { settingsSaveChanges } from "@shared/hosted/settingsChangeNotice";
import { clockNow } from "../lib/clock";
import { outsideContest } from "../hosted/outsideContest";
import { settingsViewerOf } from "../hosted/leagueApi";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { postSystemMessage } from "../hosted/fun/onboarding";
import { DraftEngineError } from "../hosted/core/errors";
import { seasonModeFor, setSeasonMode } from "../hosted/seasonMode";
import { runLegalitySweep, setOverride, auditReport, enforcementSummary, legalityRead } from "../hosted/legality";
import { patchLeagueSettings } from "../hosted/leagueSettings";
import { isAdminEmail } from "./middleware";
import { leagueAction } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/legality", isAuthenticated, leagueAction("member", (m, req) =>
  legalityRead(db as any, m.league, { franchiseId: m.mine?.id ?? null, viewer: settingsViewerOf(m), fresh: req.query.fresh === "1" })));

/** Commissioner: the enforcement mode per issue kind, whether illegal moves pass, and the daily penalty. */
router.post("/api/hosted/leagues/:id/legality/enforcement", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const n = normalizeEnforcementPatch(req.body ?? {});
  if ("error" in n) throw new DraftEngineError("invalid_settings", n.error);
  const withPatch = (s: any) => {
    const prev = s.legality ?? {};
    return { ...s, legality: { ...prev, enforcement: { ...(prev.enforcement ?? {}), ...n.value.enforcement }, ...(n.value.allowIllegal !== undefined ? { allowIllegal: n.value.allowIllegal } : {}), ...(n.value.penaltyPoints !== undefined ? { penaltyPoints: n.value.penaltyPoints } : {}) } };
  };
  // The Open's Settings warning: Allow Illegal Moves takes a league off FanRanked Standard, so a save
  // that would take the league out of the Open stops with the same 409 a settings save gets (grandPrize/ruleChange.ts)
  // until the commissioner sends it again with confirmGrandPrize: true.
  if (req.body?.confirmGrandPrize !== true) {
    await outsideContest().settingsGuard({ isAdmin: isAdminEmail(req.user?.email) })(db as any, m.league as any, withPatch(m.league.settings ?? {}));
  }
  let before: unknown = null;
  const settings = await patchLeagueSettings(db as any, m.league.id, (s) => { before = s; return withPatch(s); });
  // `changes`: the members' League Settings Changes email (settingsChangeNotices.ts) lists what this save changed.
  await db.insert(hostedLeagueAudit).values({ leagueId: m.league.id, actorUserId: req.user.id, action: "settings_updated", payload: { sections: ["legality"], patch: n.value, changes: settingsSaveChanges(m.league as any, before, settings) } });
  await postSystemMessage(db as any, m.league.id, "The commissioner updated how illegal rosters are enforced. Details are under Rules.").catch(() => {});
  return { enforcement: enforcementSummary(settings) };
}));

// ── Offseason Mode and Season Mode ───────────────────────

router.get("/api/hosted/leagues/:id/season-mode", isAuthenticated, leagueAction("member", async (m) => ({ season: await seasonModeFor(db as any, m.league, clockNow()) })));

/** Commissioner: switch to Offseason Mode or Season Mode by hand, or follow the calendar again ("auto"). */
router.post("/api/hosted/leagues/:id/season-mode", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const to = String(req.body?.mode ?? "");
  const before = await seasonModeFor(db as any, m.league, clockNow());
  const season = await setSeasonMode(db as any, m.league, to as any, req.user.id);
  if (before && before.mode !== season.mode) {
    await postSystemMessage(db as any, m.league.id, season.mode === "offseason"
      ? "The commissioner started the offseason. Roster rules are paused until the season starts."
      : "The commissioner started the season. Roster rules apply again from today.").catch(() => {});
    // Every team's roster is checked at once, so a manager learns today what to fix.
    if (season.mode === "season") await runLegalitySweep(db as any, clockNow(), m.league.id).catch((e) => console.warn("[hosted] season start sweep:", e));
  }
  return { season };
}));

/** Commissioner: what Offseason Mode allows (free agent adds, trades). */
router.post("/api/hosted/leagues/:id/season-mode/settings", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const n = normalizeSeasonPatch(req.body ?? {});
  if ("error" in n) throw new DraftEngineError("invalid_settings", n.error);
  let before: unknown = null;
  const after = await patchLeagueSettings(db as any, m.league.id, (s) => { before = s; return { ...s, season: { ...(s.season ?? {}), ...n.value } }; });
  await db.insert(hostedLeagueAudit).values({ leagueId: m.league.id, actorUserId: req.user.id, action: "settings_updated", payload: { sections: ["season"], patch: n.value, changes: settingsSaveChanges(m.league as any, before, after) } });
  return { season: await seasonModeFor(db as any, { id: m.league.id }, clockNow()) };
}));

router.post("/api/hosted/leagues/:id/legality/override", isAuthenticated, leagueAction("commissioner", (m, req) =>
  setOverride(db as any, m.league.id, String(req.body?.franchiseId ?? ""), String(req.body?.code ?? ""), String(req.body?.reason ?? ""), req.user.id, req.body?.until ? String(req.body.until) : null, !!req.body?.remove),
));

router.get("/api/hosted/leagues/:id/audit-report", isAuthenticated, leagueAction("commissioner", (m, req) =>
  auditReport(db as any, m.league.id, String(req.query.month ?? new Date(clockNow()).toISOString().slice(0, 7))),
));

export default router;
