/**
 * My Team's Keeper Value on the desktop: one line a player under the navy head, the
 * method behind the "i", and every number column sorts. The words and dollars are the server's
 * (shared/hosted/keeperOutlook.ts); until a head is pressed the rows keep the server's order, best first.
 */
import { useState, type ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import type { TeamOutlookPayload } from "@shared/hosted/keeperOutlook";
import { sortKeeperRows, type PickKeepersSort } from "@shared/hosted/pickMyKeepers";
import { slotCode } from "@shared/hosted/rosterSlots";
import { CardHead } from "./DesktopShell";
import { toneBold } from "./keeperTone";
import { evenStatWidth } from "./leagueStats";
import { PlayerName } from "./PlayerCard";
import { FOCUS } from "./AppShell";

type Team = TeamOutlookPayload["team"];
type Row = Team["rows"][number];
type Key = Exclude<PickKeepersSort, "name">;

/** The spot as the roster prints it: the outlook's stored "bench" and "minors" are BN and MiLB. */
const spot = (r: Row) => (r.minors || r.slot === "minors" ? "MiLB" : !r.slot || r.slot === "bench" ? "BN" : slotCode(r.slot));

export function KeeperValueTable({ team: t, trade, aside }: { team: Team; trade?: ReactNode; /** The views list, left of the table under the head. */ aside?: ReactNode }) {
  const [sort, setSort] = useState<{ key: Key; dir: "asc" | "desc" } | null>(null);
  const cols = (["now", "earned", "cost", "value", "surplus", "total7"] as const).filter((k) => t.heads[k]);
  // A league whose keepers cost something has five number columns: their heads take two lines so the table fits its card.
  const wide = cols.length > 3;
  const headText = wide ? cols.flatMap((k) => (t.heads[k] ?? "").split(" ").map((word) => `${word} ▼`)) : cols.map((k) => `${t.heads[k]} ▼`);
  const w = evenStatWidth(headText, [...t.rows, t.total].map((r) => cols.map((k) => r[k])), { headPx: 12, pad: wide ? 12 : 20, min: wide ? 70 : 84 });
  const press = (key: Key) => setSort((s) => ({ key, dir: s?.key === key && s.dir === "desc" ? "asc" : "desc" }));
  const main: Key = t.heads.surplus ? "surplus" : "value";
  const cell = (r: Pick<Row, Key | "costSub" | "tone"> | Team["total"], k: Key) => (
    <>{k === "cost" && "costSub" in r && r.costSub ? <span className="mr-1.5 text-[11px] font-normal text-muted-foreground">{r.costSub}</span> : null}<span className={k === "surplus" ? toneBold(r.tone) : ""}>{r[k] ?? "-"}</span></>
  );
  return (
    <div data-testid="keeper-value-view">
      <CardHead title="Keeper Value" info={t.note} right={<>
        <span className="text-[12px] text-muted-foreground" data-testid={t.capLine ? "keeper-value-cap" : undefined}>{t.capLine ?? "League $"}</span>
        {trade}
      </>} />
      <div className="flex">{aside}<div className="min-w-0 flex-1 overflow-x-auto">
        <table className="w-full border-collapse text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-border bg-muted/60 text-[12px] font-semibold text-muted-foreground">
              <th className="w-[60px] whitespace-nowrap py-2 pl-4 pr-2 text-left font-semibold">Slot</th>
              <th className="whitespace-nowrap px-2 py-2 text-left font-semibold">Player</th>
              {cols.map((k) => {
                const on = sort?.key === k;
                return <th key={k} style={{ width: w }} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined} className={`${wide ? "px-1.5 align-bottom leading-tight" : "whitespace-nowrap px-2"} py-2 text-right font-semibold last:pr-4`}>
                  <button type="button" data-no-touch-target onClick={() => press(k)} className={`text-right font-semibold hover:text-foreground ${on ? "text-foreground" : ""} ${FOCUS}`}>{t.heads[k]}{on ? (sort!.dir === "asc" ? " ▲" : " ▼") : ""}</button>
                </th>;
              })}
            </tr>
          </thead>
          <tbody>
            {(sort ? sortKeeperRows(t.rows, sort.key, sort.dir === "asc") : t.rows).map((r) => (
              <tr key={r.playerId} className="h-[31px] border-b border-border/60">
                <td className={`py-1 pl-4 pr-2 font-display text-[18px] leading-none ${["BN", "MiLB"].includes(spot(r)) ? "text-muted-foreground" : "text-primary"}`}>{spot(r)}</td>
                <td className="px-2 py-1">
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <PlayerName id={r.playerId} name={r.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary hover:underline" />
                    {r.pos && <span className="text-[11.5px] text-muted-foreground">{r.pos}</span>}
                    {r.mlb && <TeamBadge team={r.mlb} />}
                    {r.how && <span className="ml-1 text-[11.5px] text-muted-foreground">{r.how}</span>}
                  </span>
                </td>
                {cols.map((k) => <td key={k} className={`whitespace-nowrap ${wide ? "px-1.5" : "px-2"} py-1 text-right last:pr-4 ${k === main ? "font-semibold" : ""}`}>{cell(r, k)}</td>)}
              </tr>
            ))}
            <tr className="border-t border-primary/40 bg-primary/10 font-bold">
              <td /><td className="px-2 py-1.5">{t.total.label}</td>
              {cols.map((k) => <td key={k} className={`whitespace-nowrap ${wide ? "px-1.5" : "px-2"} py-1.5 text-right last:pr-4`}>{cell(t.total, k)}</td>)}
            </tr>
          </tbody>
        </table>
      </div></div>
    </div>
  );
}
