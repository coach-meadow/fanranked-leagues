/**
 * Guillotine leagues, the I/O side. Scores a period for the
 * teams still alive, cuts the lowest once the period's games are final, releases that team's roster to waivers
 * and records the cut, and builds the Chopping Block board. The nightly week finalization calls runGuillotine for
 * every in-season guillotine league; a re-run never cuts twice, because the cut is written under the league row
 * lock and checked again there.
 */
import { eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";
import { windowTotals } from "./seasonEngine";
import { bumpLeague, cachedLeagueRead } from "./leagueReadCache";
import { isSample } from "./leagueViewer";
import { releasePlayer } from "./rosterEngine";
import { recordTransaction, playerNamesFor } from "./transactions";
import { postSystemMessage } from "./fun/onboarding";
import { notifyGuillotineCutTx } from "./notifyEvents";
import { etDate } from "./scoring/statSync";
import { resolveRules, minimumVoids } from "../../shared/hosted/rules";
import { pointsScore, rotoStandings, scoringContext, DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, type StatLine } from "../../shared/hosted/scoringFormats";
import { penaltyTotal } from "../../shared/hosted/legalityEnforcement";
import {
  guillotineOn, guillotineCuts, survivorsOf, periodIpMinimum, periodIndexOn, pickCut, historyPoints, championOf,
  guillotineRulesLines, leaguePeriods, TIE_BREAK_LABELS, GUILLOTINE_CHAMPION_TAIL, type GuillotineCut, type GuillotineScore,
} from "../../shared/hosted/guillotine";
import type { DateRange } from "@shared/hosted/scoringPeriods";
import { lockLeague, teamNamesOf, teamSlotsOf } from "./rows";

export interface PeriodScores {
  kind: "roto" | "points";
  /** Best first. */
  scores: GuillotineScore[];
  totals: Map<string, StatLine>;
  voids: Map<string, readonly string[] | undefined>;
  categories: string[];
  /** Roto leagues: each team's value and points in each category. */
  roto?: ReturnType<typeof rotoStandings>;
}

/** One period's scores for the given teams, through `throughDay` when the period is still being played. */
export async function periodScores(db: HostedDb, league: any, period: DateRange, periodNumber: number, fids: string[], throughDay?: string): Promise<PeriodScores> {
  const endsOn = throughDay && throughDay < period.endsOn ? throughDay : period.endsOn;
  const totals = endsOn < period.startsOn ? new Map<string, StatLine>() : await windowTotals(db, league, fids, period.startsOn, endsOn, periodNumber);
  const settings = league.settings as any;
  const sctx = scoringContext(settings);
  const voids = new Map<string, readonly string[] | undefined>();
  if (String(settings?.scoring?.format ?? "roto_5x5") === "points") {
    const weights = settings?.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
    const scores = fids.map((fid) => ({ franchiseId: fid, points: pointsScore(totals.get(fid) ?? {}, weights, sctx) - penaltyTotal(settings, fid, period.startsOn, endsOn).points }))
      .sort((a, b) => b.points - a.points);
    return { kind: "points", scores, totals, voids, categories: [] };
  }
  const categories: string[] = settings?.scoring?.categories ?? DEFAULT_ROTO_CATS;
  // The period's own innings minimum (the weekly figure times its weeks) replaces the league's season minimum.
  const rules = { ...resolveRules(settings?.rules), ipMinimum: periodIpMinimum(settings, period), gsMinimum: 0, gamesMinimum: 0 };
  // Every pitching rate the league scores, its own rate categories included (R6): head to head and roto void the same.
  for (const fid of fids) voids.set(fid, minimumVoids(totals.get(fid) ?? {}, rules, sctx));
  const roto = rotoStandings(fids.map((fid) => ({ franchiseId: fid, totals: totals.get(fid) ?? {}, void: voids.get(fid) })), categories, sctx);
  return { kind: "roto", scores: roto.totals.map((t) => ({ franchiseId: t.franchiseId, points: t.points })), totals, voids, categories, roto };
}

export interface GuillotineReport { cuts: { leagueId: string; period: number; franchiseId: string }[]; skipped: { leagueId: string; period: number; why: string }[] }

export interface RunOpts {
  nowMs?: number;
  /** True when every game in the window is final (weekFinalize's check). */
  ready: (startsOn: string, endsOn: string) => Promise<boolean>;
}

/** Make every cut that is due, oldest period first. */
export async function runGuillotine(db: HostedDb, league: any, opts: RunOpts): Promise<GuillotineReport> {
  const report: GuillotineReport = { cuts: [], skipped: [] };
  if (!guillotineOn(league.settings)) return report;
  const nowMs = opts.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const periods = leaguePeriods(league);
  const franchises: { id: string; name: string }[] = await teamNamesOf(db, league.id);
  const ids = franchises.map((f) => f.id);
  let settings = league.settings;
  for (const [i, period] of periods.entries()) {
    const n = i + 1;
    if (guillotineCuts(settings).some((c) => c.period === n)) continue;
    if (period.endsOn >= today) break;
    const alive = survivorsOf(settings, ids);
    if (alive.length <= 1) break;
    if (!(await opts.ready(period.startsOn, period.endsOn))) { report.skipped.push({ leagueId: league.id, period: n, why: "games not final" }); break; }
    const scored = await periodScores(db, { ...league, settings }, period, n, alive);
    const pick = pickCut({
      scores: scored.scores, totals: scored.kind === "roto" ? scored.totals : undefined, categories: scored.categories,
      voids: scored.voids, ctx: scoringContext(settings), history: historyPoints(guillotineCuts(settings)), seed: `${league.id}|${n}`,
    });
    if (!pick) break;
    const cut = await recordCut(db, league, n, period, pick.franchiseId, scored.scores, pick.tieBreak, nowMs);
    if (!cut) break;
    bumpLeague(league.id);
    settings = cut.settings;
    report.cuts.push({ leagueId: league.id, period: n, franchiseId: pick.franchiseId });
    const name = (id: string) => franchises.find((f) => f.id === id)?.name ?? "A team";
    const unit = scored.kind === "roto" ? "roto points" : "points";
    const tie = pick.tieBreak ? ` They tied for last; the ${TIE_BREAK_LABELS[pick.tieBreak]} decided it.` : "";
    const champ = championOf(settings, ids);
    const line = `Period ${n} is final. ${name(pick.franchiseId)} is cut with ${fmt(cut.record.points)} ${unit}.${tie} Its ${cut.record.released} players are on waivers now.`
      + (champ ? ` ${name(champ)}${GUILLOTINE_CHAMPION_TAIL}` : ` ${alive.length - 1} teams remain.`);
    await postSystemMessage(db, league.id, line).catch(() => {});
  }
  return report;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * Write one cut under the league row lock: Null when the period was cut
 * already (a second run raced this one).
 */
async function recordCut(db: HostedDb, league: any, period: number, window: DateRange, franchiseId: string, scores: GuillotineScore[], tieBreak: GuillotineCut["tieBreak"], nowMs: number): Promise<{ settings: any; record: GuillotineCut } | null> {
  return (db as any).transaction(async (tx: any) => {
    const row = await lockLeague(tx, league.id);
    if (!row) return null;
    const current = row.settings as any;
    if (guillotineCuts(current).some((c) => c.period === period || c.franchiseId === franchiseId)) return null;
    const roster: { playerId: string; slot: string | null }[] = await teamSlotsOf(tx, league.id, franchiseId);
    const names = await playerNamesFor(tx, roster.map((r) => r.playerId)).catch(() => ({}));
    let released = 0;
    const playerIds: string[] = [];
    for (const r of roster) {
      await releasePlayer(tx, row, franchiseId, r.playerId, Number(row.seasonYear), { nowMs });
      await recordTransaction(tx, { leagueId: league.id, kind: "drop", franchiseId, actorUserId: "system", nowMs, payload: {
        franchiseId, drop: r.playerId, slot: r.slot ?? "bench", names, season: Number(row.seasonYear), guillotine: { period },
      } });
      playerIds.push(r.playerId);
      released++;
    }
    const record: GuillotineCut = {
      franchiseId, period, startsOn: window.startsOn, endsOn: window.endsOn,
      points: scores.find((s) => s.franchiseId === franchiseId)?.points ?? 0,
      scores, tieBreak, cutAt: new Date(nowMs).toISOString(), released,
    };
    const next = { ...current, guillotineCuts: [...guillotineCuts(current), record] };
    await tx.update(hostedLeagues).set({ settings: next, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "guillotine_cut", payload: { period, franchiseId, points: record.points, tieBreak, released, playerIds }, createdAt: new Date(nowMs) });
    await notifyGuillotineCutTx(tx, { ...row, settings: next }, record, nowMs); // WAIV-1: every manager hears the cut; the cut team hears it is out
    return { settings: next, record };
  });
}

/**
 * The Chopping Block as every reader gets it: one read a minute per league (a sample league on its own day), shared by
 * the website's GET /api/hosted/leagues/:id/guillotine and the app's GET /api/app/v1/leagues/:id/guillotine.
 */
export function guillotineBoardRead(db: HostedDb, league: any): ReturnType<typeof guillotineBoard> {
  return cachedLeagueRead("guillotine", league.id, [], { ttlMs: 60_000, sample: isSample(league) }, () => guillotineBoard(db, league));
}

/** The Chopping Block: the periods, the live period's scores for the survivors, and every cut so far. */
export async function guillotineBoard(db: HostedDb, league: any, nowMs = clockNow()) {
  const settings = league.settings as any;
  if (!guillotineOn(settings)) return { enabled: false as const };
  const today = etDate(nowMs);
  const periods = leaguePeriods(league);
  const franchises: { id: string; name: string }[] = await teamNamesOf(db, league.id);
  const name = new Map(franchises.map((f) => [f.id, f.name]));
  const ids = franchises.map((f) => f.id);
  const cuts = guillotineCuts(settings);
  const alive = survivorsOf(settings, ids);
  const champion = championOf(settings, ids);
  // The period being played, or the first one not yet cut (between a period's end and its cut).
  const uncut = periods.findIndex((_, i) => !cuts.some((c) => c.period === i + 1));
  const onDay = periodIndexOn(periods, today);
  const liveIndex = champion ? null : uncut >= 0 ? Math.min(uncut, (onDay ?? periods.length) - 1) : null;
  let live: null | { period: number; startsOn: string; endsOn: string; final: boolean; kind: "roto" | "points"; rows: { franchiseId: string; name: string; points: number; categories?: Record<string, { value: number | null; points: number }>; underIp: boolean }[]; onTheBlock: string | null; ipMinimum: number } = null;
  if (liveIndex != null && liveIndex >= 0 && today >= periods[0].startsOn) {
    const p = periods[liveIndex];
    const s = await periodScores(db, league, p, liveIndex + 1, alive, today);
    live = {
      period: liveIndex + 1, startsOn: p.startsOn, endsOn: p.endsOn, final: p.endsOn < today, kind: s.kind, ipMinimum: s.kind === "roto" ? periodIpMinimum(settings, p) : 0,
      rows: s.scores.map((r) => ({
        franchiseId: r.franchiseId, name: name.get(r.franchiseId) ?? "Team", points: r.points, underIp: !!s.voids.get(r.franchiseId),
        ...(s.roto ? { categories: Object.fromEntries(s.categories.map((c) => { const l = s.roto!.categories[c]?.find((x) => x.franchiseId === r.franchiseId); return [c, { value: l?.value ?? null, points: l?.points ?? 0 }]; })) } : {}),
      })),
      onTheBlock: pickCut({ scores: s.scores, totals: s.kind === "roto" ? s.totals : undefined, categories: s.categories, voids: s.voids, ctx: scoringContext(settings), history: historyPoints(cuts), seed: `${league.id}|${liveIndex + 1}` })?.franchiseId ?? null,
    };
  }
  return {
    enabled: true as const,
    format: String(settings?.scoring?.format ?? "roto_5x5") === "points" ? "points" as const : "roto" as const,
    categories: settings?.scoring?.categories ?? DEFAULT_ROTO_CATS,
    teams: ids.length,
    alive: alive.map((id) => ({ franchiseId: id, name: name.get(id) ?? "Team" })),
    champion: champion ? { franchiseId: champion, name: name.get(champion) ?? "Team" } : null,
    periods: periods.map((p, i) => {
      const c = cuts.find((x) => x.period === i + 1);
      return { period: i + 1, startsOn: p.startsOn, endsOn: p.endsOn, teams: ids.length - i, cut: c ? { franchiseId: c.franchiseId, name: name.get(c.franchiseId) ?? "Team", points: c.points, tieBreak: c.tieBreak ? TIE_BREAK_LABELS[c.tieBreak] : null } : null };
    }),
    live,
    rules: guillotineRulesLines(settings, periods),
  };
}
