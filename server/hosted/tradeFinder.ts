/**
 * Trade finder (dynasty build plan 6.3): every roster priced with the FRV
 * curve, positions from the player table, salaries and cap room from the
 * cap sheets, the trade block, then the pure matcher. Read-only. The FRV
 * pricing only finds the deals; finderForViewer is what the screen gets:
 * each player in this league's dollars, no rank-based value.
 */
import { inArray } from "drizzle-orm";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { defaultRanks, leaguePickValues, type RankLookup } from "./tradeValues";
import { faabByTeam } from "./transactionEngine";
import { capSheets, loadContracts } from "./contracts";
import { frvOf } from "@shared/hosted/tradeValue";
import { findTrades, teamNeeds, type FinderTeam, type FinderDeal, type FinderOptions } from "@shared/hosted/tradeFinder";
import { hostedCapConfig, capHitFor } from "@shared/hosted/contracts";
import { STANDARD_SLOTS, isIlSlot } from "@shared/hosted/rosterSlots";
import { tradePickTitle } from "@shared/hosted/pickLabel";
import { tradeablePicks } from "@shared/hosted/trades";
import { tradeOfferOf } from "@shared/hosted/tradeOffer";
import { valuesFor } from "./playerValues";
import { rosteredSlotsOf, teamNamesOf } from "./rows";

export interface FinderResult { deals: FinderDeal[]; needs: string[]; extras: string[]; partners: { franchiseId: string; name: string; needs: string[] }[]; basis: string }

export async function tradeFinder(db: HostedDb, league: any, myFranchiseId: string, opts: FinderOptions & { partner?: string | null; ranks?: RankLookup; facts?: Map<string, { name: string; positions: string[]; team?: string | null }> } = {}): Promise<FinderResult> {
  const ranks = opts.ranks ?? (await defaultRanks());
  const franchises = await teamNamesOf(db, league.id);
  const rosters = await rosteredSlotsOf(db, league.id);
  const ids: string[] = Array.from(new Set<string>(rosters.map((r: any) => String(r.playerId))));
  const facts = opts.facts ?? new Map<string, { name: string; positions: string[]; team?: string | null }>();
  if (!opts.facts && ids.length && (await tableExists(db, "players"))) {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = await (db as any).select({ id: players.id, name: players.name, positions: players.positions, team: players.team }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
      for (const p of chunk) facts.set(p.id, { name: p.name, positions: (p.positions ?? []) as string[], team: p.team ?? null });
    }
  }
  const cap = hostedCapConfig(league.settings);
  const salary = new Map<string, number>();
  const room = new Map<string, number>();
  if (cap) {
    try {
      const contracts = await loadContracts(db as any, league.id);
      for (const c of contracts) salary.set(c.playerId, capHitFor(c, Number(league.seasonYear), cap.config));
      const sheets = await capSheets(db as any, league.id, Number(league.seasonYear));
      for (const s of sheets.sheets) room.set(s.franchiseId, s.room);
    } catch { /* cap sheets unavailable: no salary gate */ }
  }
  const blocks: Record<string, any> = league.settings?.tradeBlock ?? {};
  // Trade engine plan 4.3: picks at projected value and FAAB per team, so the finder can sweeten.
  const picksByTeam = new Map<string, { pickId: string; label: string; value: number }[]>();
  const faabLeft = new Map<string, number>();
  if (opts.withPicks !== false) {
    // X08: only the picks the league can trade (the engine's horizon), so a later season's pick is never suggested.
    try { for (const p of tradeablePicks(league, Number(league.seasonYear), (await leaguePickValues(db, league)).picks)) if (!p.used) (picksByTeam.get(p.currentFranchiseId) ?? picksByTeam.set(p.currentFranchiseId, []).get(p.currentFranchiseId)!).push({ pickId: p.id, label: tradePickTitle({ season: p.season, round: p.round, slotNo: p.slotNo ?? null }), value: Number((p as any).value ?? 0) }); } catch { /* no picks */ }
    // FAAB only where the trade table offers it (tradeOffer.ts: waivers run on FAAB bids); elsewhere every team has none to sweeten with.
    if (tradeOfferOf(league, Number(league.seasonYear)).faab) { try { for (const t of (await faabByTeam(db, league.id)).teams) faabLeft.set(t.franchiseId, t.thisSeason); } catch { /* no faab */ } }
  }
  const teams: FinderTeam[] = franchises.map((f: any) => ({
    franchiseId: f.id, name: f.name, room: cap ? room.get(f.id) ?? null : null, wants: blocks[f.id]?.wants ?? "", picks: picksByTeam.get(f.id) ?? [], faab: faabLeft.get(f.id) ?? 0,
    players: rosters.filter((r: any) => r.franchiseId === f.id && !isIlSlot(r.slot)).map((r: any) => {
      const staff = ranks.staff.get(r.playerId) ?? null, dyn = ranks.dynasty.get(r.playerId) ?? null;
      return { playerId: r.playerId, name: facts.get(r.playerId)?.name ?? r.playerId, positions: facts.get(r.playerId)?.positions ?? [], team: facts.get(r.playerId)?.team ?? null, value: frvOf(staff, dyn), rank: staff ?? dyn ?? null, salary: salary.get(r.playerId) ?? 0, onBlock: (blocks[f.id]?.players ?? []).includes(r.playerId) };
    }),
  }));
  const me = teams.find((t) => t.franchiseId === myFranchiseId);
  if (!me) return { deals: [], needs: [], extras: [], partners: [], basis: "" };
  const slots = league.settings?.roster?.slots && Object.keys(league.settings.roster.slots).length ? league.settings.roster.slots : STANDARD_SLOTS;
  const others = teams.filter((t) => t.franchiseId !== myFranchiseId && (!opts.partner || t.franchiseId === opts.partner));
  const mine = teamNeeds(me.players, slots);
  const deals = findTrades(me, others, slots, { band: opts.band, maxDeals: opts.maxDeals, minValue: opts.minValue, twoForOne: opts.twoForOne, twoForTwo: opts.twoForTwo, withPicks: opts.withPicks, threeWay: opts.threeWay, target: opts.target ?? null });
  return { deals, needs: mine.needs, extras: mine.extras, partners: others.map((t) => ({ franchiseId: t.franchiseId, name: t.name, needs: teamNeeds(t.players, slots).needs })), basis: `Values from the staff dynasty board with consensus as the fallback${cap ? "; salaries and cap room from this season's sheet" : ""}; needs from the league's slot shape.` };
}

/** A finder player as the screen shows him: this league's dollars earned, no rank-based value. */
export interface ViewerFinderPlayer { playerId: string; name: string; positions: string[]; team?: string | null; onBlock?: boolean; dollars: number | null }
export interface ViewerFinderDeal { partner: string; partnerName: string; give: ViewerFinderPlayer[]; get: ViewerFinderPlayer[]; givePicks: { pickId: string; label: string }[]; getPicks: { pickId: string; label: string }[]; giveFaab: number; getFaab: number; why: string; third?: { partner: string; partnerName: string; fromPartner: ViewerFinderPlayer[] } }

/** The finder's deals for the screen: players in this league's dollars, picks unpriced, no edge. */
export async function finderForViewer(league: any, result: FinderResult): Promise<{ deals: ViewerFinderDeal[]; needs: string[]; extras: string[] }> {
  const ids = new Set<string>();
  for (const d of result.deals) for (const p of [...d.give, ...d.get, ...(d.third?.fromPartner ?? [])]) ids.add(p.playerId);
  const values: Record<string, { dollars: number }> = ids.size ? await valuesFor(league, Array.from(ids)).catch(() => ({})) : {};
  const player = (p: { playerId: string; name: string; positions: string[]; team?: string | null; onBlock?: boolean }): ViewerFinderPlayer => ({ playerId: p.playerId, name: p.name, positions: p.positions, ...(p.team ? { team: p.team } : {}), onBlock: p.onBlock, dollars: values[p.playerId]?.dollars ?? null });
  const pick = (p: { pickId: string; label: string }) => ({ pickId: p.pickId, label: p.label });
  return {
    needs: result.needs, extras: result.extras,
    deals: result.deals.map((d) => ({
      partner: d.partner, partnerName: d.partnerName, give: d.give.map(player), get: d.get.map(player),
      givePicks: (d.givePicks ?? []).map(pick), getPicks: (d.getPicks ?? []).map(pick), giveFaab: d.giveFaab ?? 0, getFaab: d.getFaab ?? 0, why: d.why,
      ...(d.third ? { third: { partner: d.third.partner, partnerName: d.third.partnerName, fromPartner: d.third.fromPartner.map(player) } } : {}),
    })),
  };
}
