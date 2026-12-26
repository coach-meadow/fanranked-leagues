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
import { CardHead } from "./DesktopShell";
import { useLeagueFrame } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { TeamBadge } from "@/components/ui/team-badge";
import { INTL_NOTE, INTL_OFF_NOTE, INTL_ORIGINS, INTL_ORIGIN_LABELS, INTL_TITLE, intlEmptyNote, intlLine, intlName, intlPositions, intlStatus, intlStatusLabel } from "@shared/hosted/intl";

export function IntlBoard({ leagueId, isCommissioner, franchises, compact = false }: { leagueId: string; isCommissioner: boolean; franchises: { id: string; name: string }[]; compact?: boolean }) {
  const key = `/api/hosted/leagues/${leagueId}/intl`;
  const { data } = useQuery<any>({ queryKey: [key] });
  const [editing, setEditing] = useState<any | null | "new">(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const framed = useLeagueFrame() === "navy" && !compact;
  const pad = compact ? "px-4" : "px-6";
  const fname = (id: string | null) => franchises.find((f) => f.id === id)?.name ?? null;
  if (!data) return null;
  if (!data.on) return <>{framed ? <CardHead title={INTL_TITLE} /> : <Section label={INTL_TITLE} />}<div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{INTL_OFF_NOTE}</div></>;
  const remove = async (row: any) => {
    if (!window.confirm(`Remove ${row.name} from the board?`)) return;
    try { await apiRequest("DELETE", `${key}/${row.id}`, {}); qc.invalidateQueries({ queryKey: [key] }); } catch (e) { toast({ title: "Not removed", description: errMsg(e), variant: "destructive" }); }
  };
  const sheet = editing && <IntlSheet leagueId={leagueId} row={editing === "new" ? null : editing} queryKey={key} onClose={() => setEditing(null)} />;
  if (framed) {
    return (
      <>
        <CardHead title={INTL_TITLE} info={INTL_NOTE} right={isCommissioner ? <button type="button" onClick={() => setEditing("new")} className="h-8 rounded-[7px] border border-[#50648A] px-3 text-[12px] font-semibold text-white hover:bg-white/10">Add a Player</button> : undefined} />
        {data.rows.length === 0 ? <div className="px-5 py-4 text-[13px] text-muted-foreground">{intlEmptyNote(isCommissioner)}</div>
          : <IntlTable rows={data.rows} fname={fname} onEdit={isCommissioner ? setEditing : undefined} onRemove={remove} />}
        {sheet}
      </>
    );
  }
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
      {sheet}
    </>
  );
}

/** The board as a table in the navy frame: a row each, the commissioner's Edit and Remove at its end. */
function IntlTable({ rows, fname, onEdit, onRemove }: { rows: any[]; fname: (id: string | null) => string | null; onEdit?: (r: any) => void; onRemove: (r: any) => void }) {
  const th = "whitespace-nowrap border-b border-border bg-muted/60 px-2.5 py-2 text-[11.5px] font-semibold text-muted-foreground";
  const act = "text-[12px] font-semibold hover:underline";
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-[13px]">
        <thead><tr className="text-left">
          <th className={`${th} !pl-5`}>Player</th><th className={th}>League</th><th className={th}>Club</th><th className={th}>Positions</th><th className={`${th} text-right`}>Age</th><th className={`${th} text-right`}>Expected Posting</th>
          <th className={`${th} ${onEdit ? "" : "!pr-5"}`}>Status</th>{onEdit && <th className={`${th} !pr-5`}><span className="sr-only">Edit or Remove</span></th>}
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="bg-background even:bg-card [&:not(:last-child)>td]:border-b [&>td]:border-border/70 [&>td]:px-2.5 [&>td]:py-[7px]">
              <td className="!pl-5">
                <span className="whitespace-nowrap"><span className={`font-semibold ${r.playerId ? "text-primary" : ""}`}>{r.playerId ? <PlayerName id={r.playerId} name={intlName(r)} className="!max-w-none !overflow-visible" /> : intlName(r)}</span>{r.playerId && <span className="ml-1.5 text-[12px] text-muted-foreground">Linked to his MLB row</span>}</span>
                {r.note && <span className="block text-[12px] text-muted-foreground">{r.note}</span>}
              </td>
              <td className="whitespace-nowrap">{r.player?.team ? "MLB" : r.origin === "other" ? "Other" : r.origin}</td>
              <td>{r.player?.team ? <TeamBadge team={r.player.team} /> : r.club || "-"}</td>
              <td className="whitespace-nowrap">{posList(intlPositions(r)).join(", ") || "-"}</td>
              <td className="text-right tabular-nums">{r.age ?? "-"}</td>
              <td className="text-right tabular-nums">{r.postingYear ?? "-"}</td>
              <td className={`whitespace-nowrap ${onEdit ? "" : "!pr-5"} ${intlStatus(r) === "overseas" ? "" : "font-semibold text-primary"}`}>{intlStatusLabel(r, fname)}</td>
              {onEdit && <td className="whitespace-nowrap !pr-5 text-right"><button type="button" onClick={() => onEdit(r)} className={`${act} text-primary`}>Edit</button><button type="button" onClick={() => onRemove(r)} className={`${act} ml-3 text-destructive`}>Remove</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
