/**
 * Crediting a ranking source. Several sources allow their ranks on FanRanked on
 * the condition that they are named and linked wherever those ranks show (see
 * Sources in AGENTS.md). Source links send the referrer on purpose (rel
 * "noopener", never "noreferrer"): a source should be able to see the visits
 * FanRanked sends it.
 */
export const SOURCE_LINK_REL = "noopener";

/** The source's own page, or null when it has none to link to (an uploaded list, an internal path). */
export function sourcePageUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//.test(url) ? url : null;
}

/** The sources a credit line can link, in the order given. */
export function creditableSources<T extends { url?: string | null }>(sources: readonly T[]): (T & { url: string })[] {
  return sources.filter((s): s is T & { url: string } => sourcePageUrl(s.url) != null);
}

/**
 * The sources whose own ranks stay off the league player card (a hosted league's card, a synced league's look and the
 * draft room, which open the same card): HarryKnowsBall, held off for now. The card is not on that list. Every other screen keeps
 * him. Matched on the source's name or its page, since the card's reads carry one or the other.
 */
const OFF_LEAGUE_CARD = [{ name: "harryknowsball", host: "harryknowsball.com" }];

/** True when this source's own rank may show on the league player card. */
export function shownOnLeagueCard(source: { name?: string | null; url?: string | null }): boolean {
  const name = (source.name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  let host = "";
  try { host = source.url && /^https?:\/\//.test(source.url) ? new URL(source.url).hostname.replace(/^www\./, "") : ""; } catch { host = ""; }
  return !OFF_LEAGUE_CARD.some((s) => s.name === name || s.host === host);
}
