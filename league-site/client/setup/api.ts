/** The setup's calls (league-site/server/setup/routes.ts and values/routes.ts). */
import type { AgentKey, PlayerLoadView, SetupView, SiteAi, SiteDiscordSaved, SiteEmailSaved, SiteNotices } from "@shared/hosted/siteSetup";
import type { SiteSourcesView } from "@shared/hosted/siteSources";
import type { SiteRestored } from "@shared/hosted/siteHealth";
import type { ValueSheetProblem } from "@shared/hosted/valueSheet";
import { ask } from "../ask";
import { isNewServer } from "./rules";

export interface ValuesView { source: "none" | "fanranked" | "sheet"; hasKey: boolean; problem: string | null; inUse: { source: string; players: number } | null }

export const readSetup = () => ask<SetupView>("GET", "/api/setup");
export const readSources = () => ask<SiteSourcesView>("GET", "/api/setup/sources");
export const sendCode = (code: string) => ask("POST", "/api/setup/code", { code });
export const buildDatabase = () => ask("POST", "/api/setup/database");
export const makeOwner = (owner: { name: string; email: string; password: string }) => ask("POST", "/api/setup/owner", owner);
export const readPlayers = () => ask<PlayerLoadView>("GET", "/api/setup/players");
export const loadPlayers = () => ask<PlayerLoadView>("POST", "/api/setup/players");
export const readValues = () => ask<ValuesView>("GET", "/api/admin/values");
export const saveValues = (change: { source: ValuesView["source"]; apiKey?: string }) => ask<ValuesView>("PUT", "/api/admin/values", change);
export const sendSheet = (csv: string) => ask<{ saved: number; problems: ValueSheetProblem[] }>("POST", "/api/admin/values/sheet", { csv });
export const sendProjections = (csv: string) => ask<{ side: "hitters" | "pitchers"; saved: number; problems: ValueSheetProblem[] }>("POST", "/api/admin/projections", { csv });
export const dropProjections = () => ask("DELETE", "/api/admin/projections");
export const saveSite = (site: { name: string; color: string | null; logo?: string | null }) => ask("PUT", "/api/setup/site", site);
export const readNotices = () => ask<SiteNotices>("GET", "/api/setup/notices");
export const saveDiscord = (keys: { clientId: string; clientSecret: string; botToken: string; publicKey: string }) => ask<SiteDiscordSaved>("PUT", "/api/setup/notices/discord", keys);
export const dropDiscord = () => ask<SiteNotices>("DELETE", "/api/setup/notices/discord");
export const saveEmail = (keys: { apiKey: string; from: string }) => ask<SiteEmailSaved>("PUT", "/api/setup/notices/email", keys);
export const dropEmail = () => ask<SiteNotices>("DELETE", "/api/setup/notices/email");
export const testAlert = () => ask<{ sent: number }>("POST", "/api/setup/notices/alerts/test");
export const readAi = () => ask<SiteAi>("GET", "/api/setup/ai");
export const saveAi = (apiKey: string) => ask<SiteAi>("PUT", "/api/setup/ai", { apiKey });
export const dropAi = () => ask<SiteAi>("DELETE", "/api/setup/ai");
export const finishStep = (step: "values" | "notices") => ask("POST", "/api/setup/done", { step });
export const finishSetup = () => ask("POST", "/api/setup/done", { finished: true });
export const startAgent = () => ask<AgentKey>("POST", "/api/setup/agent", { on: true });
export const stopAgent = () => ask("POST", "/api/setup/agent", { on: false });

/** Puts a backup in and waits for the site to be up on it. Answers the owner's email. */
export async function restore(file: File, password: string): Promise<string> {
  const { owner, restarting } = await ask<SiteRestored>("POST", "/api/setup/restore", new Blob([JSON.stringify({ password }) + "\n", file]));
  const since = Date.now();
  while (restarting) {
    await new Promise((r) => setTimeout(r, 1_500));
    const health = await fetch("/healthz").then((r) => r.json(), () => ({})).catch(() => ({}));
    if (isNewServer(health, Date.now() - since)) break;
    if (Date.now() - since > 5 * 60_000) throw new Error("Your backup is in, but the site has not come back yet. Reload this page in a minute.");
  }
  return owner;
}
