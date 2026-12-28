/**
 * Commissioner Mode on the Draft Picks grid: the sheet that gives a pick to another team, the
 * list of changes under the grid, and the bar that saves them together. The grids (LeaguePicksGrid on desktop,
 * phoneLeague/PhoneDraftPicks on phones) draw the changed board; the rules and words are shared/hosted/pickOwners.ts.
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { PickCell, SeasonBoard } from "@shared/hosted/pickBoard";
import { ORIGINAL_OWNER, ownerChoices, PICK_CHANGES_HEAD, PICK_OWNER_HEAD, pickKeyOf, pickRoundText, picksChangedText, picksSavedText, pickSheetTitle, withoutPick, withPickOwner } from "@shared/hosted/pickOwners";
import { FOCUS } from "./AppShell";
import { useCommishMode } from "./CommishMode";
import { invalidateLeague } from "./leagueKeys";
import { OptionRow } from "./OverrideSteps";
import { errMsg, Sheet } from "./Sheet";
import { usePress } from "./usePress";

export interface OpenPick { season: number; cell: PickCell }

export function PickOwnerEditor({ leagueId, teams, boards, open, onClose, compact }: { leagueId: string; teams: { id: string; name: string }[]; /** The saved boards, for each changed pick's number. */ boards: SeasonBoard[]; open: OpenPick | null; onClose: () => void; compact: boolean }) {
  const { picks, setPicks } = useCommishMode();
  const qc = useQueryClient();
  const { toast } = useToast();
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? "A team";
  const labelOf = (c: { season: number; round: number; original: string }) => boards.find((b) => b.season === c.season)?.cells.find((x) => x.round === c.round && x.originalId === c.original)?.label ?? "";
  const save = usePress(async () => {
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/picks/owners`, { changes: picks });
      toast({ title: picksSavedText(picks.length) });
      await invalidateLeague(qc, leagueId);
      setPicks([]);
    } catch (e) {
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
      void invalidateLeague(qc, leagueId);
    }
  });
  const changed = picks.length > 0;
  // The Report a Bug button sits over the bar, not on its Save.
  useEffect(() => {
    if (!changed) return;
    document.documentElement.style.setProperty("--fr-save-bar-h", "65px");
    return () => { document.documentElement.style.removeProperty("--fr-save-bar-h"); };
  }, [changed]);
  const btn = `h-11 shrink-0 whitespace-nowrap rounded-md px-4 text-[14px] font-bold disabled:opacity-50 ${FOCUS}`;
  return (
    <>
      {picks.length > 0 && (
        <div className={compact ? "mt-4" : "border-t border-secondary px-5 pb-4 pt-4"} data-testid="pick-changes">
          <div className="font-display text-[20px] leading-none">{PICK_CHANGES_HEAD}</div>
          {picks.map((c) => (
            <div key={pickKeyOf(c)} className="flex min-h-[46px] items-center gap-2.5 border-b border-border/70 text-[13px]">
              <span className="min-w-0 flex-1 py-1.5"><b className="font-semibold">{pickRoundText(c)}</b>, {labelOf(c)} <span className="text-muted-foreground">from</span> {name(c.from)} <span className="text-muted-foreground">to</span> <b className="font-semibold">{name(c.to)}</b></span>
              <button type="button" onClick={() => setPicks(withoutPick(picks, c))} aria-label={`Undo ${pickRoundText(c)}, ${labelOf(c)}`} className={`min-h-11 px-1 text-[13px] font-bold text-primary ${FOCUS}`}>Undo</button>
            </div>
          ))}
          {/* Room for the bar held at the bottom of the window. */}
          <div className="h-16" aria-hidden />
        </div>
      )}
      {picks.length > 0 && (
        <div className="fixed inset-x-0 z-30 border-t border-border bg-background shadow-[0_-4px_14px_rgba(19,35,57,0.08)]" style={{ bottom: "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px))" }} data-testid="pick-save-bar">
          <div className={`flex items-center gap-2.5 py-2.5 ${compact ? "px-4" : "mx-auto max-w-[1240px] px-8"}`}>
            <b className="min-w-0 flex-1 text-[14px] font-bold">{picksChangedText(picks.length)}</b>
            <button type="button" onClick={() => setPicks([])} disabled={save.busy} className={`${btn} border border-border bg-background`}>Undo All</button>
            <button type="button" onClick={save.press} disabled={save.busy} className={`${btn} bg-primary text-primary-foreground`}>Save</button>
          </div>
        </div>
      )}
      {open && (
        <Sheet title={pickSheetTitle({ season: open.season, round: open.cell.round }, open.cell.label)} onClose={onClose}>
          <div className="font-display text-[18px] leading-none text-secondary dark:text-foreground" id="pick-owner-head">{PICK_OWNER_HEAD}</div>
          <div role="radiogroup" aria-labelledby="pick-owner-head" className="mt-1">
            {ownerChoices(teams, open.cell.originalId).map((t) => (
              <OptionRow key={t.id} on={t.id === open.cell.ownerId} label={t.name} end={t.id === open.cell.originalId ? ORIGINAL_OWNER : undefined}
                onClick={() => { setPicks(withPickOwner(picks, { season: open.season, round: open.cell.round, original: open.cell.originalId, owner: open.cell.ownerId }, t.id)); onClose(); }} />
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}
