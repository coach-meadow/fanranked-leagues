/**
 * League backups (Fantrax Premium parity, Sep 26 2026): every night the whole
 * league is saved; the commissioner can back up now or put the league back to
 * any saved day. Restore asks for RESTORE typed in the page, never a browser
 * dialog. Settings tab, commissioners only.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton, fmtDay } from "./AppShell";
import { errMsg } from "./Sheet";

type Backup = { id: string; takenOn: string; kind: "nightly" | "manual" | "pre_restore" | "pre_rollover" | "pre_keepers"; bytes: number; createdAt: string };
type ListResponse = { backups: Backup[]; keep: { nightly: number; preRestore: number; manualPerDay: number } };

const KIND_LABEL: Record<Backup["kind"], string> = { nightly: "Nightly", manual: "Manual", pre_restore: "Before Restore", pre_rollover: "Before Rollover", pre_keepers: "Before Keeper Cut" };

function size(bytes: number) {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function BackupsPanel({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  const url = `/api/hosted/leagues/${leagueId}/backups`;
  const q = useQuery<ListResponse>({ queryKey: [url], retry: false });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [showAll, setShowAll] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const Btn = compact ? BigButton : SmallButton;

  const backUp = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", url, {});
      const j = await r.json();
      toast({ title: "League backed up", description: `Saved ${size(j.backup.bytes)}.` });
      qc.invalidateQueries({ queryKey: [url] });
    } catch (e) { toast({ title: "No backup", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  const restore = async (b: Backup) => {
    setBusy(true);
    try {
      await apiRequest("POST", `${url}/${b.id}/restore`, { confirm: "RESTORE" });
      toast({ title: "League restored", description: `Back to ${fmtDay(b.takenOn)}. A copy of the league from just before the restore is in the list.` });
      setPicked(null); setTyped("");
      qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0] ?? "").startsWith("/api/hosted") });
    } catch (e) { toast({ title: "Not restored", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  if (q.isLoading) return <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>Loading backups.</div>;
  if (q.error) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{errMsg(q.error)}</div>;
  const data = q.data;
  const all = data?.backups ?? [];
  const list = showAll ? all : all.slice(0, 10);
  const keep = data?.keep;

  return (
    <div>
      <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>
        Every night the whole league is saved: settings, teams, rosters, lineups, standings, matchups, moves, trades, drafts, picks, salaries and dues.
        Restore puts all of it back to that day, league chat and who manages each team included, except these, which stay as they are now: co-commissioners, team locks, the league API token, the Discord connection, the dues payout account, and each member's notification settings and hidden-league choice. The message board is not changed either. A restore cannot run while a draft is under way.
        {keep ? ` The last ${keep.nightly} nightly backups are kept, and every manual one.` : ""}
      </div>
      <div className={`${pad} pb-2`}><Btn onClick={backUp} disabled={busy}>{busy && !picked ? "Saving" : "Back Up Now"}</Btn></div>
      {all.length === 0 ? (
        <div className={`${pad} pb-3 text-[13px] text-muted-foreground`}>No backups yet. The first nightly backup runs at 3:30 AM Pacific.</div>
      ) : (
        <div className={`${pad} pb-3`}>
          <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 border-b border-border pb-1 text-[11px] font-bold text-muted-foreground">
            <div>Date</div><div>Kind</div><div className="text-right">Size</div><div />
          </div>
          {list.map((b) => (
            <div key={b.id} className="border-b border-border/60 py-1.5">
              <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-3 text-[13px]">
                <div>{fmtDay(b.takenOn)} <span className="text-[11px] text-muted-foreground">{timeOf(b.createdAt)}</span></div>
                <div className="text-[12px] text-muted-foreground">{KIND_LABEL[b.kind] ?? b.kind}</div>
                <div className="text-right text-[12px] tabular-nums text-muted-foreground">{size(b.bytes)}</div>
                <div>{picked === b.id ? null : <SmallButton variant="outline" size="xs" onClick={() => { setPicked(b.id); setTyped(""); }} disabled={busy}>Restore</SmallButton>}</div>
              </div>
              {picked === b.id && (
                <div className="mt-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-[13px]">
                  <div>This puts the whole league back to {fmtDay(b.takenOn)}. Every roster move, trade, lineup, score and setting change since then is undone for every team. A copy of the league as it is now is saved first, so you can undo this.</div>
                  <label className="mt-2 flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">
                    Type RESTORE to confirm
                    <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground" />
                  </label>
                  <div className="mt-2 flex gap-2">
                    <SmallButton onClick={() => restore(b)} disabled={busy || typed !== "RESTORE"}>{busy ? "Restoring" : "Restore League"}</SmallButton>
                    <SmallButton variant="outline" onClick={() => { setPicked(null); setTyped(""); }} disabled={busy}>Cancel</SmallButton>
                  </div>
                </div>
              )}
            </div>
          ))}
          {all.length > 10 && <div className="pt-2"><SmallButton variant="ghost" size="xs" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show Fewer" : `Show all ${all.length}`}</SmallButton></div>}
        </div>
      )}
    </div>
  );
}
