/** wake.sql with this site's address and secret in it, for the setup to run on the site's database. */
import { readFileSync } from "fs";
import path from "path";

export function wakeSql(siteUrl: string, secret: string, dir = path.join(process.cwd(), "league-site/setup")): string {
  const url = new URL(siteUrl);
  if (url.protocol !== "https:") throw new Error("The site's address has to start with https://, since the wake-up call carries a secret.");
  if (!/^[\w-]{32,}$/.test(secret)) throw new Error("WAKE_SECRET has to be at least 32 letters, digits, - or _. Make one with: openssl rand -hex 32");
  return readFileSync(path.join(dir, "wake.sql"), "utf8")
    .replace("'__SITE_URL__'", () => `'${url.origin}'`)
    .replace("'__WAKE_SECRET__'", () => `'${secret}'`);
}
