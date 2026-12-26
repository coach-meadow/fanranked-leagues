/**
 * Customize the My Team rail:
 * a sheet with every card on one list. The rail draws the draft as it will look. The list rules are in
 * shared/hosted/teamRail.ts; this file only draws and stores them. The league's state still decides which cards in the
 * rail show at a given time.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { useToast } from "@/hooks/use-toast";
import {
  TEAM_RAIL_LABELS, hideTeamRailCard, placeTeamRailCard, teamRailLists, teamRailPrefsOf,
  type TeamRailCard, type TeamRailLists, type TeamRailPrefs,
} from "@shared/hosted/teamRail";
import { Switch } from "@/components/ui/switch";
import { FOCUS, SmallButton } from "./AppShell";
import { FrameSheet, SHEET_ROW } from "./FrameSheet";
import { updateLeagueMeta } from "./leagueKeys";

/** The draft while editing, and Save, which stores it for this member in this league (the default saves as none). */
export function useTeamRailEdit(leagueId: string, prefs: TeamRailPrefs | null) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [draft, setDraft] = useState<TeamRailLists | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = teamRailLists(prefs);
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const res = await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/team-rail`, { prefs: teamRailPrefsOf(draft) });
      const body = await res.json().catch(() => ({}));
      updateLeagueMeta(qc, leagueId, (old: any) => (old ? { ...old, teamRail: body?.prefs ?? null } : old));
      setDraft(null);
      toast({ title: "Rail saved" });
    } catch (e) {
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return {
    /** The prefs the rail draws: the draft while editing, else the saved ones. */
    prefs: draft ? teamRailPrefsOf(draft) : prefs,
    draft,
    editing: !!draft,
    busy,
    dirty: !!draft && JSON.stringify(draft) !== JSON.stringify(saved),
    open: () => setDraft(saved),
    change: (l: TeamRailLists) => setDraft(l),
    cancel: () => setDraft(null),
    save,
  };
}

const step = `flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted disabled:opacity-35 ${FOCUS}`;

/**
 * Your Rail: every card on one list, the member's own first in their
 * order with up and down, then the ones they turned off. `showing`: the cards the league's state draws now; one that is
 * on but waits its turn (This Week in the off-season) says so.
 */
export function TeamRailEditor({ lists, showing, busy, dirty, onChange, onSave, onCancel }: {
  lists: TeamRailLists; showing: ReadonlySet<TeamRailCard>; busy: boolean; dirty: boolean;
  onChange: (l: TeamRailLists) => void; onSave: () => void; onCancel: () => void;
}) {
  const { shown, hidden } = lists;
  return (
    <FrameSheet title="Your Rail" wide="md" onClose={onCancel} foot={<>
      <button type="button" onClick={() => onChange(teamRailLists(null))} className={`font-semibold text-primary hover:underline ${FOCUS}`}>Reset</button>
      <span className="flex gap-2">
        <SmallButton variant="outline" onClick={onCancel}>Cancel</SmallButton>
        <SmallButton onClick={onSave} disabled={busy || !dirty}>Save</SmallButton>
      </span>
    </>}>
      <ul>
        {[...shown, ...hidden].map((card) => {
          const i = shown.indexOf(card), on = i >= 0, label = TEAM_RAIL_LABELS[card];
          // A card on show steps past the ones waiting their turn, so every press moves it in the rail.
          const next = (by: 1 | -1) => {
            let to = i + by;
            while (showing.has(card) && shown[to] && !showing.has(shown[to])) to += by;
            return shown[to] ? to : null;
          };
          const up = next(-1), down = next(1);
          return (
            <li key={card} className={SHEET_ROW}>
              <span className="min-w-0 flex-1 leading-snug"><b className={`font-semibold ${on ? "" : "text-muted-foreground"}`}>{label}</b>{on && !showing.has(card) && <span className="ml-2 text-[12px] text-muted-foreground">Not Now</span>}</span>
              {on && <span className="inline-flex gap-1">
                <button type="button" className={step} aria-label={`Move ${label} up`} disabled={up == null} onClick={() => up != null && onChange(placeTeamRailCard(lists, card, up))}><ArrowUp className="h-3.5 w-3.5" aria-hidden /></button>
                <button type="button" className={step} aria-label={`Move ${label} down`} disabled={down == null} onClick={() => down != null && onChange(placeTeamRailCard(lists, card, down))}><ArrowDown className="h-3.5 w-3.5" aria-hidden /></button>
              </span>}
              <Switch checked={on} onCheckedChange={(v) => onChange(v ? placeTeamRailCard(lists, card) : hideTeamRailCard(lists, card))} aria-label={label} className="data-[state=unchecked]:bg-[#C3CBD6] dark:data-[state=unchecked]:bg-input" />
            </li>
          );
        })}
      </ul>
    </FrameSheet>
  );
}
