/**
 * The Front Office's Draft Picks view, read: the league's picks with the site's value on each and the
 * season boards (tradeValues.leaguePickValues), every open condition and swap right (pickConditions.pendingConditions),
 * laid out by shared/hosted/foPicks.ts. The keeper and the dynasty Front Office both call it. Nothing is written.
 */
import { foPicks, type FoPicks, type FoPicksInput } from "@shared/hosted/foPicks";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { futurePickSeasons } from "@shared/hosted/trades";
import type { HostedDb } from "./core/db";
import { leaguePickValues } from "./tradeValues";
import { pendingConditions } from "./pickConditions";
import { clockNow } from "../lib/clock";
import type { RankSource } from "@shared/hosted/pickBoard";

export interface FoPicksAsk {
  franchiseId: string | null;
  commissioner: boolean;
  draftWord: string;
  keeperMarks?: FoPicksInput["keeperMarks"];
  noBoard?: boolean;
  nowMs?: number;
  /** The teams' order, when the page already read it (draftOrder.rankedFranchiseIds): the picks are priced from it without reading the standings again. */
  ranked?: { ranked: string[]; source: RankSource };
}

export async function foPicksFor(db: HostedDb, league: any, ask: FoPicksAsk): Promise<FoPicks> {
  const [values, conditions] = await Promise.all([
    leaguePickValues(db, league, new Date(ask.nowMs ?? clockNow()), ask.ranked ? { ranked: ask.ranked } : {}),
    pendingConditions(db, league).catch((e: any) => { console.warn("[front-office] pick conditions:", e?.message ?? e); return { on: false, items: [] as any[] }; }),
  ]);
  return foPicks({
    picks: values.picks.map((p: any) => ({ id: String(p.id), season: Number(p.season), round: Number(p.round), originalFranchiseId: String(p.originalFranchiseId), currentFranchiseId: String(p.currentFranchiseId), used: !!p.used, value: p.value ?? null })),
    boards: values.boards,
    teams: values.franchises.map((f: any) => ({ franchiseId: String(f.id), name: String(f.name), abbr: franchiseAbbr(String(f.name), f.abbrev), manager: f.manager ?? null })),
    viewerFranchiseId: ask.franchiseId,
    basis: values.basis,
    conditions: conditions.items,
    draftWord: ask.draftWord,
    futurePicks: futurePickSeasons(league) > 0,
    commissioner: ask.commissioner,
    keeperMarks: ask.keeperMarks,
    noBoard: ask.noBoard,
  });
}
