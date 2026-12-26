/**
 * Trophy case (hardening plan 5.4): a manager's season awards, weekly high scores and past titles from
 * the season archive, plus a share card built on the shell's card renderer.
 */
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import type { HostedDb } from "../core/db";
import { seasonAwards } from "../recap";
import { seasonHistory } from "../rollover";
import { franchiseKey } from "@shared/hosted/archivedSeason";
import { SEASON_AWARD_KEYS, seasonAwardKeys, type SeasonAwardKey } from "@shared/hosted/franchiseHistory";
import { titleCounts } from "@shared/hosted/recordBook";
import { cleanAliases } from "@shared/hosted/historyEdits";
import { buildCardHtml, renderCardPng, type CardData } from "./shareCard";

export interface Trophy { key: string; label: string; season: number }
export interface TrophyCase { franchiseId: string; name: string; season: number; current: Trophy[]; weekly: { week: number; label: string; score: number | null }[]; past: Trophy[]; titles: number; line: string }

/** The share card's row words (sentence case), one per season award, keyed by SEASON_AWARD_KEYS (a test pins that). */
export const LABELS: Record<SeasonAwardKey, string> = { champion: "League champion", runnerUp: "Runner-up", bestRecord: "Best record", mostPoints: "Most points" };

export async function trophyCase(db: HostedDb, league: any, franchiseId: string): Promise<TrophyCase> {
  const teams: { id: string; name: string }[] = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const f = teams.find((t) => String(t.id) === String(franchiseId)) ?? (await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId)))[0];
  const name: string = f?.name ?? "Team";
  const season = Number(league.seasonYear);
  const aw: any = await seasonAwards(db, league, { shared: true }).catch(() => null);
  const awards: any = aw?.awards ?? {};
  // seasonAwards owns the rules: every award is null until a game is final, and `in_progress` means the
  // champion and runner-up are only the standings leaders until the playoffs decide them.
  const projected = aw?.state === "in_progress";
  const current: Trophy[] = [];
  for (const k of SEASON_AWARD_KEYS) {
    if (awards[k] !== franchiseId) continue;
    if (projected && (k === "champion" || k === "runnerUp")) continue;
    current.push({ key: k, label: LABELS[k], season });
  }
  const weekly = ((aw?.weekly ?? []) as any[]).filter((w) => w.franchiseId === franchiseId).map((w) => ({ week: Number(w.week), label: w.of != null ? `Week ${w.week} Team of the Week` : `Week ${w.week} high score`, score: w.score != null ? Number(w.score) : null }));
  const past: Trophy[] = [];
  const hist: any = await seasonHistory(db, league).catch(() => ({ on: false, seasons: [] }));
  // The one identity rule: the asked franchise as a key (its id while it is in the league, else a
  // team that left), and each past season's award holders as keys, the rule the Titles table counts by. The in-progress
  // rows seasonHistory lists carry no awards, so neither rule counts them. A commissioner's history aliases link past
  // teams on read.
  const aliases = cleanAliases(league.settings?.historyAliases);
  const own = franchiseKey({ franchiseId }, teams, aliases);
  const pastSeasons = (hist.seasons ?? []).filter((s: any) => Number(s.season) !== season);
  for (const s of pastSeasons) {
    for (const a of seasonAwardKeys({ standings: s.standings, awards: s.awards }, teams, aliases)) if (a.key === own) past.push({ key: a.award, label: LABELS[a.award], season: Number(s.season) });
  }
  past.sort((x, y) => y.season - x.season);
  const pastTitles = titleCounts(pastSeasons, teams, undefined, aliases).find((t) => t.key === own)?.titles ?? 0;
  const titles = pastTitles + current.filter((t) => t.key === "champion").length;
  const line = titles ? `${titles} championship${titles === 1 ? "" : "s"}.` : current.length || past.length || weekly.length ? "No championship yet." : "The case is empty so far.";
  return { franchiseId, name, season, current, weekly, past, titles, line };
}

export async function trophyCard(league: any, tc: TrophyCase): Promise<Buffer> {
  const rows = [
    ...tc.current.map((t) => ({ label: String(t.season), value: t.label })),
    ...tc.past.map((t) => ({ label: String(t.season), value: t.label })),
  ].slice(0, 5);
  if (!rows.length && tc.weekly.length) rows.push({ label: "This Season", value: `${tc.weekly.length} weekly high score${tc.weekly.length === 1 ? "" : "s"}` });
  const data: CardData = {
    leagueName: league.name, kindLabel: "Trophy case", dateLabel: String(tc.season), teamName: tc.name,
    headline: String(tc.titles), unit: tc.titles === 1 ? "title" : "titles",
    subline: tc.weekly.length ? `${tc.weekly.length} weekly high score${tc.weekly.length === 1 ? "" : "s"} this season` : tc.line,
    rows,
  };
  return renderCardPng(`trophies:${league.id}:${tc.franchiseId}:${tc.season}:${tc.titles}:${tc.current.length}:${tc.past.length}:${tc.weekly.length}`, buildCardHtml(data));
}
