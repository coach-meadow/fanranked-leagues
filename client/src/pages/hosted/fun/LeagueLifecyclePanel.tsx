/**
 * League name, season year and delete (SCV acceptance run, Sep 3 2026; name added for the
 * on-ramp PRD bug 6, Sep 24 2026). Settings tab,
 * commissioners only. The year can change while the league is still being
 * set up; a league that never started can be deleted. Once a league has
 * played, both are fixed and the panel says so, in the server's own words,
 * also after a rollover puts a dynasty league back in predraft (COMM-3). Both
 * are the league owner's alone: a co-commissioner sees the year and no
 * Delete (COMM-1).
 */
import { useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton } from "./AppShell";
import { inputCls, errMsg } from "./Sheet";
import { SettingsSection } from "./SettingsGroups";
import { LEAGUE_NAME_MAX, NAME_MIN } from "@shared/hosted/names";
import { renewalDeleteWarning, type Renewal } from "./RenewClonePanel";

type Part = "name" | "year" | "delete";

/** Name, season year and delete as sections. `parts` picks the ones a page needs (the fun kinds name the league on their own form). */
export function LeagueLifecyclePanel({ leagueId, leagueName, state, seasonYear, renewal = null, compact = false, parts = ["name", "year", "delete"], hasPlayedASeason = false, isOwner = true }: { leagueId: string; leagueName: string; state: string; seasonYear: number; /** The renewal link, so the delete confirm names the partner league (WP10 10.10). */ renewal?: Renewal; compact?: boolean; parts?: Part[]; /** meta.hasPlayedASeason: the league finished a season on FanRanked, so its year and record are fixed. */ hasPlayedASeason?: boolean; /** meta.isOwner: false for a co-commissioner. */ isOwner?: boolean }) {
  const linkedWarning = renewalDeleteWarning(renewal);
  const [year, setYear] = useState(String(seasonYear));
  const [name, setName] = useState(leagueName);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const pad = compact ? "px-4" : "px-6";
  const Btn = compact ? BigButton : SmallButton;
  const unstarted = state === "setup" || state === "predraft";
  // COMM-3: a rolled-over dynasty league reads predraft again, but the server keeps its year and its record.
  const yearOpen = unstarted && !hasPlayedASeason && isOwner;
  const deletable = unstarted && !hasPlayedASeason;
  const invalidate = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/hosted") });
  const saveName = async () => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/settings`, { name: name.trim() });
      toast({ title: "League renamed", description: name.trim() });
      invalidate();
    } catch (e) { toast({ title: "Not renamed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const saveYear = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("PATCH", `/api/hosted/leagues/${leagueId}/fun/season`, { seasonYear: Number(year) });
      const j = await r.json();
      toast({ title: j.changed ? `Season set to ${j.seasonYear}` : "Season unchanged", ...(j.scheduleRebuilt ? { description: `The schedule was built again for ${j.seasonYear}.` } : {}) });
      invalidate();
    } catch (e) { toast({ title: "Not changed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await apiRequest("DELETE", `/api/hosted/leagues/${leagueId}/fun`, { confirm: leagueName });
      toast({ title: "League deleted", description: `${leagueName} is gone.` });
      invalidate();
      navigate("/leagues");
    } catch (e) { toast({ title: "Not deleted", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div>
      {parts.includes("name") && <>
        <SettingsSection title="League Name" hint="Shown on every page, invite and email. Members see the new name at once." compact={compact} />
        <div className={`${pad} py-3`}>
          <div className="flex items-center gap-2">
            <input value={name} maxLength={LEAGUE_NAME_MAX} onChange={(e) => setName(e.target.value)} className={`${inputCls} max-w-[360px]`} aria-label="League name" />
            <Btn onClick={saveName} disabled={busy || name.trim().length < NAME_MIN || name.trim() === leagueName}>Save</Btn>
          </div>
        </div>
      </>}
      {parts.includes("year") && <>
        <SettingsSection title="Season Year" hint={yearOpen ? "The season this league plays. Change it now if the import landed in the wrong year: the key dates and the schedule move to that year with it. Cancel any draft first; the year is fixed once the league starts." : hasPlayedASeason ? "The season year is fixed once the league has played a season; the rollover advances it." : !unstarted ? "The year is fixed once a league starts; the rollover advances it." : "Only the league owner can change the season year."} compact={compact} />
        <div className={`${pad} py-3`}>
          {yearOpen ? (
            <div className="flex items-center gap-2">
              <input value={year} onChange={(e) => setYear(e.target.value)} className={`${inputCls} w-24`} inputMode="numeric" aria-label="Season Year" />
              <Btn onClick={saveYear} disabled={busy || Number(year) === seasonYear}>Save</Btn>
            </div>
          ) : (
            <div className="text-[13px]">This league plays the {seasonYear} season.</div>
          )}
        </div>
      </>}
      {parts.includes("delete") && isOwner && <>
        <SettingsSection title="Delete This League" hint={deletable ? "Removes the league, its teams, rosters, picks and settings for good. Only a league that has not started can be deleted." : hasPlayedASeason ? "A league that has played a season stays as the record. Use a sandbox copy to experiment." : "A league that has played stays as the record. Use the rollover to move on, or a sandbox copy to experiment."} compact={compact} />
        <div className={`${pad} py-3`}>
          {deletable ? (
            <div className="flex flex-col gap-2">
              {confirm && linkedWarning && <div className="text-[13px]" data-testid="text-delete-linked-league">{linkedWarning}</div>}
              <div className="flex gap-2">
                {confirm ? <Btn onClick={remove} disabled={busy}>Confirm: Delete {leagueName}</Btn> : <Btn variant="outline" onClick={() => setConfirm(true)} disabled={busy}>Delete League</Btn>}
                {confirm && <SmallButton variant="outline" onClick={() => setConfirm(false)}>Keep It</SmallButton>}
              </div>
            </div>
          ) : (
            <div className="text-[13px] text-muted-foreground">Nothing to do here while the league has a season on the books.</div>
          )}
        </div>
      </>}
    </div>
  );
}
