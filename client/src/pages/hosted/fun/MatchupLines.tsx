/**
 * The lines behind a matchup: under a matchup row, a two-row table with every category, both teams'
 * numbers, the winning cell tinted in that team's color. The card stays compact
 * (strip rows) with the viewer's matchup open and a caret on every other row. On the phone the table becomes two side-by-side tables,
 * hitting and pitching. Shared by the live weekly card and the past-season card.
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { catLabel, isPitchCat, orderAllCats } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { fmtCatValue } from "./numbers";

export type LinesMode = "compact" | "expanded";

/** Which rows are open: every row in Expanded; in Compact none until a caret opens one.
 */
export function useOpenRows(mode: LinesMode, mineId: string | null) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (id: string, mine: boolean) => { void mine; return mode === "expanded" ? toggled[id] !== false : toggled[id] ?? false; };
  const toggle = (id: string, mine: boolean) => setToggled((t) => ({ ...t, [id]: !isOpen(id, mine) }));
  void mineId;
  return { isOpen, toggle };
}

export function LinesCaret({ open, onClick, size = 32 }: { open: boolean; onClick: (e: React.MouseEvent) => void; size?: number }) {
  return (
    <button type="button" aria-label={open ? "Hide the lines" : "Show the lines"} aria-expanded={open} onClick={(e) => { e.stopPropagation(); onClick(e); }} className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground" style={{ width: size }}>
      <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
  );
}

export interface LinesSide { name: string; side: "a" | "b" }

/** `left` reads in navy (the leading team), `right` in green; `side` says which half of the result each one is. */
export function LinesTable({ result, categories, left, right, compact = false, pad = "px-6", tags }: { result: any; categories: string[]; left: LinesSide; right: LinesSide; compact?: boolean; pad?: string; /** Phone card: the two teams' initials head the columns in their colors in place of the swatches. */ tags?: [string, string] }) {
  const sctx = useLeagueScoring();
  const per: { cat: string; a: number | null; b: number | null; winner: string }[] = Array.isArray(result?.perCategory) ? result.perCategory : [];
  const byCat = new Map(per.map((p) => [String(p.cat), p]));
  const cats = orderAllCats((categories.length ? categories : per.map((p) => String(p.cat))).map(String), sctx).filter((c) => byCat.has(c));
  if (!cats.length) return null;
  const val = (c: string, s: "a" | "b") => { const p = byCat.get(c); return p ? (s === "a" ? p.a : p.b) : null; };
  const won = (c: string, s: "a" | "b") => byCat.get(c)?.winner === s;
  const tied = (c: string) => byCat.get(c)?.winner === "tie";
  const cellCls = (c: string, s: "a" | "b", isLeft: boolean) => won(c, s) ? (isLeft ? "bg-secondary/[0.14] font-bold text-secondary" : "bg-primary/[0.16] font-bold text-primary") : tied(c) ? "bg-muted-foreground/[0.12] text-muted-foreground" : "";
  const THB = "whitespace-nowrap border-b border-border py-1 text-[10px] font-bold text-muted-foreground";
  const TH = `${THB} px-0 text-center`;
  // Oct 1 2026: the Hitting / Pitching head starts where the category labels do (it carried text-center and
  // text-left together, and centering won).
  const THL = `${THB} pl-1 pr-0 text-left`;
  const TD = "whitespace-nowrap border-b border-border/70 px-0 py-1 text-center text-[12px] tabular-nums";
  // No team names in the table; the colors say whose number is whose.
  const dot = (cls: string) => <span className={`inline-block h-2.5 w-2.5 rounded-[2px] ${cls}`} />;
  if (compact) {
    const mini = (list: string[], title: string) => (
      <table className="w-full border-collapse">
        <thead><tr><th className={THL}>{title}</th><th className={TH}>{tags ? <span className="text-[11px] text-secondary">{tags[0]}</span> : dot("bg-secondary")}</th><th className={TH}>{tags ? <span className="text-[11px] text-primary">{tags[1]}</span> : dot("bg-primary")}</th></tr></thead>
        <tbody>{list.map((c) => <tr key={c}><td className="border-b border-border/70 py-1 pl-1 text-[11px] font-semibold text-muted-foreground">{catLabel(c, sctx)}</td><td className={`${TD} ${cellCls(c, left.side, true)}`}>{fmtCatValue(val(c, left.side), c)}</td><td className={`${TD} ${cellCls(c, right.side, false)}`}>{fmtCatValue(val(c, right.side), c)}</td></tr>)}</tbody>
      </table>
    );
    return <div className={`grid grid-cols-2 gap-2.5 ${pad} bg-primary/[0.04] pb-3 pt-1.5`}>{mini(cats.filter((c) => !isPitchCat(c, sctx)), "Hitting")}{mini(cats.filter((c) => isPitchCat(c, sctx)), "Pitching")}</div>;
  }
  return (
    <div className={`${pad} bg-primary/[0.04] pb-2.5 pt-0.5`}>
      <table className="w-full table-fixed border-collapse">
        <thead><tr><th className={`${TH} w-[22px]`} />{cats.map((c) => <th key={c} className={TH}>{catLabel(c, sctx)}</th>)}</tr></thead>
        <tbody>
          <tr><td className="border-b border-border/70 py-1 text-center">{dot("bg-secondary")}</td>{cats.map((c) => <td key={c} className={`${TD} ${cellCls(c, left.side, true)}`}>{fmtCatValue(val(c, left.side), c)}</td>)}</tr>
          <tr><td className="border-b border-border/70 py-1 text-center">{dot("bg-primary")}</td>{cats.map((c) => <td key={c} className={`${TD} ${cellCls(c, right.side, false)}`}>{fmtCatValue(val(c, right.side), c)}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}
