/**
 * Fix Past Seasons: the commissioner sets who really managed a team in a past season, and leaves out
 * a season that was never played (2020, say). Settings, History Tools, commissioners only. The server works out every
 * season's teams and managers (franchiseHistory historyCorrectionsOf) and keeps the corrections on the league; this
 * panel shows them and sends the whole set back on Save. The import itself is never changed.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { managerEditKey, NAMED_MANAGER, type ManagerEdits } from "@shared/hosted/historyEdits";
import type { HistoryCorrections } from "@shared/hosted/franchiseHistory";
import { BigButton, Loading, LoadError, SmallButton } from "./AppShell";
import { errMsg, inputCls, Select } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";

/** The select's value for a typed name. */
const TYPED = "__name";

export const correctionsKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/history/corrections`;

/** The saved corrections as the panel edits them: every team's edit and the left-out seasons. */
function savedOf(data: HistoryCorrections): { managers: ManagerEdits; skip: number[] } {
  const managers: ManagerEdits = {};
  for (const s of data.seasons) for (const t of s.teams) if (t.edit) managers[managerEditKey(s.season, t.key)] = t.edit;
  return { managers, skip: data.seasons.filter((s) => s.skipped).map((s) => s.season) };
}

const sameSet = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

export function HistoryCorrectionsPanel({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  const q = useQuery<HistoryCorrections>({ queryKey: [correctionsKey(leagueId)] });
  const pad = compact ? "px-4" : "px-6";
  if (!q.data) return q.error ? <LoadError error={q.error} retry={() => q.refetch()} pad={pad} /> : <Loading pad={pad} />;
  // Keyed by the saved set, so a save (or another commissioner's) starts the draft over from what the server holds.
  return <CorrectionsEditor key={JSON.stringify(savedOf(q.data))} leagueId={leagueId} data={q.data} compact={compact} />;
}

function CorrectionsEditor({ leagueId, data, compact }: { leagueId: string; data: HistoryCorrections; compact: boolean }) {
  const saved = useMemo(() => savedOf(data), [data]);
  const [managers, setManagers] = useState<ManagerEdits>(saved.managers);
  const [skip, setSkip] = useState<number[]>(saved.skip);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const { toast } = useToast();
  const pad = compact ? "px-4" : "px-6";
  const Btn = compact ? BigButton : SmallButton;
  const dirty = !sameSet(managers, saved.managers) || skip.slice().sort().join(",") !== saved.skip.slice().sort().join(",");

  if (data.seasons.length === 0) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No past seasons yet. Import them above first.</div>;

  const setEdit = (key: string, value: string | null) => setManagers((m) => { const n = { ...m }; if (value == null) delete n[key]; else n[key] = value; return n; });
  const toggleSkip = (season: number) => setSkip((s) => (s.includes(season) ? s.filter((x) => x !== season) : [...s, season]));
  const save = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", correctionsKey(leagueId), { managers, skip });
      qc.setQueryData([correctionsKey(leagueId)], await r.json());
      await invalidateLeague(qc, leagueId);
      toast({ title: "League History updated" });
    } catch (e) { toast({ title: "Could not save", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return (
    <div className={`${pad} space-y-3 pb-4`}>
      {data.seasons.map((s) => {
        const out = skip.includes(s.season);
        return (
          <section key={s.season} className="rounded-md border border-border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
              <span className="font-display text-[20px] leading-none">{s.season}</span>
              <div className="flex items-center gap-2">
                {out && <span className="text-[12px] text-muted-foreground">Left out of League History</span>}
                <SmallButton variant="outline" size="xs" onClick={() => toggleSkip(s.season)}>{out ? "Bring It Back" : "Leave Out"}</SmallButton>
              </div>
            </div>
            {!out && (
              <div className="divide-y divide-border/70">
                {s.teams.map((t) => {
                  const key = managerEditKey(s.season, t.key);
                  const edit = managers[key] ?? null;
                  const typed = edit?.startsWith(NAMED_MANAGER) ? edit.slice(NAMED_MANAGER.length) : null;
                  const value = edit == null ? "" : typed != null ? TYPED : edit;
                  return (
                    <div key={t.key} className={cn("grid items-center gap-2 px-3 py-2", compact ? "grid-cols-1" : "grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]")}>
                      <div className="text-[13px] leading-tight [overflow-wrap:anywhere]">
                        <span className="font-semibold">{t.name}</span>
                        {edit == null && <span className="block text-[12px] text-muted-foreground">Managed by {t.manager}</span>}
                      </div>
                      <div className="space-y-1.5">
                        <Select aria-label={`Manager of ${t.name} in ${s.season}`} value={value} onChange={(v) => setEdit(key, v === "" ? null : v === TYPED ? NAMED_MANAGER : v)}>
                          {/* A saved correction already changed t.manager, so the import's own name is not known here. */}
                          <option value="">{t.edit ? "As imported" : `As imported (${t.manager})`}</option>
                          {data.managers.map((m) => <option key={m.key} value={m.key}>{m.name}{m.teamName && m.teamName !== m.name ? `, ${m.teamName}` : ""}</option>)}
                          <option value={TYPED}>Someone else</option>
                        </Select>
                        {typed != null && (
                          <input aria-label={`Name of the manager of ${t.name} in ${s.season}`} value={typed} maxLength={60} placeholder="Manager's name" onChange={(e) => setEdit(key, NAMED_MANAGER + e.target.value)} className={inputCls} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <Btn onClick={save} disabled={busy || !dirty}>Save Changes</Btn>
        {dirty && <span className="text-[12px] text-muted-foreground">Unsaved Changes</span>}
      </div>
    </div>
  );
}
