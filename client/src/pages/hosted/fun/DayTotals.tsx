/**
 * Day totals strip at the top of the team page: what the lineup has piled up on the chosen day, hitters on
 * one band and pitchers on the next, every category the league scores. No
 * box and no title, the lead cell H/AB or IP the way the roster rows read,
 * zeros dimmed so the numbers that matter stand out. A points league leads
 * each band with its points, bold.
 *
 The ratio stats close each band (the category order in
 * rosterRow.ts puts them last), and on a phone a band past ten columns
 * wraps into two rows the same way for hitters and pitchers (until the
 * Cleaner Layout below, which scrolls instead).
 *
 The strip reads like the matchup page's category grid
 * (CatBands in MatchupSheet.tsx) on both shells: a hitting band and a
 * pitching band, each a bold label row over a heavy rule and a centered
 * value row under a light one, so the team page and the matchup page look
 * like one thing. The lead cell and the ratio stats get a little more room
 * than a counting-stat column. On the phone there are no band titles: the
 * H/AB and IP lead cells say which is which. On desktop a narrow first
 * column names the band, Hitters or Pitchers, the way the matchup grid
 * names the two teams.
 *
 * The phone's Cleaner Layout: each band takes its group's box score columns from
 * the roster table under it (usePhoneBox), so a total sits right over its column; the bands scroll sideways with
 * no scroll bar when the columns pass the phone's width.
 */
import { fmtStat, fmtPts } from "./AppShell";
import { fmtProjStat, fmtProjWhole } from "./numbers";
import { catLabel, leadCell, leadTotal, LEAD_LABEL, PTS_EMPHASIS, type LeadKey } from "./rosterRow";
import { IN_BAND, statTextW, type DeskGrid } from "./teamGrid";
import type { PhoneBox } from "./PhoneRoster";
import { useLeagueScoring } from "./leagueScoring";
import type { ScoringContext } from "@shared/hosted/scoringFormats";

type Totals = Record<string, number | null | undefined> & { played?: number; playing?: number; points?: number };
type Cell = { key: string; label: string; value: string };

/** A points league leads each band with its points (both shells). */
const ptsCells = (points: boolean, t: Totals): Cell[] => (points ? [{ key: "pts", label: "Pts", value: t.points == null ? "-" : fmtPts(t.points) }] : []);

export interface DeskBandInput {
  totals: { hitters?: Totals; pitchers?: Totals } | null | undefined;
  hitCats: string[]; pitCats: string[];
  lead?: { H: LeadKey[]; P: LeadKey[] };
  projected?: boolean;
  /** A full projected season prints whole numbers (fmtProjWhole). */
  whole?: boolean;
  /** Under a cell view each cell names its own column (DayTotals `place`), and the strip has no Pts. */
  place?: { H: number[]; P: number[] } | null;
  points?: boolean;
  /** The league's scoring context: a league's own category names itself ("Runs Plus RBI", never R_RBI). */
  sctx?: ScoringContext | null;
}

/** The desktop strip's cells for each band, as it prints them: Pts (a points league, outside a cell view), the view's lead totals, the categories. */
export function deskBandCells(o: DeskBandInput): { H: Cell[]; P: Cell[] } {
  const leadOf = o.lead ?? { H: ["HAB"], P: ["IP"] };
  const fmt = o.projected ? (o.whole ? fmtProjWhole : fmtProjStat) : fmtStat;
  const line = (keys: LeadKey[], cats: string[], t: Totals): Cell[] =>
    [...(o.place ? [] : ptsCells(!!o.points, t)), ...keys.map((k) => ({ key: `lead-${k}`, label: LEAD_LABEL[k], value: leadCell(k, t, o.projected, o.whole) })), ...cats.map((c) => ({ key: c, label: catLabel(c, o.sctx), value: fmt(c, t[c]) }))];
  return { H: line(leadOf.H, o.hitCats, o.totals?.hitters ?? {}), P: line(leadOf.P, o.pitCats, o.totals?.pitchers ?? {}) };
}

/**
 * Each stat column's widest strip text, label or total (teamGrid statTextW), indexed by the column the cell sits
 * over; the day view hands it to deskGrid as `colMin`. A lead total in the band name's column (IN_BAND) needs no stat column.
 */
export function deskStripWidths(o: DeskBandInput): number[] {
  const bands = deskBandCells(o);
  const out: number[] = [];
  for (const side of ["H", "P"] as const) {
    bands[side].forEach((c, i) => {
      const col = o.place ? o.place[side][i] ?? i : i;
      if (col === IN_BAND) return;
      const w = Math.max(statTextW(c.label, 10, true), statTextW(c.value, c.key === "pts" ? 14 : 13, c.key === "pts"));
      out[col] = Math.max(out[col] ?? 0, w);
    });
  }
  return out;
}

export function DayTotals({ totals, hitCats, pitCats, compact, dense = false, grid, lead, projected = false, phone, place, points = false }: {
  totals: { hitters?: Totals; pitchers?: Totals } | null | undefined;
  hitCats: string[]; pitCats: string[]; compact: boolean;
  /** A range of days: a season total like "669/2486" needs the wider lead cell. */
  dense?: boolean;
  /** Desktop: the roster tables' column grid (teamGrid.ts), so the strip's columns sit over the table's. */
  grid?: DeskGrid;
  /** Desktop: the view's columns ahead of the categories (teamViews.ts leadColumns). */
  lead?: { H: LeadKey[]; P: LeadKey[] };
  /** A projected line: whole hits and at-bats, everything else to the tenth (both screens). */
  projected?: boolean;
  /** The phone: each group's box score columns, from the roster table under the strip. */
  phone?: { H: PhoneBox; P: PhoneBox };
  /** Desktop, under a cell view: each cell's stat column (teamGrid.stripColumns), so a category's total sits over its column. */
  place?: { H: number[]; P: number[] } | null;
  /** A points league: each band leads with its points, as the tables under it do (not under a cell view, whose tables draw their own columns). */
  points?: boolean;
}) {
  const sctx = useLeagueScoring();
  const h: Totals = totals?.hitters ?? {};
  const p: Totals = totals?.pitchers ?? {};
  // The phone strip prints a projected line as its roster rows do (boxTotalCells).
  const ptsCell = (t: Totals): Cell[] => ptsCells(points, t);
  const line = (lead: Cell, cats: string[], t: Totals): Cell[] =>
    [...ptsCell(t), lead, ...cats.map((c) => ({ key: c, label: catLabel(c, sctx), value: (projected ? fmtProjStat : fmtStat)(c, t[c]) }))];
  const bands = [
    { key: "H", name: "Hitters", cells: line({ key: "AB", label: "H/AB", value: leadTotal(h, false, projected) }, hitCats, h) },
    { key: "P", name: "Pitchers", cells: line({ key: "IP", label: "IP", value: leadTotal(p, true, projected) }, pitCats, p) },
  ];
  const dim = (v: string) => v === "0" || v === "0.0" || v === "-" || v === "0/0" || v === "-/-";
  if (compact) {
    if (!phone) return null;
    // One scroll box for both bands; each band is at least as wide as its columns and their gaps, Pts first over the
    // roster's Pts column in a points league.
    return (
      <div className="no-scrollbar overflow-x-auto border-b border-border/60 pb-2.5 pt-1" data-testid="day-totals">
        {bands.map((b, bi) => {
          const box = phone[b.key as "H" | "P"];
          const grid = { gridTemplateColumns: box.template };
          const pad = Math.max(0, box.widths.length - b.cells.length);
          const blanks = Array.from({ length: pad }, (_, i) => <span key={`blank-${i}`} />);
          const align = (i: number) => (i === 0 ? "text-left" : "text-right");
          return (
            <div key={b.key} className={`px-4 ${bi === 0 ? "" : "mt-2"}`} style={{ minWidth: box.minWidth + 32 }}>
              <div className="grid justify-between gap-x-1.5 border-b-2 border-border pb-0.5 text-[10px] font-bold leading-[1.4] text-muted-foreground" style={grid}>
                {b.cells.map((c, i) => <span key={c.label + i} className={`whitespace-nowrap ${align(i)}`}>{c.label}</span>)}{blanks}
              </div>
              <div className="grid justify-between gap-x-1.5 border-b border-border/70 text-[11.5px] leading-[1.4]" style={grid}>
                {b.cells.map((c, i) => <span key={c.label + i} className={`whitespace-nowrap py-1 tabular-nums ${align(i)} ${c.key === "pts" ? PTS_EMPHASIS : dim(c.value) ? "text-muted-foreground/60" : "font-medium text-foreground"}`}>{c.value}</span>)}{blanks}
              </div>
            </div>
          );
        })}
      </div>
    );
  }
  // Desktop: both bands sit on the roster tables' own grid
  // (teamGrid.ts). The band name spans Slot, Player, Drop and Game; each value sits right-aligned over its table
  // column, padded like the table's stat cells; the columns a side does not use (Pts, the other side's extra
  // categories, the league's roster columns) stay blank. The strip follows the view's period: a stats window's
  // totals, or the projected line.
  if (!grid) return null;
  const desk = deskBandCells({ totals, hitCats, pitCats, lead, projected, place, points, sctx });
  const deskBands = [
    { key: "H", name: "Hitters", cells: desk.H },
    { key: "P", name: "Pitchers", cells: desk.P },
  ];
  const style = { gridTemplateColumns: grid.template };
  const blanks = (n: number, tag: string) => Array.from({ length: Math.max(0, n) }, (_, i) => <span key={`${tag}${i}`} />);
  const cell = "whitespace-nowrap px-1 text-right";
  // Under a cell view each cell names its own column (the band name is column 1); otherwise they run in table order.
  // A lead total with no column of its own (Z-Scores' H/AB) sits at the end of the band name's column, before the
  // stats (teamGrid IN_BAND), where a season total has the room a narrow stat column lacks.
  const placed = !!place;
  const band = { gridColumn: 1, gridRow: 1 } as const;
  const at = (side: string, i: number) => {
    if (!place) return undefined;
    const col = place[side as "H" | "P"][i] ?? i;
    return col === IN_BAND ? { ...band, justifySelf: "end" as const } : { gridColumn: 2 + col, gridRow: 1 };
  };
  return (
    <div className="px-6 pt-3.5" data-testid="day-totals">
      <div className="overflow-x-auto">
        <div className="border-b border-border/60 pb-3" style={{ minWidth: grid.minWidth }}>
          {deskBands.map((b, bi) => (
            <div key={b.key} className={bi === 0 ? "" : "mt-2"}>
              <div className="grid border-b-2 border-border pb-0.5 text-[10px] font-bold text-muted-foreground" style={style}>
                <span style={placed ? band : undefined} />{b.cells.map((c, i) => <span key={c.key} className={cell} style={at(b.key, i)}>{c.label}</span>)}{!placed && blanks(grid.stats - b.cells.length + grid.roster, "l")}
              </div>
              <div className="grid items-center border-b border-border/70 text-[13px]" style={style}>
                <span className="pl-2 pr-2 font-semibold leading-tight" style={placed ? band : undefined}>{b.name}</span>
                {b.cells.map((c, i) => <span key={c.key} className={`${cell} py-1 tabular-nums ${c.key === "pts" ? `${PTS_EMPHASIS} text-[14px]` : dim(c.value) ? "text-muted-foreground/60" : "font-medium text-foreground"}`} style={at(b.key, i)}>{c.value}</span>)}
                {!placed && blanks(grid.stats - b.cells.length + grid.roster, "v")}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
