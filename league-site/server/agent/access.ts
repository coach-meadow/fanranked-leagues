/**
 * The key an AI agent finishes the setup with. Until the site has an owner that is the setup's one-time code. When the
 * agent makes the owner's account its key goes on working for two days; an owner can also make a key for one. It ends
 * when setup is finished, when its time is up, or when the owner takes over.
 */
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import type { AgentKey } from "../../../shared/hosted/siteSetup";
import { codeIsRight, siteOwned } from "../setup/access";
import { saveSiteSettings, siteSettings, type SiteChoices } from "../settings";

export const AGENT_HOURS = 48;
type Agent = NonNullable<SiteChoices["agent"]>;

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

/** Pure: the saved agent's key, and still in time. `ownerWaits`: its time does not run out before the owner can sign in. */
export const agentKeyIsRight = (key: string, agent: SiteChoices["agent"], ownerWaits = false, nowMs = Date.now()): boolean =>
  Boolean(agent && (ownerWaits || Date.parse(agent.until) > nowMs) && timingSafeEqual(Buffer.from(hashOf(key)), Buffer.from(agent.key)));

/** The site's record of a key: its hash, never the key. */
export const agentWith = (key: string, nowMs = Date.now()): Agent => ({ key: hashOf(key), until: new Date(nowMs + AGENT_HOURS * 3_600_000).toISOString() });

/** The key in an Authorization header when it may set the site up now, or null. `ownerWaits` is asked only when the time is up. */
export async function agentKey(header: string | undefined, ownerWaits: () => Promise<boolean>): Promise<string | null> {
  const key = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "")?.[1];
  if (!key) return null;
  if (!siteOwned()) return codeIsRight(key) ? key : null;
  const { agent } = siteSettings().choices;
  return agentKeyIsRight(key, agent) || (agentKeyIsRight(key, agent, true) && (await ownerWaits())) ? key : null;
}

export function agentUntil(nowMs = Date.now()): { until: string } | null {
  const agent = siteSettings().choices.agent;
  return agent && Date.parse(agent.until) > nowMs ? { until: agent.until } : null;
}

/** A new key for the owner to hand to an agent. One they made before stops working. */
export async function letAgentIn(): Promise<AgentKey> {
  const key = randomBytes(24).toString("base64url"), agent = agentWith(key);
  await saveSiteSettings({ choices: { agent } });
  return { key, until: agent.until };
}

export async function endAgent(): Promise<{ until: null }> {
  await saveSiteSettings({ choices: { agent: null } });
  return { until: null };
}
