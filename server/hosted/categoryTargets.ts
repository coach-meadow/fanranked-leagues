/**
 * Category targets and title odds for a team (dynasty build plan 6.5):
 * the roto lines from the season standings, how much of the season is
 * left from the league calendar, then the pure math.
 */
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { cachedSeasonStandings } from "./seasonReadCache";
import { etDate } from "./scoring/statSync";
import { categoryTargets, targetsLine, titleOdds, type CategoryTarget, type TitleOdds } from "@shared/hosted/categoryTargets";
import { resolveCalendar } from "@shared/hosted/calendar";
import { isLowerBetter, isPointsFormat, scoringContext, statShort } from "@shared/hosted/scoringFormats";
import { teamNamesOf } from "./rows";

export interface TargetsResult { kind: "roto" | "points" | "none"; remaining: number; targets: CategoryTarget[]; odds: (TitleOdds & { name: string })[]; mine: (TitleOdds & { name: string }) | null; line: string }

/** Share of the season still to play, from the calendar. */
export function seasonRemaining(league: any, today: string): number {
  const cal = resolveCalendar(league.settings?.calendar, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season");
  const start = Date.parse(cal.openingDay + "T12:00:00Z"), end = Date.parse(cal.seasonEnd + "T12:00:00Z"), now = Date.parse(today + "T12:00:00Z");
  if (!(end > start)) return 0.5;
  return Math.max(0, Math.min(1, (end - now) / (end - start)));
}

export async function teamTargets(db: HostedDb, league: any, franchiseId: string, opts: { today?: string } = {}): Promise<TargetsResult> {
  const today = opts.today ?? etDate(clockNow());
  const remaining = seasonRemaining(league, today);
  const franchises = await teamNamesOf(db, league.id);
  const names = new Map<string, string>(franchises.map((f: any) => [String(f.id), String(f.name)] as [string, string]));
  const nm = (id: string) => names.get(id) ?? "A team";
  const format = league.settings?.scoring?.format ?? "roto_5x5";
  if (isPointsFormat(format)) return { kind: "points", remaining, targets: [], odds: [], mine: null, line: "Category targets apply to roto and category leagues." };
  let s: any;
  try { s = await cachedSeasonStandings(db, league); } catch { return { kind: "none", remaining, targets: [], odds: [], mine: null, line: "Standings are not available yet." }; }
  const lines = s?.standings?.categories ?? {};
  const totals: { franchiseId: string; points: number }[] = s?.standings?.totals ?? [];
  const scored = Object.values(lines as Record<string, any[]>).flat().some((l: any) => l.value != null && Number(l.value) !== 0);
  if (!scored) return { kind: "roto", remaining, targets: [], odds: [], mine: null, line: "Targets fill in once the season has stats." };
  const sctx = scoringContext(league.settings);
  // Every line names a category as the league does (K% for KPCT, a custom category by its own label), never by its key.
  const catName = (c: string) => statShort(c, sctx);
  const targets = categoryTargets(lines, franchiseId, nm, remaining, (c) => isLowerBetter(c, sctx), catName);
  const odds = titleOdds(totals, remaining).map((o) => ({ ...o, name: nm(o.franchiseId) }));
  const mine = odds.find((o) => o.franchiseId === franchiseId) ?? null;
  const line = targetsLine(targets, mine, catName);
  return { kind: "roto", remaining, targets, odds, mine, line };
}

