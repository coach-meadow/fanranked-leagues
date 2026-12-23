/**
 * The best ball lineup a team counted: for one period (the day, or a weekly best ball league's
 * Monday-to-Sunday week) the lineup best ball picked, slot by slot, with what each player was worth, and the players it
 * left on the bench. Read only: the pick is the scoring engine's own (dayLineups.ts bestBallStartersByDay, which week
 * scoring, the standings and the matchup day view read), so this view never disagrees with a score. The website's team
 * page (GET /api/hosted/leagues/:id/best-ball-lineup) and the app (GET /api/app/v1/leagues/:id/best-ball/lineup) both
 * read it.
 */
import { inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { bestBallOn, bestBallStartersByDay, bestBallWeekFinder, daysBetween } from "./dayLineups";
import { customSlotsFor } from "./fun/dynastyShell";
import { etDate } from "./scoring/statSync";
import { bestBallLineupLine, bestBallPeriodLabel, bestBallPeriodOf, bestBallPeriods, type BestBallPeriod } from "../../shared/hosted/bestBallLeague";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { shiftIsoDay } from "../../shared/hosted/etTime";
import { slotLabel, slotRank } from "../../shared/hosted/rosterSlots";

export interface BestBallLineupPlayer {
  playerId: string;
  name: string;
  team: string | null;
  positions: string[];
  /** What he was worth over the period: the value best ball ranked him by (a pitcher seat counts only pitching). */
  points: number;
}
export interface BestBallLineupStarter extends BestBallLineupPlayer { slot: string; slotLabel: string }

export interface BestBallLineupView {
  /** Best ball sets this league's lineups. False everywhere else, with nothing else filled. */
  applies: boolean;
  franchiseId: string;
  /** How often the lineup is picked, and the line that says so, ready to print. */
  every: BestBallPeriod;
  note: string | null;
  /** The period shown; null outside the season's periods. `final` once its last day is over. */
  period: { kind: BestBallPeriod; number: number | null; startsOn: string; endsOn: string; final: boolean; label: string } | null;
  /** A day in the period before and after, for the arrows; null where there is none to show (nothing after today). */
  prev: string | null;
  next: string | null;
  /** The counted lineup in slot order, best first within a slot. */
  starters: BestBallLineupStarter[];
  /** Everyone else the pick chose from (not on the IL or in the minors), best first. */
  bench: BestBallLineupPlayer[];
  /** The starters' points added up. */
  total: number;
}

const NOT_BEST_BALL = (franchiseId: string): BestBallLineupView => ({ applies: false, franchiseId, every: "day", note: null, period: null, prev: null, next: null, starters: [], bench: [], total: 0 });

/** The counted lineup for `franchiseId` over the period holding `date` (today when null; clamped to the season and to today). */
export async function bestBallLineupView(db: HostedDb, league: any, franchiseId: string, date: string | null, nowMs = clockNow()): Promise<BestBallLineupView> {
  if (!bestBallOn(league)) return NOT_BEST_BALL(franchiseId);
  const today = etDate(nowMs);
  const cal = resolveCalendar(league.settings?.calendar, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season");
  const last = cal.seasonEnd < today ? cal.seasonEnd : today;
  let on = date && date < today ? date : today;
  if (on > cal.seasonEnd) on = cal.seasonEnd;
  if (on < cal.openingDay) on = cal.openingDay;
  const every = bestBallPeriodOf(league.settings);
  const base = { applies: true as const, franchiseId, every, note: bestBallLineupLine(league.settings) };

  let period: NonNullable<BestBallLineupView["period"]>;
  let prev: string | null, next: string | null;
  if (every === "week") {
    const weeks = bestBallPeriods(cal);
    const week = bestBallWeekFinder(league, "week")(on);
    if (!week) return { ...base, period: null, prev: null, next: null, starters: [], bench: [], total: 0 };
    const i = weeks.findIndex((w) => w.startsOn === week.startsOn);
    period = { kind: "week", number: week.week, startsOn: week.startsOn, endsOn: week.endsOn, final: week.endsOn < today, label: "" };
    prev = i > 0 ? weeks[i - 1].startsOn : null;
    next = i >= 0 && i + 1 < weeks.length && weeks[i + 1].startsOn <= last ? weeks[i + 1].startsOn : null;
  } else {
    period = { kind: "day", number: null, startsOn: on, endsOn: on, final: on < today, label: "" };
    prev = on > cal.openingDay ? shiftIsoDay(on, -1) : null;
    next = on < last ? shiftIsoDay(on, 1) : null;
  }

  period.label = bestBallPeriodLabel(period);
  const days = daysBetween(period.startsOn, period.endsOn);
  const picks = await bestBallStartersByDay(db, league, franchiseId, days, today);
  // A weekly pick is held all week; a held starter out of one day's pool drops from that day only, so the week's
  // lineup is every day's seats together.
  const bySlot = new Map<string, Set<string>>();
  const points: Record<string, number> = {};
  for (const d of days) {
    const p = picks.get(d);
    if (!p) continue;
    for (const [slot, ids] of Object.entries(p.bySlot)) for (const id of ids) { if (!bySlot.has(slot)) bySlot.set(slot, new Set()); bySlot.get(slot)!.add(id); }
    Object.assign(points, p.points ?? {});
  }
  const ids = Object.keys(points);
  const facts = ids.length
    ? await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids))
    : [];
  const factOf = new Map<string, { name: string; team: string | null; positions: string[] }>(facts.map((f: any) => [f.id, { name: f.name, team: f.team ?? null, positions: f.positions ?? [] }]));
  const player = (id: string): BestBallLineupPlayer => ({ playerId: id, name: factOf.get(id)?.name ?? id, team: factOf.get(id)?.team ?? null, positions: factOf.get(id)?.positions ?? [], points: points[id] ?? 0 });
  const custom = customSlotsFor(league);
  const byPoints = (a: BestBallLineupPlayer, b: BestBallLineupPlayer) => b.points - a.points || a.name.localeCompare(b.name);
  const starters: BestBallLineupStarter[] = Array.from(bySlot.entries())
    .sort(([a], [b]) => slotRank(a) - slotRank(b))
    .flatMap(([slot, set]) => Array.from(set).map(player).sort(byPoints).map((p) => ({ ...p, slot, slotLabel: slotLabel(slot, custom) })));
  const counted = new Set(starters.map((s) => s.playerId));
  const bench = ids.filter((id) => !counted.has(id)).map(player).sort(byPoints);
  const total = starters.reduce((n, s) => n + s.points, 0);
  return { ...base, period, prev, next, starters, bench, total };
}
