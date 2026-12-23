/**
 * The contract league guide, and the link the setup wizard shows under the Contract card on Basics and
 * on a contract league's Contracts step. The guide itself is in leagueGuides.ts; this file keeps the wizard from loading
 * it. Its own module, not leagueLinks.ts: the entry bundle loads leagueLinks.ts, and anything the lazy wizard reads from
 * it stays in the entry.
 */
export const CONTRACT_GUIDE_SLUG = "contract-leagues";
export const CONTRACT_GUIDE_PATH = `/leagues/guides/${CONTRACT_GUIDE_SLUG}`;
export const CONTRACT_GUIDE_LINK = "Read more about contract leagues";
/** The box's one line above the link: what a contract league is, in a sentence. */
export const CONTRACT_GUIDE_SUMMARY = "In a contract league every player can be kept every year, and every salary counts against the team salary cap.";
/** The box a contract league's setup shows under its cards (Basics, Contracts). */
export const CONTRACT_GUIDE_BOX = { text: CONTRACT_GUIDE_SUMMARY, href: CONTRACT_GUIDE_PATH, label: CONTRACT_GUIDE_LINK } as const;
