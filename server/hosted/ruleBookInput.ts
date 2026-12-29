/**
 * The rule book's input for one reader (moved from server/mobile/appReads.ts, Dec 4 2026, so the website's constitution
 * routes read it without the app's read module): the league's settings as this viewer may see them, and the next draft
 * for a seat. The app's Rules read and the constitution written from League Settings both call it.
 */
import type { RuleBookInput } from "@shared/hosted/rulesBook";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import { keyDraftsRead, nextDraftForRules } from "./draftSetup";
import { hasPlayedASeason } from "./leagueLifecycle";
import { membershipOf, type Membership } from "./membership";
import { redactSettings, settingsViewerOf } from "./leagueApi";

export async function ruleBookInputRead(db: any, m: Membership, userId: string): Promise<{ nowMs: number; input: RuleBookInput }> {
  const { league, franchises } = m;
  const nowMs = clockNow();
  const seated = membershipOf(m, userId).isMember;
  const [played, draft, keyDrafts] = await Promise.all([
    hasPlayedASeason(db, league).catch(() => false),
    seated && !m.viewer ? nextDraftForRules(db, league.id) : null,
    keyDraftsRead(db, league),
  ]);
  const settings: any = redactSettings(league.settings, settingsViewerOf(m));
  return { nowMs, input: { league: { ...league, hasPlayedASeason: played, keyDrafts, calendar: settings?.calendar ?? null, settings }, franchises, isCommissioner: m.isCommissioner, today: etDate(nowMs), draft } };
}
