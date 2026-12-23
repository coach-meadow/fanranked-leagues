/**
 * Arbitration on the Team tab. During the window a team puts dollars on other teams' players, one row per player with its own dollars;
 * totals stay hidden until the window closes, then the raises show. In commissioner mode the commissioner sets each raise.
 * The read and the write are GET and POST /api/hosted/leagues/:id/contracts/arbitration (server/hosted/arbitration.ts, the
 * same owner the apps call); every word, budget and limit comes from there. Shows nothing outside a league running it, or
 * while the window is not near (before it opens it shows only its line).
 */
import { Suspense, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { arbitrationOn } from "@shared/hosted/keeperSalaryCap";
import { fmtMoney } from "@shared/hosted/money";
import { SmallButton } from "./AppShell";
import { Select, smallInputCls, errMsg } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { useHostedLook } from "../phone/hostedLookContext";

/**
 * The arbitration read, the team in view and the dollars being typed, and the write: what today's panel below and the
 * hosted phone's (pages/hosted/phone/screens/frontOffice/ArbitrationScreen.tsx) both run. `data` is null where the
 * league does not run arbitration, the reader has no say, or the window is not near (arbitrationRead `show`).
 */
export function useArbitration(ctx: PanelCtx) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/contracts/arbitration`;
  const on = (!!ctx.myFranchiseId || ctx.isCommissioner) && arbitrationOn(ctx.settings);
  const { data: read } = useQuery<any>({ queryKey: [key], enabled: on });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [team, setTeam] = useState<string>("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The server says when (arbitrationRead `show`): from the window's opening to Opening Day. Before then only its line in
  // the offseason panel matters; once games start the card leaves the Team tab.
  const data = on && read?.on && read.show ? read : null;
  const teams: any[] = data?.teams ?? [];
  const viewing = team || teams[0]?.teamId || "";
  const shown = teams.find((t) => t.teamId === viewing);
  const unit: string = data?.capUnit ?? "$";
  const put = async (playerId: string, current: number, amount?: number): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", key, { playerId, amount: Number(amount ?? draft[playerId] ?? current) || 0 });
      const j = await r.json();
      toast({ title: "Saved", description: j.line });
      setDraft((d) => { const { [playerId]: _gone, ...rest } = d; return rest; });
      qc.invalidateQueries({ queryKey: [key] });
      return true;
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  return { data, teams, viewing, setTeam, shown, unit, draft, setDraft, busy, put };
}

/** The button a player's row carries, by the league's arbitration mode. */
export const arbitrationActLabel = (mode: string): string => (mode === "bid" ? "Bid" : mode === "commissioner" ? "Set Raise" : "Set");

export function ArbitrationPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  // Hosted Leagues on Phones: inside the hosted phone shell only, the spec's panel (registered by slice H5)
  // takes today's props; everywhere else, today's. Reading the look loads no phone code.
  const Hosted = useHostedLook()?.screens.arbitration as unknown as ComponentType<{ ctx: PanelCtx; compact?: boolean }> | undefined;
  if (Hosted) return <Suspense fallback={null}><Hosted ctx={ctx} compact={compact} /></Suspense>;
  return <ArbitrationToday ctx={ctx} compact={compact} />;
}

function ArbitrationToday({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const { data, teams, viewing, setTeam, shown, unit, draft, setDraft, busy, put } = useArbitration(ctx);
  const pad = compact ? "px-4" : "px-6";
  if (!data) return null;
  return (
    <div className={`${pad} border-b border-border py-3 text-[13px]`} data-testid="arbitration">
      <div className="font-semibold">Arbitration</div>
      <div className="mt-1 text-muted-foreground">{data.line}</div>
      {!data.applied && data.mode !== "commissioner" && data.teamId && <div className="mt-1 text-[12px] text-muted-foreground">{data.budgetLine}</div>}
      {data.owedLine && <div className="mt-1 text-[12px] text-muted-foreground">{data.owedLine}</div>}
      {data.applied && data.results.length > 0 && (
        <div className="mt-2 grid gap-0.5">
          <div className="text-[12px] font-semibold">Raises</div>
          {data.results.map((x: any) => (
            <div key={x.playerId} className="flex flex-wrap items-baseline justify-between gap-x-3 text-[12px]">
              <span><b className="whitespace-nowrap">{x.name}</b> <span className="text-muted-foreground">{x.teamName}</span></span>
              <span className="tabular-nums text-muted-foreground">{`${fmtMoney(x.from, unit)} plus ${fmtMoney(x.raise, unit)} = ${fmtMoney(x.salary, unit)}`}</span>
            </div>
          ))}
        </div>
      )}
      {!data.applied && teams.length > 0 && (
        <>
          <div className="mt-2"><Select value={viewing} onChange={setTeam}>{teams.map((t) => <option key={t.teamId} value={t.teamId}>{t.owed > 0 ? `${t.teamName} (${fmtMoney(t.owed, unit)} still owed)` : t.teamName}</option>)}</Select></div>
          <div className="mt-1.5 grid gap-1">
            {(shown?.players ?? []).map((p: any) => (
              <div key={p.playerId} className="grid min-h-[44px] items-center gap-2" style={{ gridTemplateColumns: "minmax(0,1fr) 72px auto" }}>
                <div className="min-w-0">
                  <div className="whitespace-nowrap font-semibold">{p.name}</div>
                  <div className="text-[11px] text-muted-foreground">{[p.positions.join(", "), `Salary ${fmtMoney(p.salary, unit)}`, p.term, p.total != null ? `${fmtMoney(p.total, unit)} put on him so far` : null].filter(Boolean).join(" · ")}</div>
                </div>
                {data.canAllocate ? (
                  <>
                    <input type="number" min={0} aria-label={`Dollars on ${p.name}`} className={`${smallInputCls} w-full text-right`} value={draft[p.playerId] ?? (p.mine ? String(p.mine) : "")} placeholder="0" onChange={(e) => setDraft((d) => ({ ...d, [p.playerId]: e.target.value }))} />
                    <SmallButton size="xs" disabled={busy} onClick={() => { void put(p.playerId, p.mine); }}>{arbitrationActLabel(data.mode)}</SmallButton>
                  </>
                ) : <><span className="text-right tabular-nums">{p.mine ? fmtMoney(p.mine, unit) : ""}</span><span /></>}
              </div>
            ))}
            {(shown?.players ?? []).length === 0 && <div className="text-muted-foreground">No contracts on that roster.</div>}
          </div>
        </>
      )}
      <div className="mt-2 text-[12px] text-muted-foreground">{data.help}</div>
    </div>
  );
}
