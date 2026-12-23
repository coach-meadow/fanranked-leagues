import { useMemo } from "react";
import { recapProjection, type RecapProjection } from "@shared/mockDraft/recap";
import { rosterless, type DraftState } from "@shared/mockDraft/types";
import { useMockProjections } from "./useMockProjections";

export type { RecapProjection };

/**
 * Projected standings for a finished baseball draft (shared/mockDraft/recap.ts recapProjection), from the Frank lines
 * the room read. `enabled: false` (football, or a gated viewer) asks for nothing. `projection` stays null while the
 * lines load or when Frank has none for this board.
 */
export function useRecapProjection(state: DraftState, enabled: boolean): { projection: RecapProjection | null; loading: boolean } {
  // No standings from a draft that fills no lineup: a rookie mock, or a first-year or supplemental draft.
  const on = enabled && state.config.sport === "baseball" && !rosterless(state.config);
  const proj = useMockProjections(on ? state.config : null);
  const projection = useMemo(() => {
    if (!on) return null;
    try {
      return recapProjection(state, proj.book, proj.dollars);
    } catch {
      return null;
    }
  }, [on, proj.book, proj.dollars, state]);
  return { projection, loading: on && proj.loading };
}
