/**
 * What the player card's Stats, Game Log and Splits tabs share: the player page's own cards drawn inside the card, read from
 * their own endpoints by the FanRanked player id, with the league's categories marked on them, and a boundary so a tab
 * that throws shows one quiet line instead of taking the card (and the draft room that opens it) down.
 *
 * The id: a hosted league's card and a synced league's (the look opens this same card, profileSource.tsx) both answer
 * with his players row's id (`player.id`, the two-way rule's record); the card's own `playerId` is the fallback while
 * the answer has none.
 */
import type { ReactNode } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { scoringContext, type ScoringContext } from "@shared/hosted/scoringFormats";
import { categoryLineFields, type LineRole } from "@shared/hosted/ledgerLines";
import { isPitchCat } from "../rosterRow";

/** One tab's body inside a boundary: a render that throws reads "This view did not load." and the card stays up. */
export function StatTabBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary fallback={<p className="text-[13px] text-muted-foreground" data-testid="card-tab-error">This view did not load.</p>}>
      {children}
    </ErrorBoundary>
  );
}

export interface CardStatFacts {
  /** The FanRanked player id the player page's reads take. */
  id: string;
  pitcher: boolean;
  role: LineRole;
  sctx: ScoringContext;
  /** His side of the league's categories, in the answer's order: a synced read's own list where it sends one (both
   *  sides for a two-way player), else the league's categories on his side. */
  sideCats: string[];
  /** The value line fields that are the league's categories on his side, for marking the player page's columns. */
  leagueStats: Set<string>;
}

/** What the three tabs read off the card's profile answer. */
export function cardStatFacts(d: any, playerId: string): CardStatFacts {
  const pitcher = !!d?.player?.pitcher;
  const role: LineRole = pitcher ? "P" : "H";
  const sctx = scoringContext(d?.scoring ?? {});
  const cats: string[] = d?.cats ?? [];
  const sideCats: string[] = d?.seasonCats ?? cats.filter((c) => isPitchCat(c, sctx) === pitcher);
  return { id: String(d?.player?.id ?? playerId), pitcher, role, sctx, sideCats, leagueStats: categoryLineFields(cats, role) };
}

/** A note under a tab's card. */
export const TAB_NOTE = "text-[11.5px] leading-snug text-muted-foreground";
