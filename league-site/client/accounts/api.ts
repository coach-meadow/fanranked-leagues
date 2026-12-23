/** The account calls (league-site/server/accounts/routes.ts), and signing in with this site's Supabase project. */
import { supabase } from "@/lib/supabase";
import type { SiteMember, ResetLink } from "@shared/hosted/siteAccounts";
import { ask } from "../ask";

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (!error) return;
  if (error.code === "invalid_credentials") throw new Error("That email and password do not match.");
  if (error.status === 429) throw new Error("Too many tries. Wait a few minutes and try again.");
  throw new Error("Could not sign in. Try again.");
}

/** Makes the account with the invite the person came by, then signs them in. */
export async function signUp(account: { name: string; email: string; password: string; invite: string }): Promise<void> {
  await ask("POST", "/api/site/sign-up", account);
  await signIn(account.email, account.password);
}

export const changePassword = (current: string, password: string) => ask("POST", "/api/site/password", { current, password });
export const forgotPassword = (email: string) => ask("POST", "/api/site/forgot", { email });
export const resetOwner = (token: string) => ask<{ email: string }>("GET", `/api/site/reset/${encodeURIComponent(token)}`);
export async function resetPassword(token: string, password: string): Promise<void> {
  const { email } = await ask<{ email: string }>("POST", `/api/site/reset/${encodeURIComponent(token)}`, { password });
  await signIn(email, password);
}

export const members = () => ask<SiteMember[]>("GET", "/api/admin/members");
export const resetLinkFor = (id: string) => ask<ResetLink>("POST", `/api/admin/members/${encodeURIComponent(id)}/reset-link`);
