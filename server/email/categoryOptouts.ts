/**
 * The per-category email switches (shared/emailCategories.ts), stored in email_category_optouts (migration 0114): one
 * row per address per category turned off. This module is the table's only reader and writer.
 *
 `optedOutAddresses` answers "nobody" (everyone stays opted in), the
 * settings reads and writes throw `EmailSettingsUnavailable` (the routes answer 503), and `turnOffCategory` puts the
 * address on the global suppression list instead, so an unsubscribe click is always honored.
 */
import { sql } from "drizzle-orm";
import { tableExists } from "../hosted/schemaProbe";
import { emailPreferencesView, isOptionalCategory, offCategoryLabels, type EmailPreferencesView, type OptionalEmailCategory } from "@shared/emailCategories";
import { addToSuppressionList, isSuppressed, type SqlDb } from "./unsubscribe";

export const OPTOUT_TABLE = "email_category_optouts";

/** The table is not there yet (migration 0114 unapplied). */
export class EmailSettingsUnavailable extends Error {
  constructor() {
    super("Email settings are not available yet. Try again soon.");
    this.name = "EmailSettingsUnavailable";
  }
}

const clean = (email: string) => String(email ?? "").trim().toLowerCase();
const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];
const ready = (db: SqlDb) => tableExists(db as any, OPTOUT_TABLE);

/**
 * Which of these addresses (lowercased) turned `category` off. One query; an empty set when the table is missing.
 * sendEmail's one check.
 */
export async function optedOutAddresses(db: SqlDb, emails: readonly string[], category: OptionalEmailCategory): Promise<Set<string>> {
  const list = Array.from(new Set(emails.map(clean).filter(Boolean)));
  if (!list.length || !(await ready(db))) return new Set();
  const r = await db.execute(sql`
    select email from email_category_optouts
    where category = ${category} and email in (${sql.join(list.map((e) => sql`${e}`), sql`, `)})`);
  return new Set(rowsOf(r).map((x) => String(x.email)));
}

/** The categories one address turned off. Throws EmailSettingsUnavailable when the table is missing. */
export async function categoriesOff(db: SqlDb, email: string): Promise<Set<string>> {
  if (!(await ready(db))) throw new EmailSettingsUnavailable();
  const r = await db.execute(sql`select category from email_category_optouts where email = ${clean(email)}`);
  return new Set(rowsOf(r).map((x) => String(x.category)));
}

/** Turn one category on (delete the row) or off (insert it). Idempotent. Throws EmailSettingsUnavailable when the table is missing. */
export async function setCategory(db: SqlDb, who: { email: string; userId?: string | null }, category: OptionalEmailCategory, on: boolean): Promise<void> {
  if (!isOptionalCategory(category)) throw new Error(`not an optional email category: ${category}`);
  const email = clean(who.email);
  if (!email) throw new Error("no email address");
  if (!(await ready(db))) throw new EmailSettingsUnavailable();
  if (on) {
    await db.execute(sql`delete from email_category_optouts where email = ${email} and category = ${category}`);
    return;
  }
  await db.execute(sql`
    insert into email_category_optouts (email, category, user_id) values (${email}, ${category}, ${who.userId ?? null})
    on conflict (email, category) do update set user_id = coalesce(email_category_optouts.user_id, excluded.user_id)`);
}

/** Everything the settings page shows for one address. Throws EmailSettingsUnavailable when the table is missing. */
export async function emailPreferences(db: SqlDb, email: string): Promise<EmailPreferencesView> {
  const off = await categoriesOff(db, email);
  return emailPreferencesView(clean(email), off, await isSuppressed(db, email));
}

/**
 * The category footer link and its one-click POST: turn the category off and answer with the settings. Before 0114 is
 * applied there is nowhere to keep one category, so the address goes on the global suppression list instead (an
 * unsubscribe is always honored) and the view says the switches are not available yet.
 */
export async function turnOffCategory(db: SqlDb, who: { email: string; userId?: string | null }, category: OptionalEmailCategory): Promise<EmailPreferencesView> {
  if (!(await ready(db))) {
    await addToSuppressionList(db, who);
    return emailPreferencesView(clean(who.email), new Set(), true, false);
  }
  await setCategory(db, who, category, false);
  return emailPreferences(db, who.email);
}

/** The labels of the categories a user's address turned off, for the admin user detail; [] when the table is missing. */
export async function offLabelsFor(db: SqlDb, email: string | null | undefined): Promise<string[]> {
  if (!email || !(await ready(db))) return [];
  return offCategoryLabels(await categoriesOff(db, email));
}
