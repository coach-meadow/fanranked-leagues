/** FAAB: what a team has left to bid, the ledger's rows, and the commissioner's changes to it. */
import { and, eq, sql, or, isNull } from "drizzle-orm";
import { hostedFaabLedger } from "../../shared/models/hostedTransactions";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagueAudit, hostedFranchises, type HostedLeague } from "../../shared/models/hostedLeagues";
import { faabBudgetOf } from "@shared/hosted/waivers";
import { waiverBidsFromCapRoom } from "@shared/hosted/keeperSalaryCap";
import { faabAdjustAmountOk, faabAdjustRefusal } from "@shared/hosted/commishTools";
import { hostedCapConfig, buildCapSheet } from "@shared/hosted/contracts";
import { resolveEnforcement, sheetAfterRelease, roomUnderCaps } from "@shared/hosted/capEnforcement";
import { hostedFaabLedgerV2 } from "../../shared/models/hostedFaabLedgerV2";
import { reserveRosterOf } from "@shared/hosted/rosterSlots";
import { requireLeague, teamIdsOf } from "./rows";
import { err } from "./core/errors";
import { capBooksWithWins } from "./wonClaims";
import type { HostedDb } from "./core/db";
import { assertChatClean } from "./chatSafetyError";
import { loadContracts, loadLedger } from "./contracts";
import { columnExists } from "./schemaProbe";
import { releaseCapEffect } from "./rosterEngine";
import { postSystemMessage } from "./fun/onboarding";
import { notifyFaabAdjusted } from "./notifyEvents";

/** Migration 0077 on: every FAAB row carries its season. */
export const faabBySeasonOn = (db: HostedDb) => columnExists(db, "hosted_faab_ledger", "season");

/** FAAB a team has for a season (trade engine plan 1.1). Rows without a season count as the current one; before 0077 there is one running balance and next season reads as the full budget. */
export async function faabRemaining(db: HostedDb, leagueId: string, franchiseId: string, season?: number): Promise<number> {
  return faabRemainingTx(db, leagueId, franchiseId, season);
}

/**
 * Every team's FAAB this season and next, for the propose sheet and the waivers screen. A contract league has no waiver
 * budget (rules v2, Nov 17 2026): each team reads its cap room there, this season's and next season's, which is what
 * limits its bids.
 */
export async function faabByTeam(db: HostedDb, leagueId: string): Promise<{ season: number; nextSeason: number; teams: { franchiseId: string; thisSeason: number; nextSeason: number }[] }> {
  const league = await requireLeague(db, leagueId);
  const season = Number(league.seasonYear);
  const franchises = await teamIdsOf(db, leagueId);
  const capCfg = waiverBidsFromCapRoom(league.settings) ? hostedCapConfig(league.settings, season) : null;
  if (capCfg) {
    const [contractsNow, ledgerNow] = await Promise.all([loadContracts(db, leagueId), loadLedger(db, leagueId)]);
    const e = resolveEnforcement(league.settings);
    const roomIn = (franchiseId: string, s: number) => Math.max(0, Math.floor(roomUnderCaps(e, buildCapSheet(franchiseId, contractsNow, ledgerNow, capCfg, s), reserveRosterOf(league.settings))));
    return { season, nextSeason: season + 1, teams: franchises.map((f: { id: string }) => ({ franchiseId: String(f.id), thisSeason: roomIn(String(f.id), season), nextSeason: roomIn(String(f.id), season + 1) })) };
  }
  const budget = faabBudgetOf(league.settings);
  const rows = await ledgerTotals(db, leagueId, season);
  const totals = new Map(rows.map((r) => [r.franchiseId, r]));
  return {
    season, nextSeason: season + 1,
    teams: franchises.map((f: { id: string }) => ({ franchiseId: f.id, thisSeason: budget + Number(totals.get(f.id)?.now ?? 0), nextSeason: budget + Number(totals.get(f.id)?.next ?? 0) })),
  };
}

/** faabRemainingTx's sums for every team with a ledger row, in one read: this season's rows (those without a season count here) and next season's. Before 0077 next season has none. */
async function ledgerTotals(db: HostedDb, leagueId: string, season: number): Promise<{ franchiseId: string; now: string | null; next: string | null }[]> {
  if (!(await faabBySeasonOn(db))) {
    return db.select({ franchiseId: hostedFaabLedger.franchiseId, now: sql<string>`sum(${hostedFaabLedger.amount})`, next: sql<string | null>`null` })
      .from(hostedFaabLedger).where(eq(hostedFaabLedger.leagueId, leagueId)).groupBy(hostedFaabLedger.franchiseId);
  }
  const t = hostedFaabLedgerV2;
  const isNow = or(eq(t.season, season), isNull(t.season)), isNext = eq(t.season, season + 1);
  return db.select({ franchiseId: t.franchiseId, now: sql<string | null>`sum(${t.amount}) filter (where ${isNow})`, next: sql<string | null>`sum(${t.amount}) filter (where ${isNext})` })
    .from(t).where(and(eq(t.leagueId, leagueId), or(isNow, isNext))).groupBy(t.franchiseId);
}

/**
 * A contract league team's cap room for a waiver bid: this season's room in whole dollars, never under 0, on the sheet as it would stand
 * once the claim's drop is released (his salary off, his dead money on), the sheet the award itself is checked on.
 */
export async function capRoomForBid(tx: HostedDb, lg: HostedLeague, franchiseId: string, dropPlayerId: string | null = null): Promise<number> {
  const capCfg = hostedCapConfig(lg?.settings);
  if (!capCfg) return 0;
  const { contracts: contractsNow, ledger: ledgerNow } = await capBooksWithWins(tx, lg, franchiseId);
  let release: { playerId: string; deadMoney: Record<string, number> } | null = null;
  if (dropPlayerId) {
    const [dropRow] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, lg.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, dropPlayerId)));
    if (dropRow) release = { playerId: String(dropPlayerId), deadMoney: (await releaseCapEffect(tx, lg, dropRow, Number(lg.seasonYear))).schedule };
  }
  // With an Active Roster Cap under a hard cap, the tighter room: the claimed player lands on the active roster.
  return Math.max(0, Math.floor(roomUnderCaps(resolveEnforcement(lg.settings), sheetAfterRelease(franchiseId, contractsNow, ledgerNow, capCfg, lg.seasonYear, release), reserveRosterOf(lg.settings))));
}

/**
 * What a team has left to bid on waivers this season, as its screens print it: FAAB left, or a contract league's cap room.
 * `dropPlayerId`: the claim's drop, whose release a cap room bid is checked with (the claim and the award do the same).
 */
export async function bidLeft(db: HostedDb, league: HostedLeague, franchiseId: string, dropPlayerId: string | null = null): Promise<number> {
  return bidLeftTx(db, league, league.id, franchiseId, dropPlayerId);
}

/** What a team has left to bid on waivers: its FAAB, or in a contract league its cap room (capRoomForBid). */
export async function bidLeftTx(tx: HostedDb, lg: HostedLeague, leagueId: string, franchiseId: string, dropPlayerId: string | null = null): Promise<number> {
  return lg && waiverBidsFromCapRoom(lg.settings) ? capRoomForBid(tx, lg, franchiseId, dropPlayerId) : faabRemainingTx(tx, leagueId, franchiseId);
}

/** Insert FAAB ledger rows with their season when the column exists, inside the caller's transaction (the rollover's Extra FAAB by Finish writes its rows here too). */
export async function faabInsert(tx: HostedDb, rows: { leagueId: string; franchiseId: string; amount: number; entryType: string; ref: Record<string, unknown>; season?: number | null }[]) {
  if (!rows.length) return;
  if (await faabBySeasonOn(tx)) await tx.insert(hostedFaabLedgerV2).values(rows.map((r) => ({ ...r, amount: String(r.amount), season: r.season ?? null })));
  else await tx.insert(hostedFaabLedger).values(rows.map(({ season: _s, ...r }) => ({ ...r, amount: String(r.amount) })));
}

/**
 * The commissioner adds to or takes from a team's FAAB: one ledger row of entryType "adjustment",
 * positive or negative, for this season or (with the 0077 column) the next. faabRemainingTx sums every row, so the
 * balance moves at once; a negative balance is allowed, the commissioner meant it.
 */
export async function adjustFaab(db: HostedDb, input: { leagueId: string; franchiseId: string; amount: number; season?: number | null; reason?: string | null; actorUserId: string }): Promise<{ franchiseId: string; season: number; amount: number; remaining: number }> {
  // The reason reaches league chat (the route's note) and the team's notice: the word filter refuses it first.
  assertChatClean(typeof input.reason === "string" ? input.reason.trim().slice(0, 200) : "");
  const out = await db.transaction(async (tx: HostedDb) => {
    const amount = Number(input.amount);
    if (!faabAdjustAmountOk(amount)) throw err("bad_request", "amount must be a number of dollars other than zero");
    const lg = await requireLeague(tx, input.leagueId);
    const noBudget = faabAdjustRefusal(lg.settings);
    if (noBudget) throw err("no_faab", noBudget);
    const [f] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(and(eq(hostedFranchises.id, input.franchiseId), eq(hostedFranchises.leagueId, input.leagueId)));
    if (!f) throw err("not_found", "team not found");
    const current = Number(lg.seasonYear);
    const season = input.season != null ? Number(input.season) : current;
    if (season !== current && !(await faabBySeasonOn(tx))) throw err("faab_season_unavailable", "Next season FAAB needs the ledger update (migration 0077)");
    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 200) : "";
    await faabInsert(tx, [{ leagueId: input.leagueId, franchiseId: f.id, amount: Math.round(amount * 100) / 100, entryType: "adjustment", ref: { reason: reason || null, by: input.actorUserId }, season }]);
    await tx.insert(hostedLeagueAudit).values({ leagueId: input.leagueId, actorUserId: input.actorUserId, action: "faab_adjusted", payload: { franchiseId: f.id, amount, season, reason: reason || null } });
    const remaining = await faabRemainingTx(tx, input.leagueId, f.id, season);
    return { franchiseId: f.id, season, amount, remaining, reason: reason || null };
  });
  await notifyFaabAdjusted(db, input.leagueId, out.franchiseId, out);
  return { franchiseId: out.franchiseId, season: out.season, amount: out.amount, remaining: out.remaining };
}

/**
 * The commissioner's FAAB adjustment as the website's POST .../faab/adjust and the app's commissioner tools make it:
 * the reason as the chat line prints it meets the word filter, adjustFaab writes the row, and league chat hears it.
 * `reason` is the raw input (a non-string is no reason).
 */
export async function commissionerAdjustFaab(
  db: HostedDb, league: { id: string; seasonYear: number | string | null }, franchises: { id: string; name: string }[], actorUserId: string,
  input: { franchiseId: string; amount: number; season: number | null; reason: unknown },
): Promise<{ franchiseId: string; season: number; amount: number; remaining: number }> {
  if (input.reason) assertChatClean(String(input.reason).trim().slice(0, 200));
  const r = await adjustFaab(db, { leagueId: league.id, franchiseId: input.franchiseId, amount: input.amount, season: input.season, reason: typeof input.reason === "string" ? input.reason : null, actorUserId });
  const f = franchises.find((x) => x.id === r.franchiseId);
  await postSystemMessage(db, league.id, `The commissioner ${r.amount > 0 ? "added" : "took"} $${Math.abs(r.amount)} ${r.amount > 0 ? "to" : "from"} ${f?.name ?? "a team"}'s FAAB${r.season !== Number(league.seasonYear) ? ` for ${r.season}` : ""}${input.reason ? ` (${String(input.reason).trim().slice(0, 200)})` : ""}.`).catch(() => undefined);
  return r;
}

export async function faabRemainingTx(tx: HostedDb, leagueId: string, franchiseId: string, season?: number): Promise<number> {
  const league = await requireLeague(tx, leagueId);
  const budget = faabBudgetOf(league.settings);
  const current = Number(league.seasonYear);
  const target = season ?? current;
  if (await faabBySeasonOn(tx)) {
    const inSeason = target === current ? or(eq(hostedFaabLedgerV2.season, target), isNull(hostedFaabLedgerV2.season)) : eq(hostedFaabLedgerV2.season, target);
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${hostedFaabLedgerV2.amount}), 0)` })
      .from(hostedFaabLedgerV2)
      .where(and(eq(hostedFaabLedgerV2.leagueId, leagueId), eq(hostedFaabLedgerV2.franchiseId, franchiseId), inSeason));
    return budget + Number(row?.total ?? 0);
  }
  if (target !== current) return budget;
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${hostedFaabLedger.amount}), 0)` })
    .from(hostedFaabLedger)
    .where(and(eq(hostedFaabLedger.leagueId, leagueId), eq(hostedFaabLedger.franchiseId, franchiseId)));
  return budget + Number(row?.total ?? 0);
}
