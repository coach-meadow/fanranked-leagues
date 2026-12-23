/**
 * The Season step: the Season Calendar at the top of the step at full width, redrawn as any answer
 * changes, and the editors its Open rows draw (the round lengths, the division names and the three tie-breaker lists).
 * Every date and week comes from shared/hosted/seasonPlan.ts through useSeasonPlan, the same build the rows read.
 */
import { useMemo } from "react";
import { isH2h, type PlayoffsSection } from "@shared/hosted/setup";
import { playoffRoundCount, roundWeeksOf, weeksPerRoundOf, ROUND_WEEKS_CHOICES } from "@shared/hosted/scoringPeriods";
import { DEFAULT_SEASON_PLAN, withPlayoffWeeks, withRoundWeeks, perRoundLengths } from "@shared/hosted/seasonPlan";
import { playoffRoundName } from "@shared/hosted/bracket";
import { DIVISION_NAME_MAX, resolveTiebreakers, tiebreakersToSave, playoffTiebreakersToSave } from "@shared/hosted/standings";
import { SeasonCalendar, useSeasonPlan } from "../SeasonPlanEditor";
import { MatchupTieBreakerFields, TieBreakerFields } from "../SeasonOptions";
import { Field, Select, inputCls } from "../Sheet";
import { SmallButton } from "../AppShell";
import { wizardPlayoffs, wizardPlanFrom, isDraftAndHold, type WizardState } from "./wizardState";
import type { StepPart } from "./stepParts";

/** The calendar of the season the answers build. A guillotine league's shows its cut periods (W021); a league that makes no trades has no deadline on it (W018). */
function Calendar({ s, today }: { s: WizardState; today?: string }) {
  const playoffs = useMemo(() => wizardPlayoffs(s), [s.playoffs, s.teamCount, s.scoring.format]); // eslint-disable-line react-hooks/exhaustive-deps
  const guillotine = useMemo(() => (s.leagueType === "guillotine" ? { teamCount: s.teamCount } : undefined), [s.leagueType, s.teamCount]);
  // The scoring period picked on this step (the Monday week until one is): the calendar is cut into it.
  const view = useSeasonPlan(s.plan ?? DEFAULT_SEASON_PLAN, playoffs, s.seasonYear, { h2h: isH2h(s.scoring.format), from: wizardPlanFrom(s, today), trades: !isDraftAndHold(s), guillotine, period: s.period, teamCount: s.teamCount });
  return <SeasonCalendar year={s.seasonYear} text={view.text} months={view.months} dense />;
}

const fields = "grid gap-3 sm:grid-cols-3";
const setAdv = (s: WizardState, patch: Partial<WizardState["adv"]>): Partial<WizardState> => ({ adv: { ...(s.adv ?? {}), ...patch } });

export const seasonStep: StepPart<"season"> = {
  top: ({ s, ctx }) => <Calendar s={s} today={ctx.today} />,
  editors: {
    // Each round its own length. One length for every round again puts the rounds back on Weeks per Playoff Round.
    roundLengths: ({ s, set }) => {
      const p = s.playoffs;
      const teams = Number(p.teams) || 0;
      const weeks = (cur: number) => (ROUND_WEEKS_CHOICES.includes(cur) ? ROUND_WEEKS_CHOICES : [...ROUND_WEEKS_CHOICES, cur].sort((a, b) => a - b)).map((n) => <option key={n} value={String(n)}>{n} week{n > 1 ? "s" : ""}</option>);
      return (
        <div className="grid gap-3">
          <div className={fields}>
            {Array.from({ length: playoffRoundCount(teams) }, (_, i) => i + 1).map((r) => {
              const len = roundWeeksOf(p, r);
              return <Field key={r} label={playoffRoundName(r, teams)}><Select value={String(len)} onChange={(v) => set({ playoffs: withRoundWeeks(p, r, Number(v)) as PlayoffsSection })}>{weeks(len)}</Select></Field>;
            })}
          </div>
          {perRoundLengths(p) && <div><SmallButton variant="outline" onClick={() => set({ playoffs: withPlayoffWeeks(p, { weeksPerRound: weeksPerRoundOf(p) }) as PlayoffsSection })}>Use One Length for Every Round</SmallButton></div>}
        </div>
      );
    },
    divisionNames: ({ s, set }) => (
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {s.divisionNames.map((name, i) => <input key={i} value={name} maxLength={DIVISION_NAME_MAX} onChange={(e) => set({ divisionNames: s.divisionNames.map((n, j) => (j === i ? e.target.value : n)) })} className={inputCls} aria-label={`Division ${i + 1} Name`} />)}
      </div>
    ),
    tiebreakers: ({ s, set }) => (
      <div className={fields}>
        <TieBreakerFields value={resolveTiebreakers({ tiebreakers: s.adv?.tiebreakers }).slice(0, 3)} format={s.scoring.format} divisions={s.divisionNames.length} onChange={(v) => set(setAdv(s, { tiebreakers: tiebreakersToSave(v) ?? undefined }))} />
      </div>
    ),
    matchupTiebreakers: ({ s, set }) => (
      <div className={fields}>
        <MatchupTieBreakerFields value={s.adv?.matchupTiebreakers ?? []} format={s.scoring.format} divisions={s.divisionNames.length} playoff={false} onChange={(v) => set(setAdv(s, { matchupTiebreakers: v.length ? v : undefined }))} />
      </div>
    ),
    playoffTiebreakers: ({ s, set }) => (
      <div className={fields}>
        <MatchupTieBreakerFields value={s.adv?.playoffTiebreakers ?? ["highest_seed"]} format={s.scoring.format} divisions={s.divisionNames.length} playoff onChange={(v) => { const save = playoffTiebreakersToSave(v); set(setAdv(s, { playoffTiebreakers: save.length ? save : undefined })); }} />
      </div>
    ),
  },
};
