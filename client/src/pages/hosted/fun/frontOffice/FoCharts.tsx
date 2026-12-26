/**
 * Front Office, Charts on the phone: a season band, every team's cap that season as a bar drawn to scale (a team opens to
 * its seasons as columns) and the deals coming off after it. The desktop's charts are ./contract/ChartsDesk.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Empty } from "@/components/leagues/look/kit";
import type { FoContract, FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import { CapBar, Cell, FILL, GHead, GRow, GridButton, HC, Key, MiniTile, PhoneHead, Pn, RunwayCol, Sub, TeamName, anyOf, deals, playerSub, rowTone, shortYear, sortRows, type FoProps } from "./foParts";

/** The deals whose last season is the one picked, the biggest first. */
export function endingDeals(page: FrontOfficePage, si: number, limit: number): FoContract[] {
  const season = page.seasons[si];
  return sortRows(page.teams.flatMap((t) => t.contracts).filter((c) => c.finalSeason === season && c.seasons[si]?.hit != null), (c) => c.seasons[si]?.hit, -1).slice(0, limit);
}

export const COMING_OFF_NOTE = "Counts only the deals already signed. Deals signed at the next auctions will add to it.";

// ── Phone ────────────────────────────────────────────────────────────────────

export function FoChartsPhone({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [open, setOpen] = useState<string | null>(page.myFranchiseId);
  const season = page.seasons[si];
  const total = page.league[si];
  const last = si >= page.seasons.length - 1;
  const cap = page.cap;
  const head = page.valuesHead;
  const bars = sortRows(page.teams, (t) => t.seasons[si]?.room, -1);
  const abbr = new Map(page.teams.map((t) => [t.franchiseId, t.abbr]));
  const ending = endingDeals(page, si, 8);
  const frank = values && anyOf(page.teams, (t) => t.seasons[si]?.value);
  const frankNext = values && (total?.endingValueNext != null || last);
  const colsOff = `minmax(0,1fr) 58px${frankNext ? " 88px" : ""}`;
  const tiles = [
    { v: String(total?.ending ?? "-"), k: "Deals Ending" }, { v: f.usd0(total?.endingSalary), k: "Salary Coming Off" },
    ...(frankNext ? [{ v: last ? "-" : f.usd0(total?.endingValueNext), k: `${head} Next Season` }] : []),
  ];
  return (
    <div data-testid="fo-charts">
      <div className="bg-secondary px-3 pb-0.5 pt-2.5">
        <div className="grid gap-1.5 pb-2.5" style={{ gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` }} data-testid="fo-season-band">
          {page.league.map((b, i) => <GridButton key={b.season} band on={i === si} onClick={() => fo.setRoute({ season: b.season })}><span className="block font-display text-[19px] font-normal leading-none">{b.season}</span>{f.usd0(b.room)}</GridButton>)}
        </div>
      </div>
      <PhoneHead>Every Team's Cap in {season}</PhoneHead>
      <div className="px-3.5 pb-2 text-[11.5px] text-muted-foreground">
        <Key fill={FILL.sal}>Salaries</Key><Key fill={FILL.dead}>Dead</Key><Key fill={FILL.ret}>Retained</Key>{frank && <Key fill={FILL.val} line>{head}</Key>}
      </div>
      {bars.map((t, i) => {
        const b = t.seasons[si];
        if (!b) return null;
        const isOpen = open === t.franchiseId;
        const tone = rowTone(i, t.mine);
        return (
          <div key={t.franchiseId}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.franchiseId)}
              className={cn("block w-full border-0 border-b border-border/70 px-3.5 pb-2.5 pt-[9px] text-left", tone === "mine" ? "bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]" : tone === "alt" ? "bg-card" : "bg-background")}>
              <span className="mb-[5px] flex items-baseline justify-between gap-2">
                <TeamName mine={t.mine}>{t.name}</TeamName>
                <span className="whitespace-nowrap"><span className={cn("font-display text-[20px] leading-none", b.over && "text-destructive")}>{f.usd0(b.room)}</span> <span className="text-[11px] text-muted-foreground">room</span></span>
              </span>
              <CapBar b={b} cap={cap} values={values} />
              <Sub className="mt-1">Payroll {f.usd0(b.used)}{values && b.value != null ? ` · Projected ${f.usd0(b.value)}` : ""} · {deals(b.players)}</Sub>
            </button>
            {isOpen && (
              <div className="grid gap-2.5 border-b border-border/70 bg-[#f6f8fa] px-3.5 pb-3 pt-2.5 dark:bg-muted/40" style={{ gridTemplateColumns: `repeat(${t.seasons.length},minmax(0,1fr))` }}>
                {t.seasons.map((c, j) => <RunwayCol key={c.season} b={c} cap={cap} h={72} on={j === si} values={values} label={shortYear(c.season)} room={f.usd0(c.room)} plain />)}
              </div>
            )}
          </div>
        );
      })}

      <PhoneHead>Coming Off After {season}</PhoneHead>
      <div className="grid gap-1.5 px-3 py-2.5" style={{ gridTemplateColumns: `repeat(${tiles.length},minmax(0,1fr))` }}>
        {tiles.map((t) => <MiniTile key={t.k} value={t.v} label={t.k} />)}
      </div>
      <GHead phone cols={colsOff}><HC l>Biggest Deals Ending</HC><HC>Salary</HC>{frankNext && <HC>{head} Next</HC>}</GHead>
      {ending.length === 0 && <Empty className="px-3.5">No deal on the books ends after {season}.</Empty>}
      {ending.map((c, i) => (
        <GRow key={c.playerId} phone cols={colsOff} tone={rowTone(i, !!page.myFranchiseId && c.franchiseId === page.myFranchiseId)}>
          <Cell l><Pn id={c.playerId} name={c.name} phone /><Sub team={c.mlbTeam}>{[abbr.get(c.franchiseId), playerSub({ positions: c.positions, age: si === 0 ? c.age : null })].filter(Boolean).join(" · ")}</Sub></Cell>
          <Cell b>{f.usd(c.seasons[si]?.hit)}</Cell>
          {frankNext && <Cell>{last ? "-" : f.fv(c.seasons[si + 1]?.value)}</Cell>}
        </GRow>
      ))}
    </div>
  );
}
