/**
 * The keeper Front Office's reads: the page for a league that keeps a set number of players, and one
 * team with a set of keepers ticked (the what-if). The sums are shared/hosted/foKeeper.ts; this loads what they read,
 * once, and hands it over. Nothing is written: Save Keepers is the declaration write it always was (PUT /keepers,
 * rollover.declareKeepers), with its own rules and refusals.
 *
 * Every number comes from its owner: what keeping a player costs and his outlook for the seasons ahead from the keeper
 * ledger and the keeper outlook (playerCostsFor, outlooksFor, deskSetupFor), the cap by season from the cap engine,
 * the picks each team holds and the draft's order from the picks' owners, Frank's dollars for the whole pool from
 * seasonPool, the draft's kind and budget from the startup draft (else the league's settings), the Rank By numbers
 * from rankMetrics. Whose keepers a reader may see is decided here, by the rule every keeper read uses
 * (dynastyBoard.keeperPicksHidden): a hidden team's flags never leave the server.
 */
import { asc, eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { keeperFrontOffice, keeperWhatIf, type KfoInput, type KfoTeamInput } from "@shared/hosted/foKeeper";
import type { KeeperFrontOffice, KeeperWhatIf, KfoMetrics } from "@shared/hosted/foKeeperTypes";
import { frontOfficeKindOf } from "@shared/hosted/frontOfficeKind";
import { foDates } from "@shared/hosted/foShared";
import { resolveKeeperSettings, keeperStatusOf, keepersSaved, heldRoundsFromPicks } from "@shared/hosted/keeperCost";
import { keeperRules, keeperSplit } from "@shared/hosted/keeperRules";
import { resolveSalaryCap } from "@shared/hosted/keeperSalaryCap";
import { hostedCapConfig, capTotalFor } from "@shared/hosted/contracts";
import { outlookSeasons } from "@shared/hosted/keeperOutlook";
import { joinedOf, joinedLabel, leagueDraftKind, leagueAuctionBudget } from "@shared/hosted/keeperPreview";
import { resolveAuctionSettings } from "@shared/hosted/auction";
import { draftedBeforeKeepers, resolveCalendar } from "@shared/hosted/calendar";
import { keyDateUses } from "@shared/hosted/leagueType";
import { etDate, etEndOfDayMs, fmtIsoDay, daysBetween } from "@shared/hosted/etTime";
import { isMinorsSlot } from "@shared/hosted/rosterSlots";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { positionOverrideOf } from "@shared/hosted/commishOverrides";
import { seasonOrder } from "@shared/hosted/pickBoard";
import { clockNow } from "../lib/clock";
import { seasonAge } from "../lib/playerStats";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { playerCostsFor } from "./keeperLedger";
import { outlooksFor, deskSetupFor, seasonPool } from "./keeperOutlook";
import { keeperPicksHidden } from "./dynastyBoard";
import { prospectFlags } from "./rollover";
import { prospectMarksFor } from "./prospectMarks";
import { managerNames } from "./managerNames";
import { loadPicks } from "./picks";
import { projectedDraftRanking, rankedFranchiseIds } from "./draftOrder";
import { startupDraftOf } from "./draftSetup";
import { playerFacts } from "./contractOffseason";
import { rankMetrics } from "./rankMetrics";
import { foPicksFor } from "./foPicks";
import type { FoPicks } from "@shared/hosted/foPicks";

/** Who is reading: his team, whether he runs the league, and his account (his own boards' ranks under Rank By). */
export interface KeeperFoViewer { franchiseId: string | null; commissioner: boolean; userId?: string | null }

/** Test seams: the clock, and Rank By's read (it reaches the site's rankings, which a test database does not have). */
export interface KeeperFoOpts { nowMs?: number; metrics?: (playerIds: string[]) => Promise<KfoMetrics | null> }

/** A what-if reads no picks view and no Rank By: the page has both, and neither moves with a ticked keeper. */
const NO_PICKS_VIEW: FoPicks = { draftWord: "Draft", seasons: [], conditions: [], managers: false, canGenerate: false, empty: null, foot: "" };

const awayText = (days: number | null): string | null => (days == null || days < 0 ? null : days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`);

/** Everything the keeper Front Office's sums read, in one pass. Refuses a league that is not a keeper league (409 not_keeper). */
async function loadKeeperInput(db: HostedDb, league: any, viewer: KeeperFoViewer, opts: KeeperFoOpts & { whatIf?: boolean } = {}): Promise<KfoInput> {
  if (frontOfficeKindOf(league) !== "keeper") throw err("not_keeper", "This league does not keep a set number of players, so it has no keeper Front Office.");
  const nowMs = opts.nowMs ?? clockNow();
  const settings: any = league.settings ?? {};
  const rules = resolveKeeperSettings(settings);
  const hidden = keeperPicksHidden(league, nowMs, viewer.commissioner);

  const [franchises, rows]: [{ id: string; name: string; abbrev: string | null; userId: string | null }[], any[]] = await Promise.all([
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev, userId: hostedFranchises.userId }).from(hostedFranchises)
      .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition)),
    (db as any).select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt })
      .from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)),
  ]);
  const teamCount = Number(league.teamCount) || franchises.length || 12;
  const ids: string[] = Array.from(new Set(rows.map((r) => String(r.playerId))));
  const costs = await playerCostsFor(db, league, rows, { always: true });
  const read = await outlooksFor(db, league, rows, { costs, teams: teamCount });
  if (!read) throw err("not_keeper", "This league keeps nobody into next season.");
  const setup = deskSetupFor(league, read);
  const { baseSeason } = read.ctx;
  const seasons = outlookSeasons(baseSeason);

  const startup = await startupDraftOf(db, league.id).catch(() => null);
  const draft = (startup?.draft ?? leagueDraftKind(settings)) === "auction" ? "auction" as const : "snake" as const;
  const auction = draft === "auction" ? { ...resolveAuctionSettings(settings.draft?.auction, "live", null), budget: startup?.budget ?? leagueAuctionBudget(settings) } : null;
  const capConfig = read.kind === "salary" ? hostedCapConfig(settings, league.seasonYear) : null;

  // The teams' order is read once: the page's own use and the picks view's prices share it.
  const rankedRead = rankedFranchiseIds(db, league.id, { league, shared: true }).catch(() => ({ ranked: franchises.map((f) => f.id), source: "draft_position" as const }));
  const [facts, prospects, managers, allPicks, ranked, pool, metrics, picks, marks] = await Promise.all([
    playerFacts(db, ids),
    rules.prospectSpots > 0 ? prospectFlags(db, league, rows.map((r) => ({ playerId: r.playerId, slot: r.slot ?? null }))) : Promise.resolve(new Map<string, boolean>()),
    managerNames(db, settings, franchises),
    loadPicks(db, league.id),
    rankedRead,
    seasonPool(db, seasons[0], league),
    opts.whatIf ? Promise.resolve(null) : (opts.metrics ?? ((list: string[]) => rankMetrics(db, league, viewer.userId ?? null, list)))(ids).catch((e: any) => { console.warn("[front-office] rank metrics:", e?.message ?? e); return null; }),
    opts.whatIf ? Promise.resolve(NO_PICKS_VIEW) : rankedRead.then((order) => foPicksFor(db, league, { franchiseId: viewer.franchiseId, commissioner: viewer.commissioner, draftWord: "Draft", noBoard: true, nowMs, ranked: order })),
    // The orange P and the purple M beside each name, as the Players lists draw them.
    prospectMarksFor(db, ids),
  ]);
  const open = allPicks.filter((p: any) => !p.usedByDraftId);
  const fids = franchises.map((f) => f.id);
  const projected = await projectedDraftRanking(db, { id: league.id, settings }, ranked);
  const { order, source: orderSource } = seasonOrder(allPicks, seasons[0], projected, fids, projected.basis);

  const teams: KfoTeamInput[] = franchises.map((f) => {
    const mine = rows.filter((r) => r.franchiseId === f.id);
    const masked = hidden && f.id !== viewer.franchiseId;
    // The status comes from the team's real count, so a masked team still shows it; the flags themselves stay here.
    const split = keeperSplit(mine.filter((r) => r.keeper).map((r) => ({ slot: r.slot ?? null, prospect: prospects.get(r.playerId) === true })), keeperRules(settings));
    return {
      franchiseId: String(f.id), name: String(f.name), abbr: franchiseAbbr(String(f.name), f.abbrev), manager: managers.get(f.id) ?? null, masked,
      status: keeperStatusOf(split.total, { count: rules.count, min: rules.min }, keepersSaved(settings, String(f.id), Number(league.seasonYear))),
      saved: keepersSaved(settings, String(f.id), Number(league.seasonYear)),
      caps: seasons.map((s) => (capConfig ? capTotalFor(capConfig, s, f.id) : null)),
      held: seasons.map((s) => (read.kind === "pick" ? heldRoundsFromPicks(open.filter((p: any) => Number(p.season) === s), f.id, read.ctx.rounds) : null)),
      players: mine.map((r) => {
        const pid = String(r.playerId);
        const c = costs.get(pid);
        const fx = facts.get(pid);
        return {
          playerId: pid, name: fx?.name ?? pid, positions: positionOverrideOf(settings, pid) ?? fx?.positions ?? [], mlbTeam: fx?.mlbTeam ?? null,
          age: seasonAge(fx?.birthDate ?? null, seasons[0]) ?? fx?.age ?? null,
          slot: r.slot ?? null, minors: isMinorsSlot(r.slot), prospect: prospects.get(r.playerId) === true,
          prospectMark: marks.get(pid)?.prospect === true, minorsMark: marks.get(pid)?.inMinors === true,
          cost: c?.cost ?? { kind: "none" as const }, o: read.outlooks.get(pid) ?? null,
          how: read.kind === "values" || !c ? null : joinedLabel(rules, { joined: joinedOf(c.price, c.facts) }) || null,
          keeper: masked ? false : !!r.keeper,
        };
      }),
    };
  });

  const cal = resolveCalendar(settings.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const today = etDate(nowMs);
  const iso = rules.count > 0 && !draftedBeforeKeepers(league, cal, today) ? cal.keeperDeadline ?? null : null;
  return {
    viewer: { franchiseId: viewer.franchiseId, commissioner: viewer.commissioner },
    baseSeason, seasons, desk: setup.rules, rules, locked: read.ctx.priceSet, draft, auction, valueBasis: read.ctx.valueBasis,
    cap: capConfig ? { amount: capTotalFor(capConfig, seasons[0]), overCap: resolveSalaryCap(settings).overCap } : null,
    teams, order, seatOrder: orderSource === "draft_position", pool,
    deadline: { iso, day: iso ? fmtIsoDay(iso) : null, away: iso ? awayText(daysBetween(today, iso)) : null, open: !!iso && nowMs <= etEndOfDayMs(iso) },
    dates: foDates(cal, today, keyDateUses(league), ["keeperDeadline", "draftDate", "openingDay"], { draftDate: draft === "auction" ? "Auction Draft" : "Draft" }),
    picks, metrics,
  };
}

/** GET /api/hosted/leagues/:id/front-office/keepers */
export async function keeperFrontOfficePage(db: HostedDb, league: any, viewer: KeeperFoViewer, opts: KeeperFoOpts = {}): Promise<KeeperFrontOffice> {
  return keeperFrontOffice(await loadKeeperInput(db, league, viewer, opts));
}

/**
 * POST /api/hosted/leagues/:id/front-office/keepers/what-if: `franchiseId` with `playerIds` ticked as its keepers. Its
 * row, statement, ranks and dots as they would stand; nothing is saved. Rank By is not read again (the page has it).
 */
export async function keeperFrontOfficeWhatIf(db: HostedDb, league: any, franchiseId: string, playerIds: string[], viewer: KeeperFoViewer, opts: KeeperFoOpts = {}): Promise<KeeperWhatIf> {
  const input = await loadKeeperInput(db, league, viewer, { ...opts, whatIf: true });
  const out = keeperWhatIf(input, String(franchiseId), Array.isArray(playerIds) ? playerIds.map(String).slice(0, 200) : []);
  if ("problem" in out) throw err("bad_scenario", out.problem);
  return out;
}
