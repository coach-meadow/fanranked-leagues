/**
 * What a self-hosted league site and FanRanked say to each other about player values (GET /api/values/v1): the league
 * settings in the address, the key in the Authorization header and the answer. Both ends import this file. Host sites
 * update when their host does, so change it by adding only; anything else needs a /v2.
 */
import { z } from "zod";
import { fieldAt } from "./jsonRead";
import { ACTIVE_SLOTS, MAX_PER_SLOT, leagueRosterSlotsOf, slotCount } from "./rosterSlots";
import { isPointsFormat } from "./scoringFormats";
import { resolveAuctionBudget } from "./tradeHistoryPricing";
import type { ValueRow } from "./valueSource";

export const VALUES_API_PATH = "/api/values/v1";
/** The count a site sends (siteCount.ts). Here for the same reason as the offer below. */
export const DAILY_COUNT_TITLE = "Daily Count to FanRanked";
/** How the setup offers it. Here because this file keeps FanRanked's name on a site that has its own. */
export const VALUES_OFFER = { title: "FanRanked Key", detail: "Frank's values and the FanRanked staff board" } as const;
export const VALUES_CREDIT = { text: "Player values by FanRanked", url: "https://www.fanranked.com" } as const;

/**
 * The header a key travels in. Not "Bearer": both servers hand every Bearer token to the sign-in service to check, and
 * a key is not a sign-in.
 */
export const VALUES_KEY_SCHEME = "Key";
export const valuesAuthHeader = (key: string): string => `${VALUES_KEY_SCHEME} ${key}`;
/** The member's page for keys on FanRanked, and its address from another site. */
export const VALUES_KEY_PATH = "/host-your-own/key";
export const VALUES_KEY_URL = `${VALUES_CREDIT.url}${VALUES_KEY_PATH}`;
export const VALUES_KEY_RE = /^frv_[A-Za-z0-9_-]{43}$/;

/** A key as its member sees it: never the key itself. */
export interface ValuesKey { id: string; keyEnd: string; label: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }
/** A new key, in full for the only time. */
export interface NewValuesKey { id: string; key: string }

/** The league settings values are priced in: its size, budget, roster and whether it plays for categories or points. */
export interface LeagueShape {
  teams: number;
  budget: number;
  /** Starting and bench spots, as rosterSlots.ts names them; empty for a league with no roster set. */
  slots: Record<string, number>;
  scoring: "categories" | "points";
}

/** The league values are priced for when nothing says otherwise (server/hosted/playerValues.ts standardValueLeague). */
export const STANDARD_SHAPE: LeagueShape = {
  teams: 12, budget: 260, scoring: "categories",
  slots: { C: 2, "1B": 1, "2B": 1, "3B": 1, SS: 1, CI: 1, MI: 1, OF: 5, UTIL: 1, P: 9 },
};

const SLOTS: readonly string[] = [...ACTIVE_SLOTS, "BN"];
const TEAMS = { min: 4, max: 30 };
const BUDGET = { min: 1, max: 100_000 };
const inRange = (n: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, n));

export function shapeOfLeague(league: { teamCount?: number | null; settings?: unknown }): LeagueShape {
  const saved = leagueRosterSlotsOf(league.settings);
  const format = fieldAt(league.settings, "scoring", "format") ?? fieldAt(league.settings, "game", "format");
  return {
    teams: inRange(Math.round(Number(league.teamCount)) || STANDARD_SHAPE.teams, TEAMS),
    budget: inRange(Math.round(resolveAuctionBudget(league.settings).budget), BUDGET),
    slots: Object.fromEntries(SLOTS.map((s) => [s, Math.min(MAX_PER_SLOT, slotCount(saved, s))] as const).filter(([, n]) => n > 0)),
    scoring: isPointsFormat(format) ? "points" : "categories",
  };
}

/** A league with that shape and nothing else, as the hosted pricing reads one (playerValues.configFor). */
export function leagueOfShape(shape: LeagueShape, season: number) {
  return {
    id: `values-api:${valuesQuery(season, shape)}`,
    teamCount: shape.teams,
    seasonYear: season,
    settings: {
      scoring: { format: shape.scoring === "points" ? "points" : "roto_5x5" },
      auction: { budget: shape.budget },
      roster: { slots: shape.slots },
    },
  };
}

/** The address's query. One shape always writes the same query, so both ends use it as the shape's name. */
export function valuesQuery(season: number, shape: LeagueShape): string {
  const slots = SLOTS.filter((s) => shape.slots[s] > 0).map((s) => `${s}:${shape.slots[s]}`).join(",");
  return new URLSearchParams({ season: String(season), teams: String(shape.teams), budget: String(shape.budget), slots, scoring: shape.scoring }).toString();
}

const whole = (what: string, { min, max }: { min: number; max: number }) =>
  z.string().regex(/^\d{1,7}$/, `${what} must be a whole number.`).transform(Number).refine((n) => n >= min && n <= max, `${what} must be ${min} to ${max}.`);

const slotsText = z.string().transform((text, ctx) => {
  const slots: Record<string, number> = {};
  for (const part of text.split(",").filter(Boolean)) {
    const [slot, count, more] = part.split(":");
    const n = Number(count);
    if (!SLOTS.includes(slot) || more !== undefined || !/^\d{1,2}$/.test(count ?? "") || n > MAX_PER_SLOT || slot in slots) {
      ctx.addIssue({ code: "custom", message: `slots must read like C:1,OF:3,P:9, with up to ${MAX_PER_SLOT} of each of ${SLOTS.join(", ")}.` });
      return z.NEVER;
    }
    if (n > 0) slots[slot] = n;
  }
  return slots;
});

const queryShape = z.object({
  season: whole("season", { min: 2020, max: 2100 }),
  teams: whole("teams", TEAMS).default(String(STANDARD_SHAPE.teams)),
  budget: whole("budget", BUDGET).default(String(STANDARD_SHAPE.budget)),
  slots: slotsText.optional(),
  scoring: z.enum(["categories", "points"], { errorMap: () => ({ message: "scoring must be categories or points." }) }).default("categories"),
});

/** The season and settings in a request's query, or what is wrong with it. */
export function readValuesQuery(query: unknown): { season: number; shape: LeagueShape } | { problem: string } {
  const read = queryShape.safeParse(query);
  if (!read.success) return { problem: read.error.issues[0].path[0] === "season" && fieldAt(query, "season") === undefined ? "Say which season." : read.error.issues[0].message };
  const { season, slots, ...rest } = read.data;
  return { season, shape: { ...rest, slots: slots ?? STANDARD_SHAPE.slots } };
}

export interface ValuesAnswer {
  season: number;
  /** The day the values were read (YYYY-MM-DD). */
  date: string;
  /** What `rank` follows: FanRanked's staff board, players it leaves off after it by dollars, or dollars alone. */
  rankedBy: "staff" | "dollars";
  /** "standard": the league's settings could not be priced, so these are 12-team dollars. */
  pricedFor: "league" | "standard";
  credit: { text: string; url: string };
  players: ValueRow[];
}

/** What a league site takes from an answer: only what it uses, so FanRanked can add fields. */
export const valuesAnswerSchema = z.object({
  players: z.array(z.object({ mlbamId: z.number().int().positive(), rank: z.number().int().positive(), dollars: z.number().finite().nullable() })).min(1).max(20_000),
});
