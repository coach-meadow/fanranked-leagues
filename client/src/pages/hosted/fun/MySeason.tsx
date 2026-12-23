/**
 * The phone Schedule view: one row per week from the viewer's side.
 * Week number, the opponent with avatar and place, the score read from my side, and a W, L or T tile once the
 * week is final. The live week sits on the green tint. Playoff rounds I am not in yet read "If you qualify".
 * Tapping a row jumps the This Week view to that week, where every matchup that week is listed.
 */
import { Avatar, etToday, fmtDay, ordinal, fmtPts, fmtRecord, rowKeys } from "./AppShell";
import { NO_SCHEDULE_LINE } from "@shared/hosted/seasonSchedule";
import { isTeamGame, periodLetter, periodRecord } from "@shared/hosted/matchupOrder";

type D = { matchups: any[]; live?: any; rows: any[]; fname: (id: string) => string; flogo: (id: string) => string | null | undefined };

const shortDay = (d?: string | null) => (d ? fmtDay(d).replace(/^\w+, /, "") : "");

/** My side of a result: mine, theirs and ties for categories; mine and theirs for points. */
function mySide(r: any, meIsA: boolean): { my: number; th: number; ties: number; points: boolean } | null {
  if (!r || r.kind === "bye") return null;
  if (r.kind === "h2h_points") { const a = Number(r.a ?? 0), b = Number(r.b ?? 0); return { my: meIsA ? a : b, th: meIsA ? b : a, ties: 0, points: true }; }
  const w = Number(r.wins ?? 0), l = Number(r.losses ?? 0);
  return { my: meIsA ? w : l, th: meIsA ? l : w, ties: Number(r.ties ?? 0), points: false };
}

/** One week of the viewer's season, as MySeason draws it (the hosted phone's Standings Schedule view reads the same rows). */
export interface MySeasonRow { w: number; first: any; m: any; opp: string | null; s: ReturnType<typeof mySide>; done: boolean; res: "W" | "L" | "T" | null; started: boolean; live: boolean; multi: { games: number; rec: ReturnType<typeof periodRecord>; res: "W" | "L" | "T" | null } | null }

/** The viewer's season a row a week, with the won-lost-tied tally of finished weeks and the opponent's place (rankOf). */
export function mySeasonRows(d: Pick<D, "matchups" | "live" | "rows">, myFranchiseId: string): { rows: MySeasonRow[]; wins: number; losses: number; ties: number; rankOf: Map<string, number> } {
  const weeks = Array.from(new Set(d.matchups.map((m: any) => Number(m.week)))).sort((a, b) => a - b);
  const rankOf = new Map<string, number>(d.rows.map((r: any, i: number) => [r.franchiseId, i + 1]));
  const liveWeek = d.live?.week;
  const liveById = new Map<string, any>(((d.live?.matchups as any[] | undefined) ?? []).map((x: any) => [x.id, x]));
  // The league clock (Eastern, or a sample league's frozen day), as the server reads a week: the UTC date says Monday from 8 PM Sunday.
  const today = etToday();
  let wins = 0, losses = 0, ties = 0;
  const rows = weeks.map((w) => {
    const all = d.matchups.filter((m: any) => Number(m.week) === w);
    const first = all[0];
    // Several opponents a period: the viewer's games this week, live tallies folded in.
    const games = all.filter((m: any) => m.franchiseB && isTeamGame(m, myFranchiseId)).map((m: any) => {
      const l = m.status !== "final" && liveWeek === w ? liveById.get(m.id) : null;
      return l?.result ? { ...m, result: l.result, live: true } : m;
    });
    if (games.length > 1) {
      // Every finished game counts toward the season record, whether or not the week is over.
      const fin = periodRecord(games.filter((m: any) => m.status === "final"), myFranchiseId, false);
      wins += fin.w; losses += fin.l; ties += fin.t;
      const done = games.every((m: any) => m.status === "final");
      const started = !!first?.startsOn && String(first.startsOn).slice(0, 10) <= today;
      const multi = { games: games.length, rec: periodRecord(games, myFranchiseId, false), res: done ? periodLetter(games, myFranchiseId) : null };
      return { w, first, m: games[0], opp: null as string | null, s: null as ReturnType<typeof mySide>, done, res: multi.res, started, live: !done && started, multi };
    }
    const raw = all.find((m: any) => m.franchiseA === myFranchiseId || m.franchiseB === myFranchiseId) ?? null;
    const lv = raw && raw.status !== "final" && liveWeek === w ? liveById.get(raw.id) : null;
    const m = raw && lv?.result ? { ...raw, result: lv.result, live: true } : raw;
    const meIsA = !!m && m.franchiseA === myFranchiseId;
    const opp: string | null = m ? (meIsA ? m.franchiseB : m.franchiseA) : null;
    const s = m ? mySide(m.result, meIsA) : null;
    const done = !!m && m.status === "final";
    // The W/L/T rule weekLetter (shared/hosted/matchupOrder.ts) owns. Not switched yet: mySide reads a missing points
    // side as 0 (a loss or a win), weekLetter reads it as NaN (a tie), so moving this is a behaviour-change PR.
    const res: "W" | "L" | "T" | null = done && s ? (s.my > s.th ? "W" : s.my < s.th ? "L" : "T") : null;
    if (res === "W") wins++; else if (res === "L") losses++; else if (res === "T") ties++;
    const started = !!first?.startsOn && String(first.startsOn).slice(0, 10) <= today;
    return { w, first, m, opp, s, done, res, started, live: !done && started && !!m && !!s, multi: null };
  });
  return { rows, wins, losses, ties, rankOf };
}

export function MySeason({ d, myFranchiseId, onTeam, onWeek, recent, onAll }: { d: D; myFranchiseId: string; onTeam?: (id: string) => void; onWeek?: (week: number) => void; /** The desktop League rail: the last few weeks through next week, not the whole season. */ recent?: number; onAll?: () => void }) {
  const { rows, wins, losses, ties, rankOf } = mySeasonRows(d, myFranchiseId);
  if (rows.length === 0) return <div className="px-4 py-4 text-[13px] text-muted-foreground">{NO_SCHEDULE_LINE}</div>;
  const liveRow = rows.find((r) => r.live);
  const cur = Math.max(0, rows.findIndex((r) => !r.done) < 0 ? rows.length - 1 : rows.findIndex((r) => !r.done));
  const shown = recent ? rows.slice(Math.max(0, cur - recent + 1), cur + 2) : rows;
  const tile = (res: "W" | "L" | "T") => (
    <span className={`inline-flex h-[26px] w-[26px] items-center justify-center rounded-md text-[12px] font-bold ${res === "W" ? "bg-primary/10 text-primary" : res === "L" ? "bg-secondary/10 text-secondary" : "bg-muted text-muted-foreground"}`}>{res}</span>
  );
  return (
    <div>
      <div className="flex items-baseline justify-between px-4 pb-1.5 pt-3">
        <span className="font-display text-[20px] leading-none">My Season</span>
        <span className="text-[11px] text-muted-foreground">{wins}-{losses}-{ties}{liveRow ? ` · week ${liveRow.w} live` : ""}</span>
      </div>
      {shown.map(({ w, first, m, opp, s, done, res, started, live, multi }) => {
        const round = first?.playoffRound ? Number(first.playoffRound) : 0;
        const label = round ? `P${round}` : `W${w}`;
        if (multi && m) {
          return (
            <div key={w} {...(onWeek ? rowKeys(() => onWeek(w)) : {})} className={`grid cursor-pointer items-center gap-2.5 border-b border-border/60 px-4 py-2.5 ${live ? "bg-primary/[0.08]" : ""}`} style={{ gridTemplateColumns: "44px minmax(0,1fr) auto" }}>
              <div>
                <div className="font-display text-[22px] leading-none">{label}</div>
                <div className="text-[10px] leading-tight text-muted-foreground">{shortDay(m.startsOn)}</div>
              </div>
              <div className="min-w-0"><div className="text-[14px] font-semibold leading-[1.15]">Against {multi.games} Opponents</div><div className="text-[11px] leading-[1.15] text-muted-foreground">{done ? "Final" : live ? "In progress" : "Upcoming"}</div></div>
              <div className="flex items-center gap-2">
                {multi.rec.games > 0 ? <span className="font-display text-[22px] leading-none tabular-nums text-secondary">{fmtRecord(multi.rec)}</span> : <span className="text-[11px] text-muted-foreground">{shortDay(m.startsOn)} to {shortDay(m.endsOn)}</span>}
                {multi.res ? tile(multi.res) : <span className="w-[26px]" aria-hidden />}
              </div>
            </div>
          );
        }
        if (!m || !opp) {
          // No matchup for me this week: a bye, or a playoff round I am not in.
          const note = round ? (started ? "Not in this round" : "If you qualify") : "Bye";
          return (
            <div key={w} {...(onWeek ? rowKeys(() => onWeek(w)) : {})} className="grid cursor-pointer items-center gap-2.5 border-b border-border/60 px-4 py-2.5 text-muted-foreground" style={{ gridTemplateColumns: "44px minmax(0,1fr) auto" }}>
              <div className="font-display text-[22px] leading-none">{label}</div>
              <div className="min-w-0"><div className="text-[14px] font-semibold text-foreground">{round ? `Playoffs, Round ${round}` : "Bye"}</div><div className="text-[11px]">{first ? `${fmtDay(first.startsOn)} to ${fmtDay(first.endsOn)}` : ""}</div></div>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold">{note}</span>
            </div>
          );
        }
        const name = d.fname(opp);
        const initials = name.split(" ").map((x: string) => x[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "FR";
        const score = s ? (s.points ? `${fmtPts(s.my)} to ${fmtPts(s.th)}` : `${s.my}-${s.th}-${s.ties}`) : "";
        const state = done ? "Final" : live ? "In progress" : "Upcoming";
        return (
          <div key={w} {...(onWeek ? rowKeys(() => onWeek(w)) : {})} className={`grid cursor-pointer items-center gap-2.5 border-b border-border/60 px-4 py-2.5 ${live ? "bg-primary/[0.08]" : ""}`} style={{ gridTemplateColumns: "44px 28px minmax(0,1fr) auto" }}>
            <div>
              <div className="font-display text-[22px] leading-none">{label}</div>
              <div className="text-[10px] leading-tight text-muted-foreground">{shortDay(m.startsOn)}</div>
            </div>
            <Avatar text={initials} src={d.flogo(opp)} size={28} title={name} teamId={opp} />
            <div className="min-w-0">
              <button type="button" onClick={(e) => { e.stopPropagation(); onTeam?.(opp); }} className="block w-full text-left text-[14px] font-semibold leading-[1.15] text-primary [overflow-wrap:anywhere]">{name}</button>
              <div className="text-[11px] leading-[1.15] text-muted-foreground">{rankOf.has(opp) ? `${ordinal(rankOf.get(opp)!)} · ` : ""}{state}</div>
            </div>
            <div className="flex items-center gap-2">{/* the tile slot stays so every score lines up */}
              {score ? <span className="font-display text-[22px] leading-none tabular-nums text-secondary">{score}</span> : <span className="text-[11px] text-muted-foreground">{shortDay(m.startsOn)} to {shortDay(m.endsOn)}</span>}
              {res ? tile(res) : <span className="w-[26px]" aria-hidden />}
            </div>
          </div>
        );
      })}
      <div className="px-4 py-2 text-[11px] text-muted-foreground">Scores read from your side. Tap a week for every matchup that week.</div>
      {recent && onAll && shown.length < rows.length && <button type="button" onClick={onAll} className="block w-full px-4 py-2 text-left text-[12px] font-semibold text-primary hover:underline">All {rows.length} Weeks <span aria-hidden>›</span></button>}
    </div>
  );
}
