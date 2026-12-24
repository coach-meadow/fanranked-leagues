/**
 * The small hooks and helpers the league shells call on every render, split
 * out of the panels they used to live in (LeagueHome, PastSeasonHome,
 * MatchupDetail) so the shells can load those panels lazily, by tab, without
 * pulling them into the first download (speed pass, Sep 26 2026). The
 * original modules re-export these, so every other import keeps working.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { gamesBack } from "@shared/hosted/playoffOdds";
import { defaultSeasonView, pastSeasonChoices, placeholderShowsPast, type SeasonChoice, type SeasonPick, type SeasonViewFacts, type SeasonViewHint } from "@shared/hosted/seasonView";
import { fmtPts } from "./numbers";
import { useHistorySeasons } from "./historyQueries";

/** "3.5" or "–" for the leader; the standings' games-back column. */
export const gbText = (leader: { w: number; l: number } | undefined, row: { w: number; l: number }) => { if (!leader) return "-"; const gb = gamesBack(leader, row); return gb === 0 ? "-" : String(gb); };

/** Playoff odds by franchise from the season simulation, for the standings column. */
export function usePlayoffOdds(leagueId: string) {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/playoff-odds`], staleTime: 10 * 60_000 });
  const map = new Map<string, number>((q.data?.odds ?? []).map((o: any) => [o.franchiseId, Number(o.odds)]));
  return { map, ready: (q.data?.odds ?? []).length > 0 && Number(q.data?.spots ?? 0) > 0, spots: Number(q.data?.spots ?? 0), basis: String(q.data?.basis ?? ""), /** Each team as the server sends it, with its chance per seed. */ teams: (q.data?.odds ?? []) as { franchiseId: string; odds: number; seeds?: number[] }[], afterWeek: (q.data?.afterWeek ?? null) as number | null, q };
}

export type { SeasonChoice };

/** This season's matchups read, as the season view needs it: in flight, failed, or how many rows came back. */
export function scheduleFact(q: { data?: any; isError: boolean }): SeasonViewFacts["schedule"] {
  if (q.data) return Array.isArray(q.data.matchups) ? q.data.matchups.length : 0;
  return q.isError ? "failed" : "loading";
}

/** The seasons the archive holds plus the league's own. Until the member picks one, shared/hosted/seasonView decides
 *: the last completed season only while the league has no season under way. `selected` is null while
 *  that decision waits on a read, so the tab draws neither season yet; `podiumAhead` says whether its placeholder
 *  takes the podium's shape meanwhile (placeholderShowsPast, from the list once it lands, else the `hint`). The seasons
 *  come from the League History list (GET /history/seasons, Oct 14 2026), whose rows carry the same season, detail and
 *  in-progress flag.
 */
export function useSeasonView(leagueId: string, currentSeason: number, facts: Omit<SeasonViewFacts, "past">, hint: SeasonViewHint) {
  const history = useHistorySeasons(leagueId);
  const past: SeasonChoice[] = useMemo(() => pastSeasonChoices(history.data?.seasons ?? [], currentSeason), [history.data, currentSeason]);
  const [picked, setPicked] = useState<SeasonPick | null>(null);
  const known = history.isLoading ? null : past.map((s) => s.season);
  const auto = defaultSeasonView({ ...facts, past: known });
  const selected: SeasonPick | null = picked ?? auto;
  const deciding = selected == null;
  return { past, selected, setSelected: setPicked, loaded: !!history.data, deciding, podiumAhead: deciding && placeholderShowsPast(known, hint) };
}

/** One number a side for the big score: categories won so far, or the points. */
export function bigScore(result: any, side: "a" | "b"): string {
  if (!result || result.kind === "bye") return "-";
  if (result.kind === "h2h_points") return fmtPts(Number(side === "a" ? result.a : result.b));
  return String(side === "a" ? result.wins ?? 0 : result.losses ?? 0);
}
