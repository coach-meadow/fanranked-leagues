/**
 * The phone matchup card: one card for every week, live or archived.
 * The two teams sit in equal columns either side of a large centered score, each column the same three fixed
 * rows (badge, a two-line name box, the record) so a long name never moves the score or the other team; a long
 * name steps down a size instead of taking a third line. The leader (or the viewer) reads on the left in navy,
 * the other team on the right in FanRanked green, and the chips under the score use the same two colors. The
 * status line under the score says Final, Live or Preview, with the tie count only when there is one. A footer
 * bar carries the recap link and the Category Totals toggle, which swaps the chips for the numbers. The head
 * (teams, score, status) is MatchupHead, shared with the matchup screen.
 */
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { rowKeys } from "./AppShell";
import { CatChips } from "./CatBoxes";
import { LinesTable, type LinesSide } from "./MatchupLines";
import { MatchupHead, initials, type PhoneMatchupTeam } from "./MatchupHead";

export type { PhoneMatchupTeam };

/** What the chip colors mean (L17, Oct 11 2026): navy the left team leads the category, green the right team, gray tied. */
function ChipKey({ left, right }: { left: string; right: string }) {
  const sw = (cls: string, text: string) => (
    <span className="inline-flex items-center gap-1"><span className={`h-2.5 w-2.5 shrink-0 rounded-[2px] ${cls}`} />{text}</span>
  );
  return (
    <div className="-mt-1.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[10.5px] text-muted-foreground">
      {sw("bg-secondary", left)}{sw("bg-primary", right)}{sw("bg-muted border border-border", "Tied")}
    </div>
  );
}

export function PhoneMatchupCard({ left, right, leftScore, rightScore, status, ties = 0, mine = false, onOpen, openIntent, chips, lines, linesOpen = false, onToggleLines, recap, live }: {
  left: PhoneMatchupTeam;
  /** null = a bye week. */
  right: PhoneMatchupTeam | null;
  leftScore: string;
  rightScore: string;
  /** "Final", "Live", "Preview" or a day. */
  status: string;
  ties?: number;
  mine?: boolean;
  /** Tapping the card opens the full matchup. */
  onOpen?: () => void;
  openIntent?: { onPointerEnter?: () => void; onPointerDown?: () => void; onFocus?: () => void };
  /** The category chips: the h2h_categories result read from the left team's side. */
  chips?: { result: any; categories: string[]; flip: boolean } | null;
  /** The numbers behind the chips, shown in place of them when open. */
  lines?: { result: any; categories: string[]; left: LinesSide; right: LinesSide } | null;
  linesOpen?: boolean;
  onToggleLines?: () => void;
  /** The left half of the footer: "Recap", "Full matchup" or "Preview". */
  recap?: { label: string; onClick: () => void } | null;
  /** Shown beside the status while a live feed is connected. */
  live?: ReactNode;
}) {
  const canLines = !!lines && !!onToggleLines;
  const footer = !!right && (!!recap || canLines);
  return (
    <div {...(onOpen ? rowKeys(onOpen) : {})} {...(onOpen ? openIntent : {})} className={`overflow-hidden rounded-lg border border-border ${onOpen ? "cursor-pointer" : ""} ${mine ? "bg-primary/[0.08]" : "bg-background"}`}>
      <div className="flex flex-col gap-3 px-2.5 pb-3 pt-3.5">
        <MatchupHead left={left} right={right} leftScore={leftScore} rightScore={rightScore} status={status} ties={ties} live={live} />
        {chips && !linesOpen && <CatChips result={chips.result} categories={chips.categories} flip={chips.flip} />}
        {chips && !linesOpen && right && <ChipKey left={left.name} right={right.name} />}
        {lines && linesOpen && (
          <div className="-mx-2.5 -mb-3" onClick={(e) => e.stopPropagation()}>
            <LinesTable result={lines.result} categories={lines.categories} left={lines.left} right={lines.right} compact pad="px-2.5" tags={[initials(left.name), right ? initials(right.name) : ""]} />
          </div>
        )}
      </div>
      {footer && (
        <div className="grid border-t border-border" style={{ gridTemplateColumns: recap && canLines ? "1fr 1fr" : "1fr" }} onClick={(e) => e.stopPropagation()}>
          {recap && <button type="button" onClick={recap.onClick} className={`flex min-h-11 items-center justify-center text-[13.5px] font-semibold text-primary ${canLines ? "border-r border-border" : ""}`}>{recap.label} &rsaquo;</button>}
          {canLines && (
            <button type="button" aria-expanded={linesOpen} onClick={onToggleLines} className="flex min-h-11 items-center justify-center gap-1 text-[13.5px] font-semibold text-primary">
              {linesOpen ? "Hide Totals" : "Category Totals"}
              <ChevronDown className={`h-4 w-4 transition-transform ${linesOpen ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
