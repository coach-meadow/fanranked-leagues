/**
 * The league's scoring context (custom Build a Stat categories and the lower-wins override) for every
 * view under a hosted league shell. Views that split categories into hitting and pitching read it so a
 * commissioner's pitching category sits on the pitching side. Outside a provider it is null and only built-in keys are known.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { scoringContext, type ScoringContext } from "@shared/hosted/scoringFormats";
import { playerOverrideFor, playerOverrideNote } from "@shared/hosted/commishOverrides";

const LeagueScoringCtx = createContext<ScoringContext | null>(null);
const LeagueSettingsCtx = createContext<unknown>(null);

/** `scoring` is the league's settings.scoring (or the whole settings object). `settings` is the league's own, for what its player rows read. */
export function LeagueScoringProvider({ scoring, settings, children }: { scoring: unknown; settings?: unknown; children: ReactNode }) {
  const sctx = useMemo(() => scoringContext(scoring ?? {}), [scoring]);
  return <LeagueSettingsCtx.Provider value={settings ?? null}><LeagueScoringCtx.Provider value={sctx}>{children}</LeagueScoringCtx.Provider></LeagueSettingsCtx.Provider>;
}

export const useLeagueScoring = (): ScoringContext | null => useContext(LeagueScoringCtx);

/** The commissioner's override on a player in this league, as one line, or null. Outside a league there is none. */
export function usePlayerOverrideNote(playerId: string): string | null {
  const settings = useContext(LeagueSettingsCtx);
  const o = playerOverrideFor(settings, playerId);
  return o ? playerOverrideNote(o) : null;
}
