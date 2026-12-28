/**
 * Retro grades and lineage (trade engine plan 4.4). A retro grade reads an
 * executed trade by this league's Player Values (the daily snapshots in
 * hosted_player_values): each side's dollars on the day of the deal against
 * today. Lineage is the chain that brought a player or a pick to its team:
 * roster history stints and the trades that named it, or a pick's provenance.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedRosterHistory } from "../../shared/models/hostedRosters";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { snapshotsOn } from "./fun/valueSnapshots";
import { loadPicks } from "./picks";
import { etDate } from "./scoring/statSync";
import { teamNamesOf } from "./rows";

export interface RetroSide { franchiseId: string; then: number; now: number; change: number }
export interface RetroGrade { tradeId: string; asOfThen: string; asOfNow: string; sides: RetroSide[]; favorsThen: string | null; favorsNow: string | null; line: string }

const r0 = (n: number) => Math.round(n);

const wantKey = (playerId: string, day: string) => `${day}|${playerId}`;

/** Dollars per wantKey: each player's latest snapshot on or before the day asked. One query, one index probe per pair. */
async function valuesOn(db: HostedDb, leagueId: string, wants: { playerId: string; day: string }[]): Promise<Map<string, number>> {
  if (!wants.length) return new Map();
  const r: any = await (db as any).execute(sql`
    select w.player_id, w.day, v.dollars from jsonb_to_recordset(${JSON.stringify(wants.map((w) => ({ player_id: w.playerId, day: w.day })))}::jsonb) as w(player_id text, day text)
    cross join lateral (select dollars from hosted_player_values where league_id = ${leagueId}::uuid and player_id = w.player_id and as_of <= w.day::date order by as_of desc limit 1) v`);
  return new Map((r.rows as { player_id: string; day: string; dollars: string }[]).map((x) => [wantKey(x.player_id, x.day), Number(x.dollars)]));
}

/** Retro grades for executed trades, newest first, at most `limit`. Empty before the snapshots exist. */
export async function retroGrades(db: HostedDb, league: any, opts: { limit?: number; nowMs?: number; tradeIds?: string[] } = {}): Promise<Record<string, RetroGrade>> {
  const out: Record<string, RetroGrade> = {};
  if (!(await snapshotsOn(db))) return out;
  const nowMs = opts.nowMs ?? clockNow();
  let trades: any[] = await (db as any).select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), eq(hostedTrades.status, "executed"))).orderBy(desc(hostedTrades.executedAt));
  if (opts.tradeIds) trades = trades.filter((t) => opts.tradeIds!.includes(t.id));
  trades = trades.slice(0, opts.limit ?? 40);
  if (!trades.length) return out;
  const franchises = await teamNamesOf(db, league.id);
  const names = new Map<string, string>(franchises.map((f: any) => [f.id, f.name]));
  const today = etDate(nowMs);
  const deals = trades.map((t) => ({
    t, day: etDate(new Date(t.executedAt ?? t.updatedAt).getTime()),
    assets: (((t.payload as any)?.assets ?? []) as TradeAsset[]).filter((a) => a.kind === "player" && a.playerId),
  }));
  const wants = new Map(deals.flatMap(({ day, assets }) => assets.flatMap((a) => [day, today].map((d) => [wantKey(a.playerId!, d), { playerId: a.playerId!, day: d }] as const))));
  const values = await valuesOn(db, league.id, Array.from(wants.values()));
  for (const { t, day, assets } of deals) {
    const thenOf = (a: TradeAsset) => values.get(wantKey(a.playerId!, day));
    const nowOf = (a: TradeAsset) => values.get(wantKey(a.playerId!, today));
    if (!assets.some((a) => thenOf(a) != null)) continue;
    const teams = Array.from(new Set(assets.flatMap((a) => [a.from, a.to])));
    const sides: RetroSide[] = teams.map((fid) => {
      const got = assets.filter((a) => a.to === fid), gave = assets.filter((a) => a.from === fid);
      const then = r0(got.reduce((n, a) => n + (thenOf(a) ?? 0), 0) - gave.reduce((n, a) => n + (thenOf(a) ?? 0), 0));
      const now = r0(got.reduce((n, a) => n + (nowOf(a) ?? thenOf(a) ?? 0), 0) - gave.reduce((n, a) => n + (nowOf(a) ?? thenOf(a) ?? 0), 0));
      return { franchiseId: fid, then, now, change: now - then };
    });
    const favors = (key: "then" | "now") => { const best = [...sides].sort((a, b) => b[key] - a[key])[0]; return best && best[key] > 0 ? best.franchiseId : null; };
    const favorsThen = favors("then"), favorsNow = favors("now");
    const best = [...sides].sort((a, b) => b.now - a.now)[0];
    const line = !favorsNow ? "Even by this league's values today."
      : favorsThen === favorsNow ? `${names.get(favorsNow) ?? "A team"} was ahead on the day and still is, by $${best.now} today.`
      : favorsThen ? `${names.get(favorsThen) ?? "A team"} looked ahead on the day; ${names.get(favorsNow) ?? "A team"} is ahead now by $${best.now}.`
      : `${names.get(favorsNow) ?? "A team"} has pulled ahead by $${best.now} since the deal.`;
    out[t.id] = { tradeId: t.id, asOfThen: day, asOfNow: today, sides, favorsThen, favorsNow, line };
  }
  return out;
}

export interface LineageStep { at: string; text: string; tradeId?: string | null }

/** How a player or a pick got where it is. */
export async function lineage(db: HostedDb, league: any, kind: "player" | "pick", id: string): Promise<{ kind: string; id: string; steps: LineageStep[] }> {
  const franchises = await teamNamesOf(db, league.id);
  const names = new Map<string, string>(franchises.map((f: any) => [f.id, f.name]));
  const nm = (fid: string | null | undefined) => (fid ? names.get(fid) ?? "A team" : "the pool");
  const steps: LineageStep[] = [];
  if (kind === "pick") {
    const pick = (await loadPicks(db, league.id)).find((p: any) => p.id === id);
    if (pick) {
      steps.push({ at: new Date(pick.createdAt).toISOString(), text: `${pick.season} round ${pick.round} pick created for ${nm(pick.originalFranchiseId)}` });
      for (const p of (pick.provenance as any[]) ?? []) steps.push({ at: p.at, text: p.commissioner ? `The commissioner moved it from ${nm(p.fromFranchiseId)} to ${nm(p.toFranchiseId)}` : p.reversal ? `Returned to ${nm(p.toFranchiseId)} when a trade was reversed` : `Traded from ${nm(p.fromFranchiseId)} to ${nm(p.toFranchiseId)}`, tradeId: p.tradeId ?? null });
      if (pick.usedByDraftId) steps.push({ at: new Date(clockNow()).toISOString(), text: `Used by ${nm(pick.currentFranchiseId)} in the draft` });
    }
  } else {
    if (await tableExists(db, "hosted_roster_history")) {
      const stints = await (db as any).select().from(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, league.id), eq(hostedRosterHistory.playerId, id))).orderBy(asc(hostedRosterHistory.acquiredOn));
      for (const s of stints) {
        const via = String(s.via ?? "draft");
        const word = via === "trade" ? "arrived by trade" : via === "waiver" ? "claimed off waivers" : via === "free_agent" ? "signed as a free agent" : via === "draft" ? "drafted" : via === "reversal" ? "returned when a move was reversed" : via === "commissioner" ? "placed by the commissioner" : via === "import" ? "on the roster at import" : via;
        steps.push({ at: `${s.acquiredOn}T12:00:00Z`, text: `${nm(s.franchiseId)}: ${word}` });
        if (s.releasedOn) steps.push({ at: `${s.releasedOn}T12:00:00Z`, text: `Left ${nm(s.franchiseId)}` });
      }
    }
    const executed: any[] = await (db as any).select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), eq(hostedTrades.status, "executed")));
    const trades = executed.filter((t) => (((t.payload as any)?.assets ?? []) as TradeAsset[]).some((x) => x.kind === "player" && x.playerId === id));
    for (const t of trades) {
      const a = ((t.payload as any).assets as TradeAsset[]).find((x) => x.playerId === id);
      if (a) steps.push({ at: new Date(t.executedAt ?? t.updatedAt).toISOString(), text: `Traded from ${nm(a.from)} to ${nm(a.to)}`, tradeId: t.id });
    }
  }
  steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { kind, id, steps };
}
