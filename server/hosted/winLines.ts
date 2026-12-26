import { siteName } from "../../league-site/identity";
/**
 * Win Lines: the category totals that win, from FanRanked leagues like this one, against the team's
 * week (head to head) or season (roto). The math is shared/hosted/winLines.ts; this reads the leagues.
 *
 * Head to head reads every finished regular-season week of seven days in every non-sample categories league once,
 * remembered for six hours; this week's totals come from the live scoreboard (previewWeek). Roto reads today's
 * standings in up to ROTO_PEERS leagues like this one, also remembered for six hours, since a roto line moves slowly.
 */
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { clockNow, onRequestClock } from "../lib/clock";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import type { HostedDb } from "./core/db";
import { previewWeek, currentWeek, matchupScope } from "./seasonEngine";
import { cachedSeasonStandings } from "./seasonReadCache";
import { columnExists } from "./schemaProbe";
import { etDate } from "./scoring/statSync";
import { daysBetween } from "./dayLineups";
import { DEFAULT_ROTO_CATS, isLowerBetter, isPointsFormat, isH2HLeague, scoringContext } from "../../shared/hosted/scoringFormats";
import { isRateCategory } from "../../shared/hosted/rules";
import { H2H_LINE_SHARES, ROTO_LINE_SHARES, MIN_LINE_SAMPLES, lineAt, pickTier, paceOf, winLineRow, closestCall, clearingCount, type SampleTier, type WinLineRow, type ClosestCall } from "../../shared/hosted/winLines";
import { isDemoLeague, notDemo } from "./demoLeagues";
import { teamIdsOf } from "./rows";

const TTL_MS = 6 * 60 * 60_000;
const WEEK_DAYS = 7;
/** Roto leagues read per line set: today's standings cost one season read each. */
const ROTO_PEERS = 24;

export interface WinLinesView {
  kind: "h2h" | "roto" | "none";
  /** The line shares, as whole percents (50, 75, 90 or 50, 70, 90). */
  shares: number[];
  rows: WinLineRow[];
  closest: ClosestCall | null;
  /** How many categories the pace clears the middle line in. */
  clearing: number;
  /** Where the lines come from, in words, and how many team totals. */
  basis: string | null;
  samples: number;
  week: { week: number; startsOn: string; endsOn: string; day: number; days: number } | null;
  opponentId: string | null;
  /** Why there are no rows, when there are none. */
  note: string | null;
}

const none = (note: string, kind: WinLinesView["kind"] = "none"): WinLinesView => ({ kind, shares: [], rows: [], closest: null, clearing: 0, basis: null, samples: 0, week: null, opponentId: null, note });
const catKey = (cats: readonly string[]) => [...cats].sort().join(",");
const catsOf = (settings: any): string[] => (Array.isArray(settings?.scoring?.categories) && settings.scoring.categories.length ? settings.scoring.categories : DEFAULT_ROTO_CATS);

// ── Head to head ────────────────────────────────────────────────────────────

/** One league's finished-week totals per category. */
interface LeagueTotals { leagueId: string; teams: number; catKey: string; values: Map<string, number[]> }
let h2hCache: { at: number; leagues: LeagueTotals[] } | null = null;
let h2hInFlight: Promise<LeagueTotals[]> | null = null;
let rotoCache = new Map<string, { at: number; leagues: LeagueTotals[] }>();
export function resetWinLinesCache() { h2hCache = null; h2hInFlight = null; rotoCache = new Map(); }
/** How many roto peer fields are kept (tests). */
export const rotoCacheSize = (): number => rotoCache.size;

async function h2hTotals(db: HostedDb): Promise<LeagueTotals[]> {
  if (h2hCache && Date.now() - h2hCache.at < TTL_MS) return h2hCache.leagues;
  if (h2hInFlight) return h2hInFlight;
  h2hInFlight = readH2hTotals(db).then((leagues) => { h2hCache = { at: Date.now(), leagues }; return leagues; }).finally(() => { h2hInFlight = null; });
  return h2hInFlight;
}

async function readH2hTotals(db: HostedDb): Promise<LeagueTotals[]> {
  const hasRound = await columnExists(db, "hosted_matchups", "playoff_round");
  // Only the per-category cells of the result come back (not the whole JSON), plus week and both sides so a team-week counts once.
  const rows: { leagueId: string; week: number; franchiseA: string; franchiseB: string | null; startsOn: string; endsOn: string; perCategory: any; teams: number; settings: any }[] = await (db as any)
    .select({ leagueId: hostedMatchups.leagueId, week: hostedMatchups.week, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, perCategory: sql`${hostedMatchups.result}->'perCategory'`, teams: hostedLeagues.teamCount, settings: hostedLeagues.settings })
    .from(hostedMatchups)
    .innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedMatchups.leagueId))
    .where(and(
      eq(hostedMatchups.status, "final"),
      sql`${hostedMatchups.result}->>'kind' = 'h2h_categories'`,
      ne(hostedLeagues.visibility, "sample"),
      notDemo(),
      ...(hasRound ? [isNull(hostedMatchups.playoffRound)] : []),
    ));
  const byLeague = new Map<string, LeagueTotals>();
  // A team with several opponents in a week has one stat line in all its rows: it enters the sample once.
  const counted = new Set<string>();
  for (const r of rows) {
    if (daysBetween(String(r.startsOn), String(r.endsOn)).length !== WEEK_DAYS) continue;
    let t = byLeague.get(r.leagueId);
    if (!t) { t = { leagueId: r.leagueId, teams: Number(r.teams), catKey: catKey(catsOf(r.settings)), values: new Map() }; byLeague.set(r.leagueId, t); }
    const takeA = !counted.has(`${r.leagueId}:${r.week}:${r.franchiseA}`);
    const takeB = !r.franchiseB || !counted.has(`${r.leagueId}:${r.week}:${r.franchiseB}`);
    counted.add(`${r.leagueId}:${r.week}:${r.franchiseA}`);
    if (r.franchiseB) counted.add(`${r.leagueId}:${r.week}:${r.franchiseB}`);
    for (const c of Array.isArray(r.perCategory) ? r.perCategory : []) {
      for (const v of [takeA ? c?.a : undefined, takeB ? c?.b : undefined]) {
        if (typeof v !== "number" || !Number.isFinite(v)) continue;
        const list = t.values.get(c.cat) ?? [];
        list.push(v);
        t.values.set(c.cat, list);
      }
    }
  }
  return Array.from(byLeague.values());
}

type Kind = "head-to-head" | "roto";
/** The tiers' words, closest first: same team count and categories, same team count, then every league. */
const tierBases = (teams: number, kind: Kind) => [`${teams}-team ${kind} leagues with these categories`, `${teams}-team ${kind} leagues`, `${kind} leagues of every size`];

/** One category's totals in each tier (tierBases). */
function tiersFor(leagues: readonly LeagueTotals[], cat: string, teams: number, key: string, kind: Kind): SampleTier[] {
  const gather = (keep: (l: LeagueTotals) => boolean) => leagues.filter(keep).flatMap((l) => l.values.get(cat) ?? []);
  const [same, sized, all] = tierBases(teams, kind);
  return [
    { basis: same, values: gather((l) => l.teams === teams && l.catKey === key) },
    { basis: sized, values: gather((l) => l.teams === teams) },
    { basis: all, values: gather(() => true) },
  ];
}

/** The widest basis any category needed, so the foot never claims a closer match than some row has. */
const widest = (picked: (SampleTier | null)[], tiers: string[]): string | null => {
  const used = picked.filter((p): p is SampleTier => !!p).map((p) => tiers.indexOf(p.basis));
  return used.length ? tiers[Math.max(...used)] : null;
};

export async function winLinesView(db: HostedDb, league: any, franchiseId: string, nowMs = clockNow(), matchupId?: string | null): Promise<WinLinesView> {
  const format = String(league.settings?.scoring?.format ?? "h2h_categories");
  if (isPointsFormat(format)) return none("Win lines apply to category leagues.");
  return isH2HLeague(league.settings) ? h2hView(db, league, franchiseId, etDate(nowMs), matchupId) : rotoView(db, league, franchiseId);
}

async function h2hView(db: HostedDb, league: any, franchiseId: string, today: string, matchupId?: string | null): Promise<WinLinesView> {
  const sctx = scoringContext(league.settings);
  const cats = catsOf(league.settings);
  const week = await currentWeek(db, league.id, today);
  const shares = H2H_LINE_SHARES.map((s) => Math.round(s * 100));
  if (week == null) return { ...none("The schedule is not set yet.", "h2h"), shares };
  const rows: { id: string; franchiseA: string; franchiseB: string | null; startsOn: string; endsOn: string }[] = await (db as any)
    .select({ id: hostedMatchups.id, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn })
    .from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.week, week)));
  // Several opponents a week: the asked game (matchupId) if it is this team's, else the first one.
  const mine = rows.filter((r) => r.franchiseA === franchiseId || r.franchiseB === franchiseId);
  const m = (matchupId ? mine.find((r) => r.id === matchupId) : undefined) ?? mine[0];
  if (!m || !m.franchiseB) return { ...none(m ? "You have the bye this week." : "You have no matchup this week.", "h2h"), shares };
  const startsOn = String(m.startsOn), endsOn = String(m.endsOn);
  const days = daysBetween(startsOn, endsOn).length;
  const day = today < startsOn ? 0 : today > endsOn ? days : daysBetween(startsOn, today).length;
  const mineA = m.franchiseA === franchiseId;
  const live = day > 0 ? (await previewWeek(db, league.id, week, { matchupId: m.id }))[0]?.result : null;
  const per = new Map<string, { a: number | null; b: number | null }>((live?.perCategory ?? []).map((c: any) => [c.cat, { a: c.a ?? null, b: c.b ?? null }]));
  const leagues = await h2hTotals(db);
  const key = catKey(cats);
  const teams = Number(league.teamCount ?? 0) || (await franchiseCount(db, league.id));
  const picked: (SampleTier | null)[] = [];
  const tierNames = tierBases(teams, "head-to-head");
  const out: WinLineRow[] = [];
  for (const cat of cats) {
    const lower = isLowerBetter(cat, sctx), rate = isRateCategory(cat, sctx);
    const tier = pickTier(tiersFor(leagues, cat, teams, key, "head-to-head"));
    picked.push(tier);
    if (!tier) continue;
    // Lines are from seven-day weeks: a longer or shorter week stretches a count's lines to its length.
    const scale = rate ? 1 : days / WEEK_DAYS;
    const lines = H2H_LINE_SHARES.map((s) => (lineAt(tier.values, s, lower) ?? 0) * scale);
    const v = per.get(cat);
    const now = v ? (mineA ? v.a : v.b) : null, theirs = v ? (mineA ? v.b : v.a) : null;
    out.push(winLineRow(cat, lines, now, paceOf(now, day, days, rate), paceOf(theirs, day, days, rate), { lowerIsBetter: lower, rate }));
  }
  const samples = Math.max(0, ...picked.map((p) => p?.values.length ?? 0));
  return {
    kind: "h2h", shares, rows: out, closest: day > 0 ? closestCall(out) : null, clearing: clearingCount(out, 1),
    basis: widest(picked, tierNames), samples,
    week: { week, startsOn, endsOn, day, days }, opponentId: mineA ? m.franchiseB : m.franchiseA,
    note: out.length ? null : `Not enough finished weeks on ${siteName()} yet to draw lines.`,
  };
}

async function franchiseCount(db: HostedDb, leagueId: string): Promise<number> {
  const rows = await teamIdsOf(db, leagueId);
  return rows.length;
}

// ── Roto ────────────────────────────────────────────────────────────────────

/** Today's team totals per category in roto leagues like this one (same season, closest first), this league included. */
async function rotoTotals(db: HostedDb, league: any, teams: number, key: string): Promise<LeagueTotals[]> {
  // The peer field is shared across leagues, so only a read on the wall clock keeps or reuses one: a demo league's clock
  // or a sample's frozen day reads every peer's ledger as of that day, and a real league must never read that field.
  const shared = !onRequestClock() && !isDemoLeague(league) && league.visibility !== "sample";
  const cacheKey = `${league.seasonYear}|${teams}|${key}`;
  const hit = shared ? rotoCache.get(cacheKey) : undefined;
  if (hit && Date.now() - hit.at < TTL_MS) return hit.leagues;
  const candidates: { id: string; teams: number; settings: any }[] = await (db as any)
    .select({ id: hostedLeagues.id, teams: hostedLeagues.teamCount, settings: hostedLeagues.settings })
    .from(hostedLeagues)
    .where(and(eq(hostedLeagues.seasonYear, Number(league.seasonYear)), eq(hostedLeagues.state, "in_season"), ne(hostedLeagues.visibility, "sample"), notDemo(), sql`coalesce(${hostedLeagues.settings}->'scoring'->>'format', 'roto_5x5') = 'roto_5x5'`));
  const rank = (c: { id: string; teams: number; settings: any }) => (c.id === league.id ? 0 : Number(c.teams) === teams && catKey(catsOf(c.settings)) === key ? 1 : Number(c.teams) === teams ? 2 : 3);
  const chosen = [...candidates].sort((a, b) => rank(a) - rank(b)).slice(0, ROTO_PEERS);
  if (!chosen.some((c) => c.id === league.id)) chosen.unshift({ id: league.id, teams, settings: league.settings });
  const out: LeagueTotals[] = [];
  for (const c of chosen) {
    let s: any;
    try { s = await cachedSeasonStandings(db, { id: c.id, seasonYear: Number(league.seasonYear), visibility: c.id === league.id ? league.visibility : null }); } catch { continue; }
    const values = new Map<string, number[]>();
    for (const [cat, lines] of Object.entries((s?.standings?.categories ?? {}) as Record<string, { value: number | null }[]>)) {
      values.set(cat, lines.map((l) => l.value).filter((v): v is number => typeof v === "number" && Number.isFinite(v)));
    }
    out.push({ leagueId: c.id, teams: Number(c.teams), catKey: catKey(catsOf(c.settings)), values });
  }
  if (shared) rotoCache.set(cacheKey, { at: Date.now(), leagues: out });
  return out;
}

async function rotoView(db: HostedDb, league: any, franchiseId: string): Promise<WinLinesView> {
  const sctx = scoringContext(league.settings);
  const cats = catsOf(league.settings);
  const shares = ROTO_LINE_SHARES.map((s) => Math.round(s * 100));
  const teams = Number(league.teamCount ?? 0) || (await franchiseCount(db, league.id));
  const key = catKey(cats);
  const leagues = await rotoTotals(db, league, teams, key);
  const mine = leagues.find((l) => l.leagueId === league.id);
  let own: any = null;
  try { own = await cachedSeasonStandings(db, league); } catch { /* no standings yet */ }
  const scored = Object.values((own?.standings?.categories ?? {}) as Record<string, { value: number | null }[]>).flat().some((l) => l.value != null && Number(l.value) !== 0);
  if (!mine || !scored) return { ...none("Lines fill in once the season has stats.", "roto"), shares };
  const tierNames = [...tierBases(teams, "roto"), "this league"];
  const picked: (SampleTier | null)[] = [];
  const out: WinLineRow[] = [];
  for (const cat of cats) {
    const lower = isLowerBetter(cat, sctx), rate = isRateCategory(cat, sctx);
    // Roto needs fewer totals than head to head: each is a whole season so far. This league alone is the last resort.
    const tier = pickTier([...tiersFor(leagues, cat, teams, key, "roto"), { basis: "this league", values: mine.values.get(cat) ?? [] }], Math.min(MIN_LINE_SAMPLES / 2, teams));
    picked.push(tier);
    if (!tier) continue;
    const lines = ROTO_LINE_SHARES.map((s) => lineAt(tier.values, s, lower) ?? 0);
    const now = (own.standings.categories[cat] ?? []).find((l: any) => l.franchiseId === franchiseId)?.value ?? null;
    out.push(winLineRow(cat, lines, now, now, null, { lowerIsBetter: lower, rate }));
  }
  return {
    kind: "roto", shares, rows: out, closest: closestCall(out), clearing: clearingCount(out, 1),
    basis: widest(picked, tierNames), samples: Math.max(0, ...picked.map((p) => p?.values.length ?? 0)),
    week: null, opponentId: null, note: out.length ? null : "Lines fill in once the season has stats.",
  };
}
