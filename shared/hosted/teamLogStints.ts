/**
 * Stints from the Team Log: in a season the Team Log covers,
 * who held each player, and when he left, comes from the day-by-day rosters
 * instead of the rebuilt replay. That moves flip and drop timing and the
 * report's Who Held Them chart onto the real rosters.
 *
 * Inside a covered stretch (Opening Day through the last day read) the rebuilt
 * stints are cut away and the log's holds go in; the offseasons and any season
 * the log does not cover keep the rebuilt stints. A hold borrows how it began
 * and ended (draft, trade, drop, and the move's key) from the rebuilt stint
 * that begins or ends within two days of it, and within a day and a half its
 * exact time too (so a trade lands at the trade, not at midnight); otherwise
 * a mid-season start is an add and a mid-season end a drop. Only Yahoo seasons: a native season's
 * rebuilt stints already are its real roster history.
 */
import type { Stint } from "./tradeHistoryStints";
import { dateAt, dayIndex, holdsOf, type TeamLogSeason } from "./teamLog";

const DAY = 86_400_000;
const at0 = (date: string) => `${date.slice(0, 10)}T00:00:00.000Z`;
const near = (a: string | null, b: string, days = 2) => a != null && Math.abs(Date.parse(a) - Date.parse(b)) <= days * DAY;

export interface CoveredSeason { row: TeamLogSeason; through: string }

export function overlayTeamLog(stints: Stint[], covered: CoveredSeason[]): Stint[] {
  let out = stints.map((s) => ({ ...s }));
  for (const { row, through } of covered) {
    if (row.source !== "yahoo" || !row.segs.length) continue;
    const S = at0(row.window.start), T = at0(dateAt(through, 1));
    const lastDay = dayIndex(row.window.start, through);
    const inside = (s: Stint) => Date.parse(s.from) < Date.parse(T) && (s.to == null || Date.parse(s.to) > Date.parse(S));
    const rebuilt = new Map<string, Stint[]>();
    for (const s of out) if (inside(s)) (rebuilt.get(s.ref) ?? rebuilt.set(s.ref, []).get(s.ref)!).push(s);

    // Cut the covered stretch out of the rebuilt stints.
    const kept: Stint[] = [];
    for (const s of out) {
      if (!inside(s)) { kept.push(s); continue; }
      if (s.from < S) kept.push({ ...s, to: S, out: "offseason", outKey: null });
      if (s.to == null || Date.parse(s.to) > Date.parse(T)) kept.push({ ...s, from: T, via: "carry", inKey: null, gap: undefined });
    }

    // The log's holds, dated to the day.
    for (const h of holdsOf(row)) {
      const ref = row.players[h.p]?.ref, owner = row.owners[h.o];
      if (!ref || !owner) continue;
      const from = at0(dateAt(row.window.start, h.from));
      const reachesEnd = h.to >= lastDay;
      const to = reachesEnd ? T : at0(dateAt(row.window.start, h.to + 1));
      const mine = (rebuilt.get(ref) ?? []).filter((s) => s.owner === owner);
      const began = mine.find((s) => near(s.from, from));
      const ended = reachesEnd ? null : mine.find((s) => s.to != null && near(s.to, to));
      // A move's own timestamp beats midnight: the log gives a trade day to the team that sent him.
      kept.push({
        ref, owner, from: began && near(began.from, from, 1.5) && began.from > S ? began.from : from,
        to: ended?.to && near(ended.to, to, 1.5) ? ended.to : to,
        via: began?.via ?? (h.from === 0 ? "carry" : "add"), inKey: began?.inKey ?? null,
        out: reachesEnd ? "offseason" : ended?.out ?? "drop", outKey: reachesEnd ? null : ended?.outKey ?? null,
      });
    }
    out = kept;
  }
  return out;
}
