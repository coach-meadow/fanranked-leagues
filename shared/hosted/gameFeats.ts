/**
 * Game feats: 0/1 stats per player per game, set at ingest
 * from that game's line or its play-by-play, and only for 2027 games and
 * later (EXTENDED_BOX_FROM_SEASON). Pure rules; the fetches live in
 * server/hosted/scoring/ingest.ts.
 */
import type { StatLine } from "./scoringFormats";

/** Feats read from one player's line for one game (ledger keys in, ledger keys out; only feats earned are present). */
export function lineFeats(line: StatLine): StatLine {
  const g = (k: string) => Number(line[k] ?? 0) || 0;
  const out: StatLine = {};
  // Hitting
  const singles = g("H") - g("2B") - g("3B") - g("HR");
  if (g("H") >= 2) out.MHG = 1;
  if (singles >= 1 && g("2B") >= 1 && g("3B") >= 1 && g("HR") >= 1) out.CYC = 1;
  // Pitching
  if (g("W") >= 1 && g("GS") === 0) out.RW = 1;
  if (g("CG") >= 1 && g("H_P") === 0) out.NH = 1;
  if (g("CG") >= 1 && g("OUTS") >= 27 && g("TBF") === g("OUTS") && g("H_P") === 0 && g("BB_P") === 0 && g("HBP_P") === 0) out.PG = 1;
  if (qualityAppearance(g("OUTS"), g("ER"))) out.QA = 1;
  if (fiveInningQualityAppearance(g("OUTS"), g("ER"))) out.QA3 = 1;
  return out;
}

/**
 * A quality appearance: an outing of any length, a start
 * or in relief, that kept the runs down for its innings. The more outs, the more earned runs it may carry: none over
 * 1 1/3 to 2 1/3 innings, one over 2 2/3 to 5, two over 5 1/3 to 7 2/3, three over 8 or more. Innings are counted in
 * outs, as the ledger keeps them. The bands are the ones Fantrax's Scoring Glossary gives, so a league that moves
 * keeps its count.
 */
export function qualityAppearance(outs: number, earnedRuns: number): boolean {
  if (outs >= 24) return earnedRuns <= 3;
  if (outs >= 16 && outs <= 23) return earnedRuns <= 2;
  if (outs >= 8 && outs <= 15) return earnedRuns <= 1;
  if (outs >= 4 && outs <= 7) return earnedRuns === 0;
  return false;
}

/**
 * A five-inning quality appearance (Fantrax's Quality Appearances 3): five innings or more at an earned run average of
 * 4.50 or better for the outing. 4.50 is one earned run for every two innings, so the test is six outs a run.
 */
export function fiveInningQualityAppearance(outs: number, earnedRuns: number): boolean {
  return outs >= 15 && earnedRuns * 6 <= outs;
}

/** The fields of a statsapi play-by-play play the feats read. */
export interface PbpPlay {
  result?: { eventType?: string | null; rbi?: number | null; homeScore?: number | null; awayScore?: number | null } | null;
  about?: { halfInning?: string | null; inning?: number | null; isComplete?: boolean | null } | null;
  matchup?: { batter?: { id?: number | null } | null; pitcher?: { id?: number | null } | null } | null;
}

const HIT_EVENTS = new Set(["single", "double", "triple", "home_run"]);

/**
 * Feats from a FINAL game's plays, by player mlbamId. A grand slam is a home
 * run with 4 RBI. A walk-off hit is the game's last play, a hit in the bottom
 * of the 9th or later that puts the home team ahead (it was tied or behind
 * before the play), credited to the batter.
 *
 * Dec 4 2026: a ground ball double play is also counted for the pitcher who
 * got it (GIDP_P, Fantrax's Grounded Into Double Plays Against). The box score's
 * pitching line has no such field, so the play-by-play is where it is read; its
 * grounded_into_double_play plays are the ones the box score counts as the
 * batter's groundIntoDoublePlay.
 */
export function playFeats(plays: readonly PbpPlay[] | null | undefined): Map<number, StatLine> {
  const out = new Map<number, StatLine>();
  const list = (plays ?? []).filter((p) => p?.about?.isComplete !== false);
  const add = (id: number | null | undefined, key: string) => {
    if (id == null) return;
    const line = out.get(id) ?? {};
    line[key] = (line[key] ?? 0) + 1;
    out.set(id, line);
  };
  for (const p of list) {
    if (p?.result?.eventType === "home_run" && Number(p.result.rbi) === 4) add(p.matchup?.batter?.id, "GSH");
    if (p?.result?.eventType === "grounded_into_double_play") add(p.matchup?.pitcher?.id, "GIDP_P");
  }
  const last = list[list.length - 1];
  if (last && HIT_EVENTS.has(String(last.result?.eventType ?? ""))) {
    const prev = list[list.length - 2];
    const homeBefore = Number(prev?.result?.homeScore ?? 0), awayBefore = Number(prev?.result?.awayScore ?? 0);
    const homeAfter = Number(last.result?.homeScore ?? 0), awayAfter = Number(last.result?.awayScore ?? 0);
    if (last.about?.halfInning === "bottom" && Number(last.about?.inning ?? 0) >= 9 && homeBefore <= awayBefore && homeAfter > awayAfter) {
      add(last.matchup?.batter?.id, "WOH");
    }
  }
  return out;
}
