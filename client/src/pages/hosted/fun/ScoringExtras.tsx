/**
 * Scoring extras on the league screens (Fantrax parity, Sep 26 2026): the
 * league median game, optimal lineup and bench points, and the commissioner's
 * excluded games and dates editor.
 */
import { resultAdjustmentNote } from "@shared/hosted/commishOverrides";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtPts, fmtDayYear } from "./AppShell";
import { Field, inputCls, smallInputCls } from "./Sheet";
import { gamesMinimumLine, ipMinimumLine, medianSideLine, zeroZeroLine, OPTIMAL_NOTE, type GameExclusion } from "@shared/hosted/scoringExtras";
import { tiebreakLine } from "@shared/hosted/bracket";
import { isPointsFormat } from "@shared/hosted/scoringFormats";

/** A W-L-T line, the tie only when there is one. */
export const wltText = (r: { w: number; l: number; t: number } | null | undefined) => (r ? `${r.w}-${r.l}${r.t ? `-${r.t}` : ""}` : "-");

/** Season optimal lineup and bench points per team, for points leagues with daily lineups. Empty otherwise. */
export function useBenchPoints(leagueId: string, format: string | undefined) {
  const on = isPointsFormat(format);
  const q = useQuery<{ rows: { franchiseId: string; actual: number; optimal: number; bench: number }[] | null }>({ queryKey: [`/api/hosted/leagues/${leagueId}/bench-points`], enabled: on, staleTime: 5 * 60_000 });
  const rows = q.data?.rows ?? null;
  const map = new Map((rows ?? []).map((r) => [r.franchiseId, r]));
  return { ready: on && !!rows, map };
}

/**
 * The strip under the score: each side's game against the league median, the optimal lineup and the
 * points left on the bench, and a note when a staff fell under the weekly innings minimum. Nothing
 * shows when the league uses none of them.
 */
export function MatchupExtras({ result, optimal, aName, bName, pad, playoff = false }: { result: any; optimal: any; aName: string; bName: string | null; pad: string; playoff?: boolean }) {
  const med = result?.median;
  const ip = result?.ipMinimum;
  const games = result?.gamesMinimum;
  const rows: { label: string; a: string | null; b: string | null }[] = [];
  if (med) rows.push({ label: "vs Median", a: medianSideLine(med.a), b: medianSideLine(med.b) });
  if (optimal?.a) {
    rows.push({ label: "Optimal", a: fmtPts(Number(optimal.a.optimal)), b: optimal.b ? fmtPts(Number(optimal.b.optimal)) : null });
    rows.push({ label: "Bench Pts", a: fmtPts(Number(optimal.a.bench)), b: optimal.b ? fmtPts(Number(optimal.b.bench)) : null });
  }
  const ipLine = ipMinimumLine(ip, aName, bName);
  const gamesLine = gamesMinimumLine(games, aName, bName);
  const zeroZero = zeroZeroLine(result);
  const tiebreak = tiebreakLine(result, aName, bName, playoff);
  const adjusted = resultAdjustmentNote(result, aName, bName);
  if (rows.length === 0 && !ip && !games && !zeroZero && !tiebreak && !adjusted) return null;
  return (
    <div className={`${pad} pb-2`}>
      {adjusted && <div className="mb-1.5 text-[12px] font-semibold">{adjusted}</div>}
      {rows.length > 0 && (
        <div className="rounded-md border border-border text-[12.5px]">
          <div className="grid grid-cols-[minmax(0,1fr)_88px_minmax(0,1fr)] gap-2 border-b border-border px-3 py-1.5 text-[11px] font-bold text-muted-foreground">
            <span className="[overflow-wrap:anywhere]">{aName}</span><span className="text-center" /><span className="text-right [overflow-wrap:anywhere]">{bName ?? "Bye"}</span>
          </div>
          {rows.map((r) => (
            <div key={r.label} className="grid grid-cols-[minmax(0,1fr)_88px_minmax(0,1fr)] items-baseline gap-2 border-b border-border/60 px-3 py-1.5 last:border-b-0">
              <span className="tabular-nums">{r.a ?? "-"}</span>
              <span className="text-center text-[11px] font-bold text-muted-foreground">{r.label}</span>
              <span className="text-right tabular-nums">{r.b ?? "-"}</span>
            </div>
          ))}
        </div>
      )}
      {ipLine && <div className="mt-1.5 text-[11px] text-muted-foreground">{ipLine}</div>}
      {gamesLine && <div className="mt-1.5 text-[11px] text-muted-foreground">{gamesLine}</div>}
      {zeroZero && <div className="mt-1.5 text-[11px] text-muted-foreground">{zeroZero}</div>}
      {tiebreak && <div className="mt-1.5 text-[11px] text-muted-foreground">{tiebreak}</div>}
      {optimal?.a && <div className="mt-1.5 text-[11px] text-muted-foreground">{OPTIMAL_NOTE}</div>}
    </div>
  );
}

/**
 * Commissioner editor for games and dates that never count (settings.scoring.excludeGames). Whole dates,
 * or single games picked from that day's schedule (or typed as MLB game ids). Saving re-scores the
 * finished weeks the change touches.
 */
export function ExcludedGamesEditor({ leagueId, value, onChange }: { leagueId: string; value: GameExclusion; onChange: (v: GameExclusion) => void }) {
  const [day, setDay] = useState("");
  const [typed, setTyped] = useState("");
  const games = useQuery<{ games: { gamePk: number; away: string | null; home: string | null; status: string }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/scoring/games?date=${day}`], enabled: /^\d{4}-\d{2}-\d{2}$/.test(day) });
  const addDate = () => { if (/^\d{4}-\d{2}-\d{2}$/.test(day) && !value.dates.includes(day)) onChange({ ...value, dates: [...value.dates, day].sort() }); };
  const toggleGame = (pk: number) => onChange({ ...value, gamePks: value.gamePks.includes(pk) ? value.gamePks.filter((x) => x !== pk) : [...value.gamePks, pk] });
  const addTyped = () => {
    const ids = typed.split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0 && !value.gamePks.includes(n));
    if (ids.length) onChange({ ...value, gamePks: [...value.gamePks, ...ids] });
    setTyped("");
  };
  const chip = "inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[12px]";
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date" hint="Pick a day, then leave out the whole day or single games from its schedule.">
          <div className="flex gap-2">
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={inputCls} />
            <button type="button" onClick={addDate} disabled={!day || value.dates.includes(day)} className="h-10 shrink-0 rounded-md border border-border px-3 text-[12px] font-bold disabled:opacity-50">Exclude Date</button>
          </div>
        </Field>
        <Field label="Game IDs" hint="MLB game ids, separated by commas, for a game the schedule does not list.">
          <div className="flex gap-2">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="778123" className={inputCls} />
            <button type="button" onClick={addTyped} disabled={!typed.trim()} className="h-10 shrink-0 rounded-md border border-border px-3 text-[12px] font-bold disabled:opacity-50">Add</button>
          </div>
        </Field>
      </div>
      {day && (
        <div>
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Games on {fmtDayYear(day)}</div>
          {games.isLoading ? <div className="text-[12px] text-muted-foreground">Loading.</div>
            : (games.data?.games ?? []).length === 0 ? <div className="text-[12px] text-muted-foreground">No games on the schedule for this day.</div>
            : (
              <div className="flex flex-wrap gap-1.5">
                {games.data!.games.map((g) => {
                  const on = value.gamePks.includes(g.gamePk);
                  return <button key={g.gamePk} type="button" onClick={() => toggleGame(g.gamePk)} className={`rounded-md border px-2.5 py-1.5 text-[12px] ${on ? "border-primary bg-primary/10 font-bold text-primary" : "border-border"}`} title={`Game ${g.gamePk}, ${g.status}`}>{g.away ?? "?"} at {g.home ?? "?"}{on ? ", excluded" : ""}</button>;
                })}
              </div>
            )}
        </div>
      )}
      {(value.dates.length > 0 || value.gamePks.length > 0) ? (
        <div>
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Excluded</div>
          <div className="flex flex-wrap gap-1.5">
            {value.dates.map((d) => <span key={d} className={chip}>{fmtDayYear(d)}<button type="button" aria-label={`Count ${d} again`} onClick={() => onChange({ ...value, dates: value.dates.filter((x) => x !== d) })} className={`${smallInputCls} h-6 border-0 px-1 font-bold text-primary`}>Remove</button></span>)}
            {value.gamePks.map((pk) => <span key={pk} className={chip}>Game {pk}<button type="button" aria-label={`Count game ${pk} again`} onClick={() => toggleGame(pk)} className={`${smallInputCls} h-6 border-0 px-1 font-bold text-primary`}>Remove</button></span>)}
          </div>
        </div>
      ) : <div className="text-[12px] text-muted-foreground">Every game counts.</div>}
    </div>
  );
}
