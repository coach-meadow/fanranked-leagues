/**
 * Prize pools beyond the standings split. Pure: the list
 * lives at settings.prizes.list; each prize is a fixed amount or a percent
 * of the collected pot, and names who wins it by kind:
 *   standings    the team that finishes at a place
 *   champion     the playoff champion (the top finisher without playoffs)
 *   weekly_high  the top score in one week, or the best single week all season
 *   season_stat  the category leader over the season (most HR, best ERA)
 *   side         anything else; the commissioner picks the winner
 * Paid marks live on the prize as { at, by } and never move money.
 */
import { isLowerBetter, statShort, type ScoringContext } from "./scoringFormats";
import { maxPayoutPlace } from "./payouts";
import { fmtMoney } from "./money";
import { fieldAt, spreadOf } from "./jsonRead";

export const PRIZE_KINDS = ["standings", "champion", "weekly_high", "season_stat", "side"] as const;
export type PrizeKind = typeof PRIZE_KINDS[number];
export const PRIZE_KIND_LABELS: Record<PrizeKind, string> = {
  standings: "Final Standings", champion: "Champion", weekly_high: "Weekly High Score", season_stat: "Season Category Leader", side: "Side Prize",
};

export interface Prize {
  id: string;
  name: string;
  kind: PrizeKind;
  /** Fixed dollars; used when set, else pct of the pot. */
  amount?: number | null;
  /** Percent of the collected pot. */
  pct?: number | null;
  /** standings: the place, 1 = first. */
  place?: number | null;
  /** weekly_high: one week; blank means the best single week of the season. */
  week?: number | null;
  /** season_stat: the category key (HR, ERA, PTS for points leagues). */
  stat?: string | null;
  /** side: the winner the commissioner picked. */
  winnerFranchiseId?: string | null;
  paid?: { at: string; by: string } | null;
}

export function resolvePrizes(settings: unknown): Prize[] {
  const raw: unknown = fieldAt(settings, "prizes", "list");
  if (!Array.isArray(raw)) return [];
  return raw.filter((p: unknown) => p && typeof fieldAt(p, "id") === "string" && typeof fieldAt(p, "name") === "string" && (PRIZE_KINDS as readonly unknown[]).includes(fieldAt(p, "kind"))) as Prize[];
}

/** The last standings place a prize can name: the league's team count, capped at the team cap (TEAM_COUNT_MAX). */
export const maxPrizePlace = (teamCount?: number | null): number => maxPayoutPlace(teamCount);

/**
 * Null when the list is valid; otherwise the first problem, in plain words.
 * Without a team count (settings validated before the league row is read) a standings place may reach the team cap.
 */
export function validatePrizes(v: unknown, teamCount?: number | null): string | null {
  if (v == null) return null;
  const maxPlace = maxPrizePlace(teamCount);
  if (!Array.isArray(v) || v.length > 30) return "prizes must be a list of up to 30 prizes";
  const ids = new Set<string>();
  let pct = 0;
  for (const given of v as unknown[]) {
    if (!given || typeof given !== "object") return "each prize must be an object";
    const p = given as Record<string, unknown>;
    if (typeof p.id !== "string" || !p.id || p.id.length > 40) return "each prize needs an id";
    if (ids.has(p.id)) return `prize ${p.id} is listed twice`;
    ids.add(p.id);
    if (typeof p.name !== "string" || !p.name.trim() || p.name.length > 60) return "each prize needs a name of up to 60 characters";
    if (!(PRIZE_KINDS as readonly unknown[]).includes(p.kind)) return `prize kind must be one of ${PRIZE_KINDS.join(", ")}`;
    const hasAmount = p.amount != null, hasPct = p.pct != null;
    if (hasAmount && !(typeof p.amount === "number" && p.amount >= 0 && p.amount <= 100_000)) return "a prize amount must be 0 to 100000";
    if (hasPct && !(typeof p.pct === "number" && p.pct >= 0 && p.pct <= 100)) return "a prize percent must be 0 to 100";
    if (!hasAmount && !hasPct) return `${p.name} needs an amount or a percent of the pot`;
    if (!hasAmount) pct += Number(p.pct);
    if (p.kind === "standings" && !(typeof p.place === "number" && Number.isInteger(p.place) && p.place >= 1 && p.place <= maxPlace)) return `${p.name} needs a place from 1 to ${maxPlace}`;
    if (p.kind === "weekly_high" && p.week != null && !(typeof p.week === "number" && Number.isInteger(p.week) && p.week >= 1 && p.week <= 30)) return `${p.name} needs a week from 1 to 30, or none for the best week`;
    if (p.kind === "season_stat" && (typeof p.stat !== "string" || !p.stat.trim() || p.stat.length > 12)) return `${p.name} needs a category`;
    if (p.winnerFranchiseId != null && typeof p.winnerFranchiseId !== "string") return "winnerFranchiseId must be a franchise id";
    if (p.paid != null && !(typeof p.paid === "object" && typeof fieldAt(p.paid, "at") === "string" && typeof fieldAt(p.paid, "by") === "string")) return "paid must be { at, by }";
  }
  if (pct > 100.0001) return "prize percents add up to more than 100 percent of the pot";
  return null;
}

/** Dollars for one prize from the pot. */
export function prizeAmount(p: Pick<Prize, "amount" | "pct">, pot: number): number {
  if (p.amount != null) return Math.round(Number(p.amount) * 100) / 100;
  return Math.round(pot * Number(p.pct ?? 0)) / 100;
}

export interface WeekTop { week: number; franchiseId: string; score: number }
export interface StatLine { franchiseId: string; value: number | null }

export interface PrizeContext {
  /** Collected pot in dollars. */
  pot: number;
  /** Final order, best first. */
  ranked: string[];
  /** The playoff champion when the bracket is done. */
  champion: string | null;
  /** True once the season is decided (playoffs done or the league rolled). */
  final: boolean;
  /** Top scorer of every scored week. */
  weeks: WeekTop[];
  /** Season totals per category; the leader is picked by direction. */
  stats: Record<string, StatLine[]>;
  /** The league's scoring (scoringContext(settings)): settings.scoring.lowerIsBetter and custom categories set each direction. */
  scoring?: ScoringContext | null;
}

export interface PrizeLine extends Prize {
  amountDue: number;
  winnerFranchiseId: string | null;
  /** won: decided; leads: the current leader; open: nobody yet. */
  status: "won" | "leads" | "open";
  detail: string;
}

/** The category leader by direction (the league's lowerIsBetter when given); ties go to the first listed. Null when nobody has a value. */
export function statLeader(cat: string, lines: StatLine[] | undefined, scoring?: ScoringContext | null): StatLine | null {
  if (!lines || lines.length === 0) return null;
  const key = String(cat);
  const lower = scoring?.custom.has(key) ? isLowerBetter(key, scoring) : isLowerBetter(key.toUpperCase(), scoring);
  let best: StatLine | null = null;
  for (const l of lines) {
    if (l.value == null || !Number.isFinite(Number(l.value))) continue;
    if (!best || (lower ? Number(l.value) < Number(best.value) : Number(l.value) > Number(best.value))) best = l;
  }
  return best;
}

const fmtStat = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));

/** Who wins or leads every prize, from what the season has decided so far. */
export function resolvePrizeWinners(prizes: Prize[], ctx: PrizeContext): PrizeLine[] {
  return prizes.map((p) => {
    const amountDue = prizeAmount(p, ctx.pot);
    let winner: string | null = null;
    let status: PrizeLine["status"] = "open";
    let detail = "";
    switch (p.kind) {
      case "standings": {
        winner = ctx.ranked[(p.place ?? 1) - 1] ?? null;
        status = winner ? (ctx.final ? "won" : "leads") : "open";
        detail = `Place ${p.place ?? 1}`;
        break;
      }
      case "champion": {
        winner = ctx.champion ?? (ctx.final ? ctx.ranked[0] ?? null : null);
        status = winner ? "won" : ctx.ranked[0] ? "leads" : "open";
        if (!winner && ctx.ranked[0]) winner = ctx.ranked[0];
        detail = ctx.champion ? "Playoff champion" : "Top of the standings";
        break;
      }
      case "weekly_high": {
        if (p.week != null) {
          const w = ctx.weeks.find((x) => x.week === p.week);
          winner = w?.franchiseId ?? null;
          status = w ? "won" : "open";
          detail = w ? `Week ${p.week}, ${fmtStat(w.score)}` : `Week ${p.week} not scored yet`;
        } else {
          const best = [...ctx.weeks].sort((a, b) => b.score - a.score || a.week - b.week)[0];
          winner = best?.franchiseId ?? null;
          status = best ? (ctx.final ? "won" : "leads") : "open";
          detail = best ? `Week ${best.week}, ${fmtStat(best.score)}` : "No week scored yet";
        }
        break;
      }
      case "season_stat": {
        const cat = String(p.stat ?? "");
        const lead = statLeader(cat, ctx.stats[cat] ?? ctx.stats[cat.toUpperCase()], ctx.scoring);
        winner = lead?.franchiseId ?? null;
        status = lead ? (ctx.final ? "won" : "leads") : "open";
        // The league's name for the category (K% for KPCT, a custom category's own label), never the key.
        const name = statShort(cat, ctx.scoring);
        detail = lead ? `${name} ${fmtStat(Number(lead.value))}` : `${name} not tracked yet`;
        break;
      }
      case "side": {
        winner = p.winnerFranchiseId ?? null;
        status = winner ? "won" : "open";
        detail = winner ? "Picked by the commissioner" : "The commissioner picks the winner";
        break;
      }
    }
    return { ...p, amountDue, winnerFranchiseId: winner, status, detail };
  });
}

/** Dollars promised across every prize against the pot; over 100 percent of a fixed pot cannot be paid. */
export function prizeTotals(prizes: Prize[], pot: number): { promised: number; pot: number; over: boolean } {
  const promised = Math.round(prizes.reduce((n, p) => n + prizeAmount(p, pot), 0) * 100) / 100;
  return { promised, pot, over: pot > 0 && promised > pot + 0.001 };
}

/** Next season starts clean: paid marks and picked side winners clear; the prize list carries over. */
export function resetPrizesForNextSeason(settings: unknown): unknown {
  const list = resolvePrizes(settings);
  if (list.length === 0) return fieldAt(settings, "prizes");
  return { ...spreadOf(fieldAt(settings, "prizes")), list: list.map((p) => { const { paid: _p, ...rest } = p; return p.kind === "side" ? { ...rest, winnerFranchiseId: null } : rest; }) };
}

/** Who a prize goes to, as the prize board prints it: "Rally Boys wins", "Rally Boys leads", or "Open". */
export function prizeWinnerLine(p: { status: PrizeLine["status"]; winnerName: string | null | undefined }): string {
  return p.winnerName ? `${p.winnerName} ${p.status === "won" ? "wins" : "leads"}` : "Open";
}

/** The line over the prize board: the prizes against the pot, and a warning when the payouts and prizes promise more than it holds. */
export function prizesPotLine(b: { promised: number; pot: number; over: boolean; standingsAmount: number }): string {
  return `${fmtMoney(b.promised)} in prizes from a ${fmtMoney(b.pot)} pot${b.over ? `. Prizes and the payouts (${fmtMoney(b.standingsAmount)}) promise more than the pot holds.` : "."}`;
}
