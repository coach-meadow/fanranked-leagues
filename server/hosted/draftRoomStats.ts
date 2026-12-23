/**
 * The season league draft room's "2027 $" column: the league player card's next-season value, Frank's
 * dollars priced in the league's own settings (roomLeagueDollars, server/hosted/leagueFrank.ts), not the standard
 * shape the values call answers in. The room's stat lines and tiers for the app are ./draftRoomStatLines.ts.
 */
import { createHash } from "node:crypto";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { seasonDraftInLiveRoom } from "../../shared/hosted/draftMath";
import { getLeagueProjectionSet } from "./frankValues";
import { createBoundedCache } from "../cache";
import { frankSeasonPool, leagueFrankPricing } from "./leagueFrank";
import type { HostedDb } from "./core/db";

export type RoomLeague = { id?: string; kind?: string | null; teamCount?: number | null; seasonYear?: number | string | null; settings: any };
export type RoomDraft = { rounds: number; draftOrder: unknown; mode?: string | null; type?: string | null };

/** The draft opens in the website's live room as a season league's draft: the room with the stats table and tiers. */
export function seasonLiveRoom(league: { kind?: string | null }, draft: { mode?: string | null; type?: string | null }, auction: boolean): boolean {
  return isSeasonKind(league.kind) && seasonDraftInLiveRoom(draft, auction);
}

/** The room's next-season dollars in the league's own settings, by player id, and the season they are for. */
export interface RoomLeagueDollars { season: number; byId: ReadonlyMap<string, number> }

/** The reads behind the room's league dollars, each its owner's (test seams). */
export const roomLeagueDeps = { projectionSet: getLeagueProjectionSet, pricing: leagueFrankPricing, pool: frankSeasonPool };

const LEAGUE_DOLLARS_TTL_MS = 10 * 60_000;
/** A miss (pricing unavailable, an empty or failed read of Frank's set) is asked again after a minute. */
const LEAGUE_DOLLARS_MISS_TTL_MS = 60_000;
const leagueDollarsCache = createBoundedCache<RoomLeagueDollars | null>({ name: "draft-room-league-dollars", maxEntries: 64 });
export const resetRoomLeagueDollars = () => leagueDollarsCache.clear();

/** One key per league and everything its pricing reads (team count, season, settings), so a settings change reads fresh. */
function leagueDollarsKey(league: RoomLeague, season: number): string {
  const h = createHash("sha1").update(JSON.stringify([league.teamCount ?? null, league.seasonYear ?? null, league.settings ?? null])).digest("base64url");
  return `${league.id ?? "-"}|${season}|${h}`;
}

/**
 * The room's "2027 $" in the league's own settings: the same next-season value the league player card
 * shows (cardValue.ts playerCardFrankSeason, the Stats row's "2027 Frank Proj"), Frank's stored dollars priced through
 * server/hosted/leagueFrank.ts. One read of the league's season pool (frankSeasonPool) per call, by player id, kept ten
 * minutes per league and settings (a miss a minute); nothing is priced per row. A player Frank has no such season for is not in the map
 * (the room prints "-", as the card does).
 *
 * Null, and the room keeps its values call's dollars and label, outside the season live room, while the league pages
 * read the rest of the season (in season the card's row is not Frank's season), where the league's pricing is
 * unavailable (Frank's next-season lines cannot be read), or where Frank's set for the season is empty or failed.
 */
export async function roomLeagueDollars(db: HostedDb, league: RoomLeague, draft: RoomDraft, auction: boolean): Promise<RoomLeagueDollars | null> {
  if (!seasonLiveRoom(league, draft, auction)) return null;
  const set = await roomLeagueDeps.projectionSet();
  if (set.kind !== "preseason") return null;
  return leagueDollarsCache.getOrCompute(leagueDollarsKey(league, set.season), (v) => (v ? LEAGUE_DOLLARS_TTL_MS : LEAGUE_DOLLARS_MISS_TTL_MS), async () => {
    const pricing = await roomLeagueDeps.pricing(league);
    if (pricing.kind === "unavailable") return null;
    const byId = await roomLeagueDeps.pool(db, set.season, pricing);
    return byId.size ? { season: set.season, byId } : null;
  });
}
