/**
 * The nightly scheduled rollover (P1 cap parity, Sep 2026). Runs after the legality sweep in the hosted-legality job,
 * over every live league with settings.rollover.auto: the league rolls over on the calendar's rollover date; a
 * failure tells the commissioners once a day (rollover_failed) and the next night tries again. Idempotent: the
 * rollover moves the season on. The expiring-contract notices went with contracts (keeper engine, Oct 8 2026).
 */
import { and, inArray, ne } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { resolveCalendar } from "@shared/hosted/calendar";
import { autoRolloverDue, resolveContractAutomation } from "@shared/hosted/contractAutomation";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { type HostedDb } from "./core/db";
import { etDate } from "./scoring/statSync";
import { notifyRolloverFailed } from "./notifyEvents";
import { notDemo } from "./demoLeagues";

const LIVE_STATES = ["in_season", "offseason", "predraft", "drafting"];

export async function runContractAutomation(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; rolled: number; failed: number }> {
  // The scheduled rollover runs here: a demo league (its own 2026 clock) never rolls over on the real date.
  const leagues = await (db as any).select().from(hostedLeagues).where(and(inArray(hostedLeagues.state, LIVE_STATES), ne(hostedLeagues.visibility, "sample"), notDemo()));
  const today = etDate(nowMs);
  let rolled = 0, seen = 0, failed = 0;
  for (const league of leagues) {
    const s: any = league.settings ?? {};
    if (!resolveContractAutomation(s).autoRollover) continue;
    seen++;
    const season = Number(league.seasonYear);
    // A contract league rolls over a week after its season by default.
    const cal = resolveCalendar(s.calendar, season, league.mode === "postseason" ? "postseason" : "season", { contracts: contractModeOn(s) });
    // Scheduled rollover on the calendar date. WP7 7.3: a failure tells the commissioners once a day; the
    // league stays due, so the next nightly run tries again.
    if (!autoRolloverDue(s, league.state, season, cal, today)) continue;
    const { rolloverSeason } = await import("./rollover");
    try {
      await rolloverSeason(db, league.id, "system", {}, nowMs);
      rolled++;
    } catch (e: any) {
      const message = String(e?.message ?? e);
      console.warn(`[contract-automation] ${league.id} rollover failed:`, message);
      await notifyRolloverFailed(db, league.id, { season, message }, nowMs);
      failed++;
    }
  }
  return { leagues: seen, rolled, failed };
}
