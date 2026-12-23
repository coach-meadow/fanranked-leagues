/**
 * Overseas watch board (dynasty build plan 5.4): NPB, KBO and CPBL players
 * the league tracks before they post. The commissioner adds and edits;
 * everyone sees who has linked to a FanRanked player and who owns him.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { posList, SmallButton, Section, BigButton, SheetActions } from "./AppShell";
import { Sheet, Field, Select, inputCls, errMsg } from "./Sheet";
import { TeamBadge } from "@/components/ui/team-badge";
import { INTL_NOTE, INTL_OFF_NOTE, INTL_ORIGINS, INTL_ORIGIN_LABELS, INTL_TITLE, intlEmptyNote, intlLine, intlName, intlStatus, intlStatusLabel } from "@shared/hosted/intl";

export function IntlBoard({ leagueId, isCommissioner, franchises, compact = false }: { leagueId: string; isCommissioner: boolean; franchises: { id: string; name: string }[]; compact?: boolean }) {
  const key = `/api/hosted/leagues/${leagueId}/intl`;
  const { data } = useQuery<any>({ queryKey: [key] });
  const [editing, setEditing] = useState<any | null | "new">(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const pad = compact ? "px-4" : "px-6";
  const fname = (id: string | null) => franchises.find((f) => f.id === id)?.name ?? null;
  if (!data) return null;
  if (!data.on) return <><Section label={INTL_TITLE} /><div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{INTL_OFF_NOTE}</div></>;
  const remove = async (row: any) => {
    if (!window.confirm(`Remove ${row.name} from the board?`)) return;
    try { await apiRequest("DELETE", `${key}/${row.id}`, {}); qc.invalidateQueries({ queryKey: [key] }); } catch (e) { toast({ title: "Not removed", description: errMsg(e), variant: "destructive" }); }
  };
  return (
    <>
      <Section label={INTL_TITLE} right={isCommissioner ? <SmallButton variant="outline" onClick={() => setEditing("new")}>Add a Player</SmallButton> : undefined} />
      {data.rows.length === 0 && <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{intlEmptyNote(isCommissioner)}</div>}
      {data.rows.map((r: any, i: number) => (
        <div key={r.id} className={`flex items-center gap-2.5 border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`}>
          <span className="min-w-0 flex-1">
            <span className="block truncate"><b>{intlName(r)}</b>{r.player?.team && <span className="ml-1.5 inline-block align-middle"><TeamBadge team={r.player.team} /></span>}<span className="ml-1.5 text-[11px] font-bold text-primary">{r.origin}</span></span>
            <span className="block text-[11px] text-muted-foreground">{intlLine(r)}</span>
          </span>
          <span className="shrink-0 text-right text-[11px]">
            <span className={intlStatus(r) === "available" ? "font-bold text-primary" : "text-muted-foreground"}>{intlStatusLabel(r, fname)}</span>
          </span>
          {isCommissioner && <span className="flex shrink-0 gap-1"><SmallButton variant="outline" onClick={() => setEditing(r)}>Edit</SmallButton><SmallButton variant="outline" onClick={() => remove(r)}>Remove</SmallButton></span>}
        </div>
      ))}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{INTL_NOTE}</div>
      {editing && <IntlSheet leagueId={leagueId} row={editing === "new" ? null : editing} queryKey={key} onClose={() => setEditing(null)} />}
    </>
  );
}

function IntlSheet({ leagueId, row, queryKey, onClose }: { leagueId: string; row: any | null; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(row?.name ?? "");
  const [origin, setOrigin] = useState<string>(row?.origin ?? "NPB");
  const [club, setClub] = useState(row?.club ?? "");
  const [positions, setPositions] = useState(posList(row?.positions).join(", "));
  const [age, setAge] = useState(row?.age != null ? String(row.age) : "");
  const [year, setYear] = useState(row?.postingYear != null ? String(row.postingYear) : "");
  const [note, setNote] = useState(row?.note ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name, origin, club: club || null, positions: positions.split(",").map((s: string) => s.trim()).filter(Boolean), age: age ? Number(age) : null, postingYear: year ? Number(year) : null, note: note || null };
      await apiRequest(row ? "PUT" : "POST", row ? `/api/hosted/leagues/${leagueId}/intl/${row.id}` : `/api/hosted/leagues/${leagueId}/intl`, body);
      toast({ title: row ? "Saved" : "Added to the board" });
      qc.invalidateQueries({ queryKey: [queryKey] });
      onClose();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={row ? "Edit Overseas Player" : "Add an Overseas Player"} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Munetaka Murakami" className={inputCls} /></Field>
        <Field label="League"><Select value={origin} onChange={setOrigin}>{INTL_ORIGINS.map((o) => <option key={o} value={o}>{INTL_ORIGIN_LABELS[o]}</option>)}</Select></Field>
        <Field label="Club"><input value={club} onChange={(e) => setClub(e.target.value)} placeholder="Yakult Swallows" className={inputCls} /></Field>
        <Field label="Positions, comma separated"><input value={positions} onChange={(e) => setPositions(e.target.value)} placeholder="3B, 1B" className={inputCls} /></Field>
        <Field label="Age"><input type="number" min={15} max={50} value={age} onChange={(e) => setAge(e.target.value)} className={inputCls} /></Field>
        <Field label="Expected Posting Year"><input type="number" min={2020} max={2040} value={year} onChange={(e) => setYear(e.target.value)} className={inputCls} /></Field>
        <Field label="Note" className="sm:col-span-2"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={280} className={inputCls} /></Field>
      </div>
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy || name.trim().length < 2}>{busy ? "Saving" : row ? "Save" : "Add"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}
