/**
 * A contract league's Dynasty tab on the desktop: no box around the head, the title, Rank By and
 * the three views on one underline, then the view's own cards. The read, the ranking and the saves are ../DynastyTab.tsx's.
 */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { FOCUS } from "../AppShell";
import { InfoPop } from "../leagueFrame";
import type { DynastyDeskView, DynastyPayload, Ranker } from "../DynastyTab";
import { RosterDesk } from "./RosterDesk";
import { DESK_CONTRACTS_LINE } from "@shared/hosted/keeperOutlook";

export function ContractDynasty({ d, rk, onRank, views, view, onView, contracts, picks }: {
  d: DynastyPayload; rk: Ranker; onRank: (key: string) => void;
  views: { key: DynastyDeskView; label: string }[]; view: DynastyDeskView; onView: (v: DynastyDeskView) => void;
  contracts: ReactNode; picks: ReactNode;
}) {
  const opts = d.metrics?.options ?? [];
  const note = rk.opt.note ?? (rk.opt.kind === "rank" ? "Lower is better. Players with no rank sit at the bottom." : "");
  return (
    <div>
      <div className="mb-4 border-b border-[#C7CFDA] dark:border-border">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="m-0 mr-auto flex items-center gap-2.5 font-display text-[32px] font-normal leading-none text-secondary dark:text-foreground">Dynasty Management
            <span className="flex font-sans"><InfoPop><span>{DESK_CONTRACTS_LINE}</span>{opts.length > 0 && note && <span><b>{rk.opt.label}</b> {note}</span>}</InfoPop></span></h2>
          {opts.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-[12.5px] font-semibold text-muted-foreground">Rank By
                <select value={rk.opt.key} onChange={(e) => onRank(e.target.value)} className={`h-[34px] rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground ${FOCUS}`}>
                  {opts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
              </label>
              <Link href={d.metrics!.boardsUrl} className={`text-[12.5px] font-semibold text-primary hover:underline ${FOCUS}`}>{opts.some((o) => o.key.startsWith("board:")) ? "Edit My Boards" : "Make Your Own Board"}</Link>
            </>
          )}
        </div>
        <div role="tablist" aria-label="Dynasty views" className="mt-1 flex flex-wrap gap-5">
          {views.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={v.key === view} data-no-touch-target onClick={() => onView(v.key)}
              className={`-mb-px whitespace-nowrap border-b-2 py-2 text-[13px] font-semibold ${FOCUS} ${v.key === view ? "border-primary text-secondary dark:text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{v.label}</button>
          ))}
        </div>
      </div>
      {view === "keepers" && contracts}
      {view === "rosters" && <RosterDesk d={d} rk={rk} />}
      {view === "picks" && picks}
    </div>
  );
}
