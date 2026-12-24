/** Set Up Your Own Site on /host-your-own: where someone is in it, as the page is told, and what a new site sends when it is up. */
import { z } from "zod";
import { SITE_NAME_MAX } from "./siteSetup";

export const CONNECT_PATH = "/api/host-your-own";
/** Where a site made this way says it is up. */
export const SITE_UP_PATH = "/api/league-sites/up";

export interface ConnectOrg { slug: string; name: string; free: boolean }

export type ConnectView =
  /** The button is not switched on. */
  | { stage: "off" }
  | { stage: "start" }
  /** Supabase said yes, and which account the database goes in is theirs to say. */
  | { stage: "choose"; name: string; orgs: ConnectOrg[] }
  | { stage: "making"; name: string }
  /** `siteUrl`: the new site is up, and this opens its setup. */
  | { stage: "ready"; name: string; siteKey: string; code: string; siteUrl: string | null };

export const connectStartSchema = z.object({ name: z.string().trim().min(1).max(SITE_NAME_MAX) }).strict();
export const connectNextSchema = z.object({ org: z.string().regex(/^[\w-]{1,100}$/).optional() }).strict();

const origin = (s: string) => { try { const u = new URL(s); return u.protocol === "https:" && u.origin === s; } catch { return false; } };
export const siteUpSchema = z.object({ ticket: z.string().regex(/^[0-9a-f]{64}$/), url: z.string().max(200).refine(origin) }).strict();
export type SiteUp = z.infer<typeof siteUpSchema>;
