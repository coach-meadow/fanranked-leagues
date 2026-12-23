import { siteAddress } from "../../../../../league-site/identity";
/**
 * Exports and the read API (dynasty build plan 7.4). Every member downloads
 * the league's datasets as CSV; the commissioner makes, rotates or revokes
 * the league token that lets a spreadsheet or script read the same datasets
 * without signing in. Settings tab of every league kind.
 */
import { useState } from "react";

import { fmtDay } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { useQueryClient } from "@tanstack/react-query";
import { useToolToast, type ToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { downloadAuthed } from "@/lib/downloadFile";
import { EXPORT_DATASETS, EXPORT_LABELS, exportFilename } from "@shared/hosted/csv";
import { SmallButton, BigButton } from "./AppShell";
import { errMsg } from "./Sheet";
import { SubHead } from "./SettingsGroups";

type ApiView = { on: boolean; prefix: string | null; createdAt: string | null };

/** The line over the datasets. */
export const EXPORTS_NOTE = "Download any dataset as a CSV that opens in Excel or Google Sheets. Teams and players are named; ids sit in the last columns.";

/** Download one dataset as CSV (signed in), saying so when it fails. */
export async function downloadExport(leagueId: string, leagueName: string, season: number, dataset: string, setBusy: (v: string | null) => void, toast: ToolToast) {
  setBusy(dataset);
  try { await downloadAuthed(`/api/hosted/leagues/${leagueId}/export/${dataset}.csv`, exportFilename(leagueName, dataset, season)); }
  catch (e) { toast({ title: "Download failed", description: errMsg(e), variant: "destructive" }); }
  finally { setBusy(null); }
}

export function ExportsPanel({ leagueId, leagueName, season, api, isCommissioner, compact = false }: { leagueId: string; leagueName: string; season: number; api: ApiView | null | undefined; isCommissioner: boolean; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ token: string; createdAt: string } | null>(null);
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const pad = compact ? "px-4" : "px-6";
  const a = api ?? { on: false, prefix: null, createdAt: null };
  const base = typeof window !== "undefined" ? window.location.origin : `${siteAddress()}`;
  const refresh = () => invalidateLeague(qc, leagueId);
  const download = (dataset: string) => downloadExport(leagueId, leagueName, season, dataset, setBusy, toast);
  const make = async () => {
    setBusy("token");
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/api-token`, {});
      const j = await r.json();
      setFresh({ token: j.token, createdAt: j.createdAt });
      refresh();
    } catch (e) { toast({ title: "No token", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const revoke = async () => {
    setBusy("token");
    try {
      await apiRequest("DELETE", `/api/hosted/leagues/${leagueId}/fun/api-token`);
      setFresh(null); toast({ title: "Token revoked" }); refresh();
    } catch (e) { toast({ title: "Not revoked", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast({ title: "Copied" }); } catch { toast({ title: "Copy it by hand", description: text }); } };
  const example = `${base}/api/league-api/v1/leagues/${leagueId}/standings?format=csv&token=${fresh?.token ?? "frl_..."}`;
  return (
    <div>
      <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>{EXPORTS_NOTE}</div>
      <div className={`${pad} flex flex-wrap gap-2 pb-3`}>
        {EXPORT_DATASETS.map((d) => <SmallButton key={d} onClick={() => download(d)} disabled={busy != null}>{busy === d ? "Preparing" : EXPORT_LABELS[d]}</SmallButton>)}
      </div>
      {isCommissioner && (
        <div className={`${pad} flex flex-col gap-2 pb-3`}>
          <SubHead className="mb-0">Read API</SubHead>
          <div className="text-[12px] text-muted-foreground">A league token lets a spreadsheet, script or bot read the same datasets without signing in. Anyone holding it can read the league, so treat it like a password. It is shown once.</div>
          {fresh ? (
            <div className="rounded-md border border-border bg-background p-2 text-[12px]">
              <div className="font-semibold">Your New Token</div>
              <div className="mt-1 break-all font-mono text-[12px]">{fresh.token}</div>
              <div className="mt-2 text-muted-foreground">Example, paste into a browser or Google Sheets IMPORTDATA:</div>
              <div className="mt-1 break-all font-mono text-[11px]">{example}</div>
              <div className="mt-1 text-muted-foreground">Or send it as a header: Authorization: Bearer {"<token>"}. Datasets: {EXPORT_DATASETS.join(", ")}. Add format=csv for CSV; JSON is the default.</div>
              <div className="mt-2 flex gap-2"><SmallButton onClick={() => copy(fresh.token)}>Copy Token</SmallButton><SmallButton onClick={() => copy(example)}>Copy Example URL</SmallButton></div>
            </div>
          ) : a.on ? (
            <div className="text-[12px]">Token <span className="font-mono">{a.prefix}...</span> made {a.createdAt ? fmtDay(String(a.createdAt).slice(0, 10)) : ""}. Rotating replaces it; scripts using the old one stop working.</div>
          ) : (
            <div className="text-[12px] text-muted-foreground">No token yet.</div>
          )}
          <div className="flex gap-2">
            {compact ? <BigButton onClick={make} disabled={busy != null}>{a.on ? "Rotate Token" : "Make a Token"}</BigButton> : <SmallButton onClick={make} disabled={busy != null}>{a.on ? "Rotate Token" : "Make a Token"}</SmallButton>}
            {a.on && <SmallButton onClick={revoke} disabled={busy != null}>Revoke</SmallButton>}
          </div>
        </div>
      )}
    </div>
  );
}
