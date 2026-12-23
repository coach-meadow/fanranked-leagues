/**
 * Custom injury types (Fantrax parity, Sep 26 2026). The commissioner's list of league statuses
 * (Suspended, Paternity, Opt-Out) in the rules editor's Injured List section, and the control on
 * the player profile that tags a player with one, an optional end date and a note. A type marked
 * IL eligible lets the player sit in an IR / IL spot. Both save on their own button, apart from
 * the settings page's Save.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton } from "./AppShell";
import type { InjuryTagMark } from "./InjuryTagBadge";
import { InfoTip } from "./InfoTip";

export interface InjuryTypeRow { key?: string; label: string; abbr?: string; ilEligible: boolean }
interface InjuryView { types: InjuryTypeRow[]; tags: (InjuryTagMark & { playerId: string; name: string; ilEligible: boolean })[] }

const inputCls = "h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm";
const typesKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/fun/injury-types`;

/** The rules editor block: edit the league's injury types and see who is tagged right now. */
export const INJURY_TYPES_LABEL = "Custom Injury Types";
export const INJURY_TYPES_HINT = "Statuses the commissioner can put on a player from his profile, beside the MLB injured list. An IL eligible type lets him sit in an IL spot. A tag with an end date drops off after that day.";

export function InjuryTypesPanel({ leagueId, bare = false }: { leagueId: string; /** No box, name or description: the row that opens it carries them (League Settings). */ bare?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<InjuryView>({ queryKey: [typesKey(leagueId)] });
  const [rows, setRows] = useState<InjuryTypeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data && rows == null) setRows(q.data.types.map((t) => ({ ...t }))); }, [q.data, rows]);
  const list = rows ?? [];
  const edit = (i: number, patch: Partial<InjuryTypeRow>) => setRows(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const refresh = () => { qc.invalidateQueries({ queryKey: [typesKey(leagueId)] }); invalidateLeague(qc, leagueId); };
  const save = async () => {
    setBusy(true);
    try {
      const res = await apiRequest("PUT", typesKey(leagueId), { types: list.filter((r) => r.label.trim()).map((r) => ({ ...(r.key ? { key: r.key } : {}), label: r.label.trim(), abbr: (r.abbr ?? "").trim() || undefined, ilEligible: r.ilEligible })) });
      const out = await res.json();
      setRows(out.types);
      toast({ title: "Injury types saved" });
      refresh();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const clear = async (playerId: string) => {
    try { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/injury-tags/${playerId}`, { key: null }); refresh(); }
    catch (e) { toast({ title: "Not cleared", description: errMsg(e), variant: "destructive" }); }
  };
  return (
    <div className={bare ? "" : "mt-4 rounded-md border border-border p-3"}>
      {!bare && <div className="text-[11px] font-bold text-muted-foreground">{INJURY_TYPES_LABEL}<InfoTip k="injuryTypes" /></div>}
      {!bare && <div className="mb-2 text-[11px] text-muted-foreground">{INJURY_TYPES_HINT}</div>}
      {q.isLoading && <div className="text-[12px] text-muted-foreground">Loading...</div>}
      {rows != null && (
        <div className="grid gap-2">
          {list.length > 0 && <div className="hidden grid-cols-[minmax(0,1fr)_72px_104px_auto] gap-2 text-[11px] font-bold text-muted-foreground sm:grid"><span>Label</span><span>Badge</span><span>Fits an IL Spot</span><span /></div>}
          {list.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_72px] gap-2 sm:grid-cols-[minmax(0,1fr)_72px_104px_auto]">
              <input aria-label="Label" value={r.label} maxLength={24} placeholder="Suspended" onChange={(e) => edit(i, { label: e.target.value })} className={inputCls} />
              <input aria-label="Badge" value={r.abbr ?? ""} maxLength={4} placeholder="SUSP" onChange={(e) => edit(i, { abbr: e.target.value.toUpperCase() })} className={inputCls} />
              <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={r.ilEligible} onChange={(e) => edit(i, { ilEligible: e.target.checked })} className="h-4 w-4 accent-[hsl(var(--primary))]" />Fits an IL Spot</label>
              <SmallButton variant="outline" onClick={() => setRows(list.filter((_r, j) => j !== i))}>Remove</SmallButton>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {list.length < 12 && <SmallButton variant="outline" onClick={() => setRows([...list, { label: "", ilEligible: false }])}>Add Type</SmallButton>}
            <SmallButton disabled={busy} onClick={save}>Save Injury Types</SmallButton>
          </div>
        </div>
      )}
      {q.data && q.data.tags.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Tagged Players</div>
          {q.data.tags.map((t) => (
            <div key={t.playerId} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 py-1.5 text-[13px] last:border-b-0">
              <span className="font-semibold">{t.name}</span>
              <span className="text-muted-foreground">{t.label}{t.until ? ` through ${t.until}` : ""}{t.note ? `. ${t.note}` : ""}</span>
              <button type="button" onClick={() => clear(t.playerId)} className="ml-auto text-[12px] font-semibold text-primary">Clear</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The profile control: the commissioner sets or clears one player's custom injury status. */
export function InjuryStatusEditor({ leagueId, playerId, current, onSaved }: { leagueId: string; playerId: string; current: InjuryTagMark | null | undefined; onSaved: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<InjuryView>({ queryKey: [typesKey(leagueId)] });
  const [key, setKey] = useState(current?.key ?? "");
  const [until, setUntil] = useState(current?.until ?? "");
  const [note, setNote] = useState(current?.note ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setKey(current?.key ?? ""); setUntil(current?.until ?? ""); setNote(current?.note ?? ""); }, [current?.key, current?.until, current?.note]);
  const save = async () => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/injury-tags/${playerId}`, key ? { key, until: until || null, note: note.trim() || null } : { key: null });
      toast({ title: key ? "Injury status saved" : "Injury status cleared" });
      qc.invalidateQueries({ queryKey: [typesKey(leagueId)] });
      invalidateLeague(qc, leagueId);
      onSaved();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const types = q.data?.types ?? [];
  return (
    <div className="grid gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block"><div className="mb-1 text-[11px] font-bold text-muted-foreground">Status</div>
          <select value={key} onChange={(e) => setKey(e.target.value)} className={inputCls}>
            <option value="">None (MLB feed only)</option>
            {types.map((t) => <option key={t.key} value={t.key}>{t.label}{t.ilEligible ? ", IL eligible" : ""}</option>)}
          </select>
        </label>
        <label className="block"><div className="mb-1 text-[11px] font-bold text-muted-foreground">Through</div>
          <input type="date" value={until} disabled={!key} onChange={(e) => setUntil(e.target.value)} className={inputCls} />
        </label>
      </div>
      <label className="block"><div className="mb-1 text-[11px] font-bold text-muted-foreground">Note</div>
        <input value={note} maxLength={140} disabled={!key} placeholder="Optional, shown on the badge" onChange={(e) => setNote(e.target.value)} className={inputCls} />
      </label>
      <div className="text-[11px] text-muted-foreground">Leave the date empty to keep the status until you clear it. Types are set under Settings &gt; Rosters &gt; Injured List.</div>
      <div><SmallButton disabled={busy} onClick={save}>{key ? "Save Status" : current ? "Clear status" : "Save status"}</SmallButton></div>
    </div>
  );
}
