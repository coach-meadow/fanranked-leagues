import { useLocation } from "wouter";
import { SPORTS, type Sport } from "@shared/constants/sports";

/**
 * The sport for the current route, derived from the URL: football pages live
 * under SPORTS.football.routePrefix ("/football/*"), everything else is
 * baseball (shared/constants/sports.ts). Lets site chrome (Header, Footer,
 * ModeSwitcher, Logo) swap menus/links/theme without every page threading a
 * sport prop through.
 */
export function useSport(): Sport {
  const [location] = useLocation();
  const prefix = SPORTS.football.routePrefix;
  return location === prefix || location.startsWith(`${prefix}/`) ? "football" : "baseball";
}
