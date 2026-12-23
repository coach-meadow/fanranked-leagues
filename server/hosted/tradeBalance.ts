/**
 * Balance a deal (trade engine plan 4.2): price the assets, then offer the
 * sweeteners the team ahead could add (its unused picks at projected value,
 * bench players by FRV, FAAB in five-dollar steps where the league trades FAAB) that bring the deal inside
 * the even band. Read-only; the table adds the one the manager picks.
 */
import { eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedRosters } from "../../shared/models/hostedRosters";
import type { TradeAsset } from "../../shared/models/hostedTransactions";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { valueTrade, leaguePickValues, defaultRanks, type RankLookup } from "./tradeValues";
import { faabRemaining } from "./transactionEngine";
import { frvOf, dollarsValue } from "@shared/hosted/tradeValue";
import { suggestBalance, type Sweetener } from "@shared/hosted/tradeBalance";
import { isReserveSlot } from "@shared/hosted/rosterSlots";
import { tradeOfferOf } from "@shared/hosted/tradeOffer";
import { dealSizeProblem } from "@shared/hosted/trades";
import { playerNameRows } from "./rows";

export async function balanceTrade(db: HostedDb, league: any, assets: TradeAsset[], opts: { ranks?: RankLookup; now?: Date } = {}) {
  const size = dealSizeProblem(assets);
  if (size) throw new DraftEngineError("bad_request", size);
  const ranks = opts.ranks ?? (await defaultRanks());
  const value = await valueTrade(db, league, assets, { ranks, now: opts.now });
  const names = (id: string) => value.sides.find((s) => s.franchiseId === id)?.name ?? "A team";
  const ranked = [...value.sides].sort((a, b) => b.net - a.net);
  const top = ranked[0];
  if (!top) return { ...suggestBalance([], [], names), assets: [] };
  const inDeal = new Set(assets.filter((a) => a.playerId).map((a) => a.playerId));
  const inDealPicks = new Set(assets.filter((a) => a.pickId).map((a) => a.pickId));
  const sweeteners: Sweetener[] = [];
  // Unused picks of the team ahead, at projected value.
  try {
    const pv = await leaguePickValues(db, league, opts.now ?? new Date(clockNow()));
    for (const p of pv.picks) if (p.currentFranchiseId === top.franchiseId && !p.used && !inDealPicks.has(p.id)) sweeteners.push({ kind: "pick", id: p.id, label: `${p.label} pick`, value: Number((p as any).value ?? 0) });
  } catch { /* no picks */ }
  // Bench players of the team ahead who are not in the deal.
  const rows = await (db as any).select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).then((r: any[]) => r);
  const mineRows = await (db as any).select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const theirs = mineRows.filter((r: any) => r.franchiseId === top.franchiseId && !inDeal.has(r.playerId) && !isReserveSlot(r.slot));
  const nameOf = new Map<string, string>();
  if (theirs.length && (await tableExists(db, "players"))) {
    try { for (const p of await playerNameRows(db, theirs.map((r: any) => r.playerId))) nameOf.set(p.id, p.name); } catch { /* slim table */ }
  }
  for (const r of theirs) sweeteners.push({ kind: "player", id: r.playerId, label: nameOf.get(r.playerId) ?? r.playerId, value: frvOf(ranks.staff.get(r.playerId) ?? null, ranks.dynasty.get(r.playerId) ?? null) });
  void rows;
  // FAAB in five-dollar steps up to what the team has, only where the trade table offers FAAB (tradeOffer.ts).
  if (tradeOfferOf(league, Number(league.seasonYear)).faab) try {
    const faab = Math.min(200, await faabRemaining(db, league.id, top.franchiseId));
    for (let d = 5; d <= faab; d += 5) sweeteners.push({ kind: "faab", id: `faab:${d}`, label: `$${d} FAAB`, value: dollarsValue(d), amount: d });
  } catch { /* no faab */ }
  const s = suggestBalance(value.sides, sweeteners, names);
  const from = s.from, to = s.to;
  return { ...s, assets: s.candidates.map((c) => (c.kind === "player" ? { kind: "player", from, to, playerId: c.id } : c.kind === "pick" ? { kind: "pick", from, to, pickId: c.id } : { kind: "faab", from, to, amount: c.amount })) };
}
