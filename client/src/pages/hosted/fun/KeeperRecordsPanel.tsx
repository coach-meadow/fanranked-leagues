/**
 * Fix Keeper Records, Settings > Offseason: the commissioner corrects one rostered player's keeper facts
 * when they came over wrong from an import or another site: the round he costs, seasons kept in a row and in all, and
 * his price where the league prices keepers by the last price paid. Every number, label and line comes from GET
 * /keepers/ledger (server/hosted/keeperRecords.ts); a fix is PUT /keepers/ledger and lands in the commissioner log.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton, BigButton, SheetActions } from "./AppShell";
import { Sheet, Field, Select, inputCls, errMsg } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { KEEPER_PRICE_FIELDS, KEEPER_FIX_REASON_MAX, type KeeperRecord, type KeeperRecordFields, type KeeperRecordsRead } from "@shared/hosted/keeperRecords";

const ledgerUrl = (leagueId: string) => `/api/hosted/leagues/${leagueId}/keepers/ledger`;
/** A number box's text as the request carries it: blank is null. */
const numOrNull = (t: string): number | null => (t.trim() === "" ? null : Number(t));

export function KeeperRecordsPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const key = ledgerUrl(ctx.leagueId);
  const { data, isLoading } = useQuery<KeeperRecordsRead>({ queryKey: [key], enabled: ctx.isCommissioner });
  const [team, setTeam] = useState("");
  const [editing, setEditing] = useState<KeeperRecord | null>(null);
  const pad = compact ? "px-4" : "px-6";
  if (!ctx.isCommissioner) return null;
  if (isLoading || !data) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading keeper records.</div>;
  if (!data.applies) return null;
  const shown = data.players.filter((p) => !team || p.franchiseId === team);
  return (
    <div className={`${pad} py-3 text-[13px]`}>
      <div className="mb-2 text-[12px] text-muted-foreground">Each fix is written to the commissioner log.{data.fields.priceNote ? ` ${data.fields.priceNote}` : ""}</div>
      <div className="mb-2 max-w-xs">
        <Select value={team} onChange={setTeam} aria-label="Team">
          <option value="">Every Team</option>
          {data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
      </div>
      {shown.length === 0 && <div className="text-muted-foreground">No rostered players.</div>}
      <div className="divide-y divide-border/70">
        {shown.map((p) => (
          <div key={`${p.franchiseId}:${p.playerId}`} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <div className="font-semibold">{p.name}<span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{[p.positions.join("/"), p.mlbTeam].filter(Boolean).join(" ")}</span></div>
              <div className="text-[12px] text-muted-foreground">{team ? "" : `${p.teamName} · `}{p.line}{p.fixed ? " · Fixed by the Commissioner" : ""}</div>
            </div>
            <SmallButton variant="outline" onClick={() => setEditing(p)}>Fix</SmallButton>
          </div>
        ))}
      </div>
      {editing && <KeeperFixSheet leagueId={ctx.leagueId} record={editing} fields={data.fields} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** One player's fix. The price box shows only where the league prices keepers by the last price paid. */
function KeeperFixSheet({ leagueId, record, fields, onClose }: { leagueId: string; record: KeeperRecord; fields: KeeperRecordFields; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const [round, setRound] = useState(record.round != null ? String(record.round) : "");
  const [kept, setKept] = useState(String(record.kept));
  const [keptTotal, setKeptTotal] = useState(String(record.keptTotal));
  const [price, setPrice] = useState(record.price != null ? String(record.price) : "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const priceField = KEEPER_PRICE_FIELDS[record.priceField];
  const save = async () => {
    setBusy(true);
    try {
      await apiRequest("PUT", ledgerUrl(leagueId), {
        playerId: record.playerId, franchiseId: record.franchiseId,
        round: numOrNull(round), kept: Number(kept || 0), keptTotal: numOrNull(keptTotal),
        ...(fields.price ? { price: numOrNull(price) } : {}), reason: reason.trim() || null,
      });
      toast({ title: `${record.name} fixed` });
      qc.invalidateQueries({ queryKey: [ledgerUrl(leagueId)] });
      invalidateLeague(qc, leagueId);
      onClose();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`Fix ${record.name}`} onClose={onClose}>
      <div className="grid gap-3 pt-3">
        <div className="text-[12px] text-muted-foreground">{record.teamName}. Now: {record.line}.</div>
        <Field label="Round" hint={fields.round ? "The round his keeper cost starts from. Leave empty for a pickup." : "Kept on his record. This league's keepers do not cost a draft pick."}>
          <input type="number" inputMode="numeric" min={1} max={60} value={round} onChange={(e) => setRound(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Seasons Kept in a Row" hint="Seasons he has been kept without a break.">
          <input type="number" inputMode="numeric" min={0} max={30} value={kept} onChange={(e) => setKept(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Seasons Kept in All" hint="Every season he has been kept in this league. Never fewer than in a row.">
          <input type="number" inputMode="numeric" min={0} max={30} value={keptTotal} onChange={(e) => setKeptTotal(e.target.value)} className={inputCls} />
        </Field>
        {fields.price && (
          <Field label={priceField.label} hint={priceField.hint}>
            <input type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} className={inputCls} />
          </Field>
        )}
        <Field label="Reason" hint="Shown in the commissioner log beside the fix.">
          <input value={reason} maxLength={KEEPER_FIX_REASON_MAX} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="Kept in 2026 on the old site" />
        </Field>
        <SheetActions>
          <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
          <BigButton onClick={save} disabled={busy}>{busy ? "Saving" : "Save Fix"}</BigButton>
        </SheetActions>
      </div>
    </Sheet>
  );
}
