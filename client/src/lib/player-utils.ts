import { getSportDef } from "@shared/constants/sports";

/** Lowercase + strip diacritics, for accent/case-insensitive name matching
 *  (search boxes, slug generation). "N\u00fa\u00f1ez" and "nunez" compare equal. */
export function normalizeForSearch(name: string): string {
  return name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function generatePlayerSlug(name: string): string {
  return normalizeForSearch(name)
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function getPlayerUrl(player: { id: string; name: string; sport?: string | null }, tab?: string): string {
  // Football players live under the football section so site chrome
  // (Header/Footer via useSport) stays football. Callers without a sport field
  // still get /player/<slug>; PlayerDetail + the server 301 that legacy path
  // onto /football/players/<slug> once the player resolves as football.
  const base = `${getSportDef(player.sport).playerPathPrefix}/${generatePlayerSlug(player.name)}`;
  return tab ? `${base}?tab=${tab}` : base;
}

export function isUuid(str: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
}
