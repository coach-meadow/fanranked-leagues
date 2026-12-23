/**
 * Renew and clone (dynasty build plan 8.4). Clone: a fresh league with these
 * settings, optionally the same teams and managers, empty rosters. Renew:
 * next season of the same league (dynasty leagues use the rollover instead).
 * Settings tab, the league owner only (a co-commissioner never sees it, COMM-1).
 * Renew waits for the season to close (LIFE-7).
 */
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton } from "./AppShell";
import { inputCls, errMsg } from "./Sheet";
import { SubHead } from "./SettingsGroups";
import { NAME_MIN } from "@shared/hosted/names";
import { defaultSeasonYear } from "@shared/hosted/calendar";
import { etToday } from "@shared/hosted/etTime";

export type Linked = { id: string; name: string; seasonYear: number } | null;
export type Renewal = { from: Linked; to: Linked } | null | undefined;

/** What deleting a linked league does to its partner (WP10 10.10): the confirm step names it. Null when there is no link. Pure. */
export function renewalDeleteWarning(renewal: Renewal): string | null {
  const other = renewal?.to ?? renewal?.from ?? null;
  if (!other) return null;
  const how = renewal?.to ? "Renewed as" : "Continues";
  return `${how} ${other.name} (${other.seasonYear}). Deleting this league removes that link from ${other.name}; ${other.name} itself stays.`;
}

export function RenewClonePanel({ leagueId, leagueName, kind, seasonYear, renewal, state, compact = false }: { leagueId: string; leagueName: string; kind: string; seasonYear: number; renewal: { from: Linked; to: Linked } | null | undefined; /** The league state: a league still in season renews only once its season is closed. */ state?: string; compact?: boolean }) {
  const [name, setName] = useState(`${leagueName} (copy)`);
  const [withTeams, setWithTeams] = useState(true);
  const [withManagers, setWithManagers] = useState(false);
  // A full-season league's copy starts on the season the wizard would set one up for (W016), the one the clone route
  // takes; a fun league's copy starts on its own season, as before.
  const [year, setYear] = useState(() => String(kind === "dynasty" ? defaultSeasonYear(etToday()) : seasonYear));
  const [busy, setBusy] = useState(false);
  const [confirmRenew, setConfirmRenew] = useState(false);
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const pad = compact ? "px-4" : "px-6";
  const Btn = compact ? BigButton : SmallButton;
  const r = renewal ?? { from: null, to: null };
  const go = async (path: string, body: any, done: string) => {
    setBusy(true);
    try {
      const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/${path}`, body);
      const j = await res.json();
      toast({ title: done, description: `${j.name} for ${j.seasonYear}, ${j.teams} ${j.teams === 1 ? "team" : "teams"}.` });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/hosted") });
      navigate(`/leagues/fun/${j.id}`);
    } catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div>
      {(r.from || r.to) && (
        <div className={`${pad} py-2 text-[13px]`}>
          {r.from && <div>Continues <Link href={`/leagues/fun/${r.from.id}`} className="underline">{r.from.name} ({r.from.seasonYear})</Link>.</div>}
          {r.to && <div>Renewed as <Link href={`/leagues/fun/${r.to.id}`} className="underline">{r.to.name} ({r.to.seasonYear})</Link>. This league stays as the {seasonYear} record.</div>}
        </div>
      )}
      <div className={`${pad} flex flex-col gap-2 py-2`}>
        <SubHead className="mb-0">Renew for {seasonYear + 1}</SubHead>
        {kind === "dynasty" ? (
          <div className="text-[12px] text-muted-foreground">Dynasty leagues renew through the rollover above: rosters, salaries, keepers and picks carry into the next season in this same league.</div>
        ) : r.to ? (
          <div className="text-[12px] text-muted-foreground">Already renewed.</div>
        ) : state === "in_season" ? (
          <div className="text-[12px] text-muted-foreground">Renew once the season is closed. It closes itself the day after the last game, or close it by hand under Commissioner Tools, Close the Season.</div>
        ) : (
          <>
            <div className="text-[12px] text-muted-foreground">Makes next season's league with the same settings, teams and managers, empty rosters, and this season's standings in its history. This league stays as is.</div>
            <div className="flex gap-2">
              {confirmRenew ? <Btn onClick={() => go("renew", {}, "Renewed")} disabled={busy}>Confirm: Renew for {seasonYear + 1}</Btn> : <Btn onClick={() => setConfirmRenew(true)} disabled={busy}>Renew for {seasonYear + 1}</Btn>}
              {confirmRenew && <SmallButton variant="outline" onClick={() => setConfirmRenew(false)}>Not Yet</SmallButton>}
            </div>
          </>
        )}
      </div>
      <div className={`${pad} flex flex-col gap-2 pb-3`}>
        <SubHead className="mb-0">Clone This League</SubHead>
        <div className="text-[12px] text-muted-foreground">A new league with these settings and rules, no rosters, ready to draft. Keep the team names, and the managers too if the same group is playing.</div>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={`${inputCls} w-full`} />
        <div className="flex items-center gap-2 text-[12px]"><span className="text-muted-foreground">Season Year:</span><input value={year} onChange={(e) => setYear(e.target.value)} className={`${inputCls} w-24`} inputMode="numeric" /></div>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={withTeams} onChange={(e) => { setWithTeams(e.target.checked); if (!e.target.checked) setWithManagers(false); }} /> Keep the team names</label>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={withManagers} disabled={!withTeams} onChange={(e) => setWithManagers(e.target.checked)} /> Keep the managers on their teams</label>
        <div><Btn onClick={() => go("clone", { name, withTeams, withManagers, seasonYear: Number(year) || seasonYear }, "Cloned")} disabled={busy || name.trim().length < NAME_MIN}>Clone This League</Btn></div>
      </div>
    </div>
  );
}
