/**
 * A team's contracts in an every-player-kept league, on the desktop:
 * four figures over three columns, Locked, Floating, and Tagged over Minors. A floating player I may lock now carries his
 * Lock buttons on his row. The read is ../KeptContractsPanel.tsx's, the locks ../ContractOffseasonPanel.tsx's.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { keptModel } from "@shared/hosted/keeperSalaryCap";
import { keptByKind, type KeptRosterKind } from "@shared/hosted/contractMode";
import { fmtMoney } from "../AppShell";
import { PlayerLine, RowButton } from "../contractLook";
import { Card, CardHead } from "../DesktopShell";
import { FrameBand, Segmented } from "../leagueFrame";
import { KEPT_SHOWN, KEPT_SHOWS, type KeptShow } from "../KeptContractsPanel";
import type { PanelCtx } from "../TradesPanel";
import type { OffseasonDesk } from "./DecisionCards";

export function KeptColumns({ ctx, franchiseId, offseason }: { ctx: PanelCtx; franchiseId: string | null; /** My own offseason read, whose lockable players take Lock buttons; null on another team's page. */ offseason: OffseasonDesk | null }) {
  const on = !!franchiseId && keptModel(ctx.settings);
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/contracts/roster?team=${franchiseId ?? ""}`], enabled: on });
  const [show, setShow] = useState<KeptShow>("all");
  if (!on || !data?.on) return null;
  const unit: string = data.unit ?? "$";
  const groups = keptByKind<any>(data.rows ?? []);
  const label = (k: KeptRosterKind) => data.legend.find((l: any) => l.kind === k)?.label ?? { locked: "Locked", floating: "Floating", tagged: "Tagged", minors: "Minors" }[k];
  const lockable = new Map<string, any>((offseason?.lockable ?? []).map((p) => [p.playerId, p]));
  const columns = ([["locked"], ["floating"], ["tagged", "minors"]] as KeptRosterKind[][]).map((c) => c.filter((k) => KEPT_SHOWN[show](k))).filter((c) => c.length > 0);
  const row = (r: any) => {
    const lock = offseason ? lockable.get(r.playerId) : null;
    return (
      <div key={r.playerId} className="border-b border-border/70 px-4 py-2.5 text-[13px]">
        <div className="flex items-baseline justify-between gap-2"><PlayerLine id={r.playerId} name={r.name} club={r.mlbTeam} extra={r.positions.join(", ")} /><b className="tabular-nums">{fmtMoney(r.salary, unit)}</b></div>
        <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground" title={r.nextNote || undefined}>{[r.detail, `${data.season + 1}: ${r.next}`, `Cut: ${r.cut}`].filter(Boolean).join(" · ")}</div>
        {lock && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
            <span>Lock at {fmtMoney(lock.price, unit)}</span>
            {lock.years.length === 0 ? <span>Your contract slots are all in use.</span> : lock.years.map((y: number) => (
              <RowButton key={y} label={`Lock ${r.name} for ${y} years`} disabled={offseason!.lockOff} title={lock.lines.find((x: any) => x.years === y)?.line} onClick={() => offseason!.lock(lock, y)}>{offseason!.saving(lock, `lock${y}`) ? "Saving" : `${y} Years`}</RowButton>
            ))}
          </div>
        )}
      </div>
    );
  };
  return (
    <div data-testid="kept-contracts">
      <Card>
        <CardHead title="Contracts" right={<Segmented label="Show Players" items={KEPT_SHOWS} active={show} onChange={setShow} />}
          info={<>{data.legend.map((l: any) => <span key={l.kind}><b>{l.label}</b> {l.line}</span>)}{lockable.size > 0 && <span>Each floating player floats unless you lock him into a contract from an open slot. A lock starts at the greater of what he earned last season and his salary.{!offseason?.data.canLock && offseason?.data.window?.line ? ` ${offseason.data.window.line}` : ""}</span>}</>} />
        <div className="grid grid-cols-4 divide-x divide-border border-b border-border">
          {data.kpis.map((k: any) => (
            <div key={k.label} className="px-5 py-3"><div className="font-display text-[34px] leading-none text-secondary dark:text-foreground">{k.value}</div><div className="mt-1 text-[12.5px] font-semibold">{k.label}</div><div className="text-[11.5px] text-muted-foreground">{k.note}</div></div>
          ))}
        </div>
        <div className="grid divide-x divide-border" style={{ gridTemplateColumns: `repeat(${columns.length},minmax(0,1fr))` }}>
          {columns.map((kinds) => (
            <div key={kinds.join()} className="min-w-0">
              {kinds.map((k) => (
                <div key={k}>
                  <FrameBand className="justify-between"><span>{label(k)}</span><span className="font-normal tabular-nums text-muted-foreground">{groups[k].rows.length} · {fmtMoney(groups[k].salary, unit)}</span></FrameBand>
                  {groups[k].rows.length ? groups[k].rows.map(row) : <div className="px-4 py-2.5 text-[12.5px] text-muted-foreground">No players.</div>}
                </div>
              ))}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
