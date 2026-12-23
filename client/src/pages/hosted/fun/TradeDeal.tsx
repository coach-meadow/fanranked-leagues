/**
 * What the trade screens share about a deal: the stored trade in this league's dollars (server/hosted/tradeValues.ts
 * tradeDollars, GET .../trades/:id/value), a team's initials for its avatar, and the wide-screen check.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TradeDollars } from "@shared/hosted/trades";

/** Team initials for the avatar: "In a Basement with Barry Bonds" is IB (lower-case words are skipped). */
export function teamInitials(name: string): string {
  const words = name.split(/\s+/).map((w) => w.replace(/[^A-Za-z0-9]/g, "")).filter(Boolean);
  const big = words.filter((w) => /^[A-Z0-9]/.test(w));
  return (big.length ? big : words).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("") || "?";
}

/** Whether the window matches a media query, kept current as it resizes (the trade table at 1100px, the trade page at 900px). */
export function useWideScreen(query: string): boolean {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setWide(mql.matches);
    on();
    mql.addEventListener("change", on);
    return () => mql.removeEventListener("change", on);
  }, [query]);
  return wide;
}

/** The stored trade in this league's dollars; the offer rows, the sheets and the trade page share one cache entry. */
export function useTradeDeal(leagueId: string, tradeId: string | null | undefined) {
  return useQuery<TradeDollars>({ queryKey: [`/api/hosted/leagues/${leagueId}/trades/${tradeId}/value`], enabled: !!tradeId, staleTime: 10 * 60_000 });
}
