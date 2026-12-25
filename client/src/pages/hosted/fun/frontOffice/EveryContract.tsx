/**
 * Front Office, Every Contract on the phone: the two ends of the league's deals, the best contracts and the most overpaid.
 * Where Frank's values are off the list is the biggest salaries. The desktop's three views are ./contract/ContractsDesk.
 */
import { useState } from "react";
import { PanelFoot } from "@/components/leagues/look/kit";
import type { FoContract } from "@shared/hosted/frontOfficeTypes";
import { Cell, GHead, GRow, HC, PhoneHead, Pn, Sub, TryButton, anyOf, playerSub, rowTone, sortRows, type FoProps } from "./foParts";

const TOP = 20;

/** What he counts against the cap this season. */
const hitNow = (c: FoContract) => c.seasons[0]?.hit ?? null;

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
