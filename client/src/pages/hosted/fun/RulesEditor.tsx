/**
 * Commissioner editor for the league rules engine (dynasty build plan 1.3):
 * position eligibility (PositionEligibilityEditor.tsx), games-played caps, innings minimum, lineup
 * cadence and lock, best ball. Same component in the fun settings, the setup
 * wizard and the dynasty settings panel.
 *
 * Layout C: the dynasty settings page shows each part as
 * its own section (`part`), drawn as setting rows with a changed-from-default
 * dot; the Fantrax-level caps sit behind Show Advanced Settings. Without
 * `part` every part renders in order (or the ones in `parts`, each with its
 * sub-heading), as the other callers expect.
 */
import { LINEUP_VISIBILITY, LINEUP_VISIBILITY_LABELS, type LineupVisibility } from "@shared/hosted/lineupVisibility";
import { DEFAULT_RULES, LINEUP_CADENCES, LINEUP_CADENCE_LABELS, LINEUP_LOCK_SCOPES, lockScopeOf, lockScopeOffered, lockDaysOf, lockDaysHint, lockScopeLabel, lockScopeHint, locksPerWindow, dailyLineupChanges, lineupCadenceOf, ROSTER_RULE_MAX, MLB_TEAM_LIMIT, NEW_LEAGUE_RESERVE_RULES, MINORS_RULES, MINORS_RULE_LABELS, TWO_WAY_LABELS, TWO_WAY_MODES, TWO_WAY_RULE_TEXT, twoWayStateLock, TAXI_FITS, TAXI_FITS_LABELS, NA_FITS, NA_FITS_LABELS, IL_QUALIFIES, IL_QUALIFIES_LABELS, RULE_LIMITS_MAX, ROOKIE_LIMIT, CAP_WINDOW_WORD, capWindowOf, pitchingMinimumsApply, rookieMinimumCap, resolveRules, type IlQualifies, type LeagueRules, type LineupCadence, type LineupLockScope, type NaFits, type TaxiFits } from "@shared/hosted/rules";
import { DAY_NAMES, DAY_SHORT } from "@shared/hosted/etTime";
import { ACTIVE_SLOTS, isPitcherSlot, slotLabel, slotCount, type RosterSlots } from "@shared/hosted/rosterSlots";
import { reserveSpotsOn } from "@shared/hosted/reserveSpots";
import { naRuleText } from "@shared/hosted/rulesSummary";
import { AdvancedPart, SubHead } from "./SettingsGroups";
import { InjuryTypesPanel, INJURY_TYPES_HINT } from "./InjuryTypes";
import { Field, Toggle, Num, ToggleChip, inputCls } from "./Sheet";
import { RowTableScope, SettingBlock, useRowTable, useSettingRows } from "./settingsRows";
import { PositionEligibilityEditor } from "./PositionEligibilityEditor";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { lineupLockHint, leagueLockHint, dailyChangesHint, startsMaxHint, shortPeriodMinimumNote, addsPerPeriodHint, IL_QUALIFIES_HINT, type MatchupMinimum } from "@shared/hosted/rulesHints";
import { periodLimitLabel, resolvePeriod } from "@shared/hosted/scoringPeriods";

/**
 * A setting the host already shows, left out here (the setup wizard gives the lineup lock, the IL rule and the starts
 * cap rows of their own, and its Roster Deadline cards set the cadence). One name per setting on a
 * step (W054); WaiversEditor takes the same kind of list. rookieLimits (W083) and lockByDay (W018) are settings that do
 * not apply: a league whose rosters are released every rollover has no rookie minimum or maximum, and a best ball
 * league, whose lineups are set for every team, has no lock times by day.
 */
export type RulesField = "cadence" | "lock" | "ilQualifies" | "startsMax" | "rookieLimits" | "lockByDay";

/**
 * First Pitch Locks draws where this editor also draws the Roster Deadline, since its choices are worded
 * by it, and only with a first pitch lock in a league that sets lineups: a fixed time locks every spot at once and a
 * best ball lineup never locks, so neither has the choice (rules.ts lockScopeOffered). The setup wizard's Rosters step
 * draws the deadline and the lock itself, so the field stays out of its Advanced fold until that step offers it.
 */
export const lockScopeShown = (r: LeagueRules, omit: readonly RulesField[]): boolean => !omit.includes("cadence") && !r.bestBall && lockScopeOffered(r);

/**
 * Daily Lineup Changes draws under a weekly or per-period Roster Deadline, where this editor draws that
 * deadline (so not in the setup wizard's Advanced fold, as First Pitch Locks), and never in a best ball league.
 */
export const dailyChangesShown = (r: LeagueRules, omit: readonly RulesField[]): boolean => !omit.includes("cadence") && !r.bestBall && locksPerWindow(r);

/** Extra Lock Days draws under a weekly Roster Deadline, where this editor draws that deadline, never in best ball. */
export const lockDaysShown = (r: LeagueRules, omit: readonly RulesField[]): boolean => !omit.includes("cadence") && !r.bestBall && r.lineups.cadence === "weekly";

/** The week's days but its start, as chips: the days a weekly lineup locks on beside the start (Extra Lock Days). */
export function LockDaysPicker({ start, value, onChange }: { start: number; value: readonly number[]; onChange: (days: number[]) => void }) {
  const order = [1, 2, 3, 4, 5, 6].map((i) => (start + i) % 7);
  const toggle = (day: number) => onChange(value.includes(day) ? value.filter((x) => x !== day) : [...value, day].sort((a, b) => a - b));
  return (
    <div className="flex flex-wrap gap-1.5 py-1" role="group" aria-label="Extra lock days">
      {order.map((day) => <ToggleChip key={day} on={value.includes(day)} onClick={() => toggle(day)}>{DAY_SHORT[day]}</ToggleChip>)}
    </div>
  );
}

export type RulesPart = "eligibility" | "lineups" | "rookies" | "il" | "minors" | "limits" | "offseason";

// The Lineup Lock, Starts Maximum and Who Fits an IL Spot hints are the same here and in the setup wizard's rows (W054).
export { lineupLockHint, dailyChangesHint, startsMaxHint, IL_QUALIFIES_HINT };

const NO_OMIT: readonly RulesField[] = [];

export function RulesEditor({ value, onChange, roto = true, bestBall = true, slots, leagueId, leagueState, previewSeason, format, part, parts, guillotine = false, omit = NO_OMIT, period }: { value: Partial<LeagueRules> | null | undefined; onChange: (v: LeagueRules) => void; roto?: boolean; /** The league's scoring format: which stat caps apply, and over a week or the season. Without it, the caps show for roto only. */ format?: string; /** Best ball only applies to head-to-head and season points formats; a roto league hides the toggle (P0, Sep 26 2026). */ bestBall?: boolean; /** The league's roster slots, so the minimum-starters editor lists only the slots it has. */ slots?: Record<string, number> | null; /** When set, the Injured List section also edits the league's custom injury types (saved on their own), and Who Changes reads this league's players. */ leagueId?: string; /** The league's state, which decides whether Two-Way Players can still change (twoWayStateLock). */ leagueState?: string | null; /** No league yet (the setup wizard): Who Changes reads the draft pool of this season. */ previewSeason?: number; /** One part only, for a settings page that shows each part as its own section. */ part?: RulesPart; /** Several parts with their sub-headings, for a page that shows some parts here and others elsewhere (the setup wizard). */ parts?: readonly RulesPart[]; /** A guillotine league: caps count per cut period, and the innings minimum is the guillotine's Innings per Week (guillotineEngine.ts), so the league's own minimums do not show. */ guillotine?: boolean; /** Fields the host step already shows (the setup wizard's Rosters step), left out here. WaiversEditor takes the same kind of list. */ omit?: readonly RulesField[]; /** The league's scoring period (settings.schedule.period): an innings, starts or games minimum beside a period shorter than a week gets a note under its field (rulesHints.ts shortPeriodMinimumNote), and the per-period add limits are named for the period (scoringPeriods.ts periodLimitLabel). */ period?: unknown }) {
  const r = resolveRules(value);
  const minimumNote = (field: MatchupMinimum) => shortPeriodMinimumNote(field, { value: r[field], format, guillotine, period });
  const d = DEFAULT_RULES;
  const rows = useSettingRows();
  const table = useRowTable();
  const set = (patch: Partial<LeagueRules>) => onChange({ ...r, ...patch });
  const setL = (patch: Partial<LeagueRules["lineups"]>) => onChange({ ...r, lineups: { ...r.lineups, ...patch } });
  const setIl = (patch: Partial<LeagueRules["roster"]["il"]>) => onChange({ ...r, roster: { ...r.roster, il: { ...r.roster.il, ...patch } } });
  const setMi = (patch: Partial<LeagueRules["roster"]["minors"]>) => onChange({ ...r, roster: { ...r.roster, minors: { ...r.roster.minors, ...patch } } });
  const setOff = (patch: Partial<LeagueRules["roster"]["offseason"]>) => onChange({ ...r, roster: { ...r.roster, offseason: { ...r.roster.offseason, ...patch } } });
  const setTx = (patch: Partial<LeagueRules["transactions"]>) => onChange({ ...r, transactions: { ...r.transactions, ...patch } });
  const setRk = (patch: Partial<LeagueRules["roster"]["rookies"]>) => onChange({ ...r, roster: { ...r.roster, rookies: { ...r.roster.rookies, ...patch } } });
  const setTaxi = (patch: Partial<LeagueRules["roster"]["taxi"]>) => onChange({ ...r, roster: { ...r.roster, taxi: { ...r.roster.taxi, ...patch } } });
  const setNa = (patch: Partial<LeagueRules["roster"]["na"]>) => onChange({ ...r, roster: { ...r.roster, na: { ...r.roster.na, ...patch } } });
  // The reserve spots this roster has (W068): IL, minors, NA and taxi settings show only where their spots exist, each
  // kind read through its slot family. With no roster shape every one shows.
  const on = reserveSpotsOn(slots);
  // Who fits NA and TAXI: the changed dot compares to what a new league gets, not the existing-league default.
  const nd = NEW_LEAGUE_RESERVE_RULES;
  const setMinActive = (slot: string, n: number) => {
    const next = { ...r.roster.minActive };
    if (Number.isFinite(n) && n > 0) next[slot] = Math.floor(n); else delete next[slot];
    onChange({ ...r, roster: { ...r.roster, minActive: next } });
  };
  // The league's starting slots; without a roster shape every starting slot is offered.
  const startSlots = ACTIVE_SLOTS.filter((k) => !slots || slotCount(slots as RosterSlots, k) > 0);
  // W122: the Minimum Starters grid also keeps any slot that still has a minimum set (left from another roster shape),
  // so a stale one shows (its max is the 0 spots the roster has) and can be cleared. The Games Cap grid keeps startSlots.
  const minSlots = ACTIVE_SLOTS.filter((k) => startSlots.includes(k) || (r.roster.minActive[k] ?? 0) > 0);
  const fixed = r.lineups.lock !== "first_pitch";
  // Stat caps by position: caps show for every format that knows its format; the innings and starts
  // minimums only where rate categories are scored, never in a guillotine league (pitchingMinimumsApply). The window
  // is the matchup, the cut period or the season (capWindowOf).
  const capsShown = format ? true : roto;
  const rateCats = format ? pitchingMinimumsApply(format, guillotine) : roto;
  const capWindow = format ? capWindowOf(format, guillotine) : "season";
  const capWord = CAP_WINDOW_WORD[capWindow];
  const setSlotCap = (slot: string, n: number) => {
    const next = { ...r.gamesCapBySlot };
    if (Number.isFinite(n) && n > 0) next[slot] = Math.floor(n); else delete next[slot];
    set({ gamesCapBySlot: next });
  };
  const show = (p: RulesPart) => (part ? part === p : parts ? parts.includes(p) : true);
  const shown = (f: RulesField) => !omit.includes(f);
  // The cadence and lock pair, unless the host draws both (the wizard: its deadline cards and its Lineup Lock row).
  const lineupFields = shown("cadence") || shown("lock");
  // Two-Way Players: picked in the wizard and in League Settings until the draft; after it, shown.
  const twoWay = r.roster.twoWay;
  const twoWayLock = leagueId ? twoWayStateLock(leagueState ?? "in_season") : null;
  // A sub-heading only when every part renders in one block; on the settings page each part is its own section.
  const head = (title: string, hint: string) => (part ? null : <SubHead hint={hint}>{title}</SubHead>);
  const grid = (cls: string) => (rows ? "" : `grid gap-4 ${cls}`);
  // Minors Grace Days also covers NA and taxi spots (reserveGraceDays), so it shows with the minors settings, or with
  // the taxi and NA rules when the roster has those spots but no minors spots, and nowhere when it has none of them.
  const minorsGrace = (on.minors || on.na || on.taxi) ? <Field label="Minors, NA and Taxi Grace Days" help="minorsGraceDays" changed={(r.roster.minors.graceDays ?? 3) !== (d.roster.minors.graceDays ?? 3)} hint="Days a graduated player may stay in a minors spot (or a player who no longer fits NA or TAXI in his) before the enforcement starts."><Num value={r.roster.minors.graceDays ?? 3} min={0} max={ROSTER_RULE_MAX.minorsGraceDays} onChange={(n) => setMi({ graceDays: n })} /></Field> : null;
  // League Settings' IL and minors sections say why they are empty instead of showing settings that do nothing.
  const noSpotsCls = rows ? "px-4 py-3 text-[12px] text-muted-foreground" : "text-[12px] text-muted-foreground";
  const lockByDayShown = shown("lockByDay");
  // The Roster section's rows above the slot grid (rookie limits and taxi age, then taxi and NA fits); each row takes a
  // top margin only when one sits above it, so a redraft roster opens straight on the slot grid (taxi implies rookieRow).
  const rookieRow = shown("rookieLimits") || on.taxi;
  const rowsAboveSlots = rookieRow || on.na;
  const lineupCapsInUse = r.gamesCapPerSlot !== d.gamesCapPerSlot || r.ipMinimum !== d.ipMinimum || r.gsMinimum !== d.gsMinimum || r.gamesMinimum !== d.gamesMinimum || r.startsMax !== d.startsMax || r.ipMax !== d.ipMax || Object.keys(r.gamesCapBySlot).length > 0 || (lockByDayShown && !!r.lineups.lockByDay);

  return (
    <div className={rows ? "" : "grid gap-5"}>
      {show("eligibility") && (
        <div>
          <PositionEligibilityEditor value={r.eligibility} onChange={(eligibility) => set({ eligibility })} chipInHeader={!!part}
            preview={leagueId ? { leagueId } : previewSeason ? { seasonYear: previewSeason } : null} />
          {/* How a two-way player is rostered (W068): a rule for every league, so it sits here rather than with the minors spots. */}
          <div className={rows ? "" : "mt-3"}>
            {twoWayLock
              ? <Field as="div" label="Two-Way Players" help="twoWayPlayers" hint={TWO_WAY_RULE_TEXT[twoWay]}><div className="py-1.5 text-[13px]" data-testid="two-way-rule">{TWO_WAY_LABELS[twoWay]}</div></Field>
              : <Field label="Two-Way Players" help="twoWayPlayers" hint={TWO_WAY_RULE_TEXT[twoWay]}><select value={twoWay} onChange={(e) => onChange({ ...r, roster: { ...r.roster, twoWay: e.target.value as LeagueRules["roster"]["twoWay"] } })} className={inputCls} data-testid="two-way-rule">{[...TWO_WAY_MODES].reverse().map((k) => <option key={k} value={k}>{TWO_WAY_LABELS[k]}</option>)}</select></Field>}
          </div>
        </div>
      )}
      {show("lineups") && (
        <div>
          {head("Lineups", lineupFields ? "How often lineups are set, when they lock, and the caps that stop a spot from scoring." : lockByDayShown ? "Lock times by day and the caps that stop a spot from scoring." : "The caps that stop a spot from scoring.")}
          {lineupFields && (
            <div className={grid("sm:grid-cols-2")}>
              {shown("cadence") && <Field label="Roster Deadline" help="lineupCadence" changed={r.lineups.cadence !== d.lineups.cadence} hint="Daily leagues set lineups per game day; weekly leagues lock for the week; per-period leagues lock once per scoring period."><select value={r.lineups.cadence} onChange={(e) => setL({ cadence: e.target.value as LineupCadence })} className={inputCls}>{LINEUP_CADENCES.map((k) => <option key={k} value={k}>{LINEUP_CADENCE_LABELS[k]}</option>)}</select></Field>}
              {shown("lock") && (
                <Field as="div" label="Lineup Lock" help="lineupLock" changed={r.lineups.lock !== d.lineups.lock} hint={leagueLockHint(r)}>
                  <div className="flex gap-2">
                    <select aria-label="Lineup lock" value={fixed ? "fixed" : "first_pitch"} onChange={(e) => setL({ lock: e.target.value === "fixed" ? "13:00" : "first_pitch" })} className={inputCls}><option value="first_pitch">First pitch</option><option value="fixed">Fixed time</option></select>
                    {fixed && <input type="time" aria-label="Lock time" value={r.lineups.lock} onChange={(e) => setL({ lock: e.target.value || "13:00" })} className={`${inputCls} w-36`} />}
                  </div>
                </Field>
              )}
              {lockScopeShown(r, omit) && (
                <Field label={SETTINGS_HELP.lineupLockScope.label} help="lineupLockScope" changed={r.lineups.lockScope != null} hint={lockScopeHint(lockScopeOf(r), lineupCadenceOf(r))}>
                  <select aria-label="First pitch locks" value={lockScopeOf(r)} onChange={(e) => setL({ lockScope: e.target.value as LineupLockScope })} className={inputCls}>{LINEUP_LOCK_SCOPES.map((k) => <option key={k} value={k}>{lockScopeLabel(k, lineupCadenceOf(r))}</option>)}</select>
                </Field>
              )}
            </div>
          )}
          {lockDaysShown(r, omit) && (() => {
            const start = resolvePeriod(period).startDay;
            const extra = lockDaysOf(r, start);
            return (
              <div className={rows ? "" : "mt-3"}>
                <Field as="div" label={SETTINGS_HELP.lockDays.label} help="lockDays" changed={extra.length > 0} hint={lockDaysHint(start, extra)}>
                  <LockDaysPicker start={start} value={extra} onChange={(days) => { const { lockDays: _old, ...rest } = r.lineups; onChange({ ...r, lineups: days.length ? { ...rest, lockDays: days } : rest }); }} />
                </Field>
              </div>
            );
          })()}
          {dailyChangesShown(r, omit) && <div className={rows ? "" : "mt-3"}><Toggle label={SETTINGS_HELP.dailyLineupChanges.label} help="dailyLineupChanges" changed={dailyLineupChanges(r)} hint={dailyChangesHint(r.lineups.cadence)} checked={dailyLineupChanges(r)} onChange={(v) => setL({ dailyChanges: v })} /></div>}
          {lockByDayShown && !r.bestBall && <div className={rows || !lineupFields ? "" : "mt-3"}><Field label="Hide Rosters Until the Deadline" help="lineupVisibility" changed={r.roster.lineupVisibility !== d.roster.lineupVisibility} hint="Who can see a team's lineup before it locks. Rosters stay public, and the commissioner sees every lineup."><select value={r.roster.lineupVisibility} onChange={(e) => onChange({ ...r, roster: { ...r.roster, lineupVisibility: e.target.value as LineupVisibility } })} className={inputCls}>{LINEUP_VISIBILITY.map((k) => <option key={k} value={k}>{LINEUP_VISIBILITY_LABELS[k]}</option>)}</select></Field></div>}
          {bestBall && <div className={rows || !lineupFields ? "" : "mt-3"}><Toggle label={SETTINGS_HELP.bestBall.label} help="bestBall" changed={r.bestBall !== d.bestBall} hint="The best legal lineup is set for every team each day, so lineups never lock. It changes nothing about adds, drops or trades." checked={r.bestBall} onChange={(v) => set({ bestBall: v })} /></div>}
          <AdvancedPart count={(capsShown ? (rateCats ? 5 : 2) + (shown("startsMax") ? 1 : 0) + 1 : 0) + (lockByDayShown ? 1 : 0)} what={lockByDayShown ? "lock times by day and scoring caps" : "scoring caps"} inUse={lineupCapsInUse || !part} pad="px-0">
            {lockByDayShown && <LockByDay value={r.lineups.lockByDay} onChange={(lockByDay) => setL({ lockByDay })} rows={rows} />}
            {capsShown && (
              <div className={grid("mt-3 sm:grid-cols-2")}>
                <Field label="Hitter Games Cap" help="gamesCapPerSlot" changed={r.gamesCapPerSlot !== d.gamesCapPerSlot} hint={`Each starting hitter spot scores this many games per ${capWord}, then stops. 0 = no limit.${capWindow === "season" ? " 162 is the standard." : ""}`}><Num value={r.gamesCapPerSlot} min={0} max={RULE_LIMITS_MAX.gamesCapPerSlot} onChange={(n) => set({ gamesCapPerSlot: n })} /></Field>
                {rateCats && <Field label="Innings Minimum" help="ipMinimum" changed={r.ipMinimum !== d.ipMinimum} hint={[capWindow === "matchup" ? "A staff below this for the matchup loses every pitching rate category in it (ERA, WHIP, K/9, BB/9 and the like). 0 = no limit." : capWindow === "season" ? "A staff still below this at season's end ranks last in every pitching rate category (ERA, WHIP, K/9, BB/9 and the like). Until then they rank as they stand. 0 = no limit." : "A staff below this ranks last in every pitching rate category (ERA, WHIP, K/9, BB/9 and the like). 0 = no limit.", minimumNote("ipMinimum")].filter(Boolean).join(" ")}><Num value={r.ipMinimum} min={0} max={RULE_LIMITS_MAX.ipMinimum} onChange={(n) => set({ ipMinimum: n })} /></Field>}
                {rateCats && <Field label="Starts Minimum" help="gsMinimum" changed={r.gsMinimum !== d.gsMinimum} hint={[`Starts a staff needs per ${capWord} before its pitching rate categories count, beside the innings minimum.${capWindow === "season" ? " Checked at season's end." : ""} 0 = no limit.`, minimumNote("gsMinimum")].filter(Boolean).join(" ")}><Num value={r.gsMinimum} min={0} max={RULE_LIMITS_MAX.gsMinimum} onChange={(n) => set({ gsMinimum: n })} /></Field>}
                {rateCats && <Field label="Games Minimum" help="gamesMinimum" changed={r.gamesMinimum !== d.gamesMinimum} hint={[`Hitter games a team needs per ${capWord} before its hitting rate categories count.${capWindow === "season" ? " Checked at season's end." : ""} Each hitter who plays in a game counts one. 0 = no limit.`, minimumNote("gamesMinimum")].filter(Boolean).join(" ")}><Num value={r.gamesMinimum} min={0} max={RULE_LIMITS_MAX.gamesMinimum} onChange={(n) => set({ gamesMinimum: n })} /></Field>}
                {shown("startsMax") && <Field label="Starts Maximum" help="startsMax" changed={r.startsMax !== d.startsMax} hint={startsMaxHint(capWindow)}><Num value={r.startsMax} min={0} max={RULE_LIMITS_MAX.startsMax} onChange={(n) => set({ startsMax: n })} /></Field>}
                <Field label="Innings Maximum" help="ipMax" changed={r.ipMax !== d.ipMax} hint={`Innings that count per ${capWord}. The outing that would pass it and every one after it do not count. 0 = no limit.`}><Num value={r.ipMax} min={0} max={RULE_LIMITS_MAX.ipMax} onChange={(n) => set({ ipMax: n })} /></Field>
                {/* Last, so the two fields a guillotine league keeps share a row (Starts Maximum and the minimums are hidden there). */}
                {!rows && guillotine && format !== "points" && <p className="text-[12px] text-muted-foreground sm:col-span-2">Guillotine leagues use Innings Minimum per Week, set with the scoring, in place of an innings or starts minimum.</p>}
              </div>
            )}
            {capsShown && <div className={rows ? "" : "mt-3"}><SlotGrid slots={startSlots} label="Games Cap by Spot" help="gamesCapBySlot" changed={Object.keys(r.gamesCapBySlot).length > 0} hint={`Games each spot scores per ${capWord}, in the order the games start (lineup order breaks a tie). Blank uses the hitter games cap for hitters; a pitcher spot is capped only when set here (appearances).`} values={r.gamesCapBySlot} placeholder={(k) => (isPitcherSlot(k) ? "0" : String(r.gamesCapPerSlot || 0))} max={() => RULE_LIMITS_MAX.gamesCapBySlot} onSet={setSlotCap} /></div>}
          </AdvancedPart>
        </div>
      )}
      {show("rookies") && (
        <div>
          {head("Rookies and Starters", shown("rookieLimits") ? "How many rookies a team carries and the starters each lineup spot must have at lock." : "The starters each lineup spot must have at lock.")}
          <div className={grid(`${rookieRow || on.taxi || on.na ? "mb-3 " : ""}sm:grid-cols-2`)}>
            <Field label="Max Players From One MLB Team" help="mlbTeamMax" changed={r.roster.mlbTeamMax !== d.roster.mlbTeamMax} hint="Most players a team may hold from one MLB club, every spot counted. 0 = no limit."><Num value={r.roster.mlbTeamMax} min={0} max={MLB_TEAM_LIMIT} onChange={(n) => onChange({ ...r, roster: { ...r.roster, mlbTeamMax: n } })} /></Field>
          </div>
          {rookieRow && <div className={grid("sm:grid-cols-2")}>
            {shown("rookieLimits") && <Field label="Rookie Minimum" help="rookieMin" changed={r.roster.rookies.min !== d.roster.rookies.min} hint="Fewest rookies a team may carry, every spot counted. 0 = no limit."><Num value={r.roster.rookies.min} min={0} max={rookieMinimumCap(r.roster.rookies)} onChange={(n) => setRk({ min: n })} /></Field>}
            {shown("rookieLimits") && <Field label="Rookie Maximum" help="rookieMax" changed={r.roster.rookies.max !== d.roster.rookies.max} hint="Most rookies a team may carry. Adds and trades past it are refused. 0 = no limit."><Num value={r.roster.rookies.max} min={0} max={ROOKIE_LIMIT} onChange={(n) => setRk({ max: n })} /></Field>}
            {on.taxi && <Field label="Taxi Squad Age Limit" help="taxiAgeMax" changed={r.roster.taxi.ageMax !== d.roster.taxi.ageMax} hint="A player older than this cannot sit in a taxi spot. 0 = no limit."><Num value={r.roster.taxi.ageMax} min={0} max={ROSTER_RULE_MAX.taxiAgeMax} onChange={(n) => setTaxi({ ageMax: n })} /></Field>}
          </div>}
          {(on.taxi || on.na) && (
            <div className={grid(`${rookieRow ? "mt-3 " : ""}sm:grid-cols-2`)}>
              {on.taxi && <Field label="Who Fits a Taxi Spot" help="taxiFits" changed={r.roster.taxi.fits !== nd.taxi.fits} hint="Called-up rookies: on the active MLB roster, under 130 career at-bats and 50 innings."><select value={r.roster.taxi.fits} onChange={(e) => setTaxi({ fits: e.target.value as TaxiFits })} className={inputCls}>{TAXI_FITS.map((k) => <option key={k} value={k}>{TAXI_FITS_LABELS[k]}</option>)}</select></Field>}
              {on.na && <Field label="Who Fits an NA Spot" help="naFits" changed={r.roster.na.fits !== nd.na.fits} hint={naRuleText(r).full}><select value={r.roster.na.fits} onChange={(e) => setNa({ fits: e.target.value as NaFits })} className={inputCls}>{NA_FITS.map((k) => <option key={k} value={k}>{NA_FITS_LABELS[k]}</option>)}</select></Field>}
              {!on.minors && minorsGrace}
            </div>
          )}
          {on.taxi && r.roster.taxi.fits === "rookie_status" && <div className={rows ? "" : "mt-3"}><Toggle label="Taxi Spots Take Rookies Only" help="taxiRookiesOnly" changed={r.roster.taxi.rookiesOnly !== d.roster.taxi.rookiesOnly} hint="Off, any player under the age limit fits. A taxi spot holds a player without scoring him." checked={r.roster.taxi.rookiesOnly} onChange={(v) => setTaxi({ rookiesOnly: v })} /></div>}
          <div className={rows || !rowsAboveSlots ? "" : "mt-3"}><SlotGrid slots={minSlots} label="Minimum Starters per Spot" help="minStarters" changed={Object.keys(r.roster.minActive).length > 0} hint="Starters a lineup must have in each spot when it locks. 0 = no limit. A short spot is flagged in the nightly roster check and the lineup reminder." values={r.roster.minActive} placeholder={() => "0"} max={(k) => (slots ? slotCount(slots as RosterSlots, k) : 15)} onSet={setMinActive} /></div>
        </div>
      )}
      {show("il") && (on.il || part) && (
        <div>
          {head("Injured List", "Who may sit in an IL spot and what happens when he is healthy again.")}
          {!on.il && <p className={noSpotsCls}>No IL spots on this roster. Add IL or 60-day IL spots under Roster Spots to use these settings.</p>}
          {on.il && <>
          <div className={grid("sm:grid-cols-2")}>
            {shown("ilQualifies") && <Field label="Who Fits an IL Spot" help="ilQualifies" changed={r.roster.il.qualifies !== d.roster.il.qualifies} hint={IL_QUALIFIES_HINT}><select value={r.roster.il.qualifies} onChange={(e) => setIl({ qualifies: e.target.value as IlQualifies })} className={inputCls}>{IL_QUALIFIES.map((q) => <option key={q} value={q}>{IL_QUALIFIES_LABELS[q]}</option>)}</select></Field>}
            <Field label="IL Grace Days" help="ilGraceDays" changed={r.roster.il.graceDays !== d.roster.il.graceDays} hint={r.roster.il.forceActivation ? "Days a healthy player may stay in an IL spot. After that he moves to the bench on his own, or the enforcement under Settings > Rosters > Roster Legality starts if the roster is full." : "Used only with Force Activation When Healthy on. Off, a healthy player stays on the IL until his manager activates him."}><Num value={r.roster.il.graceDays} min={0} max={ROSTER_RULE_MAX.ilGraceDays} onChange={(n) => setIl({ graceDays: n })} /></Field>
            <Field label="IL Replacement Spots" help="ilReplacementSpots" changed={r.roster.il.replacementSpots !== d.roster.il.replacementSpots} hint="Extra roster spots a team may carry while a player sits on the IL."><Num value={r.roster.il.replacementSpots} min={0} max={ROSTER_RULE_MAX.ilReplacementSpots} onChange={(n) => setIl({ replacementSpots: n })} /></Field>
          </div>
          <div className={rows ? "" : "mt-3 grid gap-2"}>
            <Toggle label="Force Activation When Healthy" help="ilForceActivation" changed={r.roster.il.forceActivation !== d.roster.il.forceActivation} hint="After the grace days, a healthy player moves to the bench on his own, or his manager is told to make room if the roster is full." checked={r.roster.il.forceActivation} onChange={(v) => setIl({ forceActivation: v })} />
            <Toggle label="Auto-Move to the IL" help="ilAutoPark" changed={!!r.roster.il.autoPark !== !!d.roster.il.autoPark} hint="A player who lands on the MLB injured list moves to an open IL spot." checked={!!r.roster.il.autoPark} onChange={(v) => setIl({ autoPark: v })} />
          </div>
          </>}
          {leagueId && (table
            ? <SettingBlock label={SETTINGS_HELP.injuryTypes.label} help="injuryTypes" hint={INJURY_TYPES_HINT} says=""><RowTableScope value={null}><InjuryTypesPanel leagueId={leagueId} bare /></RowTableScope></SettingBlock>
            : <div className={rows ? "border-t border-border/70 pt-1" : ""}><InjuryTypesPanel leagueId={leagueId} /></div>)}
        </div>
      )}
      {show("minors") && (on.minors || part) && (
        <div className={rows ? "" : "@container"}>
          {head("Minors Spots", "Who counts as a prospect for the minors spots, and when he graduates.")}
          {!on.minors && <p className={noSpotsCls}>No minors spots on this roster. Add minors spots under Roster Spots to use these settings.</p>}
          {on.minors && <>
          {/* Columns by the editor's own width (W101), so Who Fits a Minors Spot shows its whole value in the wizard's column. */}
          <div className={grid("@md:grid-cols-2 @2xl:grid-cols-3")}>
            <Field label="Who Fits a Minors Spot" help="minorsEligibleBy" changed={r.roster.minors.rule !== d.roster.minors.rule} hint="Prospect flag, career at-bats and innings, or either."><select value={r.roster.minors.rule} onChange={(e) => setMi({ rule: e.target.value as any })} className={inputCls}>{MINORS_RULES.map((k) => <option key={k} value={k}>{MINORS_RULE_LABELS[k]}</option>)}</select></Field>
            <Field label="Minors Career At-Bats Limit" help="minorsCareerAb" changed={r.roster.minors.abMax !== d.roster.minors.abMax} hint="Fewer career MLB at-bats than this fits a minors spot."><Num value={r.roster.minors.abMax} min={0} max={ROSTER_RULE_MAX.minorsAbMax} onChange={(n) => setMi({ abMax: n })} /></Field>
            <Field label="Minors Career Innings Limit" help="minorsCareerIp" changed={r.roster.minors.ipMax !== d.roster.minors.ipMax} hint="Fewer career MLB innings than this fits a minors spot."><Num value={r.roster.minors.ipMax} min={0} max={ROSTER_RULE_MAX.minorsIpMax} onChange={(n) => setMi({ ipMax: n })} /></Field>
            <Field label="Minors Age Limit" help="minorsAgeMax" changed={r.roster.minors.ageMax !== d.roster.minors.ageMax} hint="A player over this age never fits a minors spot. 0 = no limit."><Num value={r.roster.minors.ageMax} min={0} max={ROSTER_RULE_MAX.minorsAgeMax} onChange={(n) => setMi({ ageMax: n })} /></Field>
            <Field label="Minors Career Games Limit" help="minorsGamesMax" changed={r.roster.minors.gamesMax !== d.roster.minors.gamesMax} hint="Career MLB games played. At or past this the minors spot ends. 0 = no limit."><Num value={r.roster.minors.gamesMax} min={0} max={ROSTER_RULE_MAX.minorsGamesMax} onChange={(n) => setMi({ gamesMax: n })} /></Field>
            <Field label="Minors Pitcher Games Limit" help="minorsPitcherGamesMax" changed={r.roster.minors.pitcherGamesMax !== d.roster.minors.pitcherGamesMax} hint="Career MLB games pitched. At or past this the minors spot ends. 0 = pitchers use the games limit."><Num value={r.roster.minors.pitcherGamesMax} min={0} max={ROSTER_RULE_MAX.minorsPitcherGamesMax} onChange={(n) => setMi({ pitcherGamesMax: n })} /></Field>
            <Field label="Minors Days on Roster Limit" help="minorsDaysOnRoster" changed={r.roster.minors.daysOnRosterMax !== d.roster.minors.daysOnRosterMax} hint="Days on the team's roster, from the roster history. Past this the minors spot ends. 0 = no limit."><Num value={r.roster.minors.daysOnRosterMax} min={0} max={ROSTER_RULE_MAX.minorsDaysOnRosterMax} onChange={(n) => setMi({ daysOnRosterMax: n })} /></Field>
            {minorsGrace}
          </div>
          <div className={rows ? "" : "mt-3 grid gap-2"}>
            <Toggle label="Graduate Players" help="minorsGraduate" changed={r.roster.minors.autoGraduate !== d.roster.minors.autoGraduate} hint="A player who passes the thresholds leaves the minors spot." checked={r.roster.minors.autoGraduate} onChange={(v) => setMi({ autoGraduate: v })} />
            <Toggle label="Lock Players in Minors Slots" help="minorsLocked" changed={!!r.roster.minors.locked !== !!d.roster.minors.locked} hint="A player in a minors spot stays there until he graduates. Drops and trades still work." checked={!!r.roster.minors.locked} onChange={(v) => setMi({ locked: v })} />
            <Toggle label="Affiliate Fits the Spot" help="minorsAffiliate" changed={(r.roster.minors.affiliateCounts !== false) !== (d.roster.minors.affiliateCounts !== false)} hint="A player on a minor-league affiliate fits whatever his career line says." checked={r.roster.minors.affiliateCounts !== false} onChange={(v) => setMi({ affiliateCounts: v })} />
            <Toggle label="Overseas Prospects" help="overseasProspects" changed={(r.roster.minors.international !== false) !== (d.roster.minors.international !== false)} hint="NPB and KBO board players count as prospects." checked={r.roster.minors.international !== false} onChange={(v) => setMi({ international: v })} />
          </div>
          </>}
        </div>
      )}
      {show("limits") && (
        <div>
          {head("Add Limits", "Caps on adds. 0 = no limit.")}
          <div className={grid("sm:grid-cols-2")}>
            <Field label={periodLimitLabel("addsPerWeek", period)} help="addsPerWeek" changed={r.transactions.weeklyLimit !== d.transactions.weeklyLimit} hint={addsPerPeriodHint(period)}><Num value={r.transactions.weeklyLimit} min={0} max={ROSTER_RULE_MAX.addLimit} onChange={(n) => setTx({ weeklyLimit: n })} /></Field>
            <Field label="Adds per Season" help="addsPerSeason" changed={r.transactions.seasonLimit !== d.transactions.seasonLimit} hint="Opening Day to season end. 0 = no limit. The commissioner can override with a reason."><Num value={r.transactions.seasonLimit} min={0} max={ROSTER_RULE_MAX.addLimit} onChange={(n) => setTx({ seasonLimit: n })} /></Field>
            <Field label={periodLimitLabel("faAddsPerWeek", period)} help="faAddsPerWeek" changed={r.transactions.faWeeklyLimit !== d.transactions.faWeeklyLimit} hint="Adds that need no waiver run. 0 = no limit."><Num value={r.transactions.faWeeklyLimit} min={0} max={ROSTER_RULE_MAX.addLimit} onChange={(n) => setTx({ faWeeklyLimit: n })} /></Field>
            <Field label="Free Agent Adds per Season" help="faAddsPerSeason" changed={r.transactions.faSeasonLimit !== d.transactions.faSeasonLimit} hint="Adds that need no waiver run. 0 = no limit."><Num value={r.transactions.faSeasonLimit} min={0} max={ROSTER_RULE_MAX.addLimit} onChange={(n) => setTx({ faSeasonLimit: n })} /></Field>
            <Field label={periodLimitLabel("claimsPerWeek", period)} help="claimsPerWeek" changed={r.transactions.claimWeeklyLimit !== d.transactions.claimWeeklyLimit} hint="Claims a team can win. 0 = no limit."><Num value={r.transactions.claimWeeklyLimit} min={0} max={ROSTER_RULE_MAX.addLimit} onChange={(n) => setTx({ claimWeeklyLimit: n })} /></Field>
            <Field label="Waiver Claims per Season" help="claimsPerSeason" changed={r.transactions.claimSeasonLimit !== d.transactions.claimSeasonLimit} hint="Claims a team can win. 0 = no limit."><Num value={r.transactions.claimSeasonLimit} min={0} max={ROSTER_RULE_MAX.addLimit} onChange={(n) => setTx({ claimSeasonLimit: n })} /></Field>
          </div>
        </div>
      )}
      {show("offseason") && (
        <div>
          {head("Offseason Rosters", "Roster size between rollover and cut-down day.")}
          <div className={grid("sm:grid-cols-2")}>
            <Field label="Expanded Roster Max" help="expandedRosterMax" changed={r.roster.offseason.expandedMax !== d.roster.offseason.expandedMax} hint="Roster ceiling from rollover to cut-down day. 0 = same as in season."><Num value={r.roster.offseason.expandedMax} min={0} max={ROSTER_RULE_MAX.expandedMax} onChange={(n) => setOff({ expandedMax: n })} /></Field>
          </div>
          <div className={rows ? "" : "mt-3"}>
            <Toggle label="Enforce Cut-Down Day" help="enforceCutDown" changed={r.roster.offseason.enforceCutDown !== d.roster.offseason.enforceCutDown} hint="After cut-down day, a team over the limit must cut before it adds." checked={r.roster.offseason.enforceCutDown} onChange={(v) => setOff({ enforceCutDown: v })} />
          </div>
        </div>
      )}
    </div>
  );
}

/** A per-slot number grid (games caps, minimum starters) as one wide setting. Each cell is the slot key beside its box, with no border of its own (W113). */
function SlotGrid({ slots, label, hint, help, changed, values, placeholder, max, onSet }: { slots: string[]; label: string; hint: string; help: SettingsHelpKey; changed: boolean; values: Record<string, number>; placeholder: (k: string) => string; max: (k: string) => number; onSet: (k: string, n: number) => void }) {
  return (
    <SettingBlock label={label} hint={hint} help={help} changed={changed} says={slots.filter((k) => values[k]).map((k) => `${k} ${values[k]}`).join(", ") || "None set"}>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {slots.map((k) => (
          <label key={k} className="flex h-10 items-center gap-2 text-sm" title={slotLabel(k as any)}>
            <span className="w-9 shrink-0 font-semibold">{k}</span>
            <Num value={values[k] ?? null} max={max(k)} placeholder={placeholder(k)} className="h-8 w-full min-w-0 rounded border border-border bg-background px-2 text-sm" onChange={(n) => onSet(k, n)} />
          </label>
        ))}
      </div>
    </SettingBlock>
  );
}

/**
 * Per-day lock times: any weekday can lock at first pitch or a fixed Eastern
 * time of its own, e.g. 1:00 PM on weekends and first pitch on weekdays. Days left on
 * "League lineup lock" follow the lock above.
 */
function LockByDay({ value, onChange, rows }: { value: Record<string, string> | undefined; onChange: (v: Record<string, string> | undefined) => void; rows: boolean }) {
  const on = !!value && Object.keys(value).length > 0;
  const setDay = (d: number, v: string | null) => {
    const next = { ...(value ?? {}) };
    if (v == null) delete next[String(d)]; else next[String(d)] = v;
    onChange(Object.keys(next).length ? next : undefined);
  };
  // Turning it on starts weekends at 1:00 PM, the common Fantrax setup; every day can change.
  const setOpen = (v: boolean) => onChange(v ? { "6": "13:00", "0": "13:00" } : undefined);
  return (
    <div className={rows ? "" : "mt-3 grid gap-2"}>
      <Toggle label="Lock Times by Day" help="lockByDay" changed={on} hint="Off, every day uses the league's lineup lock." checked={on} onChange={setOpen} />
      {on && (
        <div className={`grid gap-2 sm:grid-cols-2 ${rows ? "pb-3" : ""}`}>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const own = value?.[String(d)];
            const mode = own == null ? "league" : own === "first_pitch" ? "first_pitch" : "fixed";
            return (
              <div key={d} className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-2 text-sm">
                <span className="text-[12px] font-bold text-muted-foreground">{DAY_NAMES[d]}</span>
                <select aria-label={`${DAY_NAMES[d]} lock`} value={mode} onChange={(e) => setDay(d, e.target.value === "league" ? null : e.target.value === "fixed" ? "13:00" : "first_pitch")} className={inputCls}>
                  <option value="league">League lineup lock</option><option value="first_pitch">First pitch</option><option value="fixed">Fixed time</option>
                </select>
                {mode === "fixed" ? <input type="time" aria-label={`${DAY_NAMES[d]} lock time`} value={own} onChange={(e) => setDay(d, e.target.value || "13:00")} className={`${inputCls} w-32`} /> : <span className="w-32" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
