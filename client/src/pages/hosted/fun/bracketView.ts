/**
 * The playoff bracket's words and groups (PlayoffBracket.tsx), as plain functions so the website panel and the hosted
 * phone Matchups tab print the same thing: the intro before the first round, the champion's side line, a round's
 * groups (the main bracket, Consolation, each place game or bracket, Toilet Bowl) and a pairing's status line.
 */
import { roundWeeksLine } from "@shared/hosted/scoringPeriods";
import { toiletBowlFormatOf, TOILET_BOWL_RULE } from "@shared/hosted/bracket";
import { ordinal, plural } from "@shared/hosted/ordinal";
import { playoffTieSentence } from "@shared/hosted/standings";

/** What the bracket's marks mean, for the League tab's "i". */
export const BRACKET_INFO = "The number beside a team is its seed. Open a game to see the matchup.";

/** A placement group's heading: one game decides the place outright; more games are that group's semifinals. */
export const placeLabel = (place: number, games: number) => (games === 1 ? `${ordinal(place)} Place Game` : `${ordinal(place)} Place Bracket`);

/** Before the first round: how the playoffs run and when they start. Null once a round exists. */
export function bracketIntro(data: any, fmtDay: (iso: string) => string): string | null {
  if ((data?.rounds ?? []).length > 0) return null;
  const cfg = data.config ?? {};
  const teams = Number(cfg.teams ?? 0);
  return `Playoffs: ${plural(teams, "team")}, ${roundWeeksLine({ ...cfg, teams })}${cfg.consolation ? ", with a consolation bracket" : ""}${cfg.toiletBowl ? `, ${TOILET_BOWL_RULE[toiletBowlFormatOf(data)].phrase}` : ""}${cfg.placement === "third" ? ", a third-place game" : cfg.placement === "all" ? ", placement games for every place" : ""}. They start ${data.startsOn ? `on ${fmtDay(data.startsOn)}` : "after the last regular-season week"} once every regular-season week is final${data.regularOpen ? ` (${plural(data.regularOpen, "matchup")} still to score)` : ""}. ${playoffTieSentence(data.tiebreakers ?? [], data.format)}${data.datesNote ? ` ${data.datesNote}` : ""}`;
}

/** The bracket's size as a card head says it: "4 Teams, 1 Week per Round", or "6 Teams, Rounds of 1, 1 and 2 Weeks". */
export function bracketShapeLine(cfg: { teams: number; weeksPerRound?: unknown; roundWeeks?: unknown }): string {
  return `${plural(cfg.teams, "Team")}, ${roundWeeksLine(cfg).replace(/ a round$/, " per Round").replace(/^rounds/, "Rounds").replace(/\bweek/, "Week")}`;
}

/** Side brackets: placement finishes past second, and the toilet bowl loser. */
export function bracketPlaceLine(data: any, fname: (id: string) => string): string {
  const places: Record<string, number> = data?.places ?? {};
  return [
    ...Object.entries(places).filter(([, n]) => n >= 3).sort((a, b) => a[1] - b[1]).map(([fid, n]) => `${ordinal(n)}: ${fname(fid)}`),
    data?.toiletBowlLoser ? `Toilet Bowl: ${fname(data.toiletBowlLoser)}` : "",
    // Dec 5 2026: a winner-moves-on toilet bowl names its winner, place 1 (playoffEngine.ts toiletPlaces).
    ...Object.entries((data?.toiletPlaces ?? {}) as Record<string, number>).filter(([, n]) => n === 1).map(([fid]) => `Toilet Bowl Winner: ${fname(fid)}`),
  ].filter(Boolean).join(" · ");
}

export interface BracketGroup { key: string; label: string | null; matchups: any[] }

/** A round's matchups in groups, in the bracket's order: the main bracket (no label), Consolation, the place games
 *  by place, then Toilet Bowl. Empty groups are left out, except the main bracket. */
export function bracketGroups(ms: any[]): BracketGroup[] {
  const placeKeys = Array.from(new Set<string>(ms.map((m: any) => String(m.bracket ?? "")).filter((b: string) => /^place\d+$/.test(b)))).sort((x, y) => Number(x.slice(5)) - Number(y.slice(5)));
  const cons = ms.filter((m: any) => m.bracket === "consolation");
  const toilet = ms.filter((m: any) => m.bracket === "toilet");
  return [
    { key: "main", label: null, matchups: ms.filter((m: any) => !m.bracket) },
    ...(cons.length ? [{ key: "consolation", label: "Consolation", matchups: cons }] : []),
    ...placeKeys.map((b) => { const g = ms.filter((m: any) => m.bracket === b); return { key: b, label: placeLabel(Number(b.slice(5)), g.length), matchups: g }; }),
    ...(toilet.length ? [{ key: "toilet", label: "Toilet Bowl", matchups: toilet }] : []),
  ];
}

/** A pairing's line under the names: Final, Live, or its dates. */
export const bracketStatusLine = (m: any, fmtDay: (iso: string) => string) => (m.status === "final" ? "Final" : m.live ? "Live" : `${fmtDay(m.startsOn)} to ${fmtDay(m.endsOn)}`);
