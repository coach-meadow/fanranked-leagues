/**
 * Pick My Keepers on the desktop Team tab: the whole roster under the roster and the
 * rail while keepers are open, a switch per player, the count and the salaries adding up as they move, and Declare
 * Keepers. The rows are the keeper outlook's, the switches the keepers on file (GET /keepers), and Declare Keepers is the
 * declaration write the keeper sheet uses (PUT /keepers), whose own rules decide. The Front Office's Pick My Keepers
 * stays the place for what-ifs. A dynasty release keeps its sheet.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { keeperLimitMessage, keeperSheetCanAdd, keeperSheetCounted, KEEPER_SIGNED_NOTE } from "@shared/hosted/keeperCost";
import { pickedSalary, sortKeeperRows, type PickKeepersSort } from "@shared/hosted/pickMyKeepers";
import { FOCUS, SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { errMsg } from "./Sheet";
import { useKeeperValue } from "./KeeperValue";
import { useKeepers } from "./KeepersPanel";
import { toneBold } from "./keeperTone";
import { RailPlayer } from "./railRows";
import type { PanelCtx } from "./TradesPanel";

function KeepSwitch({ on, name, disabled, title, onChange }: { on: boolean; name: string; disabled: boolean; title?: string; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`Keep ${name}`} title={title} disabled={disabled} data-no-touch-target onClick={onChange}
      className={`relative block h-[22px] w-[38px] rounded-full transition-colors disabled:opacity-60 ${FOCUS} ${on ? "bg-primary" : "bg-[#C3CBD6] dark:bg-muted-foreground/50"}`}>
      <span aria-hidden className={`absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-white transition-transform ${on ? "translate-x-4" : ""}`} />
    </button>
  );
}

export function PickMyKeepersCard({ ctx }: { ctx: PanelCtx }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { key, data } = useKeepers(ctx);
  const { team } = useKeeperValue(ctx.leagueId, ctx.myFranchiseId);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [sort, setSort] = useState<{ key: PickKeepersSort; flip: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data?.open || data.mode === "release" || !team) return null;
  const t = team.team, h = t.heads;
  const file = new Map<string, any>(data.players.map((p: any) => [String(p.playerId), p]));
  const sel = picked ?? new Set<string>(data.players.filter((p: any) => p.keeper).map((p: any) => String(p.playerId)));
  const counted = keeperSheetCounted(data.players, sel);
  const cap = h.now ? t.committed?.bars[0] : undefined;
  const salary = pickedSalary(t.rows, sel, ctx.settings);
  const toggle = (id: string) => {
    const next = new Set(sel);
    if (next.has(id)) next.delete(id);
    else if (keeperSheetCanAdd(data.mode, data.players, next, id, data.count)) next.add(id);
    else { toast({ title: keeperLimitMessage(data.count) }); return; }
    setPicked(next);
  };
  const save = async () => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/keepers`, { playerIds: Array.from(sel) });
      toast({ title: "Keepers declared" });
      await qc.invalidateQueries({ queryKey: [key] });
      setPicked(null);
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const start: PickKeepersSort = h.surplus ? "surplus" : "value";
  const by = sort ?? { key: start, flip: false };
  const rows = sortKeeperRows(t.rows, by.key, by.flip);
  const drafted = t.rows.some((r) => r.how);
  const money = ([["now", h.now], ["earned", h.earned], ["cost", h.cost], ["value", h.value], ["surplus", h.surplus]] as [Exclude<PickKeepersSort, "name">, string | null][]).filter((c): c is [Exclude<PickKeepersSort, "name">, string] => !!c[1]);
  const head = (k: PickKeepersSort, label: string, cls: string) => (
    <th key={k} scope="col" aria-sort={by.key === k ? ((k === "name") === by.flip ? "descending" : "ascending") : undefined} className={`whitespace-nowrap px-2.5 py-2 ${cls}`}>
      <button type="button" onClick={() => setSort({ key: k, flip: by.key === k && !by.flip })} className={`font-semibold hover:underline ${by.key === k ? "text-primary" : ""} ${FOCUS}`}>{label}{by.key === k && <span aria-hidden> {(k === "name") === by.flip ? "▾" : "▴"}</span>}</button>
    </th>
  );
  // The money columns share what the names leave, one width each and never under this.
  const W = 124;
  return (
    <Card>
      <CardHead title="Pick My Keepers" info={<><span>{t.note}</span>{h.surplus && <span>{h.surplus} is {h.value} less {h.cost}.</span>}</>}
        right={<>
          <span className="text-[13px] text-muted-foreground"><b className={counted > data.count ? "text-[#FFB4AB]" : "text-white"}>{counted} of {data.count}</b> kept</span>
          {cap?.cap != null && <span className="text-[13px] text-muted-foreground"><b className={salary > cap.cap ? "text-[#FFB4AB]" : "text-white"}>${salary.toLocaleString("en-US")}</b> of {cap.capLabel}</span>}
          <SmallButton onClick={save} disabled={busy}>{busy ? "Saving" : "Declare Keepers"}</SmallButton>
        </>} />
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-[13px] tabular-nums" style={{ minWidth: 330 + (drafted ? 100 : 0) + money.length * W }}>
          <colgroup><col style={{ width: 70 }} /><col style={{ width: 260 }} />{drafted && <col style={{ width: 110 }} />}{money.map(([k]) => <col key={k} />)}</colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/60 text-[12px] text-muted-foreground">
              <th scope="col" className="py-2 pl-5 pr-2.5 text-left font-semibold">Keep</th>
              {head("name", "Player", "text-left")}
              {drafted && <th scope="col" className="px-2.5 py-2 text-left font-semibold">Drafted</th>}
              {money.map(([k, label], i) => head(k, label, `text-right ${i === money.length - 1 ? "pr-5" : ""}`))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const f = file.get(r.playerId), on = sel.has(r.playerId);
              return (
                <tr key={r.playerId} className={`border-b border-border/70 ${on ? "bg-primary/10" : ""}`}>
                  <td className="py-1.5 pl-5 pr-2.5"><KeepSwitch on={on} name={r.name} disabled={!f || !!f.signed || busy} title={f?.signed ? KEEPER_SIGNED_NOTE : undefined} onChange={() => toggle(r.playerId)} /></td>
                  <td className="whitespace-nowrap px-2.5 py-1.5"><RailPlayer line id={r.playerId} name={r.name} positions={[r.pos, r.minors ? "Minors" : null].filter(Boolean).join(", ")} team={r.mlb} /></td>
                  {drafted && <td className="whitespace-nowrap px-2.5 py-1.5">{r.how ?? "-"}</td>}
                  {money.map(([k], i) => <td key={k} title={k === "cost" ? r.costSub ?? undefined : undefined} className={`whitespace-nowrap px-2.5 py-1.5 text-right ${i === money.length - 1 ? "pr-5" : ""} ${k === "surplus" ? toneBold(r.tone) : ""}`}>{r[k] ?? "-"}</td>)}
                </tr>
              );
            })}
            <tr className="font-bold">
              <td className="py-2.5 pl-5" /><td className="px-2.5 py-2.5">{t.total.label}</td>{drafted && <td />}
              {money.map(([k], i) => <td key={k} className={`whitespace-nowrap px-2.5 py-2.5 text-right ${i === money.length - 1 ? "pr-5" : ""} ${k === "surplus" ? toneBold(t.total.tone) : ""}`}>{t.total[k] ?? ""}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
