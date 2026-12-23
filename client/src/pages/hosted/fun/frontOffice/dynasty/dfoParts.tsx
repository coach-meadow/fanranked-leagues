/**
 * What every view of the dynasty Front Office is handed, and the few words and looks they share. Nothing here adds,
 * ranks or prices anything: the page (shared/hosted/foDynastyTypes.ts) carries every number.
 */
import type { ReactNode } from "react";
import { fmtAge } from "@shared/baseball/playerAge";
import { posList } from "@shared/hosted/playerPositions";
import type { DfoMetric, DfoPlayer, DfoSeason, DfoTeam, DynastyFrontOffice } from "@shared/hosted/foDynastyTypes";
import type { DynastyView } from "../foRoute";
import type { SetFoPlace } from "../useFoRoute";
import type { Ranker } from "../RankBy";
import type { KdFmt } from "../kdParts";

/** The widest a table is set in the synced league look (FoEndpoints.bare): the look's card is 1174px inside at a 1280px
 *  window, so a table no wider never scrolls it sideways. */
export const LOOK_TABLE_MAX = 1170;

export interface DfoProps {
  page: DynastyFrontOffice;
  leagueId: string;
  f: KdFmt;
  /** The season picked, as an index into the page's seasons. */
  si: number;
  /** The team picked. */
  teamId: string;
  setPlace: SetFoPlace<DynastyView>;
  /** Rank By: the manager's extra column on a list of players. */
  rk: Ranker;
  /** Labels and numbers only (the synced league look, FoEndpoints.bare): the explanatory sentences are left out. */
  bare?: boolean;
}

/** A player's line under his name, after his club's team pill: "SS · Age 26.4 · In the Minors". */
export function playerLine(p: Pick<DfoPlayer, "positions" | "age">, ...extra: (string | null | false | undefined)[]): string {
  return [posList(p.positions).join(", "), p.age != null ? `Age ${fmtAge(p.age)}` : null, ...extra].filter(Boolean).join(" · ");
}

/** What the League Assets columns can show, as the switch and the group head name it. */
export const METRIC_LABEL: Record<DfoMetric, string> = { value: "Frank $", hit: "Hitters", pit: "Pitchers", u25: "25 and Under", old: "30 and Over", salary: "Salaries", net: "Surplus" };
/** The switch's choices for this league: a league without Frank's dollars has none of his, one without salaries none of theirs. */
export function metricsFor(page: DynastyFrontOffice): DfoMetric[] {
  return [...(page.shape.values ? (["value", "hit", "pit", "u25", "old"] as const) : []), ...(page.shape.cost === "salary" ? (["salary", ...(page.shape.values ? (["net"] as const) : [])] as const) : [])];
}
export const metricOf = (b: DfoSeason, m: DfoMetric): number | null => (m === "salary" ? b.salary : m === "net" ? b.net : b[m]);
export const metricRank = (b: DfoSeason, m: DfoMetric): number | null => b.rank[m];
/** A metric as it prints: whole dollars, a surplus with its sign. */
export const metricText = (f: KdFmt, m: DfoMetric, n: number | null): string => (n == null ? "-" : m === "net" ? f.signed0(n) : f.usd0(n));

/** The page's players by key, and one team's players in its own order (the most seven-year dollars first). */
export const playersByKey = (page: DynastyFrontOffice) => new Map(page.players.map((p) => [p.key, p] as const));
export const rosterOf = (by: ReadonlyMap<string, DfoPlayer>, t: DfoTeam): DfoPlayer[] => t.roster.flatMap((k) => { const p = by.get(k); return p ? [p] : []; });

/** A pick's value as the ledger prints a change in it: "+5.0", "-10.0". */
export const signedPick = (n: number | null | undefined): string => (n == null ? "-" : `${n > 0 ? "+" : ""}${n.toFixed(1)}`);

/** The last name a plot labels a dot with ("Witt Jr." for "Bobby Witt Jr."). */
export const plotName = (name: string): string => name.split(" ").slice(1).join(" ") || name;

/** A line over the card: a keeper league with no count yet, a release deadline, rosters Frank has no dollars for. */
export function Notes({ notes, phone }: { notes: readonly string[]; phone?: boolean }): ReactNode {
  if (!notes.length) return null;
  return (
    <div className={phone ? "border-b border-border bg-background px-3.5 py-2 text-[11.5px] text-muted-foreground" : "mb-3 rounded-md border border-border bg-background px-3 py-2 text-[12px] text-muted-foreground"} data-testid="fo-notes">
      {notes.map((n) => <p key={n} className="m-0">{n}</p>)}
    </div>
  );
}

/** On the phone, where a list has no room for Rank By's column: the player's number beside his name ("#12", "$31.5"). The selector over the list says what it is. */
export function RankTag({ rk, playerId }: { rk: Ranker; playerId: string }): ReactNode {
  if (!rk.opt) return null;
  return <span className="ml-1.5 whitespace-nowrap text-[10.5px] text-muted-foreground" data-testid="fo-rank-tag">{rk.show(playerId)}</span>;
}
