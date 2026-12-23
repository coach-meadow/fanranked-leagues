/**
 * Setting up the wake-up (league-site/setup/wake.sql) on the site's own database, when the site opens and again after
 * its address changes. A database that cannot do it leaves the site working: it then wakes only when someone visits.
 */
import { createHash } from "crypto";
import type { SetupClient } from "../../../server/setup/newDatabase";
import { wakeSql } from "../../setup/wakeSql";
import { runsSignIn } from "../accounts/signInServer";
import { withClient } from "../database";

/** `reason` is for the host to read, and is null while it works. */
export interface WakeStatus { state: "on" | "off"; reason: string | null }

const off = (reason: string): WakeStatus => ({ state: "off", reason });
let status = off("The site is still starting. Look again in a minute.");
/** Whether the database can wake this site when something is due. */
export const wakeStatus = (): WakeStatus => status;

/** The setup script is run once for each version of it, address and secret; the schema's comment says which ran. */
export async function setUpWake(client: SetupClient, siteUrl: string, secret: string): Promise<WakeStatus> {
  if (!siteUrl.startsWith("https://")) return off("The site's address does not start with https://, so its database cannot safely call it.");
  const [{ n }] = await client.rows("select count(*)::int as n from pg_available_extensions where name in ('pg_cron', 'pg_net')");
  if (Number(n) < 2) return off("This database has no scheduler (pg_cron and pg_net). A Supabase database has both.");
  const script = wakeSql(siteUrl, secret);
  const version = createHash("sha256").update(script).digest("hex");
  const [had] = await client.rows("select obj_description(to_regnamespace('league_wake'), 'pg_namespace') as version");
  if (had?.version !== version) {
    await client.exec(script);
    await client.exec(`comment on schema league_wake is '${version}'`);
  }
  const [job] = await client.rows("select active from cron.job where jobname = 'league-site-wake'");
  return job?.active ? { state: "on", reason: null } : off("The wake-up is switched off in the database. In Supabase, open Integrations, then Cron, and turn on league-site-wake.");
}

/** Never throws: what went wrong is in wakeStatus() and the log. */
export async function installWake(): Promise<void> {
  // Only a free host puts a server to sleep.
  if (runsSignIn()) { status = off("Not needed. This server does not go to sleep."); return; }
  try {
    status = await withClient((client) => setUpWake(client, process.env.PUBLIC_SITE_URL ?? "", process.env.WAKE_SECRET ?? ""));
  } catch (e) {
    const said = e instanceof Error ? e.message : String(e);
    status = off(`The database would not set up the wake-up: ${said}`);
  }
  if (status.reason) console.warn(`[wake] off: ${status.reason}`);
}
