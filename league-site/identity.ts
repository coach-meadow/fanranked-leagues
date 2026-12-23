/**
 * The site's name and address, as it says them in its pages, notices, emails, Discord and calendar feeds. The build puts
 * these where the league code says FanRanked's (script/league-site/siteWords.ts). The server is told its name
 * (setSiteName) and reads its address from its settings; a page reads what the server wrote into it. This imports
 * nothing else of the site, so any file may read it.
 */
import { DEFAULT_SITE_NAME, type SiteFacts } from "../shared/hosted/siteSetup";

/** A worker has a location and no page, so it goes by the usual name. */
const browser = globalThis as { __SITE__?: SiteFacts; location?: { origin: string; host: string } };

let name = DEFAULT_SITE_NAME;
const changed: (() => void)[] = [];

/** Without angle brackets: some sentences go into an email's HTML. */
export const siteName = (): string => browser.__SITE__?.name ?? name;
/** No slash at the end: "https://elm-street.onrender.com". Worked out before anything else loads (server/env.ts). */
export const siteAddress = (): string => browser.location?.origin ?? process.env.PUBLIC_SITE_URL ?? "";
export const siteHost = (): string => browser.location?.host ?? siteAddress().replace(/^https?:\/\//, "");

/** For a sentence that is worked out once and kept. */
export function onNameChange(again: () => void): void { changed.push(again); }

export function setSiteName(to: string | null): void {
  const next = (to ?? "").replace(/[<>]/g, "").trim() || DEFAULT_SITE_NAME;
  if (next === name) return;
  name = next;
  for (const again of changed) again();
}
