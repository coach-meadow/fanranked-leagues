/**
 * Set Contract Years on the Team tab: after the auction, until the league's deadline
 * (the season's start or its days after the auction, whichever comes first), the team picks each won player's years from
 * its contract slots left. Each player's line counts down the time left. The read and the write are GET and POST
 * /api/hosted/leagues/:id/contracts/years (server/hosted/contractMode.ts, the same owner the apps call); every word and
 * every choice comes from there. Shows nothing outside contract mode or once every deal has its years.
 *
 * Team's Choice: where the league offers both, the team also picks Floating or Static for each player, and
 * the pick locks into his contract. The read's `kinds` lists them with each one's rule in words. A first, minimal pick:
 * the team-side screens (Frank's suggested length, the books' projection) wait for their own design.
 *
 * The every-player-kept model: every player won floats unless the team
 * locks him here for 2 to 5 years at the price paid. Each row is a Float / 2 / 3 / 4 / 5 pick that saves on the click
 * and can change until the window closes; the contract slots sit on top as cards, and the side shows the locked
 * salaries ahead against the cap. Every number and sentence comes from the read.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { FOCUS, SmallButton, fmtMoney } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import { errMsg } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";
import type { PanelCtx } from "./TradesPanel";

/** One pick of a radio strip: Float, 2, 3, 4 or 5; 44px on a phone. */
function Pick({ on, children, onClick, disabled, title }: { on: boolean; children: ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} disabled={disabled} title={title}
      className={`min-h-11 min-w-11 whitespace-nowrap border-r border-border px-2.5 text-[12.5px] font-semibold last:border-r-0 disabled:cursor-not-allowed disabled:text-muted-foreground/60 md:min-h-9 ${on ? "bg-[#1C3354] text-white" : "bg-background text-foreground hover:bg-card"} ${FOCUS}`}>
      {children}
    </button>
  );
}

/** The kept model's Assign Contracts: slot cards, each player's pick and salary by season, the locked salary ahead. */
function KeptAssign({ data, busy, pick, compact }: { data: any; busy: string | null; pick: (p: any, years: number) => void; compact: boolean }) {
  const unit: string = data.capUnit ?? "$";
  const slots: any[] = (data.slots ?? []).filter((x: any) => x.years > 1);
  const lineOf = (p: any, y: number) => p.lines?.find((l: any) => l.years === y)?.line ?? "";
  return (
    <div className="grid gap-4">
      <div className={`grid gap-2.5 ${compact ? "grid-cols-2" : "grid-cols-4"}`}>
        {slots.map((x) => (
          <div key={x.years} className="rounded-lg border border-border bg-background px-3.5 py-3">
            <div className="text-[12px] font-bold text-muted-foreground">{x.years}-Year Contracts</div>
            <div className={`mt-1 font-display text-[28px] leading-none ${x.left === 0 ? "text-[#9A4A06]" : ""}`}>{x.used} of {x.count ?? 0}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">{x.left ? `${x.left} open` : "All used"}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-[999_1_620px] overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-[13px]">
            <thead><tr className="bg-card text-left text-[11.5px] font-bold text-muted-foreground">
              <th className="px-3 py-2">Player</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2">Contract</th><th className="px-3 py-2">Salary by Season</th>
            </tr></thead>
            <tbody>
              {data.players.map((p: any) => {
                const cur = p.current ?? null;
                return (
                  <tr key={p.playerId} className="border-t border-border/70 align-middle">
                    <td className="px-3 py-2.5"><PlayerName id={p.playerId} name={p.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" /><div className="text-[11px] text-muted-foreground">{[p.mlbTeam, p.positions.join(", ")].filter(Boolean).join(" · ")}</div></td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{fmtMoney(p.salary, unit)}</td>
                    <td className="px-3 py-2.5">
                      <div role="radiogroup" aria-label={`Contract for ${p.name}`} className="inline-flex overflow-hidden rounded-lg border border-border">
                        {p.choices.map((y: number) => (
                          <Pick key={y} on={cur === y} onClick={() => pick(p, y)} disabled={busy != null} title={lineOf(p, y)}>{busy === `${p.playerId}:${y}` ? "Saving" : y === 1 ? "Float" : String(y)}</Pick>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[12.5px]">
                      {cur == null ? <span className="text-muted-foreground">No pick yet: he floats if you leave him.</span>
                        : <><span className={`mr-1.5 rounded px-1.5 py-0.5 text-[11px] font-bold ${cur > 1 ? "bg-[#1C3354]/10 text-[#1C3354]" : "bg-primary/10 text-primary"}`}>{cur > 1 ? `Locked ${cur} Yr` : "Floating"}</span><span className="font-semibold tabular-nums">{lineOf(p, cur)}</span></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <aside className="grid min-w-0 flex-[1_1_280px] gap-3 md:max-w-[360px]">
          <div className="rounded-lg border border-border px-4 py-3">
            <div className="font-semibold">Locked Salary Ahead</div>
            <div className="text-[12px] text-muted-foreground">Of a {fmtMoney(data.cap ?? 0, unit)} cap</div>
            {(data.lockedAhead ?? []).map((x: any) => (
              <div key={x.season} className="mt-2 grid grid-cols-[48px_minmax(0,1fr)_56px] items-center gap-2 text-[12.5px]">
                <b>{x.season}</b>
                <div className="h-2.5 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-[#1C3354]" style={{ width: `${x.capPct}%` }} /></div>
                <span className="text-right font-semibold tabular-nums">{fmtMoney(x.amount, unit)}</span>
              </div>
            ))}
            <div className="mt-2.5 text-[12px] text-muted-foreground">Only locked contracts are known ahead. Floating salaries are set each winter by what the player earned.</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-4 py-3 text-[12.5px]"><div className="font-semibold">How It Works</div><div className="mt-1 text-muted-foreground">{data.help}</div></div>
        </aside>
      </div>
    </div>
  );
}

export function ContractYearsPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/contracts/years`;
  const on = !!ctx.myFranchiseId && contractModeOn(ctx.settings);
  const { data } = useQuery<any>({ queryKey: [key], enabled: on });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [kindOf, setKindOf] = useState<Record<string, string>>({});
  const pad = compact ? "px-4" : "px-6";
  if (!on || !data?.on || !data.players?.length) return null;
  if (data.kept) {
    const pick = async (p: any, years: number) => {
      setBusy(`${p.playerId}:${years}`);
      try {
        const r = await apiRequest("POST", key, { playerId: p.playerId, years }); const j = await r.json();
        toast({ title: years > 1 ? `${p.name} locked` : `${p.name} floats`, description: j.term });
        qc.invalidateQueries({ queryKey: [key] }); invalidateLeague(qc, ctx.leagueId);
      } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
      finally { setBusy(null); }
    };
    return (
      <div className={`${pad} border-b border-border py-3.5 text-[13px]`} data-testid="contract-years">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2"><h4 className="m-0 font-display text-[18px] font-normal leading-none">Assign Contracts</h4><span className="text-[12px] text-muted-foreground">{data.line}</span></div>
        <KeptAssign data={data} busy={busy} pick={pick} compact={compact} />
      </div>
    );
  }
  const kinds: { kind: string; label: string; line: string }[] = data.kinds ?? [];
  const choose = kinds.length > 1;
  const sign = async (p: any) => {
    const years = picked[p.playerId] ?? p.choices[0] ?? 1;
    setBusy(p.playerId);
    try {
      const r = await apiRequest("POST", key, { playerId: p.playerId, years, ...(choose ? { kind: kindOf[p.playerId] ?? kinds[0].kind } : {}) }); const j = await r.json();
      toast({ title: `${p.name} signed`, description: j.term });
      qc.invalidateQueries({ queryKey: [key] }); invalidateLeague(qc, ctx.leagueId);
    } catch (e) { toast({ title: "Not signed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  return (
    <div className={`${pad} border-b border-border py-3 text-[13px]`} data-testid="contract-years">
      <div className="font-semibold">Set Contract Years</div>
      <div className="mt-0.5 text-muted-foreground">{data.line}</div>
      <div className="mt-1 text-[12px] text-muted-foreground">{data.slotsLine}</div>
      <div className="mt-2 grid gap-1.5">
        {data.players.map((p: any) => (
          <div key={p.playerId} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
            <span className="min-w-0 flex-1"><b className="whitespace-nowrap">{p.name}</b> <span className="text-muted-foreground">{[p.positions.join(", "), p.mlbTeam, p.note].filter(Boolean).join(" · ")}</span></span>
            {choose && (
              <select aria-label={`Contract type for ${p.name}`} value={kindOf[p.playerId] ?? kinds[0].kind} onChange={(e) => setKindOf({ ...kindOf, [p.playerId]: e.target.value })} className="h-8 rounded-md border border-border bg-background px-2 text-[13px]">
                {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
              </select>
            )}
            <select aria-label={`Years for ${p.name}`} value={picked[p.playerId] ?? p.choices[0] ?? 1} onChange={(e) => setPicked({ ...picked, [p.playerId]: Number(e.target.value) })} className="h-8 rounded-md border border-border bg-background px-2 text-[13px]">
              {p.choices.map((y: number) => <option key={y} value={y}>{y === 1 ? "1 Year" : `${y} Years`}</option>)}
            </select>
            <SmallButton size="xs" onClick={() => sign(p)} disabled={busy != null}>{busy === p.playerId ? "Signing" : "Sign"}</SmallButton>
          </div>
        ))}
      </div>
      <div className="mt-2 text-[12px] text-muted-foreground">{data.help}</div>
      {choose && <div className="mt-1 grid gap-0.5 text-[12px] text-muted-foreground">{kinds.map((k) => <div key={k.kind}><b className="font-semibold text-foreground">{k.label}:</b> {k.line}</div>)}</div>}
    </div>
  );
}
