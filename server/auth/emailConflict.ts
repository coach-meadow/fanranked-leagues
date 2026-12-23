import { and, eq, ne } from "drizzle-orm";
import { users } from "@shared/schema";
import { db } from "../db";
import { supabaseAdmin } from "./supabaseAdmin";

/**
 * When a signed-in person's users row cannot take their email because another row already holds it (users.email is
 * UNIQUE). Nov 8 2026: this used to delete the other row, and with it everything that cascades from users (leagues,
 * connections, boards, Pro), so the new id could take the address. That was written for leftover pre-Supabase
 * (Replit-era) rows, but it ran for any conflict, so a live account could lose everything to a second sign-in with the
 * same address (Sign in with Apple on the iPhone app makes that likelier). Now no other account is ever deleted:
 *   - the other row's sign-in account still exists (or Supabase cannot say): the other row is not touched, and the
 *     person is saved without that email;
 *   - the other row has no sign-in account left (a deleted and re-created account, or a Replit-era row) and the person
 *     has confirmed the address: only its email is cleared, every other column and every row that hangs off it stays,
 *     and the person is saved with the email. An unconfirmed address takes nothing: the orphan is left alone and the
 *     person is saved without it.
 * Either way the person is signed in, and the case goes to the log under `[auth:duplicate-email]` for an admin.
 */

export const DUPLICATE_EMAIL_TAG = "[auth:duplicate-email]";

/** The shape Supabase gives every auth user id. Any other id was never a Supabase account (Replit-era, test rows). */
const SUPABASE_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type AuthAccount = { state: "exists"; email: string | null } | { state: "gone" } | { state: "unknown"; why: string };

/**
 * Whether the users row `id` still has a Supabase sign-in account. Never throws: a failed lookup is "unknown". Only
 * Supabase's own "user_not_found" means gone; a bare 404 (a gateway with no route, say) is "unknown", so nothing moves.
 */
async function authAccountOf(id: string): Promise<AuthAccount> {
  if (!SUPABASE_USER_ID.test(id)) return { state: "gone" };
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
    if (data?.user) return { state: "exists", email: data.user.email ?? null };
    if (error?.code === "user_not_found") return { state: "gone" };
    return { state: "unknown", why: error?.message ?? "no user and no error" };
  } catch (err) {
    return { state: "unknown", why: err instanceof Error ? err.message : String(err) };
  }
}

export function isUniqueViolation(err: unknown): boolean {
  const direct = (err as { code?: unknown } | null)?.code;
  const nested = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return direct === "23505" || nested === "23505";
}

export interface EmailConflict {
  /** The signed-in person. */
  userId: string;
  email: string;
  /** Supabase has confirmed they own `email` (email_confirmed_at is set). Only then may they take it from an orphan. */
  emailConfirmed: boolean;
  /** Their profile upsert with the email (the one that just failed). */
  saveWithEmail: () => Promise<void>;
  /** The same upsert leaving the email out: a new row gets none, an existing row keeps the one it has. */
  saveWithoutEmail: () => Promise<void>;
}

export type EmailConflictOutcome =
  | { saved: "with-email"; orphanId: string | null }
  | { saved: "without-email"; holderId: string | null; why: string };

/** Save the person's row anyway, after the upsert with `email` failed on users.email. Deletes nothing. */
export async function settleEmailConflict(c: EmailConflict): Promise<EmailConflictOutcome> {
  const [holder] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.email, c.email), ne(users.id, c.userId))).limit(1);

  const outcome = await (async (): Promise<EmailConflictOutcome> => {
    if (!holder) return saveWithEmailOrWithout(c, null);
    const account = await authAccountOf(holder.id);
    if (account.state === "exists") {
      await c.saveWithoutEmail();
      const still = account.email?.toLowerCase() === c.email.toLowerCase() ? "still signs in with it" : "now signs in with another address";
      return { saved: "without-email", holderId: holder.id, why: `its sign-in account exists and ${still}` };
    }
    if (account.state === "unknown") {
      await c.saveWithoutEmail();
      return { saved: "without-email", holderId: holder.id, why: `could not check its sign-in account (${account.why})` };
    }
    if (!c.emailConfirmed) {
      await c.saveWithoutEmail();
      return { saved: "without-email", holderId: holder.id, why: "it has no sign-in account, but this person has not confirmed the address" };
    }
    // An orphan: free the address and keep everything else. The email guard leaves the row alone if it moved on.
    const cleared = await db.update(users).set({ email: null })
      .where(and(eq(users.id, holder.id), eq(users.email, c.email))).returning({ id: users.id });
    return saveWithEmailOrWithout(c, cleared.length ? holder.id : null);
  })();

  console.error(`${DUPLICATE_EMAIL_TAG} ${describe(c, outcome)}`);
  return outcome;
}

/** Retry with the email; if another row took the address in the meantime, save without it rather than fail. */
async function saveWithEmailOrWithout(c: EmailConflict, orphanId: string | null): Promise<EmailConflictOutcome> {
  try {
    await c.saveWithEmail();
    return { saved: "with-email", orphanId };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    await c.saveWithoutEmail();
    const why = "another row took the address before the retry";
    return { saved: "without-email", holderId: null, why: orphanId ? `${why}; users row ${orphanId} lost only its email` : why };
  }
}

function describe(c: EmailConflict, o: EmailConflictOutcome): string {
  if (o.saved === "with-email") {
    return o.orphanId
      ? `${c.email}: users row ${o.orphanId} has no sign-in account, so its email was cleared (all its data kept) and ${c.userId} took the address. Nothing deleted.`
      : `${c.email}: no other row held the address on a second look; ${c.userId} saved with it. Nothing deleted.`;
  }
  const by = o.holderId ? `users row ${o.holderId}` : "another users row";
  return `${c.email} is held by ${by} (${o.why}); ${c.userId} signed in and was saved without an email. That row was not touched. Nothing deleted.`;
}
