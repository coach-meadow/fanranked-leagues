/**
 * Front Office, Every Contract: every deal in the league in one sortable list, priced against Frank's
 * dollars for the seasons it covers. The phone shows the two ends of that list: the best contracts and the most
 * overpaid. Where Frank's values are off the list is the salaries, years and cut costs alone.
 */
import { useState } from "react";
import { PanelFoot, PanelNote, Seg } from "@/components/leagues/look/kit";
import type { FoContract } from "@shared/hosted/frontOfficeTypes";
import {
  Cell, GHead, GRow, HC, PhoneHead, Pn, Scroll, SortHC, Sub, TeamName, Tools, TryButton,
  anyOf, isHeld, nextSort, playerSub, rowTone, sortRows, toneOf, type FoProps, type SortState,
} from "./foParts";

type Filter = "all" | "ending" | "multi" | "mine";
type CSort = "name" | "team" | "sal" | "left" | "v" | "n" | "vDeal" | "cDeal" | "nDeal" | "cut";

const TOP = 20;

/** What he counts against the cap this season. */
const hitNow = (c: FoContract) => c.seasons[0]?.hit ?? null;

const SORT_FIELD: Record<CSort, (c: FoContract) => number | string | null | undefined> = {
  name: (c) => c.name, team: (c) => c.teamName, sal: hitNow, left: (c) => c.yearsLeft, v: (c) => c.seasons[0]?.value, n: (c) => c.netNow,
  vDeal: (c) => c.valueOverDeal, cDeal: (c) => c.costOverDeal, nDeal: (c) => c.netOverDeal, cut: (c) => c.cutCost,
};

export function EveryContract({ fo }: { fo: FoProps }) {
  const { page, f, values } = fo;
  const [filter, setFilter] = useState<Filter>("all");
  const [sortPick, setSort] = useState<SortState<CSort> | null>(null);
  const [all, setAll] = useState(false);
  const every = page.teams.flatMap((t) => t.contracts);
  // Frank's columns: this season's value and what it leaves over the salary, then the same over the deal. A pair Frank
  // has no figure for on any contract is left out, as all of them are where his values are off.
  const vNow = values && anyOf(every, (c) => c.seasons[0]?.value);
  const vDeal = values && anyOf(every, (c) => c.valueOverDeal);
  const sort: SortState<CSort> = sortPick ?? { key: vDeal ? "nDeal" : "sal", dir: -1 };
  const head = page.valuesHead;
  const season = page.season;
  const mineId = page.myFranchiseId;
  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: "All Contracts" }, { key: "ending", label: `Ending After ${season}` }, { key: "multi", label: "Two Years or More Left" },
    ...(mineId ? [{ key: "mine" as const, label: "My Team" }] : []),
  ];
  const list = every.filter((c) => (filter === "ending" ? c.finalSeason === season : filter === "multi" ? c.yearsLeft > 1 : filter === "mine" ? c.franchiseId === mineId : true));
  const rows = sortRows(list, SORT_FIELD[sort.key], sort.dir);
  const shown = all ? rows : rows.slice(0, TOP);
  const onSort = (k: CSort) => setSort(nextSort(sort, k));
  const on = (k: CSort) => sort.key === k;
  const cols = `30px minmax(170px,1.8fr) minmax(120px,1.1fr) repeat(${4 + (vNow ? 2 : 0) + (vDeal ? 2 : 0)},minmax(70px,0.8fr))`;
  const h = (k: CSort, label: string, look: { l?: boolean; sep?: boolean } = {}) => <SortHC k={k} label={label} sort={sort} onSort={onSort} {...look} />;
  return (
    <div data-testid="fo-contracts">
      <PanelNote>{page.copy.contracts}</PanelNote>
      <Tools>
        <Seg items={filters} active={filter} onChange={setFilter} itemClassName="min-h-[28px]" label="Which contracts" />
        <span className="text-[12px] text-muted-foreground">{list.length === 1 ? "1 contract" : `${list.length} contracts`}</span>
      </Tools>
      <Scroll minWidth={vNow || vDeal ? 1080 : 760}>
        <GHead cols={cols}>
          <HC l>#</HC>
          {h("name", "Player", { l: true })}{h("team", "Team", { l: true })}{h("sal", `${season} Salary`)}{h("left", "Years Left")}
          {vNow && <>{h("v", `${head} ${season}`, { sep: true })}{h("n", "Less Salary")}</>}
          {vDeal && h("vDeal", `${head} Over Deal`, { sep: true })}
          {h("cDeal", "Cost Over Deal", { sep: !vDeal })}
          {vDeal && h("nDeal", "Net Over Deal")}
          {h("cut", "Cut Cost", { sep: true })}
        </GHead>
        {shown.map((c, i) => (
          <GRow key={c.playerId} cols={cols} tone={rowTone(i, !!mineId && c.franchiseId === mineId)}>
            <Cell l mut>{i + 1}</Cell>
            <Cell l sorted={on("name")}><Pn id={c.playerId} name={c.name} /><Sub team={c.mlbTeam}>{playerSub(c)}</Sub>{isHeld(c) && c.note && <Sub wrap>{c.note}</Sub>}</Cell>
            <Cell l sorted={on("team")}><TeamName mine={!!mineId && c.franchiseId === mineId}>{c.teamName}</TeamName></Cell>
            <Cell b sorted={on("sal")}>{f.usd(hitNow(c))}</Cell>
            <Cell sorted={on("left")}>{c.yearsLeft > 0 ? c.yearsLeft : c.yearsText}<Sub>Through {c.finalSeason}</Sub></Cell>
            {vNow && <>
              <Cell sep sorted={on("v")}>{f.fv(c.seasons[0]?.value)}</Cell>
              <Cell sorted={on("n")}><span className={on("n") ? undefined : toneOf(c.netNow)}>{f.signedTenth(c.netNow)}</span></Cell>
            </>}
            {vDeal && <Cell sep sorted={on("vDeal")}>{f.fv(c.valueOverDeal)}</Cell>}
            <Cell sep={!vDeal} sorted={on("cDeal")}>{f.usd(c.costOverDeal)}</Cell>
            {/* The sorted column reads navy, as every sorted column does; green and red return when another column sorts. */}
            {vDeal && <Cell sorted={on("nDeal")}><span className={on("nDeal") ? undefined : toneOf(c.netOverDeal)}>{f.signedTenth(c.netOverDeal)}</span></Cell>}
            <Cell sep sorted={on("cut")}>{f.usd(c.cutCost)}</Cell>
          </GRow>
        ))}
      </Scroll>
      {rows.length > TOP && <Tools><TryButton onClick={() => setAll(!all)}>{all ? `Show the Top ${TOP}` : `Show All ${rows.length}`}</TryButton></Tools>}
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function EveryContractPhone({ fo }: { fo: FoProps }) {
  const { page, f, values } = fo;
  const [all, setAll] = useState(false);
  const every = page.teams.flatMap((t) => t.contracts);
  const abbr = new Map(page.teams.map((t) => [t.franchiseId, t.abbr]));
  const mineId = page.myFranchiseId;
  const cols = "24px minmax(0,1fr) 58px 66px";
  const row = (c: FoContract, i: number, last: string, lastTone?: string) => (
    <GRow key={c.playerId} phone cols={cols} tone={rowTone(i, !!mineId && c.franchiseId === mineId)}>
      <Cell l mut>{i + 1}</Cell>
      <Cell l><Pn id={c.playerId} name={c.name} phone /><Sub team={c.mlbTeam}>{[abbr.get(c.franchiseId), playerSub({ positions: c.positions, age: null }), `Through ${c.finalSeason}`].filter(Boolean).join(" · ")}</Sub></Cell>
      <Cell>{f.usd(hitNow(c))}</Cell>
      <Cell className={lastTone}>{last}</Cell>
    </GRow>
  );
  // No net over the deal to rank by (Frank's values off, or Frank has none yet): the biggest contracts instead.
  if (!values || !anyOf(every, (c) => c.netOverDeal)) {
    const rows = sortRows(every, hitNow, -1);
    return (
      <div data-testid="fo-contracts">
        <PhoneHead>Biggest Contracts in the League</PhoneHead>
        <GHead phone cols={cols}><HC l>#</HC><HC l>Player</HC><HC>Salary</HC><HC>Cut Cost</HC></GHead>
        {(all ? rows : rows.slice(0, TOP)).map((c, i) => row(c, i, f.usd(c.cutCost)))}
        {rows.length > TOP && <div className="px-3 py-2.5"><TryButton phone onClick={() => setAll(!all)}>{all ? `Show the Top ${TOP}` : `Show All ${rows.length}`}</TryButton></div>}
      </div>
    );
  }
  const best = sortRows(every.filter((c) => c.netOverDeal != null && c.netOverDeal > 0), (c) => c.netOverDeal, -1).slice(0, 10);
  const worst = sortRows(every.filter((c) => c.netOverDeal != null && c.netOverDeal < 0), (c) => c.netOverDeal, 1).slice(0, 8);
  const headRow = <GHead phone cols={cols}><HC l>#</HC><HC l>Player</HC><HC>Salary</HC><HC>Net</HC></GHead>;
  return (
    <div data-testid="fo-contracts">
      <PhoneHead>Best Contracts in the League</PhoneHead>
      <PanelFoot className="px-3.5 pb-2 pt-0">{page.valuesHead} less salary, from {page.season} to the deal's last season.</PanelFoot>
      {headRow}
      {best.map((c, i) => row(c, i, f.signed0(c.netOverDeal), "font-semibold text-success"))}
      <PhoneHead>Most Overpaid</PhoneHead>
      {headRow}
      {worst.map((c, i) => row(c, i, f.signed0(c.netOverDeal), "font-semibold text-destructive"))}
    </div>
  );
}
