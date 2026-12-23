/**
 * A commissioner's settings save, as League Settings sends it (PATCH /api/hosted/leagues/:id/settings) and as the app's
 * narrow writes send one section (the League Calendar, server/mobile/appCommishSeason.ts). One path, so every caller
 * gets the same checks and side effects:
 *
 * - League Visibility rides along as a top-level key and goes first, through its one write path
 *   (leagueVisibility.ts): a bad value is a 400 before any section is written. The rest are sections.
 * - The Grand Prize: a save that would take the league out of its contest stops with a 409 carrying the warning
 *   (grandPrize/ruleChange.ts) until the commissioner sends it again with confirmGrandPrize: true.
 * - The sections go through updateLeagueSettings (leagueSettings.ts), and the league's chat hears which ones changed.
 * - loadedAt: the league's updatedAt as the page loaded it. A save after it to the same sections
 *   makes this one a 409 asking the commissioner to reload, instead of writing those sections back from an old copy.
 * - Other members' private player notes never go back to the commissioner, and neither does anything
 *   else every other settings read trims: other managers' watchlists, claim plans and
 *   preferences, the API token hash, the Discord section. The reply is redactSettings for the saver.
 */
import { isAdminEmail } from "../routes/middleware";
import type { HostedDb } from "./core/db";
import { postSystemMessage } from "./fun/onboarding";
import { redactSettings, type SettingsViewer } from "./leagueApi";
import { updateLeagueSettings } from "./leagueSettings";
import { setLeagueVisibility } from "./leagueVisibility";
import { outsideContest } from "./outsideContest";
import { settingsUpdatedLine } from "../../shared/hosted/settingsSaveLine";

/** `viewer`: who reads the reply (settingsViewerOf the saver's membership); without it, a commissioner with no team. */
export interface SettingsSaver { userId: string; email?: string | null; viewer?: SettingsViewer }

/** The chat line a settings save posts, naming the sections it touched (shared/hosted/settingsSaveLine.ts owns the words). */
export { settingsUpdatedLine };

/** `body`: the sections to save, plus `visibility` and `confirmGrandPrize` when sent. */
export async function saveCommissionerSettings(
  db: HostedDb,
  league: { id: string; visibility: string | null; settings?: unknown },
  saver: SettingsSaver,
  body: Record<string, any>,
) {
  // loadedAt: the league's updatedAt as League Settings loaded it, so a save made from an old copy is refused.
  const { visibility, confirmGrandPrize, loadedAt, ...sectionsPatch } = body ?? {};
  const vis = visibility !== undefined ? await setLeagueVisibility(db, league, visibility, saver.userId) : null;
  const guard = { ...(confirmGrandPrize === true ? {} : { check: outsideContest().settingsGuard({ isAdmin: isAdminEmail(saver.email ?? null) }) }), loadedAt };
  const out = Object.keys(sectionsPatch).length || visibility === undefined
    ? await updateLeagueSettings(db, league.id, sectionsPatch, saver.userId, guard)
    : { ok: true, settings: league.settings as any };
  // Null for a save of bookkeeping alone (the import review's ticks, the member switches): the league hears nothing.
  const line = settingsUpdatedLine(Object.keys(sectionsPatch));
  if (line) await postSystemMessage(db, league.id, line).catch(() => {});
  const viewer = saver.viewer ?? { userId: saver.userId, franchiseIds: [], isCommissioner: true };
  return { ...out, settings: redactSettings(out.settings, viewer), visibility: vis?.visibility ?? league.visibility };
}
