/**
 * How a side game shows its pages. Each game is one plain object in client/src/games/; the league pages ask here by
 * league kind, and a site without a game never draws or offers it. The games' rules are in
 * shared/hosted/addOnGames.ts and their server half in server/hosted/addOnGames.ts.
 */
import type { ComponentType } from "react";
import { GAME_PAGES } from "@/games";

type LeaguePage = ComponentType<{ meta: any }>;
type Preload = { preload: () => Promise<unknown> };

export interface GamePages {
  /** `hosted_leagues.kind`. */
  kind: string;
  /** The league page on a phone and on a desktop. */
  Phone: LeaguePage;
  Desktop: LeaguePage;
  /** Shown in place of the league, and on its invite link, while the server's `gate` holds the league shut. */
  Gate?: ComponentType<{ meta: any; compact: boolean; join?: any; live?: boolean }> & Preload;
  /** Its way in on /leagues/new: the create form, and the door's words on the desktop cards and the phone rows. */
  start?: {
    Form: ComponentType<{ kind?: string | null }>;
    door: { title: string; tag: string; desc: string };
    phoneDoor: { title: string; tag: string; desc: string };
  };
  /** A league the site itself runs, drawn as a band of its own on the leagues home: which one, and the band. */
  siteLeague?: { useLeague: () => { id: string } | null; Card: ComponentType & Preload };
  /** The empty inbox's line, where the usual one names things this game does not have. */
  inboxEmpty?: string;
}

const PAGES: readonly GamePages[] = GAME_PAGES;

export const gamePages = (kind: string | null | undefined): GamePages | undefined => PAGES.find((g) => g.kind === kind);

/** The game with a create form of its own, if this site plays one. */
export const GAME_START = PAGES.find((g) => g.start)?.start;

/** The leagues the site runs itself. The list never changes while the page is open, so each hook runs on every render. */
export const useSiteLeagues = () => PAGES.flatMap((g) => {
  const league = g.siteLeague?.useLeague();
  return g.siteLeague && league ? [{ id: league.id, Card: g.siteLeague.Card }] : [];
});

/** Fetches what the page may need next, so a card or a gate is ready when its league's answer lands. */
export const preloadGames = (part: "Gate" | "siteLeague"): void => PAGES.forEach((g) => {
  void (part === "Gate" ? g.Gate : g.siteLeague?.Card)?.preload().catch(() => { /* retried on render */ });
});
