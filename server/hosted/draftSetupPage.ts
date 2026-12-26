/**
 * The Draft Setup page's reads and its save. The page's rules are
 * shared/hosted/draftSetupPage.ts; this reads what they need for one league (its teams, keepers, the season's pick
 * rows, last season's records and the orders the page offers) and keeps the commissioner's choices in the league's
 * settings (settings.draftSetup), where the next season's setup starts from. The page never changes a league rule: the
 * keeper rule is read from the league's keeper cost and never saved here. Scheduling goes through the one create path (draftSetup.createDraftForLeague).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { hostedDraftPicks, hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import type { HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { managerNames } from "./managerNames";
import { importedStandings, seasonDetail } from "./seasonHistoryRead";
import { rankedFranchiseIds } from "./draftOrder";
import { seasonSlotOrder } from "./picks";
import { bumpLeague } from "./leagueReadCache";
import { yahooRoundOneOrder, fullAtOf } from "@shared/hosted/draftRun";
import { savedSetupOf, setupToSave, SETUP_TYPES, type DraftSetupChoices, type DraftSetupFacts, type SetupTeam, type SetupDraftType } from "@shared/hosted/draftSetupPage";
import { keepersSaved, keepersUseDraftPicks, resolveKeeperSettings } from "@shared/hosted/keeperCost";
import { keeperCostTypeOf, contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { contractDraftFormat, minorsSpotCount } from "@shared/hosted/draftMath";
import { isMinorsSlot, isReserveSlot } from "@shared/hosted/rosterSlots";
import { franchiseAbbr, franchiseColors } from "@shared/hosted/franchiseColors";
import { resolveCalendar } from "@shared/hosted/calendar";
import { scheduleFormFacts } from "@shared/hosted/draftForm";
import { leagueStartupRounds } from "@shared/hosted/setup";
import { resolveAuctionSettings } from "@shared/hosted/auction";

const SETUP_TO_DRAFT: Record<SetupDraftType, string> = { keeper: "startup", startup: "startup", startup_mlb: "startup", rookie: "rookie", milb: "reserve", supplemental: "supplemental" };

/** A record line as the page prints it: "224-148-24", ties only when there are some. */
const recordText = (w: number, l: number, t: number) => `${w}-${l}${t ? `-${t}` : ""}`;

/** Everything the Draft Setup page reads for one league, for the signed-in commissioner (`userId`'s team is "mine"). */
export async function draftSetupFacts(db: HostedDb, league: any, userId: string): Promise<DraftSetupFacts> {
  const d = db as any;
  const settings = league.settings ?? {};
  const season = Number(league.seasonYear);
  const lastSeason = season - 1;
  const franchises: { id: string; name: string; abbrev: string | null; userId: string | null; draftPosition: number | null }[] = await d
    .select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev, userId: hostedFranchises.userId, draftPosition: hostedFranchises.draftPosition })
    .from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(hostedFranchises.draftPosition);
  const ids = franchises.map((f) => String(f.id));
  const [rosters, picks, managers, standings] = await Promise.all([
    d.select({ franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot, keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)) as Promise<{ franchiseId: string; slot: string; keeper: boolean }[]>,
    (async () => (await tableExists(d, "hosted_draft_picks"))
      ? d.select({ round: hostedDraftPicks.round, original: hostedDraftPicks.originalFranchiseId, current: hostedDraftPicks.currentFranchiseId }).from(hostedDraftPicks)
        .where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, season), isNull(hostedDraftPicks.usedByDraftId)))
      : [])() as Promise<{ round: number; original: string; current: string }[]>,
    managerNames(db, settings, franchises.map((f) => ({ id: String(f.id), userId: f.userId }))).catch(() => new Map<string, string | null>()),
    importedStandings(db, league.id, [lastSeason]).catch(() => new Map()),
  ]);
  const rules = resolveKeeperSettings(settings);
  const cutDone = Number(settings?.keepers?.cutSeason) === season;
  const rows = (standings.get(lastSeason)?.rows ?? []).filter((r: any) => r.franchiseId && ids.includes(String(r.franchiseId)));
  const byStanding = new Map<string, any>(rows.map((r: any) => [String(r.franchiseId), r]));
  const pctOf = (r: any) => (r.pct != null && Number.isFinite(Number(r.pct)) ? Number(r.pct) : r.wins + r.losses + r.ties > 0 ? (r.wins + r.ties / 2) / (r.wins + r.losses + r.ties) : null);
  const colors = franchiseColors(franchises.map((f) => ({ id: String(f.id), name: String(f.name ?? ""), draftPosition: f.draftPosition })));
  const teams: SetupTeam[] = franchises.map((f) => {
    const mine = rosters.filter((r) => String(r.franchiseId) === String(f.id));
    const st = byStanding.get(String(f.id));
    // After the keeper cut every player still on a roster is a keeper (keeperCuts.ts), so every team has declared.
    const kept = cutDone ? mine : mine.filter((r) => r.keeper);
    return {
      id: String(f.id), name: String(f.name ?? "A team"), abbrev: franchiseAbbr(String(f.name ?? ""), f.abbrev), color: colors.get(String(f.id)) ?? "#4B5563", manager: managers.get(String(f.id)) ?? null,
      mine: !!userId && f.userId === userId,
      record: st ? recordText(Number(st.wins) || 0, Number(st.losses) || 0, Number(st.ties) || 0) : null, pct: st ? pctOf(st) : null, finish: st ? Number(st.rank) || null : null,
      declared: cutDone || keepersSaved(settings, String(f.id), season), kept: kept.length, keptMinors: kept.filter((r) => isMinorsSlot(r.slot)).length,
      minorsNow: mine.filter((r) => isMinorsSlot(r.slot)).length, activeNow: mine.filter((r) => !isReserveSlot(r.slot)).length,
    };
  });
  const traded = picks.filter((p) => String(p.current) !== String(p.original)).map((p) => Number(p.round));
  const pickRounds = picks.length ? Math.max(...picks.map((p) => Number(p.round))) : 0;
  const orders: DraftSetupFacts["orders"] = { seats: ids };
  // The host's draft order: Yahoo's from last season's imported draft (its odd rounds), Fantrax's on the season's picks.
  const provider = String(settings?.importedFrom?.provider ?? "").toLowerCase();
  if (provider === "yahoo") {
    const draft = (await seasonDetail(db, league.id, lastSeason, { kinds: ["draft"] }).catch(() => null))?.draft;
    const yahoo = draft?.picks ? yahooRoundOneOrder(draft.picks, ids) : null;
    if (yahoo) orders.yahoo = yahoo;
  }
  if (settings?.fantraxOpenDraft?.season != null && Number(settings.fantraxOpenDraft.season) === season) {
    const fx = await seasonSlotOrder(db, league.id, season, ids).catch(() => null);
    if (fx) orders.fantrax = fx;
  }
  if (rows.length === ids.length) {
    orders.record = [...teams].sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0)).map((t) => t.id);
    orders.finish = [...teams].sort((a, b) => (b.finish ?? 0) - (a.finish ?? 0)).map((t) => t.id);
  } else {
    const ranked = await rankedFranchiseIds(db, league.id, { league, shared: true }).catch(() => null);
    if (ranked && ranked.source !== "draft_position") orders.finish = [...ranked.ranked].reverse();
  }
  const cal = resolveCalendar(settings.calendar, season);
  const contract = contractModeOn(settings);
  const fixedFormat: DraftSetupFacts["fixedFormat"] = {};
  for (const t of SETUP_TYPES) { const fmt = contractDraftFormat(settings, SETUP_TO_DRAFT[t]); if (fmt) fixedFormat[t] = fmt; }
  const cost = keeperCostTypeOf(settings);
  const holdsPlayers = rosters.length > 0;
  const savedAuctionRaw = settings?.draft?.auction && typeof settings.draft.auction === "object" ? resolveAuctionSettings(settings.draft.auction, "live", null) : null;
  return {
    leagueId: league.id, season, lastSeason, leagueType: league.leagueType ?? null, contract, fixedFormat,
    holdsPlayers, fullAt: fullAtOf(settings), minorsSpots: minorsSpotCount(settings),
    keepers: { count: rules.count, cost: cost === "none" ? "none" : cost === "pick" ? "pick" : "other", usePicks: keepersUseDraftPicks(settings), minorsAssume: Math.min(minorsSpotCount(settings), Number(settings?.keepers?.prospectSpots) || 5) },
    heldRounds: traded.length ? Math.max(...traded) : 0, pickRounds,
    teams, picks: picks.map((p) => ({ round: Number(p.round), original: String(p.original), current: String(p.current) })),
    orders, hostName: provider === "yahoo" ? "Yahoo" : provider === "fantrax" ? "Fantrax" : null,
    dates: { keeperDeadline: cal.keeperDeadline ?? null, draftDate: cal.draftDate ?? null, seasonStart: cal.openingDay ?? null },
    defaultBoard: scheduleFormFacts({ leagueType: league.leagueType ?? null, contract, holdsPlayers }, settings).board,
    defaultRounds: leagueStartupRounds(settings), rookieRounds: pickRounds || null,
    savedAuction: savedAuctionRaw ? { budget: savedAuctionRaw.budget, minBid: savedAuctionRaw.minBid, increment: savedAuctionRaw.increment } : null,
    auctionDefault: settings?.draft?.format === "auction",
    saved: settings?.draftSetup ? savedSetupOf(settings.draftSetup) : null,
  };
}

/**
 * Keep the commissioner's choices as the league's draft setup (settings.draftSetup), one key, so nothing else in the
 * settings moves. Only the page's own choices are kept (savedSetupOf): a keeperPicks sent with them is dropped.
 */
export async function saveDraftSetup(db: HostedDb, league: any, raw: unknown): Promise<{ saved: true }> {
  const checked = savedSetupOf(raw);
  if (!checked.type) throw new DraftEngineError("bad_request", "Pick who can be drafted first.");
  const value = JSON.stringify(setupToSave({ season: Number(league.seasonYear) }, checked as DraftSetupChoices));
  await (db as any).update(hostedLeagues)
    .set({ settings: sql`jsonb_set(coalesce(${hostedLeagues.settings}, '{}'::jsonb), '{draftSetup}', ${value}::jsonb)` })
    .where(eq(hostedLeagues.id, league.id));
  bumpLeague(league.id);
  return { saved: true };
}
