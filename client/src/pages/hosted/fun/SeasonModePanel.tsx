/**
 * Season Status: Offseason Mode or Season Mode, when it
 * changes on its own, the commissioner's switch, and what the offseason
 * allows. The rules are in shared/hosted/seasonMode.ts. Acts at once: the
 * switch and the two toggles save on the tap, like the other commissioner
 * tools in the Offseason group.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, fmtDayYear } from "./AppShell";
import { Toggle, errMsg } from "./Sheet";
import { SettingRow, SettingRows } from "./settingsRows";
import { invalidateLeague } from "./leagueKeys";
import { OFFSEASON_ADDS_HINT, OFFSEASON_TRADES_HINT, SEASON_MODE_LABELS, beforeSeasonOpens, seasonModeNextLine, type SeasonModeInfo } from "@shared/hosted/seasonMode";

export function SeasonModePanel({ leagueId, isCommissioner, bestBall = false, compact = false, state }: { /** The league's state: before its season opens, Season Mode also starts the day the draft finishes. */ state?: string | null; leagueId: string; isCommissioner: boolean; /** A best ball league drafts and holds: no adds or trades in any season, so the two offseason toggles are left out (COMM-12). */ bestBall?: boolean; compact?: boolean }) {
  const key = `/api/hosted/leagues/${leagueId}/season-mode`;
  const { data } = useQuery<{ season: SeasonModeInfo | null }>({ queryKey: [key] });
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const info = data?.season;
  if (!info) return null;
  const post = async (path: string, body: any, title: string) => {
    setBusy(true);
    try {
      await apiRequest("POST", path, body);
      toast({ title });
      qc.invalidateQueries({ queryKey: [key] });
      invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const status = `${SEASON_MODE_LABELS[info.mode]}${info.manual ? " (set by the commissioner)" : ""}`;
  const next = seasonModeNextLine(info, fmtDayYear, { beforeSeason: beforeSeasonOpens(state) });
  const switchTo = info.mode === "season" ? (info.canSetOffseason ? "offseason" : null) : "season";
  return (
    <SettingRows pad={pad}>
      <SettingRow label="Season Status" help="seasonMode" as="div" hint={next || undefined}>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="font-semibold">{status}</span>
          {isCommissioner && switchTo && <SmallButton variant="outline" disabled={busy} onClick={() => post(key, { mode: switchTo }, switchTo === "offseason" ? "Offseason Mode is on" : "Season Mode is on")}>{switchTo === "offseason" ? "Start Offseason" : "Start Season"}</SmallButton>}
          {isCommissioner && info.manual && <SmallButton variant="outline" disabled={busy} onClick={() => post(key, { mode: "auto" }, "The league follows the calendar again")}>Follow the Calendar</SmallButton>}
        </div>
      </SettingRow>
      {info.mode === "season" && !info.canSetOffseason && <div className="border-t border-border/70 py-2 text-[12px] text-muted-foreground">You can start the offseason by hand once the regular season ends on {fmtDayYear(info.regularSeasonEnd)}.</div>}
      {isCommissioner && !bestBall && <>
        <Toggle label="Offseason Free Agent Adds" help="offseasonAdds" changed={info.offseasonAdds} hint={OFFSEASON_ADDS_HINT} checked={info.offseasonAdds} onChange={(v) => post(`${key}/settings`, { offseasonAdds: v }, v ? "Off-season adds are open" : "Off-season adds are closed")} />
        <Toggle label="Offseason Trades" help="offseasonTrades" changed={!info.offseasonTrades} hint={OFFSEASON_TRADES_HINT} checked={info.offseasonTrades} onChange={(v) => post(`${key}/settings`, { offseasonTrades: v }, v ? "Off-season trades are open" : "Off-season trades are closed")} />
      </>}
    </SettingRows>
  );
}
