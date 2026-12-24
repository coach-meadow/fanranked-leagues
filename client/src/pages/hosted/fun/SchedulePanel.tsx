/**
 * Schedule tools (hardening plan 3.1): the commissioner builds the season's
 * matchups (round robin, division weeks at the end from League settings) and rewrites
 * any period that has not been scored. Members read the same list on Matchups.
 * Custom scoring periods: the build sheet picks weekly, daily,
 * semi-weekly, bi-weekly, monthly or custom ranges, saves the choice to
 * settings.schedule.period and sends the dated windows. A league with a Season
 * Calendar plan picks its scoring period there (League Settings > Season) and
 * builds on the plan's periods.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton, BigButton, SheetActions, Loading, fmtDay, etToday, shiftDay } from "./AppShell";
import { Sheet, Field, Select, inputCls } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { PeriodPicker, periodReady } from "./PeriodPicker";
import { periodOf, periodWindows, regularSeasonBounds, weeklyBuildDefaults, onOrAfterWeekday, MAX_PERIODS, type PeriodSettings } from "@shared/hosted/scoringPeriods";
import { resolveCalendar } from "@shared/hosted/calendar";
import { opponentsPerPeriodOf, overbookedTeams, scheduleLockedLine, weekEditorNote, type ScheduleUnit } from "@shared/hosted/standings";
import { isH2h } from "@shared/hosted/setup";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { DAY_NAMES } from "@shared/hosted/etTime";

type Matchup = { id: string; week: number; startsOn: string; endsOn: string; franchiseA: string; franchiseB: string | null; status: string; playoffRound?: number | null };

export function SchedulePanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const qc = useQueryClient();
  const key = `/api/hosted/leagues/${ctx.leagueId}/matchups`;
  const q = useQuery<{ matchups: Matchup[] }>({ queryKey: [key] });
  const [building, setBuilding] = useState(false);
  const unit: ScheduleUnit = periodOf(ctx.settings).kind === "weekly" ? "Week" : "Period";
  const [editWeek, setEditWeek] = useState<number | null>(null);
  const savedOpponents = opponentsPerPeriodOf(ctx.settings, ctx.franchises.length);
  const pad = compact ? "px-4" : "px-6";
  const rows = q.data?.matchups ?? [];
  const weekNos = Array.from(new Set(rows.map((m) => m.week))).sort((a, b) => a - b);
  const of = (w: number) => rows.filter((m) => m.week === w);
  const isFinal = (w: number) => of(w).some((m) => m.status === "final");
  const fname = (id: string | null) => (id ? ctx.franchises.find((f) => f.id === id)?.name ?? "A team" : "Bye");
  const done = () => { invalidateLeague(qc, ctx.leagueId); qc.invalidateQueries({ queryKey: [key] }); };

  if (q.isLoading) return <Loading pad={pad} />;
  const editable = weekNos.filter((w) => !isFinal(w));
  return (
    <div className={`${pad} py-3 text-[13px]`}>
      {weekNos.length === 0
        ? <div className="text-muted-foreground">No schedule yet. Build it any time: teams without a manager are included. Save the settings first if you changed the division weeks.</div>
        : <div className="text-muted-foreground">{weekNos.length} {unit.toLowerCase()}s, {fmtDay(of(weekNos[0])[0].startsOn)} to {fmtDay(of(weekNos[weekNos.length - 1])[0].endsOn)}. {scheduleLockedLine(unit, false)}</div>}
      {ctx.isCommissioner && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {weekNos.length === 0 && <SmallButton onClick={() => setBuilding(true)}>Build the Schedule</SmallButton>}
          {weekNos.length > 0 && !weekNos.some(isFinal) && <SmallButton variant="outline" onClick={() => setBuilding(true)}>Rebuild the Schedule</SmallButton>}
          {editable.length > 0 && (
            <Select value="" onChange={(v) => setEditWeek(v ? Number(v) : null)} className="w-44">
              <option value="">Edit a {unit.toLowerCase()}</option>
              {editable.map((w) => <option key={w} value={String(w)}>{unit} {w}</option>)}
            </Select>
          )}
        </div>
      )}
      {building && <BuildScheduleSheet ctx={ctx} rows={rows} onClose={() => setBuilding(false)} />}
      {editWeek != null && <WeekEditor ctx={ctx} unit={unit} week={editWeek} rows={of(editWeek)} perPeriod={savedOpponents} fname={fname} onClose={() => setEditWeek(null)} onSaved={() => { setEditWeek(null); done(); }} />}
    </div>
  );
}

/**
 * Build Schedule beside the Matchups tab's no-schedule card: the
 * League Settings sheet itself (BuildScheduleSheet, POST /schedule), opened from the card. The caller shows it only to
 * a viewer the league read calls commissioner, the same flag the schedule routes check.
 */
export function BuildScheduleButton({ ctx, rows, label = "Build Schedule", solid = false }: { ctx: PanelCtx; rows: readonly Matchup[]; label?: string; solid?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SmallButton {...(solid ? {} : { variant: "outline" as const, className: "text-foreground" })} onClick={() => setOpen(true)}>{label}</SmallButton>
      {open && <BuildScheduleSheet ctx={ctx} rows={rows} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The Build (or Rebuild) the Schedule sheet: the period, the weeks and the opponents, then POST /schedule (or /rebuild). */
function BuildScheduleSheet({ ctx, rows, onClose }: { ctx: PanelCtx; rows: readonly Matchup[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = `/api/hosted/leagues/${ctx.leagueId}/matchups`;
  const [period, setPeriod] = useState<PeriodSettings>(() => periodOf(ctx.settings));
  const [range, setRange] = useState(() => regularSeasonBounds(resolveCalendar(ctx.settings?.calendar, ctx.seasonYear)));
  // The weekly form opens on the league's own first week and week count until the commissioner types over them.
  const opening = weeklyBuildDefaults(period, range.from, range.to, etToday());
  const [weeksTyped, setWeeks] = useState<string | null>(null);
  const [startsOnTyped, setStartsOn] = useState<string | null>(null);
  const unit: ScheduleUnit = periodOf(ctx.settings).kind === "weekly" ? "Week" : "Period";
  // A league with a season plan builds on the plan's weeks; the server takes them from the plan.
  const planned = !!ctx.settings?.schedule?.plan;
  const [busy, setBusy] = useState(false);
  // Opponents per Scoring Period: saved with the build, like the period, since it only means anything there.
  const savedOpponents = opponentsPerPeriodOf(ctx.settings, ctx.franchises.length);
  const [opponents, setOpponents] = useState(String(savedOpponents));
  const mostOpponents = Math.max(1, ctx.franchises.length - 1);
  const opponentsNow = opponentsPerPeriodOf({ schedule: { opponentsPerPeriod: Number(opponents) } }, ctx.franchises.length);
  const showOpponents = isH2h(ctx.settings?.scoring?.format) && Number(ctx.settings?.schedule?.divisionWeeks ?? 0) === 0;
  const weekNos = Array.from(new Set(rows.map((m) => m.week))).sort((a, b) => a - b);
  const of = (w: number) => rows.filter((m) => m.week === w);
  // SP6: a rebuild opens on the schedule's own first week and count, so a week under way keeps its dates. SP11: the
  // first week starts on the league's Week Starts On day, whatever day is typed (the server refuses another).
  const kept = weekNos.length ? { startsOn: of(weekNos[0])[0].startsOn, weeks: weekNos.length } : null;
  const weeks = weeksTyped ?? String(kept?.weeks ?? opening.weeks);
  const startsOn = onOrAfterWeekday(startsOnTyped || kept?.startsOn || opening.startsOn, period.startDay);
  const done = () => { invalidateLeague(qc, ctx.leagueId); qc.invalidateQueries({ queryKey: [key] }); };

  const build = async () => {
    setBusy(true);
    try {
      // Weekly keeps the count and first-day inputs; every other kind cuts the chosen dates into periods.
      const n = Math.max(1, Math.min(30, Number(weeks) || 22));
      const windows = planned ? [] : period.kind === "weekly"
        ? Array.from({ length: n }, (_, i) => ({ week: i + 1, startsOn: shiftDay(startsOn, i * 7), endsOn: shiftDay(startsOn, i * 7 + 6) }))
        : periodWindows(period, range.from, range.to);
      const changes = {
        ...(!planned && JSON.stringify(periodOf(ctx.settings)) !== JSON.stringify(period) ? { period } : {}),
        ...(opponentsNow !== savedOpponents ? { opponentsPerPeriod: opponentsNow } : {}),
      };
      // Only the keys that changed: the server merges a section key by key, and the whole section sent back
      // carried the season plan with it, which read as a plan save.
      if (Object.keys(changes).length > 0) await apiRequest("PATCH", `/api/hosted/leagues/${ctx.leagueId}/settings`, { schedule: changes });
      const res = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/schedule${weekNos.length ? "/rebuild" : ""}`, { windows, divisionWeeks: Number(ctx.settings?.schedule?.divisionWeeks ?? 0) });
      const word = period.kind === "weekly" ? "week" : "period";
      const made = Number((await res.json().catch(() => ({})))?.weeks ?? windows.length);
      toast({ title: weekNos.length ? `Schedule rebuilt, ${made} ${word}s` : `${made} ${word}s built` });
      onClose();
      done();
    } catch (e) { toast({ title: "Schedule not built", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return (
    <Sheet title={weekNos.length ? "Rebuild the Schedule" : "Build the Schedule"} onClose={onClose}>
      <div className="mt-1 text-[13px] text-muted-foreground">{weekNos.length ? "The current schedule is thrown away and built again from the teams as they are now, on the same weeks unless you change them. Nothing has been scored, so nothing is lost. " : ""}{opponentsNow > 1 ? `Round robin, ${opponentsNow} opponents per team per scoring period. One set of stats is scored against each opponent.` : "Round robin, one matchup per team per scoring period."}</div>
      {showOpponents && <div className="mt-3"><Field label={SETTINGS_HELP.opponentsPerPeriod.label} hint="How many teams each team plays in a period."><input type="number" min={1} max={mostOpponents} value={opponents} onChange={(e) => setOpponents(e.target.value)} className={inputCls} /></Field></div>}
      {planned ? <div className="mt-3 text-[13px] text-muted-foreground">The {unit === "Week" ? "weeks" : "scoring periods"} are the ones the Season Calendar sets.</div> : <><div className="mt-3"><PeriodPicker value={period} onChange={setPeriod} from={range.from} to={range.to} /></div>
      {period.kind === "weekly" ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Field label="Weeks"><input type="number" min={1} max={30} value={weeks} onChange={(e) => setWeeks(e.target.value)} className={inputCls} /></Field>
          <Field label="First Week Starts" hint={`Weeks start on ${DAY_NAMES[period.startDay]}.`}><input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={inputCls} /></Field>
        </div>
      ) : period.kind !== "custom" && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Field label="First Day" hint="Opening day by default."><input type="date" value={range.from} onChange={(e) => { const v = e.target.value; if (v) setRange((r) => ({ ...r, from: v })); }} className={inputCls} /></Field>
          <Field label="Last Day" hint={`The day before the playoffs by default. At most ${MAX_PERIODS} periods.`}><input type="date" value={range.to} onChange={(e) => { const v = e.target.value; if (v) setRange((r) => ({ ...r, to: v })); }} className={inputCls} /></Field>
        </div>
      )}</>}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={build} disabled={busy || (!planned && period.kind !== "weekly" && !periodReady(period, range.from, range.to))}>{busy ? "Building" : "Build"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

function WeekEditor({ ctx, unit, week, rows, perPeriod, fname, onClose, onSaved }: { ctx: PanelCtx; unit: ScheduleUnit; week: number; rows: Matchup[]; perPeriod: number; fname: (id: string | null) => string; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<{ a: string; b: string }[]>(rows.map((m) => ({ a: m.franchiseA, b: m.franchiseB ?? "" })));
  const [busy, setBusy] = useState(false);
  // Custom periods: the commissioner can move this period's dates too. Unchanged dates are not sent.
  const [dates, setDates] = useState({ startsOn: rows[0]?.startsOn ?? "", endsOn: rows[0]?.endsOn ?? "" });
  const datesBad = !dates.startsOn || !dates.endsOn || dates.startsOn > dates.endsOn;
  const set = (i: number, side: "a" | "b", v: string) => setDraft((d) => d.map((r, k) => (k === i ? { ...r, [side]: v } : r)));
  const twice = overbookedTeams(draft, perPeriod).map(fname);
  const save = async () => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/schedule/custom`, { matchups: draft.filter((r) => r.a).map((r) => ({ week, a: r.a, b: r.b || null })), ...(rows[0] && (dates.startsOn !== rows[0].startsOn || dates.endsOn !== rows[0].endsOn) ? { dates: { [week]: dates } } : {}) });
      toast({ title: `${unit} ${week} saved` });
      onSaved();
    } catch (e) { toast({ title: `${unit} not saved`, description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`Edit ${unit} ${week}`} onClose={onClose}>
      <div className="mt-1 text-[13px] text-muted-foreground">{rows[0] ? `${fmtDay(rows[0].startsOn)} to ${fmtDay(rows[0].endsOn)}. ` : ""}{weekEditorNote(unit, perPeriod)}</div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Field label="Starts"><input type="date" value={dates.startsOn} onChange={(e) => { const v = e.target.value; setDates((d) => ({ ...d, startsOn: v })); }} className={inputCls} /></Field>
        <Field label="Ends" hint="May not overlap another period."><input type="date" value={dates.endsOn} onChange={(e) => { const v = e.target.value; setDates((d) => ({ ...d, endsOn: v })); }} className={inputCls} /></Field>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {draft.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <Select value={r.a} onChange={(v) => set(i, "a", v)}><option value="">Nobody</option>{ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>
            <span className="text-[11px] text-muted-foreground">vs</span>
            <Select value={r.b} onChange={(v) => set(i, "b", v)}><option value="">{perPeriod > 1 ? "Nobody" : "Bye"}</option>{ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>
          </div>
        ))}
        <div><SmallButton variant="outline" onClick={() => setDraft((d) => [...d, { a: "", b: "" }])}>Add a Matchup</SmallButton></div>
      </div>
      {twice.length > 0 && <div className="mt-2 text-[12px] text-destructive">{twice.join(", ")} {perPeriod > 1 ? `have more than ${perPeriod} games.` : "appear more than once."}</div>}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy || datesBad || twice.length > 0 || draft.every((r) => !r.a)}>{busy ? "Saving" : `Save ${unit.toLowerCase()}`}</BigButton>
      </SheetActions>
    </Sheet>
  );
}
