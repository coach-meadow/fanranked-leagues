/** What a visitor sees before joining (spec 3.7): public pools, leagues looking for managers and the playoff slate. */
import { isSitePool } from "../../shared/hosted/siteHosted";
import { Router } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { hostedFormatOf, hostedFormatLabelOf } from "@shared/hosted/leagueType";
import { runByFanRanked, SITE_HOST_NAME } from "@shared/hosted/siteHosted";
import { hostedLeagues, hostedFranchises } from "@shared/schema";
import { etMidnightMs } from "@shared/hosted/etTime";
import { createBoundedCache } from "../cache";
import { clockNow } from "../lib/clock";
import { onLeagueBump } from "../hosted/leagueReadCache";
import { PUBLIC_LISTING_CACHE } from "../lib/httpCache";
import { earliestLockMs } from "../hosted/fun/daySchedule";
import { cachedOpenLeagues, hostNames, scoringOf, seatFacts, listableLeagues } from "../hosted/openLeagues";
import { roomFactsFor } from "../hosted/publicRooms";
import { db } from "../db";
import { isDraftKind } from "../hosted/fun/kinds";
import { ofSport } from "../hosted/leagueScope";
import { publicInviteOf } from "../hosted/orphans";
import { replyFailed } from "./hostedMember";
import { POSTSEASON_START } from "@shared/hosted/calendar";
import { poolEntries } from "../hosted/addOnGames";

const router = Router();

// Public listings (perf S7): the same body for every caller (none of these
// handlers reads req.user), so each is built once a minute with in-flight
// dedupe and the edge may keep it for a minute too. Any hosted write bumps the
// league read cache (leagueWriteBump covers joins, settings, visibility and
// listing changes), and every bump drops these, so this process never serves a
// seat count older than the write; the edge copy may lag up to a minute.
export const PUBLIC_LISTING_TTL_MS = 60_000;
export const publicListingCache = createBoundedCache<unknown>({ name: "hosted-public-listings", maxEntries: 8 });
onLeagueBump(() => publicListingCache.clear());

router.get("/api/hosted/public", async (_req: any, res) => {
  try {
    const body = await publicListingCache.getOrCompute("public", PUBLIC_LISTING_TTL_MS, () => buildPublicLeagues());
    res.set("Cache-Control", PUBLIC_LISTING_CACHE);
    res.json(body);
  } catch (err) { replyFailed(res, err, "[hosted-fun] public list error:", "Failed to list public leagues"); }
});

/** The public pool listing behind GET /api/hosted/public. Caller-independent. */
async function buildPublicLeagues() {
  const rows = await db.select().from(hostedLeagues)
    .where(and(eq(hostedLeagues.visibility, "public"), inArray(hostedLeagues.state, ["setup", "predraft", "in_season"]), ofSport("baseball")))
    .orderBy(desc(hostedLeagues.createdAt));
  // Seats by the join route's rule (openSeats.ts), and the host's display name, for a league a member runs
  // (League Visibility, Sep 28 2026: any kind can be public now, not only the site pool).
  const seatRows = rows.length
    ? await db.select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId }).from(hostedFranchises)
        .where(inArray(hostedFranchises.leagueId, rows.map((r) => r.id)))
    : [];
  const hosts = await hostNames(db as any, Array.from(new Set(rows.map((r) => String(r.commissionerUserId)))));
  // The home banner counts down to the Wild Card first pitch and hides once it has passed.
  const wcByYear = new Map<number, { date: string; firstPitchAt: string | null }>();
  for (const y of new Set(rows.map((r) => r.seasonYear))) {
    const date = POSTSEASON_START[y];
    if (!date) continue;
    const fp = await earliestLockMs(db as any, date).catch(() => null);
    wcByYear.set(y, { date, firstPitchAt: new Date(fp ?? etMidnightMs(date)).toISOString() });
  }
  // The public pool's entry close, so the banners and cards stop offering Join once it passes.
  const entriesById = new Map<string, Awaited<ReturnType<typeof poolEntries>>>();
  for (const l of rows) if (isSitePool(l)) entriesById.set(l.id, await poolEntries(db as any, l as any).catch(() => null));
  // Best Ball 40 rooms (E1): where each stands and when it drafts.
  const rooms = await roomFactsFor(db as any, rows);
  return {
    // The same exclusions as /open-leagues and /market (WP10 10.18); this listing is public leagues only.
    leagues: listableLeagues(rows).map((l) => ({
      id: l.id, name: l.name, kind: l.kind, mode: l.mode, seasonYear: l.seasonYear, state: l.state,
      // A claim-link-only league lists no invite code: the one rule the public league page uses.
      inviteCode: publicInviteOf(l),
      ...(() => {
        const f = seatFacts(l, seatRows.filter((r) => r.leagueId === l.id));
        return { members: f.claimed, seats: f.seats, openSeats: f.openSeats, entryOpen: f.entryOpen };
      })(),
      leagueType: l.leagueType, format: hostedFormatOf(l), formatName: hostedFormatLabelOf(l), scoring: scoringOf(l),
      tier: l.kind === "playoff_draft" && typeof (l.settings as any)?.game?.setupTier === "string" ? (l.settings as any).game.setupTier : null,
      hostName: runByFanRanked(l.settings) ? SITE_HOST_NAME : hosts.get(String(l.commissionerUserId)) ?? "The commissioner",
      siteHosted: runByFanRanked(l.settings),
      promo: (l.settings as any)?.game?.promo ?? null,
      wildCard: l.kind === "one_and_done" && l.mode === "postseason" ? wcByYear.get(l.seasonYear) ?? null : null,
      cap: isDraftKind(l.kind ?? "") ? l.teamCount : ((l.settings as any)?.membership?.maxMembers ?? null),
      featured: !!(l.settings as any)?.featured,
      sitePool: !!(l.settings as any)?.sitePool,
      entries: entriesById.get(l.id) ?? null,
      note: (l.settings as any)?.note?.body ?? null,
      room: rooms.get(l.id) ?? null,
    })).sort((a, b) => Number(b.featured) - Number(a.featured) || b.members - a.members),
  };
}

// Leagues Looking for Managers: the Host page's second tab, the leagues listed on the
// marketplace with a seat to fill. Public, no auth, cached a minute in-process only (no browser cache), and
// nowMs rides outside the cache so the page's October countdown runs on server time.
router.get("/api/hosted/open-leagues", async (_req: any, res) => {
  try {
    const now = clockNow();
    const body = await cachedOpenLeagues(db as any, now);
    res.set("Cache-Control", "no-store");
    res.json({ ...body, nowMs: now });
  } catch (err) { replyFailed(res, err, "[hosted-fun] open leagues error:", "Failed to list leagues looking for managers"); }
});

export default router;
