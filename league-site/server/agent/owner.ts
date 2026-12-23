/** The owner's account, made by an AI agent that never sees its password: the person chooses it from a one-time link. */
import { randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { users } from "../../../shared/schema";
import type { ResetLink } from "../../../shared/hosted/siteAccounts";
import { db } from "../../../server/db";
import { AccountError, readNewAccount } from "../accounts/accounts";
import { makeResetLink, resetUrl, usedALink } from "../accounts/members";
import { siteSettings } from "../settings";
import { siteOwned } from "../setup/access";
import { makeOwner } from "../setup/actions";
import { agentWith } from "./access";

export async function siteOwner(): Promise<{ id: string; email: string }> {
  const email = siteSettings().adminEmails[0];
  const [owner] = email ? await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1) : [];
  if (!owner) throw new AccountError("Create the owner's account first.", 409);
  return { id: owner.id, email };
}

/** An agent made the account and nobody has chosen its password: until then only a new link lets the owner in. */
export async function ownerStillWaits(): Promise<boolean> {
  return Boolean(siteSettings().choices.agent?.madeOwner) && !(await usedALink(db, (await siteOwner()).id));
}

/** Asked again before the person has used their link, it gives them a new one. */
export async function ownerByAgent(asked: { name: string; email: string }, key: string, isBuilt: () => boolean): Promise<ResetLink & { email: string }> {
  if (!siteOwned()) {
    const account = readNewAccount({ ...asked, password: randomBytes(32).toString("base64url") });
    await makeOwner(account, isBuilt, { ...agentWith(key), madeOwner: true });
  }
  if (!(await ownerStillWaits())) throw new AccountError("The owner's account is ready and has its password. The person signs in on the site.", 409);
  const { id, email } = await siteOwner(), { token, expiresAt } = await makeResetLink(db, id);
  return { email, url: resetUrl(token), expiresAt };
}
