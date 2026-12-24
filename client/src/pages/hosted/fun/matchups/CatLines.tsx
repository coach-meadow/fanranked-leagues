/**
 * A category matchup as clean tables: a row a team, every category one width, the winner's cell
 * tinted navy for the team on the left and green for the one on the right. Ten categories or fewer read as one table;
 * more split into Hitting and Pitching.
 */
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { splitCats } from "../CatBoxes";
import { evenStatWidth } from "../leagueStats";
import type { CatRow } from "../MatchupDetail";
import { fmtCatValue } from "../numbers";
import { catLabel } from "../rosterRow";

const ONE_TABLE = 10;

export function CatLines({ rows, first, names, sctx }: { rows: CatRow[]; /** The side on the left. */ first: "a" | "b"; names: Record<"a" | "b", string>; sctx?: ScoringContext | null }) {
  const byCat = new Map(rows.map((r) => [String(r.cat), r]));
  const { hit, pit } = splitCats(rows.map((r) => String(r.cat)), sctx);
  const all = [...hit, ...pit];
  if (!all.length) return null;
  const tables = all.length <= ONE_TABLE || !hit.length || !pit.length ? [{ label: "Team", cats: all }] : [{ label: "Hitting", cats: hit }, { label: "Pitching", cats: pit }];
  const val = (c: string, s: "a" | "b") => fmtCatValue(byCat.get(c)![s], c);
  const w = evenStatWidth(all.map((c) => catLabel(c, sctx)), [all.map((c) => val(c, "a")), all.map((c) => val(c, "b"))], { headPx: 12, pad: 24, min: 62 });
  const order: ("a" | "b")[] = first === "a" ? ["a", "b"] : ["b", "a"];
  const tone = (c: string, s: "a" | "b") => {
    const lead = byCat.get(c)!.lead;
    if (!lead) return "";
    if (lead !== s) return "text-muted-foreground";
    return s === first ? "bg-secondary/[0.14] font-bold text-secondary dark:bg-secondary/60 dark:text-foreground" : "bg-primary/[0.14] font-bold text-primary";
  };
  return (
    <>
      {tables.map((t) => (
        <div key={t.label} className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-[13px] tabular-nums" style={{ minWidth: 180 + w * t.cats.length }}>
            <colgroup><col />{t.cats.map((c) => <col key={c} style={{ width: w }} />)}</colgroup>
            <thead><tr className="h-[34px] border-b border-border bg-muted/60 text-[12px] font-semibold text-muted-foreground"><th scope="col" className="pl-5 text-left font-semibold">{t.label}</th>{t.cats.map((c) => <th key={c} scope="col" className="text-center font-semibold">{catLabel(c, sctx)}</th>)}</tr></thead>
            <tbody>
              {order.map((s) => <tr key={s} className="h-[38px] border-b border-border/70"><th scope="row" className="pl-5 pr-2 text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{names[s]}</th>{t.cats.map((c) => <td key={c} className={`text-center ${tone(c, s)}`}>{val(c, s)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}
