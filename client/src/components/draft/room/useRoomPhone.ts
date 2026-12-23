import { useEffect, useState } from "react";
import { useIsMobile } from "@/hooks/use-mobile";

/** The three panels need this much width (Option B): under it the rails leave the table too little, so a season room
 *  reads as a phone, tablets included. */
export const ROOM_PANELS_MIN = 1240;

/** Narrower than this and the DraftMachine's room beside a league page's rail leaves the player list too little. */
export const ROOM_EMBED_MIN = 1280;

/** Is the window narrower than `px`? Off (never narrow) while `on` is false, and before there is a window. */
export function useWidthBelow(px: number, on = true): boolean {
  return useMediaMatch(`(max-width: ${px - 1}px)`, on);
}

/** Is the window shorter than `px`? Off (never short) while `on` is false, and before there is a window. */
export function useHeightBelow(px: number, on = true): boolean {
  return useMediaMatch(`(max-height: ${px - 1}px)`, on);
}

function useMediaMatch(query: string, on: boolean): boolean {
  const read = () => on && typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [below, setBelow] = useState(read);
  useEffect(() => {
    if (!on || typeof window === "undefined" || !window.matchMedia) { setBelow(false); return; }
    const mql = window.matchMedia(query);
    const change = () => setBelow(mql.matches);
    change();
    mql.addEventListener("change", change);
    return () => mql.removeEventListener("change", change);
  }, [on, query]);
  return below;
}

/** The phone layout: a phone, or in a season room anything too narrow for the three panels. */
export function useRoomPhone(season: boolean): boolean {
  const mobile = useIsMobile();
  const narrow = useWidthBelow(ROOM_PANELS_MIN, season);
  return mobile || narrow;
}

/**
 * True where a league page cannot hold the DraftMachine's room (a phone, or a window under ROOM_EMBED_MIN), so the
 * room opens on its own page.
 */
export function useRoomOnOwnPage(): boolean {
  const phone = useIsMobile();
  const narrow = useWidthBelow(ROOM_EMBED_MIN);
  return phone || narrow;
}
