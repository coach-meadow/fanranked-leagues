import { useEffect } from "react";
import { SPORTS, getSportDef, type Sport } from "@shared/constants/sports";

const ROOT_THEME_CLASSES = Object.values(SPORTS)
  .map((s) => s.rootThemeClass)
  .filter(Boolean);

/**
 * Stamps the sport's root theme class (SportDef.rootThemeClass) on <html>.
 * The page-level wrapper class (SportDef.themeClass, e.g. .sport-football)
 * can't reach portaled UI (Radix dialogs/toasts mount on body), so sport
 * surfaces ALSO stamp <html> — App does it from the route prefix, and
 * LeagueDetail does it for football war rooms (/leagues/:id has no sport in
 * the URL). Baseball's root class is empty, so baseball leaves <html> exactly
 * as index.html ships it. Cleans up on unmount/sport-change so no sport
 * inherits another's palette.
 */
export function useSportTheme(sport: Sport): void {
  const cls = getSportDef(sport).rootThemeClass;
  useEffect(() => {
    const el = document.documentElement;
    for (const other of ROOT_THEME_CLASSES) if (other !== cls) el.classList.remove(other);
    if (cls) el.classList.add(cls);
    return () => {
      if (cls) el.classList.remove(cls);
    };
  }, [cls]);
}
