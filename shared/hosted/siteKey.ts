/**
 * The one value a new league site is given on its host (SITE_KEY): its database, that database's two keys, and, when
 * Set Up Your Own Site made it, the site's name and its owner's one-time code. A host doing it by hand can paste the
 * three values themselves there, one after another. Server only: the page is handed a key already made.
 */
import { createHash } from "crypto";

export interface SiteKey {
  databaseUrl: string;
  secretKey: string;
  publishableKey: string;
  name: string;
  code: string;
}

const MARK = "site_";

export const makeSiteKey = ({ databaseUrl, secretKey, publishableKey, name, code }: SiteKey): string =>
  MARK + Buffer.from(JSON.stringify([databaseUrl, secretKey, publishableKey, name, code])).toString("base64url");

/** What a pasted value holds; empty when it is neither a whole key nor any of the three values. */
export function readSiteKey(pasted: string): Partial<SiteKey> {
  // A long value copied off a page can come with line breaks in it.
  const whole = pasted.replace(/\s+/g, "");
  if (whole.startsWith(MARK)) {
    try {
      const parts: unknown = JSON.parse(Buffer.from(whole.slice(MARK.length), "base64url").toString("utf8"));
      if (!Array.isArray(parts) || parts.length !== 5 || !parts.every((p) => typeof p === "string" && p)) return {};
      const [databaseUrl, secretKey, publishableKey, name, code] = parts as string[];
      return { databaseUrl, secretKey, publishableKey, name, code };
    } catch { return {}; }
  }
  const found: Partial<SiteKey> = {};
  for (const word of pasted.split(/[\s,]+/).map((w) => w.replace(/^["']|["']$/g, ""))) {
    if (/^postgres(ql)?:\/\//.test(word)) found.databaseUrl = word;
    else if (word.startsWith("sb_secret_")) found.secretKey = word;
    else if (word.startsWith("sb_publishable_")) found.publishableKey = word;
  }
  return found;
}

/** What a new site calls itself when it says it is up: worked out from its code, and the code cannot be worked out from it. */
export const siteTicket = (code: string): string => createHash("sha256").update(`site-up:${code}`).digest("hex");
