/**
 * The project hears once a day how many leagues and teams a site has, so it knows whether anyone uses the software.
 * Nothing is sent before the owner has been through setup, where it says so, or once they turn it off.
 */
import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { SITE_COUNT_PATH, siteCountSchema, type SiteCount } from "../../../shared/hosted/siteCount";
import { VALUES_CREDIT } from "../../../shared/hosted/valuesApi";
import { db } from "../../../server/db";
import { saveSiteSettings, siteSettings } from "../settings";
import { SITE_VERSION } from "./version";

/** Answers what it sent, or null. A day it could not send is a day not counted. */
export async function sendDailyCount(now = new Date()): Promise<SiteCount | null> {
  const { finished, noDailyCount, siteId, countedOn } = siteSettings().choices;
  const today = now.toISOString().slice(0, 10);
  if (!finished || noDailyCount || countedOn === today) return null;
  const { rows: [r] } = await db.execute<{ leagues: string; teams: string }>(sql`
    select count(distinct l.id) as leagues, count(f.id) as teams from hosted_leagues l
    left join hosted_franchises f on f.league_id = l.id and f.user_id is not null where l.visibility <> 'sample'`);
  const count = siteCountSchema.parse({ site: siteId ?? randomUUID(), version: SITE_VERSION.number, leagues: Number(r.leagues), teams: Number(r.teams) });
  // Kept first: a site that cannot save would be a new one every day.
  if (!siteId) await saveSiteSettings({ choices: { siteId: count.site } });
  const sent = await fetch(`${VALUES_CREDIT.url}${SITE_COUNT_PATH}`, {
    method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "league-site" }, body: JSON.stringify(count), signal: AbortSignal.timeout(10_000),
  }).then((res) => res.ok, () => false);
  if (!sent) { console.warn("[daily count] not sent today"); return null; }
  await saveSiteSettings({ choices: { countedOn: today } });
  return count;
}
