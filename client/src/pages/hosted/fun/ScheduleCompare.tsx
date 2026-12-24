/**
 * Schedule Comparison: every
 * team's record under every manager's regular-season schedule, from GET /schedule-compare.
 *
 * Desktop: a heat-map matrix (record as the main line, win % small beneath; each row tinted from that team's
 * best schedule, green, to its worst, red; the real record outlined) with Avg Record and Luck columns, and a
 * Luck bar chart beside it that stacks under the matrix below 1100px.
 * Phone: My Team (three boxes, then every manager's schedule best to worst) or the Full Matrix with the team
 * column locked and the schedules sliding.
 * A league that counts each category also gets a Category Record | Matchup Record switch.
 * The hosted League tab's card is ScheduleCompareCard.tsx; the desktop drawing here is the synced leagues'.
 * All-Play: each team's weekly all-play record and the luck it shows, from the same answer
 * (shared/hosted/scheduleCompare.ts allPlay), as two columns after Luck and a line on the phone's My Team.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "./AppShell";
import { useNextLook, usePick } from "@/components/leagues/look/syncLook";
import { Seg, StatTile } from "@/components/leagues/look/kit";
import { ALL_PLAY_EXPLAINER, allPlayLine, type AllPlay } from "@shared/hosted/scheduleCompare";

/** Synced-league next look only (hosted pages never get it): the viewer's row in the kit's pale green. */
const NEXT_MINE = "!bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]";

type WLT = { w: number; l: number; t: number };
interface Summary { franchiseId: string; actual: WLT; avg: WLT; luck: number; better: number; worse: number; /** The weekly all-play record; absent from an older cached answer. */ allPlay?: AllPlay }
export interface ScheduleData {
  applicable: boolean; mode: string | null; season: number | null; seasons: number[]; source: "live" | "imported" | null;
  weeks: number[]; teams: { id: string; name: string; manager?: string | null }[];
  cells: WLT[][]; summary: Summary[]; matchupCells?: WLT[][]; matchupSummary?: Summary[];
  /** A line under the explainer (a synced league that also plays the median), and the empty-state text when set. */
  note?: string | null; emptyNote?: string | null; myTeamKey?: string | null;
}
export type Franchise = { id: string; name: string; manager?: string | null };

export const EMPTY = "Schedule Comparison fills in once the first week is final.";
export const LUCK_LINE = "Wins above or below each team's average record across every schedule.";
// Exported for the hosted phone Schedule Comparison (phone/screens/league/TablesScreen.tsx), so both read alike.
/** A won-lost-tied record's winning share, ties counted half. */
export const pct = (r: WLT) => { const g = r.w + r.l + r.t; return g ? (r.w + r.t / 2) / g : 0; };
export const rec = (r: WLT) => `${r.w}-${r.l}-${r.t}`;
export const pctText = (p: number) => `${(p * 100).toFixed(1)}%`;
/** A schedule's column name: the manager's first name. */
export const firstName = (s: string | null | undefined) => { const f = String(s ?? "").trim().split(/\s+/)[0] ?? ""; return f ? f[0].toUpperCase() + f.slice(1) : ""; };
/** Luck to one decimal with its sign ("+5.3", "-1.0"). */
export const luckText = (v: number) => { const s = Math.round(v * 10) / 10; return `${s >= 0 ? "+" : ""}${s.toFixed(1)}`; };

/** The weeks the comparison counts. */
export const weeksText = (d: ScheduleData) => `${d.season} regular season, ${d.weeks.length} ${d.weeks.length === 1 ? "week" : "weeks"}${d.source === "imported" ? ", from the league's imported history" : ""}.`;
/** A schedule's column name: the manager's first name; with no manager on record, that season's team name. A past season reads its own managers only, so a seat that changed hands is not labeled with today's manager.
 */
export function columnNames(d: ScheduleData, franchises: Franchise[]) {
  const mgr = new Map(franchises.map((f) => [f.id, f.manager ?? null]));
  return (t: ScheduleData["teams"][number]) => firstName(t.manager ?? (d.source === "imported" ? null : mgr.get(t.id))) || t.name;
}

/** Each row's tint: green toward its best schedule, red toward its worst, clear in the middle. */
export function tint(p: number, min: number, max: number): string | undefined {
  if (max - min < 1e-9) return undefined;
  const t = (p - min) / (max - min), a = Math.abs(t - 0.5) * 2 * 0.3;
  return t >= 0.5 ? `rgba(47,125,50,${a.toFixed(3)})` : `rgba(180,35,24,${a.toFixed(3)})`;
}
function Luck({ v, big = false }: { v: number; big?: boolean }) {
  const pick = usePick();
  const s = Math.round(v * 10) / 10;
  return <span className={`font-bold tabular-nums ${big ? pick("text-[15px]", "") : ""} ${s >= 0 ? pick("text-emerald-700 dark:text-emerald-400", "text-success") : pick("text-red-700 dark:text-red-400", "text-destructive")}`}>{luckText(v)}</span>;
}

export function ScheduleComparePanel({ leagueId, myFranchiseId: myProp, franchises = [], compact = false, url }: {
  leagueId: string; myFranchiseId: string | null; franchises?: Franchise[]; compact?: boolean;
  /** Hosted leagues default to /api/hosted/leagues/:id/schedule-compare. */
  url?: string;
}) {
  const [season, setSeason] = useState<number | null>(null);
  const [kind, setKind] = useState<"cat" | "mu">("cat");
  const [view, setView] = useState<"me" | "all">("me");
  // The next look exists only inside the synced league page; hosted pages render outside that provider, so `next` is false there.
  const next = useNextLook();
  const pick = usePick();
  const base = url ?? `/api/hosted/leagues/${leagueId}/schedule-compare`;
  const q = useQuery<ScheduleData>({ queryKey: [`${base}${season ? `?season=${season}` : ""}`], staleTime: 5 * 60_000 });
  const pad = pick(compact ? "px-4" : "px-6", "px-4 md:px-5");
  if (q.isLoading) return <div className={`flex flex-col gap-2 ${pad} py-4`}>{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>;
  const d = q.data;
  if (!d || !d.applicable) return null;
  if (!d.teams.length || !d.weeks.length) return <div className={`${pad} py-6 text-[13px] text-muted-foreground`}>{d.emptyNote || EMPTY}</div>;
  // The viewer's team: the page's own id, else the one the endpoint names (a synced league's provider team).
  const myFranchiseId = myProp ?? d.myTeamKey ?? null;

  const hasSwitch = !!d.matchupCells;
  const useMu = hasSwitch && kind === "mu";
  const cells = useMu ? d.matchupCells! : d.cells;
  const summary = useMu ? d.matchupSummary! : d.summary;
  const n = d.teams.length;
  const colName = columnNames(d, franchises);
  // Every row carries its all-play record once the server sends it; an older cached answer has none, so no columns.
  const allPlay = summary.length > 0 && summary.every((x) => !!x?.allPlay);
  const rows = d.teams.map((t, i) => {
    const ps = cells[i].map(pct);
    return { t, i, ps, min: Math.min(...ps), max: Math.max(...ps), s: summary[i] };
  });
  const seasonPick = (cls: string) => d.seasons.length > 1 ? (
    <select aria-label="Season" value={d.season ?? ""} onChange={(e) => setSeason(Number(e.target.value))} className={cls}>
      {d.seasons.map((s) => <option key={s} value={s}>{s} Season</option>)}
    </select>
  ) : null;
  const recordSwitch = hasSwitch ? next ? (
    <Seg items={[{ key: "cat", label: "Category Record" }, { key: "mu", label: "Matchup Record" }] as const} active={kind} onChange={setKind} />
  ) : (
    <Segmented dense items={[{ key: "cat", label: "Category Record" }, { key: "mu", label: "Matchup Record" }]} value={kind} onChange={(k) => setKind(k as "cat" | "mu")} className="w-[260px] max-w-full" />
  ) : null;
  const weeksLine = weeksText(d);

  const matrix = (phone: boolean) => (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 tabular-nums">
        <thead>
          <tr className={pick("bg-secondary text-secondary-foreground", "bg-card text-muted-foreground")}>
            <th rowSpan={phone ? 1 : 2} className={pick("sticky left-0 z-[2] bg-secondary px-3 py-1.5 text-left text-[11.5px] font-semibold", "sticky left-0 z-[2] border-b border-border bg-card px-4 py-2 text-left text-[11px] font-bold shadow-[1px_0_0_hsl(var(--border))] md:px-5")}>Team</th>
            {phone ? d.teams.map((t) => <th key={t.id} className={pick("whitespace-nowrap px-1.5 py-1.5 text-[11px] font-semibold", "whitespace-nowrap border-b border-border px-1.5 py-2 text-[11px] font-bold")}>{colName(t)}</th>)
              : <th colSpan={n} className={pick("bg-[hsl(215,42%,30%)] px-2 py-1 text-[10.5px] font-semibold dark:bg-[hsl(215,30%,42%)]", "border-b border-l border-border/70 bg-background px-2 py-1.5 text-[11px] font-bold")}>Schedule Of</th>}
            {!phone && <th rowSpan={2} className={pick("whitespace-nowrap px-2 py-1.5 text-[11.5px] font-semibold", "whitespace-nowrap border-b border-l border-border px-2 py-2 text-[11px] font-bold")}>{pick("Avg Record", "Average Record")}</th>}
            <th rowSpan={phone ? 1 : 2} className={pick("px-2 py-1.5 text-[11.5px] font-semibold", "border-b border-border px-2 py-2 text-[11px] font-bold")}>Luck</th>
            {!phone && allPlay && <th rowSpan={2} className={pick("whitespace-nowrap px-2 py-1.5 text-[11.5px] font-semibold", "whitespace-nowrap border-b border-l border-border px-2 py-2 text-[11px] font-bold")}>All-Play</th>}
            {!phone && allPlay && <th rowSpan={2} className={pick("whitespace-nowrap px-2 py-1.5 text-[11.5px] font-semibold", "whitespace-nowrap border-b border-border px-2 py-2 text-[11px] font-bold")}>All-Play Luck</th>}
          </tr>
          {!phone && <tr className={pick("bg-secondary text-secondary-foreground", "bg-card text-muted-foreground")}>{d.teams.map((t, ti) => <th key={t.id} className={pick("whitespace-nowrap px-1.5 py-1.5 text-[11.5px] font-semibold", `whitespace-nowrap border-b border-border px-1.5 py-2 text-[11px] font-bold ${ti === 0 ? "border-l border-l-border/70" : ""}`)}>{colName(t)}</th>)}</tr>}
        </thead>
        <tbody>
          {rows.map(({ t, i, ps, min, max, s }) => {
            const me = t.id === myFranchiseId;
            return (
              <tr key={t.id}>
                <td className={`sticky left-0 z-[1] border-b border-border px-3 text-[12.5px] font-semibold shadow-[1px_0_0_hsl(var(--border))] ${phone ? "min-w-[118px] max-w-[118px] leading-tight" : "min-w-[150px] max-w-[170px] leading-tight"} ${me ? pick("bg-amber-50 dark:bg-amber-950/40", `${NEXT_MINE} font-bold text-primary`) : pick("bg-card", "bg-background")} ${pick("", "md:pl-5 pl-4")}`}>{t.name}</td>
                {cells[i].map((c, j) => (
                  <td key={j} title={`${t.name} on ${d.teams[j].name}'s schedule: ${rec(c)}`} style={{ background: tint(ps[j], min, max) }}
                    className={`h-[44px] border-b border-border px-1 text-center ${i === j ? "outline outline-2 -outline-offset-2 outline-secondary" : ""}`}>
                    {phone ? <span className={`text-[11.5px] ${i === j ? "font-bold" : ""}`}>{c.w}-{c.l}</span> : (
                      <span className="flex flex-col leading-tight">
                        <span className={`whitespace-nowrap text-[12px] ${i === j ? "font-bold" : "font-semibold"}`}>{rec(c)}</span>
                        <span className="text-[10.5px] text-muted-foreground">{pctText(ps[j])}</span>
                      </span>
                    )}
                  </td>
                ))}
                {!phone && <td className="whitespace-nowrap border-b border-border bg-muted/40 px-2 text-center text-[12.5px] font-semibold">{Math.round(s.avg.w)}-{Math.round(s.avg.l)}-{Math.round(s.avg.t)}</td>}
                <td className="border-b border-border bg-muted/40 px-2 text-center text-[12.5px]"><Luck v={s.luck} /></td>
                {!phone && allPlay && (
                  <td className="whitespace-nowrap border-b border-l border-border bg-muted/40 px-2 text-center">
                    {s.allPlay ? <span className="flex flex-col leading-tight"><span className="text-[12px] font-semibold">{rec(s.allPlay.record)}</span><span className="text-[10.5px] text-muted-foreground">{pctText(s.allPlay.pct)}</span></span> : "-"}
                  </td>
                )}
                {!phone && allPlay && <td className="border-b border-border bg-muted/40 px-2 text-center text-[12.5px]">{s.allPlay ? <Luck v={s.allPlay.luck} /> : "-"}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const legend = (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border ${pad} py-2.5 text-[12px] text-muted-foreground`}>
      <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm align-[-2px]" style={{ background: "rgba(47,125,50,.3)" }} />Best schedule for that team</span>
      <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm align-[-2px]" style={{ background: "rgba(180,35,24,.3)" }} />Worst</span>
      <span><i className="mr-1 inline-block h-3.5 w-3.5 rounded-sm align-[-2px] outline outline-2 -outline-offset-2 outline-secondary" />Real record</span>
      <span>Luck: {LUCK_LINE.toLowerCase()}</span>
      {allPlay && <span>{ALL_PLAY_EXPLAINER}</span>}
    </div>
  );

  if (!compact) {
    const byLuck = [...rows].sort((a, b) => b.s.luck - a.s.luck);
    const maxLuck = Math.max(1, ...rows.map((r) => Math.abs(r.s.luck)));
    return (
      <div>
        <div className={`flex flex-wrap items-end justify-between gap-3 ${pad} ${pick("pb-3 pt-1", "py-3")}`}>
          <p className="max-w-[80ch] text-[12.5px] leading-snug text-muted-foreground">Each row is a team's weekly scores played against another manager's schedule. When that schedule faces the team itself, it plays that manager instead. The outlined cell is the real record. {weeksLine}{d.note ? ` ${d.note}` : ""}</p>
          <div className="flex items-center gap-2">{recordSwitch}{seasonPick("h-8 rounded-md border border-border bg-background px-2 text-[12.5px] font-semibold")}</div>
        </div>
        {/* The matrix gets the card's full width and the Luck chart sits under it in two
            columns; beside it, ten schedules of records squeezed into about 480px and scrolled.
            */}
        <div>
          <div className="min-w-0 border-t border-border">{matrix(false)}</div>
          <div className={pick("border-t border-border px-4 py-3", "border-t border-border px-4 py-3 md:px-5")}>
            <h3 className={pick("text-[13px] font-bold", "mb-1 font-display text-[18px] font-normal leading-none")}>Luck</h3>
            <p className="mb-2.5 text-[12px] leading-snug text-muted-foreground">{LUCK_LINE}</p>
            <div className="grid gap-x-10 sm:grid-cols-2">
            {byLuck.map(({ t, s }) => {
              const w = (Math.abs(s.luck) / maxLuck) * 50;
              return (
                <div key={t.id} className="grid h-[26px] grid-cols-[110px_1fr_44px] items-center gap-2 text-[12px]">
                  <span className={`whitespace-nowrap ${t.id === myFranchiseId ? "font-bold text-primary" : ""}`}>{colName(t)}</span>
                  <span className="relative block h-2.5 rounded bg-muted">
                    <i className="absolute inset-y-0 rounded" style={s.luck >= 0 ? { left: "50%", width: `${w}%`, background: pick("#2f7d32", "hsl(var(--success))") } : { left: `${50 - w}%`, width: `${w}%`, background: pick("#b42318", "hsl(var(--destructive))") }} />
                    <span className="absolute -inset-y-1 left-1/2 w-px bg-muted-foreground/50" />
                  </span>
                  <span className="text-right"><Luck v={s.luck} /></span>
                </div>
              );
            })}
            </div>
          </div>
        </div>
        {legend}
      </div>
    );
  }

  // Phone
  const meIdx = Math.max(0, d.teams.findIndex((t) => t.id === myFranchiseId));
  const me = rows[meIdx];
  const actualP = me.ps[meIdx];
  const list = d.teams.map((t, j) => ({ t, j, r: cells[meIdx][j], p: me.ps[j] })).sort((a, b) => b.p - a.p);
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} aria-pressed={on} className={`h-[30px] rounded-full border px-3 text-[12px] font-semibold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border"}`}>{label}</button>
  );
  // A category league's season record ("223-148-25") is too wide for a third of a phone at the tile's 26px, so a long
  // one prints a size down on one line instead of wrapping (the hosted tile at 15px fits it as it is).
  const tileRecord = (r: string): ReactNode => next && r.length > 7 ? <span className="whitespace-nowrap text-[20px]">{r}</span> : r;
  const box = (value: ReactNode, label: string) => next ? <StatTile value={value} label={label} className="px-2 text-center" /> : (
    <div className="rounded-lg border border-border px-1 py-2 text-center">
      <b className="block text-[15px] font-bold tabular-nums">{value}</b>
      <span className="text-[10.5px] font-semibold text-muted-foreground">{label}</span>
    </div>
  );
  return (
    <div>
      <div className="px-4 pb-2 pt-3">
        <h4 className={pick("font-display text-[24px] leading-none text-secondary", "font-display text-[18px] leading-none")}>{view === "me" ? me.t.name : "Every Team, Every Schedule"}</h4>
        <p className="mt-1 text-[12px] leading-snug text-muted-foreground">{view === "me" ? `${me.t.id === myFranchiseId ? "Your" : "This team's"} real weekly scores against every manager's schedule. ${weeksLine}${d.note ? ` ${d.note}` : ""}` : "Rows are teams, columns are schedules. Swipe for more. The outlined cell is the real record."}</p>
      </div>
      {view === "me" && <div className="grid grid-cols-3 gap-1.5 px-4 pb-2.5">{box(tileRecord(rec(me.s.actual)), "Real Record")}{box(`${me.s.better} / ${me.s.worse}`, "Better / Worse")}{box(<Luck v={me.s.luck} big />, "Luck")}</div>}
      {view === "me" && me.s.allPlay && <p className="px-4 pb-2.5 text-[12px] leading-snug text-muted-foreground">{allPlayLine(me.s.allPlay)}</p>}
      <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2">
        {next ? (
          <Seg items={[{ key: "me", label: "My Team" }, { key: "all", label: "Full Matrix" }] as const} active={view} onChange={setView} itemClassName="min-h-[34px]" />
        ) : (
          <>
        {chip(view === "me", "My Team", () => setView("me"))}
        {chip(view === "all", "Full Matrix", () => setView("all"))}
          </>
        )}
        {seasonPick(pick("h-[30px] rounded-full border border-border bg-background px-3 text-[12px] font-semibold", "h-10 rounded-md border border-border bg-background px-2 text-[13px] font-semibold"))}
      </div>
      {recordSwitch && <div className="px-4 pb-2">{recordSwitch}</div>}
      {view === "all" ? <div className="border-t border-border">{matrix(true)}</div> : (
        <div className="border-t border-border">
          {list.map(({ t, j, r, p }) => {
            const real = j === meIdx;
            return (
              <div key={t.id} className={`grid grid-cols-[1fr_auto] items-center gap-x-2.5 gap-y-1 border-b border-border px-4 py-2 ${real ? pick("bg-amber-50 dark:bg-amber-950/40", NEXT_MINE) : ""}`}>
                <span className="min-w-0 text-[13.5px] font-semibold">{real ? (me.t.id === myFranchiseId ? "Your Schedule" : "Real Schedule") : `${colName(t)}'s Schedule`}<small className="block text-[11.5px] font-medium text-muted-foreground">{t.name}</small></span>
                <span className="text-right text-[15px] font-bold tabular-nums">{rec(r)}<small className="block text-[11px] font-medium text-muted-foreground">{pctText(p)}</small></span>
                <span className="relative col-span-2 block h-1.5 rounded bg-muted">
                  <i className="absolute inset-y-0 left-0 rounded" style={{ width: `${(p * 100).toFixed(1)}%`, background: real ? "hsl(var(--secondary))" : p > actualP ? pick("#2f7d32", "hsl(var(--success))") : pick("#b42318", "hsl(var(--destructive))") }} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      {view === "all" && <div className="px-4 py-2 text-[11.5px] text-muted-foreground">Luck: {LUCK_LINE.toLowerCase()}</div>}
    </div>
  );
}
