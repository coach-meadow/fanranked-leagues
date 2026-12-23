import { SITE } from "./siteFacts";

/** In place of client/src/lib/sitePages.ts: this site is the leagues alone, and its members ask their commissioner for help. */
export const HAS_PLAYER_PAGES: boolean = false;
export const HAS_ARTICLES: boolean = false;
export const HAS_TRADE_CALCULATOR: boolean = false;
export const HAS_LEGAL_PAGES: boolean = false;
export const HAS_BOARD_PAGES: boolean = false;
export const HAS_SHARE_CARDS: boolean = false;
export const SUPPORT_EMAIL: string | null = null;
export const siteHasAi = (): boolean => SITE.ai;
