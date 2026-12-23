/** Claims a run in a locked week already decided (WON_NOTE): the team's, waiting for the new week to join its roster. */
import { and, eq } from "drizzle-orm";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { hostedRosters } from "../../shared/models/hostedRosters";
import type { HostedLeague } from "../../shared/models/hostedLeagues";
import { WON_NOTE } from "@shared/hosted/waivers";
import { hostedCapConfig, type ContractTerms, type LedgerEntry } from "@shared/hosted/contracts";
import { booksAfterRelease } from "@shared/hosted/capEnforcement";
import { fieldAt } from "@shared/hosted/jsonRead";
import type { HostedDb } from "./core/db";
import { findByRef } from "./transactions";
import { loadContracts, loadLedger } from "./contracts";
import { releaseCapEffect, pickupCost } from "./rosterEngine";
import type { ClaimRow } from "./waiverClaims";

/** A team's claims already won and waiting for the new week (WON_NOTE), oldest first; `exceptId` leaves one out. */
async function pendingWinsOf(tx: HostedDb, leagueId: string, franchiseId: string, exceptId: string | null = null): Promise<ClaimRow[]> {
  const rows: ClaimRow[] = await tx.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.franchiseId, franchiseId), eq(hostedWaiverClaims.status, "pending"), eq(hostedWaiverClaims.note, WON_NOTE))).orderBy(hostedWaiverClaims.createdAt);
  return rows.filter((c) => c.id !== exceptId);
}

/** What the run settled for a won claim still waiting to join: the price it pays, under its bid where Winning Bid Pays is next_bid. */
export async function settledPrice(tx: HostedDb, claim: ClaimRow): Promise<number> {
  const paid = fieldAt((await findByRef(tx, "claimId", claim.id))?.payload, "paid");
  return paid == null ? Number(claim.bid) : Number(paid);
}

/**
 * The league's contracts and cap ledger with one team's won claims on them (runsInLockedWeek): each player it won is
 * signed and each drop released, though they move only when the new week opens, so no salary room is spent twice.
 */
export async function capBooksWithWins(tx: HostedDb, lg: HostedLeague, franchiseId: string, exceptId: string | null = null): Promise<{ contracts: ContractTerms[]; ledger: LedgerEntry[] }> {
  let [contracts, ledger] = await Promise.all([loadContracts(tx, lg.id), loadLedger(tx, lg.id)]);
  const capCfg = hostedCapConfig(lg.settings);
  if (!capCfg) return { contracts, ledger };
  const season = Number(lg.seasonYear);
  for (const win of await pendingWinsOf(tx, lg.id, franchiseId, exceptId)) {
    if (win.dropPlayerId) {
      const [dropRow] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, lg.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, win.dropPlayerId)));
      if (dropRow) ({ contracts, ledger } = booksAfterRelease(franchiseId, contracts, ledger, { playerId: win.dropPlayerId, deadMoney: (await releaseCapEffect(tx, lg, dropRow, season)).schedule }));
    }
    const cost = await pickupCost(tx, lg, capCfg, win.playerId, await settledPrice(tx, win));
    contracts = [...contracts, { playerId: win.playerId, franchiseId, salary: cost.salary, years: cost.years, startSeason: season, escalatorPct: 0, slot: "bench" }];
  }
  return { contracts, ledger };
}
