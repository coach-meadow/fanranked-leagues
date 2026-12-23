/**
 * The Season Map: the MLB dates, the special weeks and
 * the playoff fields beside an MLB-style month calendar of the season they build. The setup wizard's Season step and
 * League Settings > Season both draw it. Every date, week and line here comes from shared/hosted/seasonPlan.ts; this
 * file only lays them out.
 */
import { useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Scissors, type LucideIcon } from "lucide-react";
import {
  buildSeasonPlan, seasonPlanText, seasonMonths, planDateDefaults, planWeekday, championshipWeeks, withPlayoffWeeks, resizePlayoffs, perRoundLengths, withRoundWeeks, deadlineField, withDeadlineChoice, DEADLINE_ON_DATE, calendarLegend,
  type SeasonPlan, type SeasonPlanOptions, type SeasonPlanText, type PlanDayKind, type PlanPlayoffs, type LegendKey,
} from "@shared/hosted/seasonPlan";
import { playoffTeamChoices, playoffTeamsLabel } from "@shared/hosted/standings";
import { playoffRoundCount, roundWeeksOf, weeksPerRoundOf, WEEKS_PER_ROUND_CHOICES, ROUND_WEEKS_CHOICES, type PeriodSettings } from "@shared/hosted/scoringPeriods";
import { playoffRoundName } from "@shared/hosted/bracket";
import { periodsFor } from "@shared/hosted/guillotine";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { Field, Select, Toggle } from "./Sheet";
import { InfoTip } from "./InfoTip";
import { FIELD_HINT, FIELD_LABEL, useSettingRows } from "./settingsRows";
import { SubHead } from "./SettingsGroups";
import { PeriodPicker } from "./PeriodPicker";

/** The playoff answers the map edits (settings.playoffs). */
export type PlanPlayoffsValue = PlanPlayoffs & { teams: number; weeksPerRound: number; roundWeeks?: number[] };

/**
 * The built season for a plan: the weeks, its words and its month grids. A guillotine league (W021) passes its team
 * count, and its saved settings for its own period dates: the calendar is then laid out by its cut periods, from the
 * periods' one owner (guillotine.ts periodsFor), the same periods the wizard's Review line reads. A league that makes
 * no trades (`trades` false, a best ball league, W018) has no trade deadline in the words or the grids. `period` is
 * the league's scoring period (League Settings); without it the weeks run Monday to Sunday.
 */
export function useSeasonPlan(options: SeasonPlanOptions, playoffs: PlanPlayoffs, year: number, opts: { h2h: boolean; from?: string | null; trades?: boolean; guillotine?: { teamCount: number; settings?: unknown }; period?: PeriodSettings; /** SP5: the league's teams and its toilet bowl, so a toilet bowl longer than the bracket gets its weeks. */ teamCount?: number; toiletBowl?: boolean }) {
  const { h2h, from, trades, period, teamCount, toiletBowl } = opts;
  const gTeams = opts.guillotine?.teamCount, gSettings = opts.guillotine?.settings;
  return useMemo(() => {
    const plan = buildSeasonPlan(options, toiletBowl === undefined ? playoffs : { ...playoffs, toiletBowl }, year, { h2h, from, period, teamCount });
    const periods = gTeams != null ? periodsFor(gSettings ?? {}, gTeams, plan.calendar, plan.frame.allStarGame) : undefined;
    return { plan, text: seasonPlanText(plan, { periods, trades }), months: seasonMonths(plan, { periods, trades }) };
  }, [options, playoffs, year, h2h, from, trades, gTeams, gSettings, period, teamCount, toiletBowl]);
}

const opt = "flex items-center gap-2 text-[13px] cursor-pointer";
const radio = "h-[15px] w-[15px] shrink-0 accent-[hsl(var(--primary))]";
const dateCls = "h-[30px] w-auto rounded-md border border-border bg-background px-1.5 text-[12px]";
const card = "grid gap-2 rounded-lg border border-border px-3 py-2.5";
const result = "rounded-md bg-secondary/10 px-2 py-[5px] text-[12px] font-semibold tabular-nums text-secondary dark:text-foreground";

function CardHead({ title, note, tip }: { title: string; note: string; tip?: ReactNode }) {
  return <div className="flex items-baseline justify-between gap-2"><b className="text-[13px]">{title}{tip}</b><span className="text-right text-[12px] tabular-nums text-muted-foreground">{note}</span></div>;
}

/**
 * The settings column: the MLB box, the special weeks (Customize) and the playoff fields. `tips` adds the
 * settings-page InfoTips. `period` with `onPeriod` adds the Scoring Period fields of a head-to-head league (League
 * Settings); every choice and line under them is the built plan's, so a choice the period leaves no room for is not drawn.
 */
export function SeasonPlanFields({ year, plan, onPlan, playoffs, onPlayoffs, teamCount, h2h, customize, built, text, tips = false, period, onPeriod }: {
  year: number; plan: SeasonPlanOptions; onPlan: (p: SeasonPlanOptions) => void; playoffs: PlanPlayoffsValue; onPlayoffs: (p: PlanPlayoffsValue) => void;
  teamCount: number; h2h: boolean; customize: boolean; built: SeasonPlan; text: SeasonPlanText; tips?: boolean;
  period?: PeriodSettings; onPeriod?: (p: PeriodSettings) => void;
}) {
  const id = useId();
  const f = built.frame;
  const dates = planDateDefaults(f);
  const set = (patch: Partial<SeasonPlanOptions>) => onPlan({ ...plan, ...patch });
  const teamChoices = playoffTeamChoices(teamCount, playoffs.teams);
  const bracket = h2h && playoffs.teams >= 2;
  // No trade deadline in a league that makes no trades (W018): the built text says so.
  const deadlineShown = customize && text.summary.deadline != null;
  // The weeks choices, or a chosen date: the field's choices, value and date range are the built plan's.
  const deadline = deadlineField(built, { playoffs: bracket });
  return (
    <div className="grid min-w-0 content-start gap-4">
      <div className="grid gap-1.5 rounded-lg border border-border px-3 py-2.5">
        <div className="text-[13px] font-bold">{year} MLB Season</div>
        <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
          {([["Opening Day", f.openingDay], ["First Half Ends", f.firstHalfEnds], ["All-Star Game", f.allStarGame], ["Second Half Starts", f.secondHalfStarts], ["Last Game", f.lastGame]] as const).map(([label, d]) => (
            <div key={label}><dt className={FIELD_LABEL}>{label}</dt><dd className="m-0 text-[13px] font-semibold tabular-nums">{d ? planWeekday(d) : "Not published"}</dd></div>
          ))}
        </dl>
        <div className={FIELD_HINT}>{f.published ? `From MLB's published ${year} schedule.` : `MLB has not published the ${year} schedule yet. Until it does, the season runs on these estimated dates.`}</div>
      </div>

      {h2h && period && onPeriod && (
        <div className="grid gap-2.5">
          <SubHead hint="How long each regular-season matchup lasts. Playoff rounds run in whole weeks.">Scoring Period</SubHead>
          <PeriodPicker planned value={period} onChange={onPeriod} from={f.openingDay} to={f.lastGame} />
        </div>
      )}

      {customize && (
        <div className="grid gap-2.5">
          <SubHead>Special Weeks</SubHead>
          <div className={card}>
            <CardHead title="Season Start" note={text.startNote} tip={tips ? <InfoTip k="seasonStart" /> : null} />
            <div className="grid gap-1">
              <label className={opt}><input type="radio" className={radio} name={`${id}-start`} checked={text.startChoice === "opening"} onChange={() => set({ start: "opening" })} />Start on Opening Day</label>
              {text.skipStartOffered && <label className={opt}><input type="radio" className={radio} name={`${id}-start`} checked={text.startChoice === "skip"} onChange={() => set({ start: "skip" })} />{text.skipLabel}</label>}
              <label className={opt}><input type="radio" className={radio} name={`${id}-start`} checked={text.startChoice === "custom"} onChange={() => set({ start: "custom", startDate: plan.startDate ?? dates.startDate })} />Start on <input type="date" className={dateCls} value={plan.startDate ?? dates.startDate} min={f.openingDay} max={f.lastGame} aria-label="Start date" onChange={(e) => e.target.value && set({ start: "custom", startDate: e.target.value })} /></label>
            </div>
            {plan.start === "opening" && text.openingDays > 0 && h2h && (
              <div className="grid gap-1">
                <span className={FIELD_LABEL}>{text.openingDaysTitle}</span>
                <label className={opt}><input type="radio" className={radio} name={`${id}-open`} checked={plan.openingDays === "combine"} onChange={() => set({ openingDays: "combine" })} />{text.combineLabel}</label>
                <label className={opt}><input type="radio" className={radio} name={`${id}-open`} checked={plan.openingDays === "own"} onChange={() => set({ openingDays: "own" })} />{text.ownLabel}</label>
              </div>
            )}
            {text.startHint && h2h && <div className={FIELD_HINT}>{text.startHint}</div>}
            <div className={result}>{text.startLine}</div>
          </div>
          {h2h && (
            <div className={card}>
              <CardHead title="All-Star Break" note={text.allStarNote} tip={tips ? <InfoTip k="allStarBreak" /> : null} />
              {text.allStarChoices.length > 0 && (
                <div className="grid gap-1">
                  {text.allStarChoices.map(({ key, label }) => (
                    <label key={key} className={opt}><input type="radio" className={radio} name={`${id}-asb`} checked={text.allStarChoice === key} onChange={() => set({ allStar: key })} />{label}</label>
                  ))}
                </div>
              )}
              <div className={result}>{text.allStarLine}</div>
            </div>
          )}
          <div className={card}>
            <CardHead title="Season End" note={text.endNote} tip={tips ? <InfoTip k="seasonEnd" /> : null} />
            <div className="grid gap-1">
              <label className={opt}><input type="radio" className={radio} name={`${id}-end`} checked={plan.end === "last"} onChange={() => set({ end: "last" })} />{text.endLabel}</label>
              <label className={opt}><input type="radio" className={radio} name={`${id}-end`} checked={plan.end === "skip"} onChange={() => set({ end: "skip" })} />{text.skipEndLabel}</label>
              <label className={opt}><input type="radio" className={radio} name={`${id}-end`} checked={plan.end === "custom"} onChange={() => set({ end: "custom", endDate: plan.endDate ?? dates.endDate })} />End on <input type="date" className={dateCls} value={plan.endDate ?? dates.endDate} min={f.openingDay} max={f.lastGame} aria-label="End date" onChange={(e) => e.target.value && set({ end: "custom", endDate: e.target.value })} /></label>
            </div>
            <div className={result}>{text.endLine}</div>
          </div>
        </div>
      )}

      {/* Trade Deadline is not a playoff setting, so it sits above the Playoffs group, which then runs straight into
          the host's bracket options (the wizard's Customize panel). */}
      {deadlineShown && (
        <Field label="Trade Deadline" help={tips ? "tradeDeadlineWeeks" : undefined} as={deadline.value === DEADLINE_ON_DATE ? "div" : "label"} hint={deadline.value === DEADLINE_ON_DATE ? "The last day a trade goes through. It has to fall in the regular season." : undefined}>
          <Select aria-label="Trade Deadline" value={deadline.value} onChange={(v) => onPlan(withDeadlineChoice(plan, v, built))}>{deadline.options.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
          {deadline.value === DEADLINE_ON_DATE && <input type="date" className={`mt-1.5 ${dateCls}`} value={deadline.date ?? ""} min={deadline.min ?? undefined} max={deadline.max ?? undefined} aria-label="Trade deadline date" onChange={(ev) => ev.target.value && set({ deadlineDate: ev.target.value })} />}
        </Field>
      )}
      {h2h && (
        <div className="grid gap-2.5">
          <SubHead>Playoffs</SubHead>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-x-3 gap-y-2.5">
            <Field label="Playoff Teams" help={tips ? "playoffTeams" : undefined}><Select value={String(playoffs.teams)} onChange={(v) => onPlayoffs(resizePlayoffs(playoffs, Number(v)))}><option value="0">No playoffs</option>{teamChoices.map((n) => <option key={n} value={String(n)}>{playoffTeamsLabel(n)}</option>)}</Select></Field>
            {bracket && <PlayoffWeeksFields playoffs={playoffs} onPlayoffs={onPlayoffs} customize={customize} tips={tips} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** A list of week counts plus a saved value outside it, so a stored length always shows as the current choice. */
const withCurrent = (list: readonly number[], cur: number) => (list.includes(cur) ? [...list] : [...list, cur].sort((a, b) => a - b));
const weekOptions = (list: readonly number[], cur: number) => withCurrent(list, cur).map((n) => <option key={n} value={String(n)}>{n} week{n > 1 ? "s" : ""}</option>);

/**
 * The playoff round lengths, one control for the wizard's Season step and League Settings > Playoffs. On Standard
 * (`customize` off) Weeks per Round sets every round, the Championship included, so nothing hidden changes the league. Under
 * Customize, Championship Weeks gives the Championship its own length and Playoff Round Lengths sets the rounds one by one.
 * `changedDots` marks a value off the standard (League Settings).
 */
export function PlayoffWeeksFields({ playoffs, onPlayoffs, customize, tips = false, changedDots = false }: {
  playoffs: PlanPlayoffsValue; onPlayoffs: (p: PlanPlayoffsValue) => void; customize: boolean; tips?: boolean; changedDots?: boolean;
}) {
  const rows = useSettingRows();
  const [perRound, setPerRound] = useState(false);
  const teams = Number(playoffs.teams) || 0;
  const rounds = playoffRoundCount(teams);
  if (rounds < 1) return null;
  const wpr = weeksPerRoundOf(playoffs);
  const champ = championshipWeeks(playoffs);
  const offered = customize && rounds >= 3;
  // On while the commissioner has it on, or while the saved rounds differ, so a saved length is never hidden.
  const on = (offered && perRound) || perRoundLengths(playoffs);
  const toggle = (
    <Toggle label={SETTINGS_HELP.playoffRoundLengths.label} help="playoffRoundLengths" hint="Off, the rounds before the Championship run the weeks per playoff round and the Championship runs the Championship Weeks." checked={on}
      onChange={(v) => { setPerRound(v); if (!v) onPlayoffs(withPlayoffWeeks(playoffs, { weeksPerRound: wpr })); }} />
  );
  return (
    <>
      {!on && <Field label={SETTINGS_HELP.weeksPerRound.label} help={tips ? "weeksPerRound" : undefined} changed={changedDots ? wpr !== 1 : undefined}>
        <Select value={String(wpr)} onChange={(v) => { const n = Number(v); onPlayoffs(withPlayoffWeeks(playoffs, customize ? { weeksPerRound: n } : { weeksPerRound: n, championship: n })); }}>{weekOptions(WEEKS_PER_ROUND_CHOICES, wpr)}</Select>
      </Field>}
      {!on && customize && <Field label="Championship Weeks" help={tips ? "championshipWeeks" : undefined} changed={changedDots ? champ !== wpr : undefined}>
        <Select value={String(champ)} onChange={(v) => onPlayoffs(withPlayoffWeeks(playoffs, { championship: Number(v) }))}>{weekOptions(ROUND_WEEKS_CHOICES, champ)}</Select>
      </Field>}
      {offered && (rows ? toggle : <div className="col-span-full">{toggle}</div>)}
      {on && Array.from({ length: rounds }, (_, i) => i + 1).map((r) => {
        const len = roundWeeksOf(playoffs, r);
        return <Field key={r} label={playoffRoundName(r, teams)}><Select value={String(len)} onChange={(v) => onPlayoffs(withRoundWeeks(playoffs, r, Number(v)))}>{weekOptions(ROUND_WEEKS_CHOICES, len)}</Select></Field>;
      })}
    </>
  );
}

const DAY_CLS: Record<PlanDayKind, string> = {
  out: "",
  pre: "bg-card text-muted-foreground",
  off: "bg-muted text-muted-foreground",
  ra: "bg-secondary/10",
  rb: "bg-secondary/20",
  po: "bg-primary text-primary-foreground font-bold",
  po2: "bg-[hsl(100_50%_28%)] text-white font-bold",
  nog: "text-muted-foreground",
};
/** The All-Star break's hatch, on theme colors so it follows dark mode; the cells and the legend both use it. */
const HATCH: CSSProperties = { background: "repeating-linear-gradient(135deg, hsl(var(--muted)) 0 4px, hsl(var(--border)) 4px 6px)" };
/**
 * The calendar's day marks, each its own shape so none rests on colour alone (W135): Opening Day a circle, the All-Star
 * Game a diamond, the last MLB game a square, and a guillotine cut day the scissors (W021). The cells and the legend
 * keys both draw them from here, so a key and its cells never differ.
 */
const MARK: Record<"open" | "asg" | "last", string> = { open: "rounded-full bg-primary", asg: "rotate-45 rounded-[1px] bg-[hsl(45_95%_50%)]", last: "rounded-[1px] bg-destructive" };
const CUT_ICON = "h-[9px] w-[9px] shrink-0";
const DEADLINE = "shadow-[inset_0_0_0_2px_hsl(var(--destructive))]";
/** One outline for every square swatch, so a light swatch still shows against the panel. */
const swatch = "inline-block h-3 w-3 rounded-[3px] ring-1 ring-inset ring-border";
const dot = "inline-block h-2 w-2";
/**
 * Each legend key's swatches, built from the classes and marks the calendar cells use, so a key and its cells never
 * differ (W110, W135). Presentation only: which keys show comes from calendarLegend.
 */
const LEGEND_SWATCH: Record<LegendKey, { className: string; style?: CSSProperties; icon?: LucideIcon }[]> = {
  regular: [{ className: `${swatch} ${DAY_CLS.ra}` }, { className: `${swatch} ${DAY_CLS.rb}` }],
  playoffs: [{ className: `${swatch} ${DAY_CLS.po}` }],
  allStar: [{ className: swatch, style: HATCH }],
  notScored: [{ className: `${swatch} ${DAY_CLS.off}` }],
  noGames: [{ className: `${swatch} ${DAY_CLS.pre}` }],
  deadline: [{ className: `${swatch} ${DEADLINE}` }],
  open: [{ className: `${dot} ${MARK.open}` }],
  asg: [{ className: `${dot} ${MARK.asg}` }],
  last: [{ className: `${dot} ${MARK.last}` }],
  cut: [{ className: "h-3 w-3 shrink-0", icon: Scissors }],
};

/**
 * The calendar panel: the header totals, the legend, the month grids and the warning under too few regular weeks.
 * `dense` (the setup wizard's Season step, Nov 18 2026) draws smaller days so four months fit across the step.
 */
export function SeasonCalendar({ year, text, months, readOnly = false, dense = false }: { year: number; text: SeasonPlanText; months: ReturnType<typeof seasonMonths>; readOnly?: boolean; dense?: boolean }) {
  const t = text.summary;
  return (
    <aside className="min-w-0" aria-label="Season Calendar">
      <div className="overflow-hidden rounded-[10px] border border-border bg-background">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 bg-secondary px-3.5 py-2.5 text-white">
          <span className="font-display text-[24px] leading-none">{year} Season Calendar</span>
          <div className="flex flex-wrap gap-x-[18px] gap-y-1.5 text-[13px] text-white/85">
            {t.periods ? <>
              <span><b className="font-extrabold tabular-nums text-white">{t.periods}</b> cut periods, {t.regularSpan}</span>
              <span>Last cut <b className="font-extrabold tabular-nums text-white">{t.lastCut}</b></span>
            </> : <>
              <span><b className="font-extrabold tabular-nums text-white">{t.regularWeeks}</b> {text.regularWord}, {t.regularSpan}</span>
              <span>{t.playoffSpan ? <><b className="font-extrabold tabular-nums text-white">{t.playoffWeeks}</b> playoff week{t.playoffWeeks === 1 ? "" : "s"}, {t.playoffSpan}</> : "No playoffs"}</span>
            </>}
            {t.deadline && <span>Deadline <b className="font-extrabold tabular-nums text-white">{t.deadline}</b></span>}
          </div>
        </div>
        <div className="grid gap-3 px-3.5 py-3">
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
            {calendarLegend(months, text.unit).map(({ key, label }) => (
              <span key={key} className="inline-flex items-center gap-[5px]">{LEGEND_SWATCH[key].map((sw, i) => sw.icon ? <sw.icon key={i} className={sw.className} aria-hidden /> : <i key={i} className={sw.className} style={sw.style} />)}{label}</span>
            ))}
          </div>
          <div className={dense ? "grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3.5 gap-y-3" : "grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-x-4 gap-y-3.5"}>
            {months.map((m) => (
              <div key={m.name}>
                <div className={`mb-1 font-display leading-none ${dense ? "text-[17px]" : "text-[20px]"}`}>{m.name}</div>
                <div className={`grid tabular-nums ${dense ? "grid-cols-[30px_repeat(7,minmax(0,1fr))] gap-px" : "grid-cols-[38px_repeat(7,minmax(0,1fr))] gap-0.5"}`}>
                  <span />
                  {["M", "T", "W", "T", "F", "S", "S"].map((x, i) => <span key={i} className={`pb-0.5 text-center font-bold text-muted-foreground ${dense ? "text-[10px]" : "text-[11px]"}`}>{x}</span>)}
                  {m.rows.map((r, ri) => (
                    <RowCells key={ri} label={r.label} playoff={r.playoff} days={r.days} dense={dense} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          {text.warning && <div className="rounded-md bg-warning/15 px-2.5 py-[7px] text-[12px] font-semibold text-warning">{text.warning}</div>}
          <div className={FIELD_HINT}>{text.calendarNote}{readOnly ? "" : " Change any setting and the calendar redraws."}</div>
        </div>
      </div>
    </aside>
  );
}

function RowCells({ label, playoff, days, dense = false }: { label: string; playoff: boolean; days: ReturnType<typeof seasonMonths>[number]["rows"][number]["days"]; dense?: boolean }) {
  const cell = dense ? "h-[21px] px-[3px] py-px text-[10.5px]" : "h-[26px] px-1 py-0.5 text-[12px]";
  const mark = dense ? "bottom-[2px] left-[2px] h-[5px] w-[5px] ring-1" : "bottom-[3px] left-[3px] h-[7px] w-[7px] ring-[1.5px]";
  return (
    <>
      <span className={`flex items-center whitespace-nowrap font-bold ${dense ? "text-[9px] tracking-tight" : "text-[11px]"} ${playoff ? "text-primary" : "text-secondary dark:text-foreground"}`}>{label}</span>
      {days.map((d, i) => d == null
        ? <span key={i} className={dense ? "h-[21px]" : "h-[26px]"} />
        : (
          <span key={i} title={d.title} style={d.kind === "nog" ? HATCH : undefined} className={`relative flex items-start justify-end rounded ${cell} ${DAY_CLS[d.kind]} ${d.deadline ? DEADLINE : ""}`}>
            {d.day}
            {d.cut && <Scissors className={`absolute ${dense ? "left-[2px] top-[2px] h-[7px] w-[7px] shrink-0" : `left-[3px] top-[3px] ${CUT_ICON}`}`} aria-hidden />}
            {d.marker && <i className={`absolute ${mark} ring-white ${MARK[d.marker]}`} aria-hidden />}
            {/* The day's marks in words for a screen reader; the title stays for a mouse. */}
            {(d.marker || d.deadline || d.cut) && <span className="sr-only">{d.title}</span>}
          </span>
        ))}
    </>
  );
}
