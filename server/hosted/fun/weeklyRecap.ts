/**
 * Weekly recap (hardening plan 5.2). Once a week's matchups are final, the league gets the story of the
 * week: every result, the closest matchup, the biggest win, the pickup of the week, the power rankings and
 * the standings. It lands in league chat, the inbox and email. The assistant writes it when an API key is
 * set; otherwise a plain template does.
 */
import { amountAssetText } from "@shared/hosted/trades";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { inSeasonLive, ofSport } from "../leagueScope";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../../shared/models/hostedMatchups";
import { hostedTransactions, hostedTrades } from "../../../shared/models/hostedTransactions";
import { retroGrades } from "../tradeRetro";
import { DEFAULT_POINTS_WEIGHTS, pointsScore, scoringContext, type StatLine } from "../../../shared/hosted/scoringFormats";
import { fmt } from "../../../shared/playerStatsCard";
import { periodRecord } from "../../../shared/hosted/matchupOrder";
import { etDate, shiftIsoDay } from "../../../shared/hosted/etTime";
import type { HostedDb } from "../core/db";
import { matchupScope, h2hStandings, previewWeek } from "../seasonEngine";
import { playerTotals } from "../scoring/ledger";
import { floorRead } from "@shared/hosted/scoringExtras";
import { matchupSide } from "@shared/hosted/bracket";
import { playerNamesFor } from "../transactions";
import { leaguePower } from "../powerRankings";
import { patchLeagueSettings } from "../leagueSettings";
import { postSystemMessage } from "./onboarding";
import { prefsOf, wantsNotification } from "./notifyPrefs";
import { notifyWeekPreview, seasonNoticeWhere } from "../notifyEvents";
import { periodOf, weeklyNoticeDue } from "@shared/hosted/scoringPeriods";
import { anthropicAsk, type Ask } from "../assistant";
import { notDemo } from "../demoLeagues";

export interface RecapResult { a: string; b: string | null; aId: string; bId: string | null; score: string; winner: "a" | "b" | "tie" | "bye" | "week"; margin: number; /** Playoff bracket (null = championship) when the game is a playoff game. */ bracket?: string | null; round?: number | null; /** A team's whole week when it played several opponents ("T1 went 6-1"); said as is. */ line?: string }
/** The league median game: who beat the week's median and who fell short. */
export interface RecapMedian { kind: "points" | "categories"; value: number | null; above: string[]; below: string[]; even: string[] }
export interface RecapFacts {
  leagueName: string; week: number; final: boolean; results: RecapResult[];
  closest: RecapResult | null; biggest: RecapResult | null;
  pickup: { name: string; owner: string; line: string } | null;
  power: { name: string; place: number }[];
  standings: { name: string; record: string }[];
  /** Trades that went through during the week (trade engine plan 4.4). */
  trades?: { line: string }[];
  median?: RecapMedian | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function catsScore(r: any): { wins: number; losses: number; ties: number } {
  const pc: any[] = Array.isArray(r?.perCategory) ? r.perCategory : [];
  if (pc.length) return { wins: pc.filter((c) => c.winner === "a").length, losses: pc.filter((c) => c.winner === "b").length, ties: pc.filter((c) => c.winner === "tie" && !c.notCounted).length };
  return { wins: Number(r?.wins ?? 0), losses: Number(r?.losses ?? 0), ties: Number(r?.ties ?? 0) };
}

/** One matchup as the recap tells it: the score reads from the winner's side. */
export function describeResult(m: any, result: any, an: string, bn: string | null): RecapResult {
  const base = { a: an, b: bn, aId: m.franchiseA, bId: m.franchiseB ?? null, ...(m.playoffRound != null ? { bracket: m.bracket ?? null, round: Number(m.playoffRound) } : {}) };
  if (!m.franchiseB || !result || result.kind === "bye") return { ...base, score: "", winner: "bye", margin: 0 };
  if (result.kind === "h2h_points") {
    const a = Number(result.a ?? 0), b = Number(result.b ?? 0);
    // The engine decided the game (with its tie tolerance); the recap tells that result, never a re-compare of the floats (C4).
    const stored = result.winner;
    const winner = stored === "a" || stored === "b" || stored === "tie" ? stored : a > b ? "a" : b > a ? "b" : "tie";
    return { ...base, score: winner === "b" ? `${r1(b)} to ${r1(a)}` : `${r1(a)} to ${r1(b)}`, winner, margin: Math.abs(a - b) };
  }
  const { wins, losses, ties } = catsScore(result);
  const winner = result.tiebreak ? matchupSide(result) : wins > losses ? "a" : losses > wins ? "b" : "tie";
  return { ...base, score: winner === "b" ? `${losses}-${wins}-${ties}` : `${wins}-${losses}-${ties}`, winner, margin: Math.abs(wins - losses) };
}

/**
 * A pickup's week in three numbers. The ledger stores a pitcher's strikeouts as K_P and his innings as OUTS
 * (C5/P10), so those read as "K" and innings in thirds ("6.2 IP").
 */
export function statLine(l: StatLine): string {
  const parts: string[] = [];
  const add = (key: string, label: string) => { const v = Number(l[key]); if (Number.isFinite(v) && v > 0) parts.push(`${Math.round(v)} ${label}`); };
  for (const k of ["HR", "RBI", "R", "SB", "W", "SV"]) add(k, k);
  add("K_P", "K");
  const outs = Number(l.OUTS);
  if (Number.isFinite(outs) && outs > 0) parts.push(`${fmt.ip(outs / 3)} IP`);
  return parts.slice(0, 3).join(", ");
}

/** The week's best pickup by the league's own points (its weights and custom categories, P10). */
export function bestPickup<P extends { franchiseId: string; playerId: string }>(picks: P[], totals: Map<string, StatLine>, settings: any): (P & { pts: number; line: StatLine }) | null {
  const weights = settings?.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
  const sctx = scoringContext(settings);
  let best: (P & { pts: number; line: StatLine }) | null = null;
  for (const p of picks) { const line = totals.get(p.playerId); if (!line) continue; const pts = pointsScore(line, weights, sctx); if (!best || pts > best.pts) best = { ...p, pts, line }; }
  return best;
}

async function pickupOfTheWeek(db: HostedDb, league: any, from: string, to: string, names: Map<string, string>) {
  const tx = (await db.select({ franchiseId: hostedTransactions.franchiseId, payload: hostedTransactions.payload }).from(hostedTransactions)
    .where(and(eq(hostedTransactions.leagueId, league.id), eq(hostedTransactions.status, "executed"), inArray(hostedTransactions.kind, ["add", "waiver", "claim", "free_agent"]),
      gte(hostedTransactions.executedAt, new Date(`${from}T00:00:00Z`)), lte(hostedTransactions.executedAt, new Date(`${to}T23:59:59Z`))))) as { franchiseId: string | null; payload: { playerId?: string; addPlayerId?: string; add?: { playerId?: string } } | null }[];
  const picks = tx.map((t) => ({ franchiseId: String(t.franchiseId ?? ""), playerId: String(t.payload?.playerId ?? t.payload?.addPlayerId ?? t.payload?.add?.playerId ?? "") })).filter((p) => p.playerId);
  if (!picks.length) return null;
  const totals = await playerTotals(db, picks.map((p) => p.playerId), from, to, floorRead(league.settings));
  const best = bestPickup(picks, totals, league.settings);
  if (!best) return null;
  const pn = await playerNamesFor(db, [best.playerId]);
  return { name: pn[best.playerId] ?? best.playerId, owner: names.get(best.franchiseId) ?? "a manager", line: statLine(best.line) };
}

/** Everything the recap can say about a week. Null when the week has no matchups. */
export async function weekFacts(db: HostedDb, league: any, week: number): Promise<RecapFacts | null> {
  const franchises = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const names = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
  const rows: any[] = await previewWeek(db, league.id, week).catch(() => []);
  if (!rows.length) return null;
  const games = rows.map((r) => describeResult(r.matchup, r.result, names.get(r.matchup.franchiseA) ?? "Team", r.matchup.franchiseB ? names.get(r.matchup.franchiseB) ?? "Team" : null));
  const results = teamWeekResults(rows, games, names);
  const decided = games.filter((r) => r.winner === "a" || r.winner === "b");
  const closest = decided.length ? decided.reduce((m, r) => (r.margin < m.margin ? r : m)) : null;
  const widest = decided.length > 1 ? decided.reduce((m, r) => (r.margin > m.margin ? r : m)) : null;
  const first = rows[0].matchup;
  const pickup = await pickupOfTheWeek(db, league, first.startsOn, first.endsOn, names).catch(() => null);
  const power = await leaguePower(db, league).then((p) => p.teams.slice(0, 3).map((t, i) => ({ name: t.name, place: i + 1 }))).catch(() => [] as { name: string; place: number }[]);
  const standings = await h2hStandings(db, league.id).then((t: any[]) => t.slice(0, 4).map((s) => ({ name: names.get(s.franchiseId) ?? "Team", record: `${s.w}-${s.l}-${s.t}` }))).catch(() => [] as { name: string; record: string }[]);
  const trades = await tradesOfTheWeek(db, league, first.startsOn, first.endsOn, names).catch(() => [] as { line: string }[]);
  const median = medianOfWeek(rows, names);
  return { leagueName: league.name, week, final: rows.every((r) => !r.live), results, closest, biggest: widest && widest !== closest ? widest : null, pickup, power, standings, trades, median };
}

/** Best and worst teams a several-opponents week names; the rest are left to the standings. */
const WEEK_EXTREMES = 3;

/**
 * One result a game, or, when a team plays several opponents in the week (30 teams, 7 games each is 105 games),
 * one line a team ("T1 went 6-1") for the best and worst few teams. A week where no team plays twice is unchanged.
 */
export function teamWeekResults(rows: { matchup: any; result: any }[], games: RecapResult[], names: Map<string, string>): RecapResult[] {
  const played = new Map<string, number>();
  for (const { matchup: m } of rows) if (m.franchiseB) for (const id of [m.franchiseA, m.franchiseB]) played.set(id, (played.get(id) ?? 0) + 1);
  if (![...played.values()].some((n) => n > 1)) return games;
  const pg = rows.map((r) => ({ franchiseA: r.matchup.franchiseA as string, franchiseB: (r.matchup.franchiseB ?? null) as string | null, result: r.result }));
  const teams = [...played.keys()].map((id) => ({ id, rec: periodRecord(pg, id, false) })).filter((t) => t.rec.games > 0)
    .sort((x, y) => (y.rec.w - y.rec.l) - (x.rec.w - x.rec.l) || y.rec.w - x.rec.w);
  const keep = teams.length > WEEK_EXTREMES * 2 ? [...teams.slice(0, WEEK_EXTREMES), ...teams.slice(-WEEK_EXTREMES)] : teams;
  return keep.map(({ id, rec }) => ({ a: names.get(id) ?? "Team", b: null, aId: id, bId: null, score: "", winner: "week" as const, margin: 0, line: `${names.get(id) ?? "Team"} went ${rec.w}-${rec.l}${rec.t ? `-${rec.t}` : ""}.` }));
}

/** The stored median sides of a week (result.median.a / .b), as the teams above, below and level with it. */
export function medianOfWeek(rows: { matchup: any; result: any }[], names: Map<string, string>): RecapMedian | null {
  const out: RecapMedian = { kind: "points", value: null, above: [], below: [], even: [] };
  let any = false;
  for (const { matchup: m, result } of rows) {
    const med = result?.median;
    if (!med) continue;
    for (const [fid, side] of [[m.franchiseA, med.a], [m.franchiseB, med.b]] as [string | null, any][]) {
      if (!fid || !side) continue;
      any = true;
      out.kind = side.kind === "categories" ? "categories" : "points";
      if (side.kind === "points" && Number.isFinite(Number(side.median))) out.value = Number(side.median);
      const name = names.get(fid) ?? "Team";
      if ([...out.above, ...out.below, ...out.even].includes(name)) continue;
      (side.outcome === "w" ? out.above : side.outcome === "l" ? out.below : out.even).push(name);
    }
  }
  return any ? out : null;
}

/** The league median line: who beat the week's median, who fell short, who tied it. */
export const medianSaid = (m: RecapMedian): string => {
  const head = m.kind === "points" && m.value != null ? `League median: ${r1(m.value)} points.` : "League median game:";
  const parts = [m.above.length ? `${m.above.join(", ")} beat it` : null, m.below.length ? `${m.below.join(", ")} fell short` : null, m.even.length ? `${m.even.join(", ")} tied it` : null].filter(Boolean);
  return `${head} ${parts.join("; ")}.`;
}

/** Every trade executed inside the week, as one plain line each, with the retro grade when the snapshots have one. */
async function tradesOfTheWeek(db: HostedDb, league: any, from: string, to: string, names: Map<string, string>): Promise<{ line: string }[]> {
  const rows = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), eq(hostedTrades.status, "executed"))).catch(() => []);
  const inWeek = rows.filter((t) => { const d = t.executedAt ? etDate(new Date(t.executedAt).getTime()) : null; return d && d >= String(from) && d <= String(to); });
  if (!inWeek.length) return [];
  const ids = Array.from(new Set(inWeek.flatMap((t) => ((t.payload as any)?.assets ?? []).map((a: any) => a.playerId).filter(Boolean))));
  const pnames = await playerNamesFor(db, ids).catch(() => ({} as Record<string, any>));
  const grades = await retroGrades(db, league, { tradeIds: inWeek.map((t) => t.id) }).catch(() => ({} as Record<string, any>));
  return inWeek.map((t) => {
    const assets: any[] = (t.payload as any)?.assets ?? [];
    const teams = Array.from(new Set(assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to])));
    const label = (a: any) => a.kind === "player" ? (pnames as any)[a.playerId]?.name ?? "a player" : a.kind === "pick" ? "a pick" : a.kind === "drop" ? null : amountAssetText(a);
    const parts = teams.map((fid) => `${names.get(fid) ?? "Team"} sent ${assets.filter((a) => a.from === fid).map(label).filter(Boolean).join(", ") || "nothing"}`);
    const g = grades[t.id];
    return { line: `${parts.join("; ")}.${g ? ` ${g.line}` : ""}` };
  });
}

const BRACKET_LEAD: Record<string, string> = { toilet: "Toilet bowl", consolation: "Consolation" };
const bracketLead = (r: RecapResult): string => {
  if (r.round == null) return "";
  if (!r.bracket) return "Playoffs: ";
  const place = /^place(\d+)$/.exec(r.bracket);
  if (place) { const n = Number(place[1]); return `For ${n}${n === 3 ? "rd" : n === 2 ? "nd" : n === 1 ? "st" : "th"} place: `; }
  return `${BRACKET_LEAD[r.bracket] ?? "Playoffs"}: `;
};
/** One result as the recap says it: "Rally Boys beat Northside Nine 7-3-0.", with its playoff bracket in front. */
export const said = (r: RecapResult) => r.line ?? bracketLead(r) + saidPlain(r);
const saidPlain = (r: RecapResult) => r.winner === "bye" ? `${r.a} had the bye.` : r.winner === "tie" ? `${r.a} and ${r.b} tied ${r.score}.` : `${r.winner === "a" ? r.a : r.b} beat ${r.winner === "a" ? r.b : r.a} ${r.score}.`;

/** The plain recap: full sentences, no headings, nothing the facts do not say. */
export function renderRecap(f: RecapFacts): string {
  const p: string[] = [];
  p.push(`Week ${f.week} ${f.final ? "is in the books" : "so far"} in ${f.leagueName}.`);
  if (f.results.length) p.push(f.results.map(said).join(" "));
  if (f.median && (f.median.above.length || f.median.below.length || f.median.even.length)) p.push(medianSaid(f.median));
  const notes: string[] = [];
  if (f.closest) notes.push(`Closest matchup: ${said(f.closest)}`);
  if (f.biggest) notes.push(`Biggest win: ${said(f.biggest)}`);
  if (f.pickup) notes.push(`Pickup of the week: ${f.pickup.name} for ${f.pickup.owner}${f.pickup.line ? `, with ${f.pickup.line}` : ""}.`);
  if (notes.length) p.push(notes.join(" "));
  if (f.power.length) p.push(`Power rankings: ${f.power.map((t) => `${t.place}. ${t.name}`).join(", ")}.`);
  if (f.standings.length && f.standings.some((s) => s.record !== "0-0-0")) p.push(`Standings: ${f.standings.map((s) => `${s.name} ${s.record}`).join(", ")}.`);
  if (f.trades?.length) p.push(`Trades this week: ${f.trades.map((t) => t.line).join(" ")}`);
  return p.join("\n\n");
}

/** The chat version: results and the closest matchup, inside the chat message limit. */
export function shortRecap(f: RecapFacts): string {
  const parts = [`Week ${f.week} recap.`, f.results.map(said).join(" ")];
  const m = f.median;
  // A several-opponents week names a team's whole week, and a league that size cannot list every team against the median in 480 characters.
  const weekLines = f.results.some((r) => r.line);
  if (m && (m.above.length || m.below.length || m.even.length)) parts.push(weekLines ? `${m.above.length} teams beat the league median.` : medianSaid(m));
  if (f.closest) parts.push(`Closest matchup: ${said(f.closest)}`);
  if (f.pickup) parts.push(`Pickup of the week: ${f.pickup.name} for ${f.pickup.owner}.`);
  const text = parts.join(" ");
  return text.length > 480 ? `${text.slice(0, 477).replace(/\s+\S*$/, "")}...` : text;
}

const SYSTEM = "You write the weekly recap for a fantasy baseball league. Use only the facts you are given and never invent a detail. Write plain sentences in three or four short paragraphs: the results, then the closest and biggest matchups and the pickup of the week, then the power rankings and standings. When the facts include a league median, say who beat it. Name a toilet bowl, placement or consolation game as such. No headings, no bullet points, no em dashes, no exclamation marks. Keep it under 170 words.";

/** The assistant's version when a key is set, else the template. Any failure falls back to the template. */
export async function writeRecap(f: RecapFacts, ask?: Ask): Promise<string> {
  const template = renderRecap(f);
  const fn = ask ?? (process.env.ANTHROPIC_API_KEY ? anthropicAsk(process.env.ANTHROPIC_API_KEY) : null);
  if (!fn) return template;
  try {
    const out = (await fn(SYSTEM, [{ role: "user", content: `Facts:\n${JSON.stringify(f)}\n\nA plain version you may improve on:\n${template}` }])).trim().replace(/\s*\u2014\s*/g, ", ");
    return out.length > 40 ? out : template;
  } catch {
    return template;
  }
}

/**
 * The season a recap mark belongs to (KE4, Nov 21 2026): marks are { season, on }; an older mark is the ET day it was
 * posted, which falls in its season's year (a season runs March to October and posts its recaps that year).
 */
const recapMarkSeason = (mark: unknown): number | null => {
  if (mark && typeof mark === "object") return Number((mark as { season?: unknown }).season) || null;
  return typeof mark === "string" && /^\d{4}-/.test(mark) ? Number(mark.slice(0, 4)) : null;
};

/**
 * This season's recap for the week is posted (postWeeklyRecap marks settings.recaps). A mark from another season never
 * counts: weeks are numbered from 1 again every season, and rollover and copies keep the settings (KE4).
 */
export const recapPosted = (league: { settings?: any; seasonYear?: number | null }, week: number): boolean => {
  const mark = league?.settings?.recaps?.[String(week)];
  if (!mark) return false;
  return league?.seasonYear == null || recapMarkSeason(mark) === Number(league.seasonYear);
};

/** The recap marks with this week's added; marks from other seasons are dropped. */
export function withRecapMark(recaps: Record<string, unknown> | null | undefined, week: number, season: number, on: string): Record<string, unknown> {
  const kept = Object.fromEntries(Object.entries(recaps ?? {}).filter(([, m]) => recapMarkSeason(m) === season));
  return { ...kept, [String(week)]: { season, on } };
}

/** Post one week's recap: league chat, the inbox and email for everyone who wants league email. Marks the week so it is never posted twice. */
export async function postWeeklyRecap(db: HostedDb, league: any, week: number, nowMs = clockNow(), ask?: Ask): Promise<{ text: string; sent: number } | null> {
  const facts = await weekFacts(db, league, week);
  if (!facts) return null;
  const text = await writeRecap(facts, ask);
  await postSystemMessage(db, league.id, shortRecap(facts), { discord: false });
  {
    const { postStandingsCard, discordInBackground } = await import("../discord");
    const named = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
    const nm = new Map<string, string>(named.map((f) => [f.id, f.name]));
    const top = await h2hStandings(db, league.id).then((t: any[]) => t.slice(0, 5).map((s) => ({ name: nm.get(s.franchiseId) ?? "Team", record: `${s.w}-${s.l}-${s.t}` }))).catch(() => facts.standings);
    discordInBackground(postStandingsCard(db, league.id, { week, recap: shortRecap(facts), results: facts.results.map((r) => ({ line: said(r) })), standings: top.length ? top : facts.standings, power: facts.power }));
  }
  const season = Number(league.seasonYear);
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, recaps: withRecapMark(s?.recaps, week, season, etDate(nowMs)) }), nowMs);
  const franchises = await db.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  // Once per manager per week of this season (KE4): last season's week 1 notice is not this season's.
  const already = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
    .where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "weekly_recap"), sql`${hostedNotifications.payload}->>'week' = ${String(week)}`, seasonNoticeWhere(season)));
  const done = new Set(already.map((r) => r.userId));
  let sent = 0;
  for (const f of franchises) {
    if (!f.userId || done.has(f.userId)) continue;
    done.add(f.userId);
    if (!wantsNotification("weekly_recap", prefsOf(league.settings, f.userId))) continue;
    await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, type: "weekly_recap", payload: { week: String(week), season: String(season), text, leagueName: league.name, url: `/leagues/fun/${league.id}?tab=league` }, scheduledAt: new Date(nowMs) });
    sent++;
  }
  return { text, sent };
}

/** How far back the sweep looks for a final week with no recap (SP8): a week held open by a late game still gets one. */
export const RECAP_LOOKBACK_DAYS = 14;

/**
 * The weeks of one league owed a recap (SP7, SP8): every matchup final, ended in the last RECAP_LOOKBACK_DAYS, a period
 * that speaks for its week (weeklyNoticeDue: a daily or semi-weekly league hears once a week, not every period), and no
 * recap yet this season. Chosen by "final with no recap", not by the day the week ended.
 */
export async function weeksToRecap(db: HostedDb, league: any, nowMs = clockNow()): Promise<number[]> {
  const today = etDate(nowMs);
  const since = shiftIsoDay(today, -RECAP_LOOKBACK_DAYS);
  const recent = await db.select({ week: hostedMatchups.week, status: hostedMatchups.status, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn }).from(hostedMatchups)
    .where(and(await matchupScope(db, league), gte(hostedMatchups.endsOn, since), lte(hostedMatchups.endsOn, today)));
  const period = periodOf(league.settings);
  const weeks = Array.from(new Set<number>(recent.map((m) => Number(m.week)))).sort((a, b) => a - b);
  return weeks.filter((week) => {
    const rows = recent.filter((m) => Number(m.week) === week);
    if (rows.some((m) => m.status !== "final")) return false;
    const span = { startsOn: rows.reduce((a: string, m: any) => (String(m.startsOn) < a ? String(m.startsOn) : a), String(rows[0].startsOn)), endsOn: rows.reduce((a: string, m: any) => (String(m.endsOn) > a ? String(m.endsOn) : a), "") };
    return weeklyNoticeDue(span, period, "end") && !recapPosted(league, week);
  });
}

/** Post every recap one league is owed (weeksToRecap). The sweep calls it, and so does the season close, before the league leaves the season (SP8). */
export async function recapLeague(db: HostedDb, league: any, nowMs = clockNow(), ask?: Ask): Promise<{ weeks: number; posted: number; sent: number }> {
  let posted = 0, sent = 0;
  const weeks = await weeksToRecap(db, league, nowMs);
  for (const week of weeks) {
    const r = await postWeeklyRecap(db, league, week, nowMs, ask).catch((e) => { console.error(`[weekly-recap] league ${league.id} week ${week}:`, e); return null; });
    if (r) { posted++; sent += r.sent; }
  }
  return { weeks: weeks.length, posted, sent };
}

/** The daily sweep: every in-season league gets a recap for each week it is owed (recapLeague). */
export async function sendWeeklyRecaps(db: HostedDb, nowMs = clockNow(), ask?: Ask): Promise<{ leagues: number; posted: number; sent: number }> {
  const leagues = await db.select().from(hostedLeagues).where(inSeasonLive());
  let posted = 0, sent = 0, seen = 0;
  for (const league of leagues) {
    const r = await recapLeague(db, league, nowMs, ask);
    seen += r.weeks; posted += r.posted; sent += r.sent;
  }
  return { leagues: seen, posted, sent };
}

/**
 * Monday matchups (Discord, Sep 25 2026): on the day a week opens, every in-season league gets the pairings. Each
 * seated manager gets a `week_preview` inbox notice with the opponent and both records (WP10 10.2, once per week per
 * team, with or without Discord); a league with a connected server also gets the card with every pairing in
 * #league, remembered as preview/<week>.
 */
export async function postMatchupPreviews(db: HostedDb, nowMs = clockNow()): Promise<{ posted: number; notified: number }> {
  const today = etDate(nowMs);
  const leagues = await db.select().from(hostedLeagues).where(and(eq(hostedLeagues.state, "in_season"), ofSport("baseball"), notDemo()));
  const discordOn = await import("../../discord/guild").then((g) => g.guildsReady(db)).catch(() => false);
  let posted = 0, notified = 0;
  for (const league of leagues) {
    const opening = await db.select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn }).from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.startsOn, today)));
    const week = opening.length ? Number(opening[0].week) : null;
    if (!week) continue;
    // SP7: a daily or semi-weekly league hears its pairings once a week, on the period that opens the week.
    if (!weeklyNoticeDue({ startsOn: String(opening[0].startsOn), endsOn: String(opening[0].endsOn) }, periodOf(league.settings), "start")) continue;
    const rows: any[] = await previewWeek(db, league.id, week).catch(() => []);
    if (!rows.length) continue;
    const records = new Map<string, string>();
    await h2hStandings(db, league.id).then((t: any[]) => { for (const s of t) records.set(s.franchiseId, `${s.w}-${s.l}-${s.t}`); }).catch(() => undefined);
    const rec = (id: string | null | undefined) => (id ? records.get(id) ?? "0-0-0" : null);
    notified += (await notifyWeekPreview(db, league.id, week, rows.flatMap((r) => {
      const a = r.matchup.franchiseA as string, b = (r.matchup.franchiseB ?? null) as string | null;
      return [{ franchiseId: a, opponentFranchiseId: b, myRecord: rec(a), opponentRecord: rec(b) }, ...(b ? [{ franchiseId: b, opponentFranchiseId: a, myRecord: rec(b), opponentRecord: rec(a) }] : [])];
    }), nowMs)) ?? 0;
    if (!discordOn) continue;
    const { guildConnection } = await import("../../discord/guild");
    const { cardExists } = await import("../../discord/post");
    const { postMatchupCard } = await import("../discord");
    const conn = await guildConnection(db, league.id).catch(() => null);
    // The card is remembered by season and week (KE4): next season's week 1 is a new card.
    const refId = `${league.seasonYear}-${week}`;
    if (!conn || conn.status !== "connected" || (await cardExists(db, league.id, "preview", refId))) continue;
    const franchises = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
    const names = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
    const pairs = rows.map((r) => ({ a: names.get(r.matchup.franchiseA) ?? "Team", aRec: rec(r.matchup.franchiseA) ?? "0-0-0", b: r.matchup.franchiseB ? names.get(r.matchup.franchiseB) ?? "Team" : null, bRec: rec(r.matchup.franchiseB) }));
    const res = await postMatchupCard(db, league.id, { week, pairs, refId }).catch(() => ({ sent: false }));
    if (res.sent) posted++;
  }
  return { posted, notified };
}
