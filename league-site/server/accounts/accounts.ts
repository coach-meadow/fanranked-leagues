/**
 * Accounts made here, with a password and no email sent. The site's server makes them with its Supabase secret key and
 * marks the address confirmed, since a free site has no way to send a confirmation.
 */
import { supabaseAdmin } from "../../../server/auth/supabaseAdmin";
import { db } from "../../../server/db";
import { users } from "../../../shared/schema";
import { PASSWORD_MIN } from "../../../shared/hosted/siteSetup";

/** Something the person can fix, worded for them. */
export class AccountError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface NewAccount { name: string; email: string; password: string }

/** Supabase stores a bcrypt hash, which reads 72 bytes and no more. */
const PASSWORD_MAX_BYTES = 72;

export function readPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < PASSWORD_MIN) throw new AccountError(`Use at least ${PASSWORD_MIN} characters for the password.`);
  if (Buffer.byteLength(value) > PASSWORD_MAX_BYTES) throw new AccountError(`Use ${PASSWORD_MAX_BYTES} characters or fewer for the password.`);
  return value;
}

export function readNewAccount(body: unknown): NewAccount {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 60) : "";
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!name) throw new AccountError("Add your name.");
  if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email) || email.length > 200) throw new AccountError("Check the email address.");
  return { name, email, password: readPassword(b.password) };
}

const isWeak = (error: { code?: string }) => error.code === "weak_password";
const WEAK = "Choose a stronger password.";

export async function createAccount({ name, email, password }: NewAccount): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
  if (error?.code === "email_exists") throw new AccountError("There is already an account with that email. Sign in instead.", 409);
  if (error && isWeak(error)) throw new AccountError(WEAK);
  if (error) throw error;
  // Their first signed-in request writes this row too (server/auth/middleware.ts). Written now, the owner sees them at once.
  const [firstName, ...rest] = name.split(" ");
  await db.insert(users).values({ id: data.user.id, email, firstName, lastName: rest.join(" ") || null }).onConflictDoNothing();
  return data.user.id;
}

export async function setPassword(userId: string, password: string): Promise<{ email: string }> {
  const { data, error } = await supabaseAdmin.auth.admin.updateUserById(userId, { password });
  if (error && isWeak(error)) throw new AccountError(WEAK);
  if (error?.code === "same_password") throw new AccountError("That is the password you have now. Choose another.");
  if (error) throw error;
  return { email: data.user.email ?? "" };
}

/** Asks Supabase to sign in with it. Only its answer that the two do not match counts as wrong. */
export async function passwordIsRight(email: string, password: string): Promise<boolean> {
  const key = process.env.SUPABASE_ANON_KEY ?? "";
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(15_000),
  });
  if (r.ok) return true;
  if (r.status === 400) return false;
  if (r.status === 429) throw new AccountError("Too many tries. Wait a few minutes and try again.", 429);
  throw new Error(`Supabase answered ${r.status} to a password check.`);
}
