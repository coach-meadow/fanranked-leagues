/**
 * What setup does, one function a step, for the wizard's page (routes.ts) and for a host's AI agent (league-site/server/agent),
 * so both finish a step the same way. Each throws an AccountError worded for the host.
 */
import { count } from "drizzle-orm";
import { players } from "../../../shared/schema";
import { isSiteColor, SITE_NAME_MAX, DEFAULT_SITE_NAME, type PlayerLoadView, type SiteDiscordSaved, type SiteEmailSaved, type SiteFacts } from "../../../shared/hosted/siteSetup";
import { db } from "../../../server/db";
import { isLoading, readPlayerLoad } from "../../../server/players/loadProgress";
import { AccountError, createAccount, type NewAccount } from "../accounts/accounts";
import { saveSiteSettings, siteFacts, siteSettings, type SiteChoices } from "../settings";
import { siteOwned } from "./access";
import { readDiscordKeys, readEmailKeys, tryDiscordKeys, tryEmailKeys } from "./noticeKeys";
import { ensureBrowserAlerts, mayChange, saveDiscord, saveEmail, siteNotices, siteUrl } from "./notices";

// One owner: a second press waits for the first and is then turned away. A restore brings the owner with it.
let making: Promise<unknown> = Promise.resolve();
export async function whileUnowned<T>(work: () => Promise<T>): Promise<T> {
  const mine = making.then(() => {
    if (siteOwned()) throw new AccountError("This site already has an owner. Sign in instead.", 409);
    return work();
  });
  making = mine.catch(() => {});
  return mine;
}

/** Makes the owner's account and answers its id. `agent`: the AI agent making it, which may then finish the setup. */
export const makeOwner = (account: NewAccount, isBuilt: () => boolean, agent: SiteChoices["agent"] = null): Promise<string> => whileUnowned(async () => {
  if (!isBuilt()) throw new AccountError("Build the database first.", 409);
  const id = await createAccount(account);
  await saveSiteSettings({ adminEmails: [account.email], choices: { agent } });
  await ensureBrowserAlerts();
  return id;
});

export async function playerLoad(): Promise<PlayerLoadView> {
  const p = await readPlayerLoad();
  const [{ n }] = await db.select({ n: count() }).from(players);
  return { status: p.status === "running" && !isLoading(p) ? "stopped" : p.status, done: p.done, total: p.total, step: p.step, problem: p.lastError, players: n, finishedAt: p.finishedAt };
}

/** A logo is kept in the database and drawn small: 200 KB of picture is plenty. */
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const LOGO_MAX = 280_000;

/** Left out, a color or logo stays as it is; null takes it away. */
export async function nameSite({ name, color, logo }: { name?: unknown; color?: unknown; logo?: unknown }): Promise<SiteFacts> {
  const tidied = typeof name === "string" ? name.trim() : "";
  if (!tidied || tidied.length > SITE_NAME_MAX) throw new AccountError(`Give the site a name of up to ${SITE_NAME_MAX} characters.`);
  if (color != null && !isSiteColor(color)) throw new AccountError("Pick a color.");
  if (logo != null && (typeof logo !== "string" || logo.length > LOGO_MAX || !LOGO_RE.test(logo))) throw new AccountError("Use a PNG, JPEG or WebP picture under 200 KB.");
  await saveSiteSettings({ name: tidied, color, logo, choices: { steps: { name: true } } });
  return siteFacts();
}

/** Tries the keys on Discord, then saves them. */
export async function connectDiscord(body: unknown): Promise<SiteDiscordSaved> {
  mayChange("discord");
  const { keys, appName, todo } = await tryDiscordKeys(readDiscordKeys(body), siteUrl());
  await saveDiscord(keys);
  return { ...siteNotices(), appName, todo };
}

/** Sends `testedTo` an email with the key, then saves it. */
export async function connectEmail(body: unknown, testedTo = siteSettings().adminEmails[0]): Promise<SiteEmailSaved> {
  mayChange("email");
  const siteName = siteSettings().name ?? DEFAULT_SITE_NAME;
  const keys = readEmailKeys(body, siteName);
  await tryEmailKeys(keys, testedTo, siteName);
  await saveEmail(keys);
  return { ...siteNotices(), testedTo };
}

/** Finishes a step by keeping what is suggested. */
export const keepSuggested = (step: "values" | "notices") => saveSiteSettings({ choices: { steps: { [step]: true } } });
/** Closes the setup, and an AI agent's way in with it. */
export const finishSetup = () => saveSiteSettings({ choices: { finished: true, agent: null } });
