/**
 * Provider registries that are not sport-specific. LEAGUE_PROVIDERS (every
 * league-sync provider) lives in ./sports next to connectionSport, which
 * needs it; it is re-exported here so "which providers exist?" has one
 * import path.
 */
export { LEAGUE_PROVIDERS, type LeagueProvider } from "./sports";

/**
 * The platforms whose public rostered-% feeds we ingest (ownership_entries
 * via the "<Platform> Ownership" ranking sources). Display order for the
 * Streamers / Hitter Streamers ownership columns and the radar API keys.
 */
export const OWNERSHIP_PLATFORMS = ["yahoo", "espn", "fantrax"] as const;
export type OwnershipPlatform = (typeof OWNERSHIP_PLATFORMS)[number];

/**
 * Whether a ranking source is a rostered-% feed (scraper types espn_ownership, yahoo_ownership, fantrax_ownership).
 * Such a source fills ownership_entries, never a ranked list, so no consensus counts or credits it.
 */
export function isOwnershipFeed(scraperType: string | null | undefined): boolean {
  return !!scraperType && scraperType.endsWith("_ownership");
}

/** ranking_sources.name -> ownership platform key. */
export const OWNERSHIP_SOURCE_KEYS: Record<string, OwnershipPlatform> = {
  "Yahoo Ownership": "yahoo",
  "ESPN Ownership": "espn",
  "Fantrax Ownership": "fantrax",
};
