/**
 * League Visibility: Private or Public, in the commissioner
 * settings of every hosted kind. Public lists the league on FanRanked (the
 * public leagues list, its public page, and the Host page's Leagues Looking
 * for Managers tab while a seat is open); Private is invite link only. The
 * choice saves at once through the league settings PUT. The panel carries its
 * own section heading, and a sample league shows nothing: the one guard.
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { VISIBILITY_OPTIONS, validateVisibility, type LeagueVisibility } from "@shared/hosted/visibility";
import { invalidateLeague } from "./leagueKeys";
import { errMsg } from "./Sheet";
import { SettingsSection } from "./SettingsGroups";

/** The two options as radio cards. Shared by the settings panel and the create wizard. */
export function VisibilityChoice({ value, onChange, disabled = false, name = "league-visibility" }: { value: LeagueVisibility; onChange: (v: LeagueVisibility) => void; disabled?: boolean; name?: string }) {
  return (
    <div role="radiogroup" aria-label="League Visibility" className="grid gap-2 sm:grid-cols-2">
      {VISIBILITY_OPTIONS.map((o) => {
        const on = o.value === value;
        return (
          <label key={o.value} className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 ${on ? "border-primary bg-primary/5" : "border-border bg-background"} ${disabled ? "opacity-60" : ""}`} data-testid={`visibility-${o.value}`}>
            <input type="radio" name={name} value={o.value} checked={on} disabled={disabled} onChange={() => onChange(o.value)} className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]" />
            <span className="flex flex-col gap-0.5">
              <span className="text-[14px] font-semibold">{o.label}</span>
              <span className="text-[12px] text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function VisibilityPanel({ leagueId, visibility, compact = false }: { leagueId: string; visibility: string | null | undefined; compact?: boolean }) {
  // A stored value a commissioner cannot set (sample, or missing) reads as Private; a sample league shows nothing below.
  const current: LeagueVisibility = validateVisibility(visibility) ? "private" : (visibility as LeagueVisibility);
  const [value, setValue] = useState<LeagueVisibility>(current);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const { toast } = useToolToast();
  useEffect(() => { setValue(current); }, [current]);
  if (visibility === "sample") return null;
  const pick = async (v: LeagueVisibility) => {
    if (v === value || busy) return;
    const was = value;
    setValue(v); setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/settings`, { visibility: v });
      toast({ title: v === "public" ? "League is public" : "League is private" });
      invalidateLeague(qc, leagueId);
      // The Host page's Leagues Looking for Managers list (the server cache is cleared on the same save).
      qc.invalidateQueries({ queryKey: ["/api/hosted/open-leagues"] });
    } catch (e) {
      setValue(was);
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    } finally { setBusy(false); }
  };
  return (
    <>
      <SettingsSection title="League Visibility" help="leagueVisibility" hint="Who can find this league and join it." acts compact={compact} />
      <div className={`${compact ? "px-4" : "px-6"} py-3`}>
        <VisibilityChoice value={value} onChange={pick} disabled={busy} />
      </div>
    </>
  );
}
