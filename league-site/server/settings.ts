/**
 * What the site remembers about itself (migration 0159): its name, color and logo, its admins, the choices made in setup
 * and the host's keys for other services. Keys are encrypted with TOKEN_ENCRYPTION_KEY, and only this file reads them.
 *
 * The league code reads keys and admins from its settings (server/config.ts `env` and process.env), so a saved one is
 * put there too: at the start, and again each time one changes.
 */
import { sql } from "drizzle-orm";
import type { SiteFacts } from "../../shared/hosted/siteSetup";
import type { WhoStarts } from "../../shared/hosted/siteLeagues";
import { SOURCE_URL } from "../../shared/hosted/siteSource";
import { env } from "../../server/config";
import { decryptToken, encryptToken } from "../../server/crypto";
import { db } from "../../server/db";
import { runsSignIn } from "./accounts/signInServer";
import { setSiteName, siteName } from "../identity";

/** The settings a host may save from the wizard. Anything set on the host itself wins over a saved one. */
export const SECRET_NAMES = [
  "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT",
  "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY",
  "RESEND_API_KEY", "EMAIL_FROM",
  "ANTHROPIC_API_KEY",
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Choices with no key in them. */
export interface SiteChoices {
  /** Steps the owner finished by choosing something. */
  steps?: Partial<Record<"values" | "name" | "notices", true>>;
  /** The owner closed the wizard. */
  finished?: true;
  /** The key an AI agent finishes the setup with, hashed, and when it stops working. */
  agent?: { key: string; until: string; /** It made the owner's account, so it may hand out the first password link. */ madeOwner?: true } | null;
  /** When the owner last downloaded a backup. */
  backedUpAt?: string;
  /** Who may start a league (hosts/hosts.ts): every member unless the owner says otherwise. */
  whoStarts?: WhoStarts;
  /** The link that invites someone to start leagues, and the ids of those who came by it. */
  startLink?: string | null;
  starters?: string[];
  /** A changed copy's own code, for the footer. News of versions still comes from the project itself. */
  sourceUrl?: string | null;
  /** The owner wants no email about new versions, and the last version they were emailed about. */
  noUpdateEmail?: boolean;
  updateTold?: string;
  /** The daily count (health/dailyCount.ts): turned off, the random id it goes under, and the day of the last one (UTC). */
  noDailyCount?: boolean;
  siteId?: string;
  countedOn?: string;
}

export interface SiteSettings { name: string | null; color: string | null; logo: string | null; adminEmails: string[]; choices: SiteChoices }

type Row = { name: string | null; color: string | null; logo: string | null; admin_emails: string; choices: SiteChoices; secrets: string | null };
const NONE: SiteSettings = { name: null, color: null, logo: null, adminEmails: [], choices: {} };

/** As the site last read or saved them. */
let current: SiteSettings = NONE;
export const siteSettings = (): SiteSettings => current;

const fromHost = new Set(["ADMIN_EMAILS", ...SECRET_NAMES].filter((name) => process.env[name]));
/** The host set this one itself, so the wizard cannot change it. */
export const setOnHost = (name: SecretName): boolean => fromHost.has(name);
function putInEnv(name: string, value: string | null): void {
  if (fromHost.has(name)) return;
  if (value) process.env[name] = value; else delete process.env[name];
  if (name in env || value) (env as Record<string, unknown>)[name] = value ?? undefined;
}

/** A site put up again on a new host has a new TOKEN_ENCRYPTION_KEY: it still starts, and its keys are entered again. */
function secretsOf(row: Row | undefined): Partial<Record<SecretName, string>> {
  if (!row?.secrets) return {};
  try { return JSON.parse(decryptToken(row.secrets)); }
  catch {
    console.warn("[settings] the saved Discord and email keys cannot be read, since TOKEN_ENCRYPTION_KEY has changed. Enter them again in setup.");
    return {};
  }
}
const emailsOf = (list: string) => list.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

/** Reads the saved settings and puts them where the league code looks. Call once the database has its tables. */
export async function loadSiteSettings(): Promise<SiteSettings> {
  const { rows } = await db.execute<Row & Record<string, unknown>>(sql`select name, color, logo, admin_emails, choices, secrets from league_site_settings`);
  const row = rows[0];
  const secrets = secretsOf(row);
  for (const name of SECRET_NAMES) putInEnv(name, secrets[name] ?? null);
  putInEnv("ADMIN_EMAILS", row?.admin_emails || null);
  setSiteName(row?.name ?? null);
  current = row ? { name: row.name, color: row.color, logo: row.logo, adminEmails: emailsOf(row.admin_emails), choices: row.choices } : NONE;
  return current;
}

/** Changes what is given and leaves the rest. A null secret forgets it. `choices` may be worked out from the saved ones, which nobody else changes meanwhile. */
export async function saveSiteSettings(change: { name?: string; color?: string | null; logo?: string | null; adminEmails?: string[]; choices?: SiteChoices | ((saved: SiteChoices) => SiteChoices); secrets?: Partial<Record<SecretName, string | null>> }): Promise<SiteSettings> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`insert into league_site_settings (id) values ('site') on conflict do nothing`);
    const { rows } = await tx.execute<Row & Record<string, unknown>>(sql`select name, color, logo, admin_emails, choices, secrets from league_site_settings for update`);
    const row = rows[0];
    const secrets = Object.fromEntries(Object.entries({ ...secretsOf(row), ...change.secrets }).filter(([, v]) => v));
    const chosen = typeof change.choices === "function" ? change.choices(row.choices) : change.choices;
    const choices: SiteChoices = { ...row.choices, ...chosen, steps: { ...row.choices.steps, ...chosen?.steps } };
    await tx.execute(sql`update league_site_settings set
      name = ${change.name ?? row.name},
      color = ${change.color === undefined ? row.color : change.color},
      logo = ${change.logo === undefined ? row.logo : change.logo},
      admin_emails = ${change.adminEmails ? change.adminEmails.join(",") : row.admin_emails},
      choices = ${JSON.stringify(choices)}::jsonb,
      secrets = ${Object.keys(secrets).length ? encryptToken(JSON.stringify(secrets)) : null},
      updated_at = now()`);
  });
  return loadSiteSettings();
}

/** Both are needed: Resend sends only from an address its owner has verified. */
export const sendsEmail = (): boolean => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** What every page is told. The logo's address changes with the logo, so a browser may keep it. */
export function siteFacts(): SiteFacts {
  const s = siteSettings();
  return {
    name: siteName(), color: s.color, logo: s.logo ? `/site/logo?v=${logoVersion(s.logo)}` : null,
    supabaseUrl: runsSignIn() ? null : process.env.SUPABASE_URL!, supabaseKey: process.env.SUPABASE_ANON_KEY!, email: sendsEmail(), ai: Boolean(process.env.ANTHROPIC_API_KEY), setup: !s.choices.finished,
    anyoneStarts: s.choices.whoStarts !== "invited", source: s.choices.sourceUrl || SOURCE_URL,
  };
}

function logoVersion(logo: string): string {
  let h = 0;
  for (let i = 0; i < logo.length; i++) h = (h * 31 + logo.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
