/**
 * Fun-league formats: names, default game settings, and the rules text for
 * every format, read from the side games on addOnGames.ts. ONE source of truth, shared by the client (create page,
 * invite page, the Rules tab in every league, the public /leagues/rules
 * pages) and the server (the crawler HTML for /leagues, /leagues/rules and
 * /leagues/pool in server/seo.ts). Pure TypeScript: no React, no db.
 *
 * Scoring numbers come from the league's settings so the text never drifts
 * from the engine; DEFAULT_GAME is for the "no league yet" case.
 */

import { fieldAt } from "./jsonRead";
import { ADD_ON_GAMES } from "./addOnGames";
import type { AddOnRules, GameMode } from "./games/addOnRules";
import type { GameRead, RulesDoc } from "./games/rulesText";

export { pointTableOf, type GameRead, type MultiplierStep, type PointRow, type PointTable, type RulesDoc } from "./games/rulesText";

/** The MLB fun kinds: the side games on addOnGames.ts, in its order. */
export type FunKind = (typeof ADD_ON_GAMES)[number]["kind"];
/** The same games read by the interface, so nothing here depends on which are on the list. */
const GAMES: readonly AddOnRules[] = ADD_ON_GAMES;
const byKind = <T>(read: (game: AddOnRules) => T) => Object.fromEntries(GAMES.map((g) => [g.kind, read(g)]));
export const FUN_KINDS = GAMES.map((g) => g.kind) as FunKind[];
export const KIND_NAME = byKind((g) => g.row.name) as Record<FunKind, string>;
export const isFunKind = (k: string | null | undefined): k is FunKind => GAMES.some((g) => g.kind === k);
/** One side game's shared rules, or undefined for a season league, football, or a game this site does not play. */
export const addOnRules = (kind: string | null | undefined): AddOnRules | undefined => GAMES.find((g) => g.kind === kind);

/**
 * The hosted kind registry (football playoff spec R0): every `hosted_leagues.kind`, its sport and family, and
 * what the shared shell does with it. Code that asks "does this kind draft / take Discord / gate its room"
 * reads a predicate here instead of listing kinds, so a new kind (the Football Playoff Draft) falls into the
 * right branch by its row, not by which literal lists someone remembered to edit. `FUN_KINDS` and `isFunKind`
 * keep meaning "the MLB fun kinds".
 *
 * Lookups are by the exact kind string: a null or unknown kind has no row (callers that treat a missing kind
 * as dynasty say so themselves, as `isDynasty` does).
 */
export type KindSport = "baseball" | "football";
/** `season`: the full-season league (dynasty, keeper, redraft and its types); `fun`: the MLB fun formats; `fb`: football playoff formats. */
export type KindFamily = "season" | "fun" | "fb";
export interface KindInfo {
  kind: string;
  sport: KindSport;
  family: KindFamily;
  name: string;
  /** Fixed team count and a draft (the others pick as they go and grow on join). */
  draftKind: boolean;
  /** Drafts only with the teams that were claimed, so it carries the Open Seats setting. */
  claimedOnly: boolean;
  /** Discord posting. */
  discord: boolean;
  /** The draft room stays closed to members until shortly before the start. */
  roomGated: boolean;
}

export const KIND_REGISTRY: readonly KindInfo[] = [
  { kind: "dynasty", sport: "baseball", family: "season", name: "Full Season", draftKind: true, claimedOnly: false, discord: true, roomGated: false },
  ...GAMES.map((g): KindInfo => ({ kind: g.kind, sport: "baseball", family: "fun", ...g.row })),
  // Football Playoff Draft (spec 2.2): its own create and settings paths, Discord off (Q27), room ungated (2.8).
  { kind: "fb_playoff_draft", sport: "football", family: "fb", name: "Football Playoff Draft", draftKind: true, claimedOnly: true, discord: false, roomGated: false },
];

const KIND_BY_ID: ReadonlyMap<string, KindInfo> = new Map(KIND_REGISTRY.map((k) => [k.kind, k]));

/** The registry row for a kind, or undefined for a null or unknown kind. */
export const kindInfo = (kind: string | null | undefined): KindInfo | undefined => (kind ? KIND_BY_ID.get(kind) : undefined);
/** Every kind whose row passes `pick`, in registry order. */
export const kindsWhere = (pick: (k: KindInfo) => boolean): string[] => KIND_REGISTRY.filter(pick).map((k) => k.kind);
/** The kinds of one sport. */
export const kindsForSport = (sport: KindSport): string[] => kindsWhere((k) => k.sport === sport);
/**
 * A full-season league (dynasty, keeper, redraft and its types): startup pool and pick assets, keeper rollover,
 * draft dates on the league, the dynasty scheduling form. A null or unknown kind counts, as `isDynasty` and the old
 * `!isFunKind` checks did; the fun and football kinds do not.
 */
export const isSeasonKind = (kind: string | null | undefined): boolean => { const row = kindInfo(kind); return row ? row.family === "season" : true; };
/** A kind whose whole game is one draft (the Playoff Drafts and Long Ball): once it has run there is nothing left to join. */
export const isOneDraftKind = (kind: string | null | undefined): boolean => { const row = kindInfo(kind); return !!row && row.draftKind && row.family !== "season"; };
/** A kind with no draft: members pick as they go (One and Done, the October Box Pool). */
export const isPickKind = (kind: string | null | undefined): boolean => kindInfo(kind)?.draftKind === false;
/**
 * A league's page (football playoff spec R0c): football leagues live under /football/leagues, every other kind on
 * the shared league route /leagues/fun, by league number when it has one, else by id. Notices use it for every kind
 * (onboarding.leagueUrl), dynasty included.
 */
export function leaguePathFor(league: { id: string; kind?: string | null; number?: number | string | null; settings?: unknown }): string {
  const n = Number(league.number ?? fieldAt(league.settings, "leagueNumber"));
  const key = Number.isInteger(n) && n > 0 ? String(n) : league.id;
  return isFootballKind(league.kind) ? `/football/leagues/${key}` : `/leagues/fun/${key}`;
}
/** A draft's room page: football rooms live under /football. */
export const draftRoomPathFor = (league: { kind?: string | null }, draftId: string): string =>
  isFootballKind(league.kind) ? `/football/draft/${draftId}` : `/leagues/draft/${draftId}`;
/**
 * A league notice's link by league id, optionally to one tab: /leagues/fun/<id> takes the id of any kind and keeps
 * the query when it moves to the league number (NOTIF-6: the one fallback the email and the push share).
 */
export const leagueNoticePath = (leagueId: string, tab?: string): string => `/leagues/fun/${leagueId}${tab ? `?tab=${tab}` : ""}`;
/** Where a notice opens: the link it carries, else its draft's room, else its league. */
export function noticePath(n: { leagueId: string | null; draftId: string | null; payload?: unknown }): string {
  const link = fieldAt(n.payload, "url");
  const url = link ? String(link) : "";
  if (url) return url.startsWith("/") ? url : `/${url}`;
  if (n.draftId) return draftRoomPathFor({ kind: (fieldAt(n.payload, "kind") ?? null) as string | null }, n.draftId);
  return leagueNoticePath(n.leagueId ?? "");
}
/** A football kind: never created, configured or scanned by the baseball paths. */
export const isFootballKind = (kind: string | null | undefined): boolean => kindInfo(kind)?.sport === "football";

/** Default game settings (client copy of each game's own) for rules text before a league exists. */
export const DEFAULT_GAME: Record<string, GameRead> = byKind((g) => g.defaultGame);

/** Build the rules for a format from its settings (use DEFAULT_GAME[kind] when no league yet). */
export function rulesFor(kind: FunKind, game: unknown, mode: GameMode = "season"): RulesDoc {
  const played = addOnRules(kind);
  if (!played) throw new Error(`This site does not play ${kind}`);
  return played.rules(game, mode);
}
