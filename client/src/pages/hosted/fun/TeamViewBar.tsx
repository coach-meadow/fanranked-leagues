/**
 * The desktop Team tab's period control: over the roster the date stepper, the period control
 * and the period's dates. teamViews.ts is the registry of views. The views strip down the left of a synced league's
 * roster is components/leagues/leagueLook/team/TeamViewStrip.tsx. Desktop only; the phone keeps its range dropdown.
 */
import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { TextTabs } from "@/components/ui/text-tabs";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FOCUS } from "./AppShell";
import { CardHead } from "./DesktopShell";
import { useLeagueFrame } from "./leagueFrame";
import type { IntentProps } from "./prefetch";
import { teamViewOf, periodOf, offseasonPeriod, periodSlot, readTeamViewChoice, writeTeamViewChoice, TEAM_VIEW_SCOPE, type TeamViewDef, type TeamPeriod, type TeamViewChoice, type TeamViewScope } from "./teamViews";

export interface TeamViewState {
  view: TeamViewDef;
  period: TeamPeriod;
  periods: TeamPeriod[];
  setView: (key: string) => void;
  setPeriod: (key: string) => void;
  /** Another view on a period of its own, where it offers it (the Total info's "Go to Team Log to see."). */
  goTo: (viewKey: string, periodKey: string) => void;
}

/**
 * The view and period on screen, saved per league in this browser. `date` names the seasons a past-season period
 * reads. In Offseason Mode a view opens on its full season and keeps its own saved period (periodSlot). `logSeasons`:
 * the seasons the league played on Yahoo, which the Team Log lists too (team-day `logSeasons`, once it has answered).
 * `arrange`: a page that shows a view's periods in an order of its own (teamViewFrame.ts framedPeriods).
 * `scope`: the page's views and where it keeps its choice (the Players tab keeps its own, PLAYERS_VIEW_SCOPE).
 */
export function useTeamView(leagueId: string, date: string, onToday: boolean, offseason = false, logSeasons?: readonly number[], scope: TeamViewScope = TEAM_VIEW_SCOPE, arrange?: (view: TeamViewDef, periods: readonly TeamPeriod[]) => TeamPeriod[]): TeamViewState {
  const [saved, setSaved] = useState<{ leagueId: string; choice: TeamViewChoice }>(() => ({ leagueId, choice: readTeamViewChoice(leagueId, scope) }));
  // Another league on the same screen reads its own choice.
  const choice = saved.leagueId === leagueId ? saved.choice : readTeamViewChoice(leagueId, scope);
  const view = teamViewOf(choice.view, scope.views);
  const offered = view.periods({ date, onToday, logSeasons });
  const periods = arrange ? arrange(view, offered) : offered;
  const slot = periodSlot(view.key, offseason);
  const period = periodOf(periods, choice.periods[slot], offseason ? offseasonPeriod(periods, date) : null);
  const save = (next: TeamViewChoice) => { setSaved({ leagueId, choice: next }); writeTeamViewChoice(leagueId, next, scope); };
  return {
    view, period, periods,
    setView: (key) => save({ ...choice, view: teamViewOf(key, scope.views).key }),
    setPeriod: (key) => save({ ...choice, periods: { ...choice.periods, [slot]: key } }),
    goTo: (viewKey, periodKey) => {
      const next = teamViewOf(viewKey, scope.views);
      const offers = next.periods({ date, onToday, logSeasons }).some((p) => p.key === periodKey);
      save({ view: next.key, periods: offers ? { ...choice.periods, [periodSlot(next.key, offseason)]: periodKey } : choice.periods });
    },
  };
}

/**
 * The card around the day view: overflow clip, not hidden, so the views strip can stay in view as the roster scrolls
 * (a card that hides its overflow is a scroll container, and sticky would hold to it, not to the page).
 */
export const STRIP_CARD_STYLE: CSSProperties = { overflow: "clip" };

/** A season before this one: it sits in the Past Seasons menu after the tabs, not as a tab of its own. */
export const isPastSeason = (p: TeamPeriod) => !!p.more || p.range.kind === "past";

/**
 * The row over the roster: the period as the site's text tabs
 * on a 1px rule, the seasons before this one in a Past Seasons menu at the end of the tabs (its label turns to the
 * season once one is picked), and at the right the date stepper (`stepper`, only when the caller shows it: a one-day
 * period, or a day other than today), the live badge and the period's dates in 12px muted. A view
 * with one choice (Board, Ownership, Keeper Value) shows that choice as plain words: one tab picks nothing.
 */
export function TeamPeriodRow({ stepper, state, live, dates, pastIntent }: { stepper?: ReactNode; state: TeamViewState; live?: ReactNode; dates: string;
  /** Pointer over, press on or focus on Past Seasons: start loading each past season (prefetch.ts), so a pick opens on data. */
  pastIntent?: IntentProps }) {
  const tabs = state.periods.filter((p) => !isPastSeason(p)), past = state.periods.filter(isPastSeason);
  const onPast = isPastSeason(state.period);
  // In the Navy Bar the row runs the column's full width.
  const framed = !!useLeagueFrame();
  return (
    <div className={`${framed ? "px-4" : "mx-6"} flex flex-wrap items-end gap-x-5 border-b border-border`} data-testid="team-period-row">
      {state.periods.length === 1
        ? <span className="pb-3 pt-3.5 text-[13.5px] font-semibold">{state.period.label}</span>
        : <TextTabs items={tabs.map((p) => ({ key: p.key, label: p.label }))} active={onPast ? null : state.period.key} onChange={state.setPeriod} label="Period" />}
      {past.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger {...pastIntent} className={cn("inline-flex items-center gap-1 border-0 border-b-2 bg-transparent px-0 pb-3 pt-3.5 text-[13.5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", onPast ? "border-primary font-semibold" : "border-transparent")}>
            {onPast ? state.period.label : "Past Seasons"}<ChevronDown aria-hidden className="h-3.5 w-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {past.map((p) => <DropdownMenuItem key={p.key} onSelect={() => state.setPeriod(p.key)} className={p.key === state.period.key ? "font-semibold text-primary" : undefined}>{p.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <div className={`ml-auto flex items-center gap-3.5 ${framed ? "self-center" : "pb-2"}`}>
        {stepper}
        {live}
        {dates && <span className="whitespace-nowrap text-[12px] text-muted-foreground">{dates}</span>}
      </div>
    </div>
  );
}

/**
 * The top of the desktop Team card: the view's name in the
 * title font, and at the right the lineup actions and the trade button. The lineup actions are one navy button with
 * the rest in its menu: Optimize Lineup where Frank can, else Start Active Players, and Auto-Start Daily as a check.
 */
export function TeamHead({ title, lineup, trade, info, note }: {
  title: string;
  /** Behind the "i" beside the title, in the Navy Bar: what the view's numbers are and how to move a player. */
  info?: ReactNode;
  /** In the Navy Bar, a few muted words before the buttons. */
  note?: string;
  lineup?: { optimize?: () => void; startActive: () => void; autoStart?: { on: boolean; busy: boolean; set: (on: boolean) => void } } | null;
  trade?: ReactNode;
}) {
  const main = lineup ? (lineup.optimize ? { label: "Optimize Lineup", run: lineup.optimize } : { label: "Start Active Players", run: lineup.startActive }) : null;
  const hasMenu = !!lineup && (!!lineup.optimize || !!lineup.autoStart);
  const frame = useLeagueFrame();
  const btn = frame ? "border border-[#50648A] bg-transparent text-white hover:bg-white/10" : "bg-secondary text-secondary-foreground";
  const actions = (
      <div className="flex items-center gap-2">
        {lineup && main && (
          <span className="inline-flex">
            <button type="button" onClick={main.run} className={cn("inline-flex h-8 items-center whitespace-nowrap px-3.5 text-xs font-bold", btn, FOCUS, hasMenu ? "rounded-l-md" : "rounded-md")}>{main.label}</button>
            {hasMenu && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="More lineup actions" className={cn("inline-flex h-8 items-center rounded-r-md px-2", btn, frame ? "border-l-0" : "border-l border-secondary-foreground/25", FOCUS)}>
                  <ChevronDown aria-hidden className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[220px]">
                  {lineup.optimize && <DropdownMenuItem onSelect={lineup.optimize}>Optimize Lineup</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={lineup.startActive}>Start Active Players</DropdownMenuItem>
                  {lineup.autoStart && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuCheckboxItem checked={lineup.autoStart.on} disabled={lineup.autoStart.busy} onCheckedChange={(on) => lineup.autoStart!.set(on === true)}
                        title="Each morning before the first game, open spots fill and starters without a game sit for bench players who have one.">
                        Auto-Start Daily
                      </DropdownMenuCheckboxItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </span>
        )}
        {trade}
      </div>
  );
  if (frame) return <div data-testid="team-head"><CardHead title={title} info={info} right={<>{note && <span className="text-[12px]">{note}</span>}{actions}</>} /></div>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-6 pb-0.5 pt-4" data-testid="team-head">
      <h2 className="m-0 font-display text-[28px] font-normal leading-none">{title}</h2>
      {actions}
    </div>
  );
}
