/**
 * Front Office, League Books: every team's books for the seasons ahead, one row a team. A switch picks what
 * the season columns show (cap room, payroll, Frank's dollars, Frank's dollars less salary), a team opens to its
 * contracts, dead money and retained salary, and the league's totals close the table. The phone shows one season at a
 * time. Every figure is a field of the page the server sent.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { PanelFoot, PanelNote, Seg } from "@/components/leagues/look/kit";
import type { FoCharge, FoContract, FoSeason, FoTeam } from "@shared/hosted/frontOfficeTypes";
import {
  Cell, DOWN, GGroup, GHead, GRow, GridButton, GroupCell, HC, Pn, PlainName, Scroll, SortHC, Sub, TeamName, Tools, UP,
  deals, isHeld, nextSort, playerSub, rowTone, sortRows, type FoProps, type SortState,
} from "./foParts";

export type BooksMetric = "room" | "pay" | "val" | "net";

export const metricOf = (m: BooksMetric, b: FoSeason): number | null => (m === "room" ? b.room : m === "pay" ? b.used : m === "val" ? b.value : b.net);
/** A league that hides Frank's values has the two cap metrics only. */
export const metricFor = (m: BooksMetric, values: boolean): BooksMetric => (!values && (m === "val" || m === "net") ? "room" : m);
const toneFor = (m: BooksMetric, b: FoSeason) => ((m === "room" && b.over) || (m === "net" && b.net != null && b.net < 0) ? DOWN : m === "net" && b.net != null && b.net > 0 ? UP : "font-semibold");

/** What is on a season's books besides salaries, as the Payroll view says it under the number. */
function deadLine(b: FoSeason, usd: (n: number) => string): string {
  return [b.deadCap > 0 ? `${usd(b.deadCap)} dead` : null, b.retainedOut > 0 ? `${usd(b.retainedOut)} retained` : null].filter(Boolean).join(", ");
}

/** A team's slots in one season as a line: "5-Year Deals: 1 of 1 used · 1-Year Deals: No limit". */
function slotLine(t: FoTeam): string {
  return (t.slots[0] ?? []).map((s) => (s.count == null ? `${s.label}: No limit` : `${s.label}: ${s.used} of ${s.count} used`)).join(" · ");
}

type BooksSort = "name" | "paid" | "earned" | "per" | "ending" | "endSal" | "slots" | `s${number}`;

export function LeagueBooks({ fo }: { fo: FoProps }) {
  const { page, f, values } = fo;
  const [metricPick, setMetric] = useState<BooksMetric>("room");
  const [frankUnder, setFrankUnder] = useState(false);
  const [sort, setSort] = useState<SortState<BooksSort>>({ key: "s0", dir: -1 });
  const [open, setOpen] = useState<string | null>(page.myFranchiseId);
  const metric = metricFor(metricPick, values);
  const under = values && frankUnder;
  const head = page.valuesHead;
  const lastSeason = page.leagueLast?.season ?? page.teams.find((t) => t.last)?.last?.season ?? null;
  const hasLast = lastSeason != null;
  const n = page.seasons.length;
  const cols = `minmax(170px,1.7fr) ${hasLast ? "repeat(3,minmax(54px,0.62fr)) " : ""}repeat(${n},minmax(74px,1fr)) repeat(3,minmax(60px,0.72fr))`;
  const title: Record<BooksMetric, string> = { room: "Cap Room", pay: "Payroll", val: `${head} Under Contract`, net: `${head} Less Salary` };
  const metrics: { key: BooksMetric; label: string }[] = [{ key: "room", label: "Cap Room" }, { key: "pay", label: "Payroll" }, ...(values ? [{ key: "val" as const, label: head }, { key: "net" as const, label: `${head} Less Salary` }] : [])];

  const show = (b: FoSeason) => (metric === "val" ? f.usd0(b.value) : metric === "net" ? f.signed0(b.net) : f.usd(metric === "room" ? b.room : b.used));
  // Frank has no set for some seasons: the line under the number falls back to what the books hold.
  const sub = (b: FoSeason) => (under && b.value != null ? `Frank ${f.usd0(b.value)}` : (metric === "pay" && deadLine(b, f.usd)) || deals(b.players));
  const per = (x: number | null | undefined) => (x == null ? "-" : `${page.capUnit}${x.toFixed(2)}`);
  const sortBy = (t: FoTeam): number | string | null | undefined => {
    const k = sort.key;
    if (k === "name") return t.name;
    if (k === "paid") return t.last?.paid;
    if (k === "earned") return t.last?.earned;
    if (k === "per") return t.last?.perDollar;
    if (k === "ending") return t.seasons[0]?.ending;
    if (k === "endSal") return t.seasons[0]?.endingSalary;
    if (k === "slots") return t.slotsOpen;
    const b = t.seasons[Number(k.slice(1))];
    return b ? metricOf(metric, b) : null;
  };
  const rows = sortRows(page.teams, sortBy, sort.dir);
  const onSort = (k: BooksSort) => setSort(nextSort(sort, k));
  const sorted = (i: number) => sort.key === `s${i}`;

  const contractRow = (c: FoContract) => (
    <GRow key={c.playerId} cols={cols} tone="in">
      <Cell l style={{ paddingLeft: 18 }}><Pn id={c.playerId} name={c.name} /><Sub team={c.mlbTeam}>{playerSub(c)}{hasLast ? "" : ` · ${c.term}`}</Sub></Cell>
      {hasLast && <Cell l sep mut span={3} className="text-[11.5px]">{c.term}<Sub>{c.yearsText}</Sub></Cell>}
      {c.seasons.map((s, i) => (
        <Cell key={s.season} sep={i === 0} sorted={sorted(i)}>{s.hit == null ? "-" : f.usd(s.hit)}{under && s.hit != null && s.value != null && <Sub>Frank {f.fv(s.value)}</Sub>}</Cell>
      ))}
      <Cell sep mut span={3} className="text-[11.5px]">{c.note && (c.cutCost === 0 || isHeld(c)) ? c.note : <>Cut Cost {f.usd(c.cutCost)}{c.note && <Sub wrap>{c.note}</Sub>}</>}</Cell>
    </GRow>
  );
  const chargeRow = (ch: FoCharge, i: number) => (
    <GRow key={`${ch.kind}-${i}`} cols={cols} tone="in">
      <Cell l style={{ paddingLeft: 18 }}><PlainName>{ch.name ?? ch.label}</PlainName>{ch.name && <Sub>{ch.label}</Sub>}</Cell>
      {hasLast && <Cell l sep span={3} />}
      {page.seasons.map((season, j) => <Cell key={season} sep={j === 0} sorted={sorted(j)}>{ch.bySeason[j] ? f.usd(ch.bySeason[j]) : "-"}</Cell>)}
      <Cell sep span={3} />
    </GRow>
  );

  return (
    <div data-testid="fo-books">
      <PanelNote>{page.copy.books}</PanelNote>
      <Tools>
        <span className="text-[12px] text-muted-foreground">Show</span>
        <Seg items={metrics} active={metric} onChange={setMetric} itemClassName="min-h-[28px]" label="What the season columns show" />
        {values && (
          <label className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <input type="checkbox" checked={frankUnder} onChange={(e) => setFrankUnder(e.target.checked)} className="ml-1 mr-[3px] h-4 w-4 accent-[hsl(var(--primary))]" /> {head} under each number
          </label>
        )}
      </Tools>
      <Scroll minWidth={hasLast ? 1080 : 900}>
        <GGroup cols={cols}>
          <GroupCell />
          {hasLast && <GroupCell sep span={3}>{lastSeason} Season</GroupCell>}
          <GroupCell sep span={n}>{title[metric]} by Season</GroupCell>
          <GroupCell sep span={3}>After {page.season}</GroupCell>
        </GGroup>
        <GHead cols={cols}>
          <SortHC k="name" label="Team" sort={sort} onSort={onSort} l />
          {hasLast && <><SortHC k="paid" label="Paid" sort={sort} onSort={onSort} sep /><SortHC k="earned" label="Earned" sort={sort} onSort={onSort} /><SortHC k="per" label={`Per ${page.capUnit}1`} sort={sort} onSort={onSort} /></>}
          {page.seasons.map((s, i) => <SortHC key={s} k={`s${i}` as BooksSort} label={String(s)} sort={sort} onSort={onSort} sep={i === 0} />)}
          <SortHC k="ending" label="Deals Ending" sort={sort} onSort={onSort} sep />
          <SortHC k="endSal" label="Salary Ending" sort={sort} onSort={onSort} />
          <SortHC k="slots" label="Open Slots" sort={sort} onSort={onSort} />
        </GHead>
        {rows.map((t, i) => {
          const isOpen = open === t.franchiseId;
          return (
            <div key={t.franchiseId}>
              <GRow cols={cols} tone={rowTone(i, t.mine)} data-testid={`fo-books-team-${t.franchiseId}`}>
                <Cell l>
                  <button type="button" data-no-touch-target="" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.franchiseId)} className="border-0 bg-transparent p-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                    <TeamName mine={t.mine}>{t.name}</TeamName>
                    <Sub>{[t.manager, isOpen ? "Hide Contracts" : "Show Contracts"].filter(Boolean).join(" · ")}</Sub>
                  </button>
                </Cell>
                {hasLast && <><Cell sep>{f.usd(t.last?.paid)}</Cell><Cell>{f.usd0(t.last?.earned)}</Cell><Cell b>{per(t.last?.perDollar)}</Cell></>}
                {t.seasons.map((b, j) => <Cell key={b.season} sep={j === 0} sorted={sorted(j)}><span className={toneFor(metric, b)}>{show(b)}</span><Sub>{sub(b)}</Sub></Cell>)}
                <Cell sep>{t.seasons[0]?.ending}</Cell><Cell>{f.usd(t.seasons[0]?.endingSalary)}</Cell><Cell>{t.slotsOpen} of {t.slotsTotal}</Cell>
              </GRow>
              {isOpen && (<>
                {t.contracts.map(contractRow)}
                {t.charges.map(chargeRow)}
                <GRow cols="1fr" tone="in"><Cell l mut style={{ paddingLeft: 24 }} className="text-[11.5px]"><span className="font-semibold text-foreground">Contract Slots in {page.season}</span> · {slotLine(t)}</Cell></GRow>
              </>)}
            </div>
          );
        })}
        <GRow cols={cols} tone="tot">
          <Cell l>League</Cell>
          {hasLast && <><Cell sep>{f.usd0(page.leagueLast?.paid)}</Cell><Cell>{f.usd0(page.leagueLast?.earned)}</Cell><Cell>{per(page.leagueLast?.perDollar)}</Cell></>}
          {page.league.map((b, j) => <Cell key={b.season} sep={j === 0} sorted={sorted(j)}>{show(b)}<Sub>{sub(b)}</Sub></Cell>)}
          <Cell sep>{page.league[0]?.ending}</Cell><Cell>{f.usd(page.league[0]?.endingSalary)}</Cell><Cell>{page.slotsOpen} of {page.slotsTotal}</Cell>
        </GRow>
      </Scroll>
      <PanelFoot>{[hasLast ? page.copy.paidEarned : null, values ? page.copy.values : null].filter(Boolean).join(" ")}</PanelFoot>
    </div>
  );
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
                  {b && <Sub>Payroll {f.usd0(b.used)} · {deals(b.players)}{values && b.value != null ? ` · Frank ${f.usd0(b.value)}` : ""}</Sub>}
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
