import { fmtCatScore, fmtPts } from "./numbers";
import { slotCode } from "@shared/hosted/rosterSlots";
import { periodRecord } from "@shared/hosted/matchupOrder";
/**
 * Pure helpers for the roster-first My Team tab (usability plan piece 2):
 * collapsing open reserve spots into one line, and picking the matchup the
 * one-line week strip shows for a team.
 */

export type OpenRow<T> = T & { open?: number };

/**
 * Consecutive empty bench, IR and MiLB rows fold into one row that says how
 * many spots are open; empty starting slots stay one per slot so a hole in
 * the lineup is still visible.
 */
export function collapseOpenRows<T extends { slot: string; player: unknown | null; key: string }>(rows: T[]): OpenRow<T>[] {
  const out: OpenRow<T>[] = [];
  const foldable = new Set(["BN", "IR", "IR60", "NA", "TAXI", "MiLB", "RES"]);
  for (const r of rows) {
    const last = out[out.length - 1];
    if (!r.player && foldable.has(r.slot) && last && !last.player && last.slot === r.slot) { last.open = (last.open ?? 1) + 1; continue; }
    out.push(!r.player && foldable.has(r.slot) ? { ...r, open: 1 } : { ...r });
  }
  return out;
}

export function openLabel(slot: string, n: number): string {
  // The bench is elastic and only shows its open spot while a move is on, so the line says what landing there does.
  if (slot === "BN") return "Adds a bench spot";
  return n === 1 ? `1 open ${slotCode(slot)} spot` : `${n} open ${slotCode(slot)} spots`;
}

/**The bench never shows an open spot on its own; it is elastic, so
 * it is always full. While a player is being moved (tapped or dragged) the
 * bench grows one open spot for him, but only in his own group (a hitter's
 * spot does not appear under the pitchers) and only if he is not on the
 * bench already. A locked player cannot move, so he gets no spot either.
 */
export function showOpenBench(active: { playerId: string; locked?: boolean } | null | undefined, group: { playerId: string }[], bench: { playerId: string }[]): boolean {
  if (!active || active.locked) return false;
  if (!group.some((p) => p.playerId === active.playerId)) return false;
  return !bench.some((p) => p.playerId === active.playerId);
}

type Matchup = { id: string; week: number; franchiseA: string; franchiseB: string | null; startsOn: string; endsOn: string; status: string; result?: any };
type Live = { week: number; matchups: { id: string; result?: any }[] } | null | undefined;

export type WeekStripData = {
  matchup: Matchup & { live?: boolean };
  week: number;
  opponentId: string | null;
  mine: string;
  theirs: string;
  /** One number a side for the desktop scoreboard: categories won so far, or the points. */
  myScore: string;
  theirScore: string;
  /** Several opponents a period: the team's games this week, and its record across them. */
  games?: number;
  record?: { w: number; l: number; t: number; games: number };
  kind: "categories" | "points";
  state: "live" | "final" | "preview" | "bye";
};

const pts = fmtPts;

/**
 * The week the Matchups tab opens on: the week whose window holds
 * today, else the next week not yet scored, else the last week on the
 * schedule. Before this the tab opened on week 1 whatever the date.
 */
export function currentWeekOf(matchups: { week: number; startsOn: string; endsOn: string; status: string }[], today: string): number | null {
  if (!matchups.length) return null;
  const now = matchups.find((m) => m.startsOn <= today && today <= m.endsOn);
  if (now) return now.week;
  const next = [...matchups].filter((m) => m.status !== "final" && m.startsOn > today).sort((a, b) => a.week - b.week)[0];
  if (next) return next.week;
  return Math.max(...matchups.map((m) => m.week));
}

/**
 * The matchup the week strip shows for `fid`: the one whose window holds
 * today, else the next unscored one, else the last one played. Live tallies
 * from the scoreboard replace the stored result while the week runs.
 */
export function currentMatchupFor(matchups: Matchup[], live: Live, fid: string, today: string, eachCategory = false): WeekStripData | null {
  const mine = matchups.filter((m) => m.franchiseA === fid || m.franchiseB === fid).sort((a, b) => a.week - b.week);
  if (!mine.length) return null;
  const m = mine.find((x) => x.startsOn <= today && today <= x.endsOn) ?? mine.find((x) => x.status !== "final" && x.startsOn > today) ?? mine[mine.length - 1];
  const lv = live && live.week === m.week ? live.matchups.find((x) => x.id === m.id) : null;
  const merged: Matchup & { live?: boolean } = m.status !== "final" && lv?.result ? { ...m, result: lv.result, live: true } : { ...m };
  const iAmA = m.franchiseA === fid;
  const opponentId = iAmA ? m.franchiseB : m.franchiseA;
  const r = merged.result;
  let my = "", their = "", myScore = "", theirScore = "";
  const kind: WeekStripData["kind"] = r?.kind === "h2h_points" ? "points" : "categories";
  if (r && r.kind !== "bye") {
    if (r.kind === "h2h_points") { my = pts(Number(iAmA ? r.a : r.b)); their = pts(Number(iAmA ? r.b : r.a)); myScore = my; theirScore = their; }
    else {
      my = fmtCatScore(r, iAmA ? "a" : "b"); their = fmtCatScore(r, iAmA ? "b" : "a");
      // Categories won so far, one number a side; A's losses are B's wins.
      myScore = String(iAmA ? r.wins ?? 0 : r.losses ?? 0); theirScore = String(iAmA ? r.losses ?? 0 : r.wins ?? 0);
    }
  }
  // Several opponents a period: the week's other games for this team, live tallies folded in, and the record across them.
  const weekGames = mine.filter((x) => x.week === m.week && x.franchiseB).map((x) => {
    const l = live && live.week === x.week ? live.matchups.find((y) => y.id === x.id) : null;
    return x.status !== "final" && l?.result ? { ...x, result: l.result } : x;
  });
  const several = weekGames.length > 1;
  const state: WeekStripData["state"] = !m.franchiseB ? "bye" : m.status === "final" ? "final" : merged.live ? "live" : "preview";
  const base = { matchup: merged, week: m.week, opponentId, mine: my, theirs: their, myScore, theirScore, kind, state };
  return several ? { ...base, games: weekGames.length, record: periodRecord(weekGames, fid, eachCategory) } : base;
}
