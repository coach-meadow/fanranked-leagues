/** The site's Supabase accounts, for a backup to list and a restore to make again under the same ids. */
import { supabaseAdmin } from "../../../server/auth/supabaseAdmin";
import { AccountError } from "../accounts/accounts";
import type { BackupAccount } from "./format";

const PER_PAGE = 1_000;
/** Accounts made at the same time. */
const AT_ONCE = 5;

/** Never a password, nor its hash. */
export async function listAccounts(): Promise<BackupAccount[]> {
  const out: BackupAccount[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: PER_PAGE });
    if (error) throw error;
    for (const u of data.users) if (u.email) out.push({ id: u.id, email: u.email.toLowerCase(), name: (u.user_metadata.full_name as string | undefined) ?? null });
    if (data.users.length < PER_PAGE) return out;
  }
}

/**
 * Makes the accounts this project does not have, with no password, and sets the owner's. An account already here under
 * the same id is kept as it is (the same project, with a new database). When one can't be made, those already made go.
 * Answers how to take back the ones it made.
 */
export async function restoreAccounts(accounts: readonly BackupAccount[], ownerEmail: string, ownerPassword: string): Promise<() => Promise<unknown>> {
  const owner = accounts.find((a) => a.email === ownerEmail);
  if (!owner) throw new AccountError("The backup has no account for the site's owner, so it can't be restored.");
  const here = await listAccounts();
  const byId = new Map(here.map((a) => [a.id, a])), byEmail = new Map(here.map((a) => [a.email, a]));
  const clash = accounts.find((a) => (byEmail.get(a.email) ?? a).id !== a.id || (byId.get(a.id) ?? a).email !== a.email);
  if (clash) throw new AccountError(`This Supabase project already has a different account for ${clash.email}. Delete it in Supabase, under Authentication, or use a new project.`, 409);

  const missing = accounts.filter((a) => !byId.has(a.id));
  const made: string[] = [];
  try {
    for (let i = 0; i < missing.length; i += AT_ONCE) {
      const done = await Promise.allSettled(missing.slice(i, i + AT_ONCE).map(async ({ id, email, name }) => {
        const { error } = await supabaseAdmin.auth.admin.createUser({
          id, email, email_confirm: true, ...(id === owner.id && { password: ownerPassword }), user_metadata: name ? { full_name: name } : {},
        });
        if (error) throw error;
        made.push(id);
      }));
      const failed = done.find((d) => d.status === "rejected");
      if (failed) throw failed.reason;
    }
    if (byId.has(owner.id)) {
      const { error } = await supabaseAdmin.auth.admin.updateUserById(owner.id, { password: ownerPassword });
      if (error) throw error;
    }
  } catch (e) {
    await forgetAccounts(made);
    if ((e as { code?: string }).code === "weak_password") throw new AccountError("Choose a stronger password.");
    throw e;
  }
  return () => forgetAccounts(made);
}

const forgetAccounts = (ids: readonly string[]) => Promise.all(ids.map((id) => supabaseAdmin.auth.admin.deleteUser(id).catch(() => {})));
