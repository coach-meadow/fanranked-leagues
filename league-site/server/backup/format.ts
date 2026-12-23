/**
 * A site's backup: one gzip file of lines. First what it is, then every account, then each table (a line with its name
 * and columns, then a line for each row, every value as Postgres writes it as text), then a line with the counts, which a
 * file that was cut off does not have.
 */
import type { Readable } from "stream";

export const BACKUP_FORMAT = 1;

export interface BackupHead {
  leagueSiteBackup: typeof BACKUP_FORMAT;
  madeAt: string;
  site: string;
  owner: string;
  version: string;
  /** The migrations its tables were built from: a restore builds the same, loads, then updates. */
  migrations: string[];
}
export interface BackupAccount { id: string; email: string; name: string | null }
export interface BackupTable { table: string; columns: string[] }
/** Rows in each table, and accounts. */
export interface BackupEnd { end: Record<string, number>; accounts: number }

/**
 * Tables a backup leaves out: what belongs to one server or one browser, and page-speed samples. Nothing read from MLB's
 * feed is, since a finished season is read once and leagues' scores stand on it.
 */
export const LEFT_OUT_TABLES: readonly string[] = [
  "league_site_migrations", "league_site_reset_links",
  // Alerts are signed with the site's own keys, which a new site makes again: each browser is asked once more.
  "hosted_push_subscriptions", "hosted_push_tokens", "hosted_app_devices", "hosted_live_activities",
  "rum_vitals",
];

/**
 * Columns holding a key or a sign-in to another service, and what goes in the file instead. They are encrypted with the
 * site's TOKEN_ENCRYPTION_KEY, so a new site could not read them anyway.
 */
export const BLANKED_COLUMNS: Readonly<Record<string, string | null>> = {
  "league_site_settings.secrets": null,
  "league_site_value_settings.api_key": null,
  "user_discord_links.access_token": "",
  "user_discord_links.refresh_token": null,
  "user_discord_links.token_expires_at": null,
  "hosted_discord_guilds.webhook_id": null,
  "hosted_discord_guilds.webhook_token": null,
  "hosted_chat_channels.discord_webhook_id": null,
  "hosted_chat_channels.discord_webhook_token": null,
};

/** Lines of a text stream. Unlike readline's, a stream that fails here fails the loop reading it. */
export async function* linesOf(stream: Readable): AsyncGenerator<string> {
  let parts: string[] = [];
  stream.setEncoding("utf8");
  for await (const chunk of stream as AsyncIterable<string>) {
    let from = 0;
    for (let at = chunk.indexOf("\n"); at >= 0; at = chunk.indexOf("\n", from)) {
      parts.push(chunk.slice(from, at));
      yield parts.join("");
      parts = [];
      from = at + 1;
    }
    if (from < chunk.length) parts.push(chunk.slice(from));
  }
  if (parts.length) yield parts.join("");
}
