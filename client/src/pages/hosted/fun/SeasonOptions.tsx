/**
 * The Season step's shared bracket and standings controls: the wizard's Season step and League Settings draw the
 * same side options (W005, shared/hosted/bracket.ts) and the same tie-breaker choices and labels (W013, W097,
 * shared/hosted/standings.ts) from one rule each, so neither offers an option the league cannot play.
 * This file only lays them out.
 */
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { bracketOptions, sideOptionHint, withSideOption, PLACEMENT_LABELS, type PlacementMode, type SideOptions } from "@shared/hosted/bracket";
import { STANDARD_PLAYOFF_SIDES } from "@shared/hosted/setup";
import { DEFAULT_TIEBREAKERS, MATCHUP_TIEBREAKER_SLOTS, matchupTiebreakerChoices, matchupTiebreakerLabel, tiebreakerChoices, tiebreakerHint, tiebreakerLabel, tiebreakersInPlay, withMatchupTiebreaker, withTiebreaker, type Tiebreaker } from "@shared/hosted/standings";
import { Field, Select, Toggle } from "./Sheet";

export type SideOptionKey = keyof SideOptions;

/**
 * The playoff side options in `show` that a bracket of `teams` can use (bracketOptions with the league's team count
 * and division count), or nothing when none applies. `value` is what the bracket plays (effectiveSideOptions); each
 * change goes through withSideOption, so the consolation bracket and its clashing placement mode turn each other off.
 * With `className` (the wizard) the controls sit in that grid; without it (League Settings rows) they draw as rows.
 * `changedDots` marks a value off the standard.
 */
export function PlayoffSideOptions({ value, onChange, teams, teamCount, divisions, show, className, changedDots = false }: {
  value: SideOptions; onChange: (v: SideOptions) => void; teams: number; teamCount?: number; divisions?: number;
  show: SideOptionKey[]; className?: string; changedDots?: boolean;
}) {
  const ok = bracketOptions(teams, { teamCount, divisions });
  const keys = show.filter((k) => (k === "placement" ? ok.placements.length > 1 : ok[k]));
  if (!keys.length) return null;
  const set = (patch: Partial<SideOptions>) => onChange(withSideOption(value, patch, teams));
  const dot = (changed: boolean) => (changedDots ? changed : undefined);
  const control = (k: SideOptionKey) => {
    switch (k) {
      case "reseed":
        return <Toggle key={k} label={SETTINGS_HELP.reseedEachRound.label} help="reseedEachRound" hint={sideOptionHint(k, ok)} changed={dot(value.reseed !== STANDARD_PLAYOFF_SIDES.reseed)} checked={value.reseed} onChange={(v) => set({ reseed: v })} />;
      case "consolation":
        return <Toggle key={k} label={SETTINGS_HELP.consolationBracket.label} help="consolationBracket" hint={sideOptionHint(k, ok)} changed={dot(value.consolation !== STANDARD_PLAYOFF_SIDES.consolation)} checked={value.consolation} onChange={(v) => set({ consolation: v })} />;
      case "divisionWinnersFirst":
        return <Toggle key={k} label={SETTINGS_HELP.divisionWinnersFirst.label} help="divisionWinnersFirst" hint={sideOptionHint(k, ok)} changed={dot(value.divisionWinnersFirst !== STANDARD_PLAYOFF_SIDES.divisionWinnersFirst)} checked={value.divisionWinnersFirst} onChange={(v) => set({ divisionWinnersFirst: v })} />;
      case "toiletBowl":
        return <Toggle key={k} label={SETTINGS_HELP.toiletBowl.label} help="toiletBowl" hint={sideOptionHint(k, ok)} changed={dot(value.toiletBowl)} checked={value.toiletBowl} onChange={(v) => set({ toiletBowl: v })} />;
      case "placement":
        return (
          <Field key={k} label={SETTINGS_HELP.placementGames.label} help="placementGames" hint={sideOptionHint(k, ok)} changed={dot(value.placement !== "none")}>
            <Select value={value.placement} onChange={(v) => set({ placement: v as PlacementMode })}>{ok.placements.map((m) => <option key={m} value={m}>{PLACEMENT_LABELS[m]}</option>)}</Select>
          </Field>
        );
    }
  };
  const controls = keys.map(control);
  return className ? <div className={className}>{controls}</div> : <>{controls}</>;
}

/**
 * The ordered rule list for a tied matchup, regular season or playoffs: one more select opens as each is
 * picked, up to three, and each offers only what no other slot holds. None ends the list. Returns the Fields as a
 * fragment, as TieBreakerFields does. `changedDots` marks a slot off today's rule.
 */
export function MatchupTieBreakerFields({ value, onChange, format, divisions, playoff, changedDots = false }: {
  value: readonly string[]; onChange: (v: string[]) => void; format?: string | null; divisions: number; playoff: boolean; changedDots?: boolean;
}) {
  const standard: readonly string[] = playoff ? ["highest_seed"] : [];
  return (
    <>
      {Array.from({ length: Math.min(MATCHUP_TIEBREAKER_SLOTS, value.length + 1) }, (_, i) => (
        <Field key={i} label={`${playoff ? "Playoff" : "Matchup"} Tie-Breaker ${i + 1}`} help={playoff ? "playoffTiebreakers" : "matchupTiebreakers"} changed={changedDots ? value[i] !== standard[i] : undefined}>
          <Select value={value[i] ?? ""} onChange={(v) => onChange(withMatchupTiebreaker(value, i, v))}>
            <option value="">None</option>
            {matchupTiebreakerChoices(value, i, { divisions, playoff }).map((k) => <option key={k} value={k}>{matchupTiebreakerLabel(k, format, playoff)}</option>)}
          </Select>
        </Field>
      ))}
    </>
  );
}

/**
 * The three tie-breaker selects (W013): each offers only what no other slot holds (tiebreakerChoices), labelled for the
 * league's `format` (W097), and a change goes through withTiebreaker, so the list never repeats and stays three long.
 * Returns the three Fields as a fragment: the caller lays them out (the wizard's grid, League Settings' rows).
 * Only the tie-breakers in play for the league's `divisions` show (W010, tiebreakersInPlay: division record needs two or
 * more divisions), so every caller passes its live division count; a slot left empty reads None. `changedDots` marks a
 * slot off the default order in play.
 */
export function TieBreakerFields({ value, onChange, format, divisions, changedDots = false }: {
  value: readonly string[]; onChange: (v: string[]) => void; format?: string | null; divisions: number; changedDots?: boolean;
}) {
  const shown: readonly string[] = tiebreakersInPlay(value as readonly Tiebreaker[], divisions);
  // The default order as this league plays it, so a league with no divisions shows no change on an empty third slot.
  const standard: readonly string[] = tiebreakersInPlay(DEFAULT_TIEBREAKERS, divisions);
  return (
    <>
      {[0, 1, 2].map((i) => (
        <Field key={i} label={`Tie-Breaker ${i + 1}`} help="tiebreakers" hint={tiebreakerHint(shown[i], format)} changed={changedDots ? shown[i] !== standard[i] : undefined}>
          <Select value={shown[i] ?? ""} onChange={(v) => onChange(withTiebreaker(shown, i, v))}>
            {shown[i] == null && <option value="">None</option>}
            {tiebreakerChoices(shown, i, { divisions }).map((k) => <option key={k} value={k}>{tiebreakerLabel(k, format)}</option>)}
          </Select>
        </Field>
      ))}
    </>
  );
}
