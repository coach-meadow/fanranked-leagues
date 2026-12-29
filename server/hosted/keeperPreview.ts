/**
 * The Keeper Preview's roster for an existing league: one team's
 * players with what the preview needs to price them under settings being edited (how each joined, this season's
 * salary, seasons kept, where he finished, a Minors spot) and the team's keeper flags. The pricing itself is
 * shared/hosted/keeperPreview.ts, run in the page against the unsaved settings, with the same functions the
 * keeper cut uses.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { isMinorsSlot } from "@shared/hosted/rosterSlots";
import { leagueDraftKind, leagueAuctionBudget, joinedOf, keeperSaveDraft, keeperLastDraft, type PreviewPlayer, type KeeperPreviewRoster } from "@shared/hosted/keeperPreview";
import { tableExists } from "./schemaProbe";
import { keeperFactsFor, keeperPricesFor, finishesFor, finishSeasonOf, comingDraftRounds } from "./keeperLedger";
import { startupDraftOf } from "./draftSetup";
import { startupDraftsOf, startupAuctionBudgetEdit } from "./auctionEngine";
import type { HostedDb } from "./core/db";

export async function keeperPreviewRoster(db: HostedDb, league: any, franchiseId: string): Promise<KeeperPreviewRoster> {
  const teams: { id: string; name: string }[] = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  const rows: any[] = await (db as any).select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const ids = rows.map((r) => String(r.playerId));
  const [facts, prices, finishes, startup, startups, budgetEdit] = await Promise.all([
    keeperFactsFor(db, league, rows),
    keeperPricesFor(db, league, rows),
    finishesFor(db, league, undefined, { always: true }),
    startupDraftOf(db, league.id),
    startupDraftsOf(db, league.id),
    startupAuctionBudgetEdit(db, league.id),
  ]);
  const info = new Map<string, any>();
  if (ids.length && (await tableExists(db, "players"))) {
    for (const p of await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids))) info.set(String(p.id), p);
  }
  const out: PreviewPlayer[] = rows.map((r) => {
    const pid = String(r.playerId);
    const f = facts.get(pid) ?? { via: "unknown" as const, round: null, kept: 0, keptTotal: 0, lockedRound: null };
    const pr = prices.get(pid);
    const p = info.get(pid);
    const joined = joinedOf(pr, f);
    return {
      playerId: pid, name: p?.name ?? pid, mlb: p?.team ?? null, pos: Array.isArray(p?.positions) && p.positions.length ? String(p.positions[0]) : "",
      minors: isMinorsSlot(r.slot), joined, finish: finishes.get(pid) ?? null, salary: pr ? pr.base : null,
      kept: f.kept, keptTotal: f.keptTotal, keep: !!r.keeper,
    };
  });
  out.sort((a, b) => (b.salary ?? 0) - (a.salary ?? 0) || (a.finish?.rank ?? 9999) - (b.finish?.rank ?? 9999) || a.name.localeCompare(b.name));
  return {
    franchiseId, teams, baseSeason: finishSeasonOf(league),
    // The league's real startup draft; the guess from the settings only when it has none.
    draft: startup?.draft ?? leagueDraftKind(league.settings), budget: startup?.budget ?? leagueAuctionBudget(league.settings),
    rounds: await comingDraftRounds(db, league), players: out,
    // What a keeper cost save is checked against (the settings write reads the same), and the last finished
    // draft's format when the next one is not decided yet (the preview's note).
    saveDraft: keeperSaveDraft(startups, league.settings), lastDraft: keeperLastDraft(startups), budgetEdit,
  };
}
