import { siteName, siteAddress, onNameChange } from "../../league-site/identity";
/**
 * The league links and promo that show outside the league pages: the header, footer, menus, home page and blog. This
 * file imports nothing, so those pages do not load the league rules. leaguesSeo.ts and hosting.ts re-export these for
 * the league pages and the server (the Nov 2026 entry split, script/bundle-budget.ts).
 */

/** Flip to true when full-season hosting opens to everyone (2027). */
export const FULL_SEASON_HOSTING_OPEN = true;

/**
 * The leagues landing has its own page, the one Host Your League links always opened. The home
 * page's league links open it, and /leagues sends anyone with no league to it; /leagues itself is My Leagues.
 */
export const LEAGUES_LANDING_PATH = "/leagues/host";
/** The member's own list: My Leagues for anyone in a league, and the landing for anyone with none. */
export const MY_LEAGUES_PATH = "/leagues";
export const LEAGUES_URL = `${siteAddress()}${LEAGUES_LANDING_PATH}`;
/** The landing's beta sign-up, where links from other pages land; the old host page's #dynasty-2027 still does too. */
export const EARLY_ACCESS_ANCHOR = "early-access";
export const EARLY_ACCESS_PATH = `${LEAGUES_LANDING_PATH}#${EARLY_ACCESS_ANCHOR}`;
/** The flagship sample the hero shows and the Open This League button opens. */
export const HOST_SAMPLE_SLUG = "dynasty";

/** The promos' and landing hero's main hosting button: the create flow once full-season hosting opens, else the
 *  early-access sign-up. `inPage` is true for the anchor on the landing itself. */
export const hostingStartCta = (open: boolean): { label: string; href: string; inPage: boolean } =>
  open ? { label: "Start a League", href: "/leagues/new", inPage: false } : { label: "Get Early Access", href: EARLY_ACCESS_PATH, inPage: true };
export const HOSTING_START_CTA = hostingStartCta(FULL_SEASON_HOSTING_OPEN);

/**The headline is the landing's kicker too.
 */
export const LEAGUES_PROMO_HEAD = "Your League Deserves an Upgrade";
export let LEAGUES_PROMO_BODY = `Don't settle for the same legacy hosting platforms that frustrate you every year. Move your league to ${siteName()} and get the ultimate fantasy baseball experience.`; onNameChange(() => { LEAGUES_PROMO_BODY = `Don't settle for the same legacy hosting platforms that frustrate you every year. Move your league to ${siteName()} and get the ultimate fantasy baseball experience.`; });

/** FanRanked vs. Other League Sites: the one list behind the home hero, the article rail card and the email hosting card. */
export const LEAGUES_COMPARE = [
  { label: "Cost", us: "Free to Host", them: "Paid Upgrades" },
  { label: "Formats", us: "9 League Formats", them: "Redraft and Keeper" },
  { label: "Player Pool", us: "9,000+ Players", them: "Limited Prospects" },
  { label: "Scoring", us: "Any Stat You Want", them: "Limited Preset Categories" },
  { label: "Interface", us: "Clean, Modern UI", them: "Old, Clunky Interfaces" },
];
