/**
 * A league site's settings from its host (Render), read before anything else starts. The free path asks for one,
 * SITE_KEY (shared/hosted/siteKey.ts), which holds DATABASE_URL and two Supabase keys; each can be set by its own name
 * too. The rest is worked out here from those and from what Render says itself.
 * This file must not import the site's code: server/config.ts reads the settings once, as it loads.
 */
import { createHmac } from "crypto";
import { readSiteKey } from "../../shared/hosted/siteKey";

export interface MissingSetting { name: string; why: string }

/** The Supabase project a connection string belongs to: db.<ref>.supabase.co, or the pooler's user postgres.<ref>. */
export function supabaseRef(databaseUrl: string | undefined): string | null {
  let url: URL;
  try { url = new URL(databaseUrl ?? ""); } catch { return null; }
  return /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname)?.[1] ?? /^postgres\.([a-z0-9]{20})$/.exec(decodeURIComponent(url.username))?.[1] ?? null;
}

const isUrl = (s: string | undefined) => { try { return Boolean(new URL(s ?? "")); } catch { return false; } };

/** Fills in what can be worked out and answers what the host still has to add. */
export function fillSettings(env: NodeJS.ProcessEnv): MissingSetting[] {
  const trimmed = (name: string) => { const v = env[name]?.trim(); if (v) env[name] = v; else delete env[name]; return v || undefined; };
  for (const name of ["SITE_KEY", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "TOKEN_ENCRYPTION_KEY", "PUBLIC_SITE_URL", "AUTH_URL"]) trimmed(name);

  // process.env turns undefined into the word "undefined", which would read as a setting that is there.
  const orElse = (name: string, value: string | undefined) => { if (!env[name] && value) env[name] = value; };
  const key = readSiteKey(env.SITE_KEY ?? "");
  const unread = Boolean(env.SITE_KEY) && !Object.keys(key).length;
  orElse("DATABASE_URL", key.databaseUrl);
  orElse("SUPABASE_SECRET_KEY", key.secretKey);
  orElse("SUPABASE_PUBLISHABLE_KEY", key.publishableKey);
  // A whole key brings the code its owner's link opens the site with, in place of the one Render made.
  if (key.code) env.SETUP_CODE = key.code;
  orElse("NEW_SITE_NAME", key.name);
  // Supabase's newer names for the same two keys.
  orElse("SUPABASE_SERVICE_ROLE_KEY", env.SUPABASE_SECRET_KEY);
  orElse("SUPABASE_ANON_KEY", env.SUPABASE_PUBLISHABLE_KEY);
  // Sign-in beside the site is asked through the site itself (accounts/signInServer.ts).
  if (env.AUTH_URL) env.SUPABASE_URL = `http://127.0.0.1:${env.PORT || 5000}`;
  const ref = supabaseRef(env.DATABASE_URL);
  if (!env.SUPABASE_URL && ref) env.SUPABASE_URL = `https://${ref}.supabase.co`;
  orElse("PUBLIC_SITE_URL", env.RENDER_EXTERNAL_URL);
  if (env.PUBLIC_SITE_URL) env.PUBLIC_SITE_URL = env.PUBLIC_SITE_URL.replace(/\/+$/, "");
  if (env.TOKEN_ENCRYPTION_KEY) env.WAKE_SECRET ||= createHmac("sha256", env.TOKEN_ENCRYPTION_KEY).update("wake").digest("hex");

  const missing: MissingSetting[] = [];
  const need = (name: string, ok: boolean, why: string) => { if (!ok) missing.push({ name, why }); };
  need("SITE_KEY", !unread, "This is not a whole site key. Copy it again and paste all of it.");
  if (!unread) need("DATABASE_URL", isUrl(env.DATABASE_URL), env.DATABASE_URL
    ? "This is not a web address the site can read. If your database password has symbols in it, reset it in Supabase to letters and numbers only."
    : "In Supabase, press Connect, choose Session pooler and copy the connection string. Put your database password in it.");
  if (!unread) need("SUPABASE_SECRET_KEY", Boolean(env.SUPABASE_SERVICE_ROLE_KEY), "In Supabase, open Project Settings, then API Keys, and copy the secret key.");
  if (!unread) need("SUPABASE_PUBLISHABLE_KEY", Boolean(env.SUPABASE_ANON_KEY), "On the same Supabase page, copy the publishable key.");
  if (env.DATABASE_URL && isUrl(env.DATABASE_URL)) need("SUPABASE_URL", isUrl(env.SUPABASE_URL), "Your Supabase project's address, such as https://abc.supabase.co.");
  need("TOKEN_ENCRYPTION_KEY", Boolean(env.TOKEN_ENCRYPTION_KEY), "Render makes this one for you. Anywhere else, make it with: openssl rand -hex 32");
  need("PUBLIC_SITE_URL", isUrl(env.PUBLIC_SITE_URL), "This site's own address. Render fills it in by itself.");
  return missing;
}

/**
 * A database the site could not reach because DATABASE_URL itself is wrong, worded for the host, or null for anything that
 * may pass by itself (a database still starting, a network blip), which the host's restart tries again.
 */
export function databaseProblem(e: unknown, env: NodeJS.ProcessEnv): MissingSetting | null {
  const { code, message, address } = (e ?? {}) as { code?: unknown; message?: unknown; address?: unknown };
  const said = typeof message === "string" ? message : "";
  const why = code === "28P01" ? "The database turned down its password. Put your database password where the connection string says [YOUR-PASSWORD], without the brackets. If it has symbols in it, reset it in Supabase to letters and numbers only."
    : code === "3D000" ? "There is no database by the name at the end of this connection string. Copy it again from Supabase."
    : code === "ENOTFOUND" ? "There is no server at the address in this connection string. Copy it again from Supabase: press Connect and choose Session pooler."
    : (code === "ENETUNREACH" || code === "EHOSTUNREACH") && typeof address === "string" && address.includes(":") ? "This is the direct connection, which this host cannot reach. In Supabase, press Connect and choose Session pooler instead."
    : /tenant or user not found/i.test(said) ? "Supabase does not know this project or user. Copy the Session pooler string again. If your Supabase project is paused, press Restore there first, then restart the site."
    : null;
  // The connection string came in SITE_KEY, so that is the setting to fix.
  const inKey = Boolean(env.SITE_KEY) && readSiteKey(env.SITE_KEY ?? "").databaseUrl === env.DATABASE_URL;
  return why ? { name: inKey ? "SITE_KEY" : "DATABASE_URL", why } : null;
}
