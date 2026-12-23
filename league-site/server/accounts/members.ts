/**
 * The site's accounts, for its admins, and the one-time links that set a new password. An admin hands one out, or the
 * site emails one to the account's own address (forgot.ts). Whoever opens a link takes over the account, so a league's
 * commissioner cannot make one, and one of the site's owners cannot make one for another.
 */
import { createHash, randomBytes } from "crypto";
import { sql, type SQL } from "drizzle-orm";
import type { SiteMember } from "../../../shared/hosted/siteAccounts";
import type { HostedDb } from "../../../server/hosted/core/db";
import { isAdminEmail } from "../../../server/routes/middleware";
import { AccountError } from "./accounts";
import { runsSignIn } from "./signInServer";

const LINK_HOURS = 24;
export const EMAILED_LINK_HOURS = 1;
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const GONE = "This link has been used or is out of date. Ask for a new one.";

/** An owner may reset any member and themselves, never the site's other owners. */
export const mayReset = (byId: string, person: { id: string; email: string | null }): boolean => person.id === byId || !isAdminEmail(person.email);

/** The driver behind a HostedDb is left open in its type; every one answers with `rows`. */
const read = async <T = unknown>(db: Pick<HostedDb, "execute">, query: SQL) => ((await db.execute(query)) as { rows: T[] }).rows;

export async function listMembers(db: HostedDb, askedBy: string): Promise<SiteMember[]> {
  const rows = await read<Omit<SiteMember, "admin" | "canReset">>(db, sql`
    select u.id, coalesce(nullif(u.display_name, ''), nullif(concat_ws(' ', u.first_name, u.last_name), ''), u.email, 'No name') as name,
      coalesce(u.email, '') as email,
      coalesce((select json_agg(json_build_object('league', l.name, 'team', t.name) order by l.name, t.name)
        from (select f.league_id, f.name from hosted_franchises f where f.user_id = u.id
              union all select f.league_id, f.name from hosted_team_managers m join hosted_franchises f on f.id = m.franchise_id where m.user_id = u.id) t
        join hosted_leagues l on l.id = t.league_id), '[]'::json) as teams
    from users u order by lower(coalesce(nullif(u.display_name, ''), u.first_name, u.email))`);
  return rows.map((r) => ({ ...r, admin: isAdminEmail(r.email), canReset: mayReset(askedBy, r) }));
}

/** Refuses a link one owner of the site would make for another. */
export async function mustBeResettable(db: HostedDb, byId: string, userId: string): Promise<void> {
  const [person] = await read<{ id: string; email: string | null }>(db, sql`select id, email from users where id = ${userId}`);
  if (person && !mayReset(byId, person)) throw new AccountError(`They run this site too, so only they can reset their password. They can use Forgot Password if the site sends email, ${runsSignIn() ? "or make a link on the server: see Forgot Your Own Password in the README" : "or reset it in Supabase under Authentication, Users"}.`, 403);
}

/**
 * A new link for this person. One an admin makes ends any they had before. An emailed one leaves them: anyone can ask
 * for an email with only an address, and must not be able to end a link an admin just handed over.
 */
export async function makeResetLink(db: HostedDb, userId: string, { emailed = false } = {}): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + (emailed ? EMAILED_LINK_HOURS : LINK_HOURS) * 3_600_000).toISOString();
  await db.transaction(async (tx) => {
    // Locks the person's row, so two links made at once leave one.
    const rows = await read(tx, sql`select id from users where id = ${userId} for update`);
    if (!rows.length) throw new AccountError("There is no such member.", 404);
    await tx.execute(sql`delete from league_site_reset_links where user_id = ${userId} and (${!emailed} or used_at is not null or expires_at <= now())`);
    await tx.execute(sql`insert into league_site_reset_links (token_hash, user_id, expires_at) values (${hashOf(token)}, ${userId}, ${expiresAt}::timestamptz)`);
  });
  return { token, expiresAt };
}

/** This person has chosen a password with a link of ours. */
export const usedALink = async (db: HostedDb, userId: string): Promise<boolean> =>
  (await read(db, sql`select 1 from league_site_reset_links where user_id = ${userId} and used_at is not null`)).length > 0;

export const resetUrl = (token: string): string => `${process.env.PUBLIC_SITE_URL}/reset/${token}`;

/** Whose link it is, for its page. */
export async function resetLinkOwner(db: HostedDb, token: string): Promise<{ email: string }> {
  const rows = await read<{ email: string | null }>(db, sql`
    select u.email from league_site_reset_links l join users u on u.id = l.user_id
    where l.token_hash = ${hashOf(token)} and l.used_at is null and l.expires_at > now()`);
  if (!rows.length) throw new AccountError(GONE, 404);
  return { email: rows[0].email ?? "" };
}

/** Uses the link up and changes the password together, and ends the person's other links. When the change fails, they still work. */
export async function spendResetLink<T>(db: HostedDb, token: string, change: (userId: string) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const rows = await read<{ user_id: string }>(tx, sql`
      update league_site_reset_links set used_at = now()
      where token_hash = ${hashOf(token)} and used_at is null and expires_at > now() returning user_id`);
    if (!rows.length) throw new AccountError(GONE, 404);
    const userId = rows[0].user_id;
    await tx.execute(sql`delete from league_site_reset_links where user_id = ${userId} and used_at is null`);
    return change(userId);
  });
}

/**
 * Signs the account out everywhere but the session in `keep`. Supabase keeps sessions in the site's own database. A
 * project that does not let the site at them leaves them to run out, so a refusal is logged and the password stays changed.
 */
export async function endSessions(db: HostedDb, userId: string, keep: string | null = null): Promise<void> {
  try {
    const rows = await read<{ there: boolean }>(db, sql`select to_regclass('auth.sessions') is not null as there`);
    if (rows[0]?.there) await db.execute(sql`delete from auth.sessions where user_id::text = ${userId} and (${keep}::text is null or id::text <> ${keep}::text)`);
  } catch (e) {
    console.warn("[accounts] could not end an account's other sessions:", e instanceof Error ? e.message : e);
  }
}
