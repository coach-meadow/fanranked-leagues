import { siteName, siteAddress, onNameChange } from "../../league-site/identity";
/**
 * Copy for /leagues/market: the marketplace becomes the
 * page for "fantasy baseball leagues to join" (40/mo), "fantasy baseball
 * league finder" (20) and "join fantasy baseball league" (10), all of which
 * are Reddit threads and forum posts today. Indexable from this date; it was
 * noindex before. Shared by Marketplace.tsx and the crawler document.
 */
export const MARKET_PATH = "/leagues/market";
export const MARKET_URL = `${siteAddress()}/leagues/market`;
export let MARKET_TITLE = `Fantasy Baseball Leagues to Join: Open Seats and Open Teams | ${siteName()}`; onNameChange(() => { MARKET_TITLE = `Fantasy Baseball Leagues to Join: Open Seats and Open Teams | ${siteName()}`; });
export let MARKET_DESC = `Find a fantasy baseball league to join. Every league here is hosted on ${siteName()} and has an open seat or an orphaned team, dynasty leagues first. Free to join; take a team today.`; onNameChange(() => { MARKET_DESC = `Find a fantasy baseball league to join. Every league here is hosted on ${siteName()} and has an open seat or an orphaned team, dynasty leagues first. Free to join; take a team today.`; });
export const MARKET_H1 = "Fantasy Baseball Leagues to Join";
export let MARKET_LEDE = `Every league below is hosted on ${siteName()} and has room for you. Open teams come with a roster and a history; open seats join before the draft. Sign in, open a league, and take a team. Playing is free.`; onNameChange(() => { MARKET_LEDE = `Every league below is hosted on ${siteName()} and has room for you. Open teams come with a roster and a history; open seats join before the draft. Sign in, open a league, and take a team. Playing is free.`; });
export const MARKET_EMPTY = "Nothing is open right now. Commissioners list leagues from their Settings tab, and most seats open in the weeks after the season ends. Check back, or start your own league and fill it with one link.";
