/**
 * Front Office, League Books: what a season shows (cap room, payroll, Frank's dollars, those less salary) and the phone's
 * layout, one season at a time. The desktop's three layouts are ./contract/BooksDesk. Every figure is a field of the page
 * the server sent.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { FoContract, FoSeason, FoTeam } from "@shared/hosted/frontOfficeTypes";
import { Cell, GHead, GRow, GridButton, HC, Pn, Sub, TeamName, deals, isHeld, playerSub, rowTone, sortRows, type FoProps } from "./foParts";

export type BooksMetric = "room" | "pay" | "val" | "net";

export const metricOf = (m: BooksMetric, b: FoSeason): number | null => (m === "room" ? b.room : m === "pay" ? b.used : m === "val" ? b.value : b.net);
/** A league that hides Frank's values has the two cap metrics only. */
export const metricFor = (m: BooksMetric, values: boolean): BooksMetric => (!values && (m === "val" || m === "net") ? "room" : m);

/** What is on a season's books besides salaries, as the Payroll view says it under the number. */
export function deadLine(b: FoSeason, usd: (n: number) => string): string {
  return [b.deadCap > 0 ? `${usd(b.deadCap)} dead` : null, b.retainedOut > 0 ? `${usd(b.retainedOut)} retained` : null].filter(Boolean).join(", ");
}

// ── Phone ────────────────────────────────────────────────────────────────────

/** The phone's choices of what the books show, and each one's column title (the hosted phone screen uses them too). */
export function booksPhoneMetrics(values: boolean, head: string): { metrics: { key: BooksMetric; label: string }[]; title: Record<BooksMetric, string> } {
  return {
    title: { room: "Cap Room", pay: "Payroll", val: head, net: "Less Salary" },
    metrics: [{ key: "room", label: "Room" }, { key: "pay", label: "Payroll" }, ...(values ? [{ key: "val" as const, label: head }, { key: "net" as const, label: "Less Salary" }] : [])],
  };
}
/** A team's place in the league on the metric shown, as the server ranked it ("" without one). */
export const booksRankOf = (metric: BooksMetric, b: FoSeason | undefined): number | "" => (!b?.rank ? "" : (metric === "room" ? b.rank.room : metric === "pay" ? b.rank.used : metric === "val" ? b.rank.value : b.rank.net) ?? "");
/** The phone's one-season figure: whole dollars, a surplus with its sign. */
export const booksShow = (f: FoProps["f"], metric: BooksMetric, b: FoSeason | undefined): string => (!b ? "-" : metric === "val" ? f.usd0(b.value) : metric === "net" ? f.signed0(b.net) : f.usd0(metric === "room" ? b.room : b.used));
/** The teams in the phone's order: the most of the metric shown first, that season. */
export const booksPhoneRows = (teams: readonly FoTeam[], metric: BooksMetric, si: number): FoTeam[] => sortRows(teams, (t) => (t.seasons[si] ? metricOf(metric, t.seasons[si]) : null), -1);
/** A team's deals that season, the biggest salary first; a held deal covers no season, so it is listed under this season with its note. */
export const booksTeamContracts = (t: FoTeam, si: number): FoContract[] => sortRows(t.contracts.filter((c) => c.seasons[si]?.hit != null || (si === 0 && isHeld(c))), (c) => c.seasons[si]?.hit, -1);

export function LeagueBooksPhone({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [metricPick, setMetric] = useState<BooksMetric>("room");
  const [open, setOpen] = useState<string | null>(page.myFranchiseId);
  const metric = metricFor(metricPick, values);
  const season = page.seasons[si];
  const head = page.valuesHead;
  const { title, metrics } = booksPhoneMetrics(values, head);
  const show = (b: FoSeason | undefined) => booksShow(f, metric, b);
  const rankOf = (b: FoSeason | undefined) => booksRankOf(metric, b);
  const rows = booksPhoneRows(page.teams, metric, si);
  const colsTeam = "24px minmax(0,1fr) 84px";
  const colsIn = values ? "minmax(0,1fr) 62px 62px" : "minmax(0,1fr) 62px";
  return (
    <div data-testid="fo-books">
      <div className="grid gap-1.5 px-3 pt-2.5" style={{ gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` }}>
        {page.seasons.map((y, i) => <GridButton key={y} on={i === si} onClick={() => fo.setRoute({ season: y })}><span className="block font-display text-[19px] font-normal leading-none">{y}</span></GridButton>)}
      </div>
      <div className="grid gap-1.5 px-3 py-2.5" style={{ gridTemplateColumns: `repeat(${metrics.length},minmax(0,1fr))` }}>
        {metrics.map((m) => <GridButton key={m.key} on={m.key === metric} onClick={() => setMetric(m.key)}>{m.label}</GridButton>)}
      </div>
      <GHead phone cols={colsTeam}><HC l>#</HC><HC l>Team</HC><HC>{title[metric]}</HC></GHead>
      {rows.map((t, i) => {
        const b = t.seasons[si];
        const isOpen = open === t.franchiseId;
        const list = booksTeamContracts(t, si);
        return (
          <div key={t.franchiseId}>
            <GRow phone cols={colsTeam} tone={rowTone(i, t.mine)}>
              <Cell l mut>{rankOf(b)}</Cell>
              <Cell l>
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.franchiseId)} className="block min-h-11 w-full border-0 bg-transparent p-0 text-left">
                  <TeamName mine={t.mine}>{t.name}</TeamName>
                  {b && <Sub>Payroll {f.usd0(b.used)} · {deals(b.players)}{values && b.value != null ? ` · Projected ${f.usd0(b.value)}` : ""}</Sub>}
                </button>
              </Cell>
              <Cell><span className={cn("font-display text-[22px] leading-none", b && ((metric === "room" && b.over) || (metric === "net" && b.net != null && b.net < 0)) && "text-destructive")}>{show(b)}</span></Cell>
            </GRow>
            {isOpen && (<>
              <GHead phone cols={colsIn}><HC l style={{ paddingLeft: 30 }}>Contract</HC><HC>{season}</HC>{values && <HC>{head}</HC>}</GHead>
              {list.map((c) => (
                <GRow key={c.playerId} phone cols={colsIn} tone="in" minH={40}>
                  <Cell l style={{ paddingLeft: 30 }}><Pn id={c.playerId} name={c.name} phone /><Sub wrap team={c.mlbTeam}>{isHeld(c) ? c.note ?? c.yearsText : [playerSub({ positions: c.positions, age: null }), si === 0 ? c.yearsText : `Through ${c.finalSeason}`].join(" · ")}</Sub></Cell>
                  <Cell b>{f.usd(c.seasons[si]?.hit)}</Cell>
                  {values && <Cell>{isHeld(c) ? "" : f.fv(c.seasons[si]?.value)}</Cell>}
                </GRow>
              ))}
            </>)}
          </div>
        );
      })}
      <GRow phone cols={colsTeam} tone="tot"><Cell /><Cell l>League</Cell><Cell>{show(page.league[si])}</Cell></GRow>
    </div>
  );
}
