/**
 * Slice H3: the pieces the League, Standings, Matchups and Tables screens share, drawn in the spec's markup (tools/s3.mjs
 * stRow, muHead, muCard, catTable). They only lay out what the reads and the shared helpers decide.
 */
import type { ReactNode } from "react";
import { useReigningChampion } from "../../../fun/reigningChampion";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { catLabel } from "../../../fun/rosterRow";
import { fmtStat } from "../../../fun/numbers";
import { initials } from "../../../fun/MatchupHead";
import { splitCats } from "../../../fun/CatBoxes";
import { HostedIcon } from "../../icons";
import { boxClass, lastFive } from "./format";
import "./league.css";
import { clsx as cx } from "clsx";

/** Enter or Space on a row that is a button but not a <button> (it holds other buttons or a grid). */
export const rowButton = (fn?: () => void) => (fn ? { role: "button" as const, tabIndex: 0, onClick: fn, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } } } : {});

/** The navy segmented control moved to the hosted kit (HostedKit NvSeg): the Players tab wears it too. */
export { NvSeg } from "../../primitives/HostedKit";

/** The Last 5 squares (spec l5): green won, red lost, gray tied, empty still to play. */
export function L5({ seq, slots = 5 }: { seq: readonly string[]; slots?: number }) {
  const sq = lastFive(seq, slots);
  return <span className="l5" aria-label={seq.length ? `Last ${Math.min(slots, seq.length)}: ${seq.slice(-slots).join(" ")}` : "No weeks scored yet"}>{sq.map((c, i) => <i key={i} className={c || undefined} />)}</span>;
}

/** One standings row (spec stRow): rank in Bebas, the team over its manager line, the record in Bebas over pct, games
 *  back and the last five. `cut`: the last playoff spot (the dashed rule and the labeled divider after it). */
export function StandRow({ rank, name, sub, big, small, me, cut, cutLabel, onClick, cols = "28px minmax(0,1fr) auto" }: {
  rank: ReactNode; name: string; sub?: ReactNode; big: ReactNode; small?: ReactNode; me?: boolean; cut?: boolean; cutLabel?: string; onClick?: () => void; cols?: string;
}) {
  return (
    <>
      <div className={cx("trow", me && "me", cut && "tcut")} style={{ gridTemplateColumns: cols, cursor: onClick ? "pointer" : undefined }} {...rowButton(onClick)}>
        <span className="trk">{rank}</span>
        <div className="tn"><b>{name}</b>{sub != null && sub !== "" && <span>{sub}</span>}</div>
        <span style={{ textAlign: "right" }}><span className="tbig" style={{ display: "block" }}>{big}</span>{small != null && <span className="tsub">{small}</span>}</span>
      </div>
      {cut && cutLabel && <div className="cutl">{cutLabel}</div>}
    </>
  );
}

export interface MuSide { name: string; line?: string | null; logo?: string | null; onClick?: () => void; /** rings the reigning champion */ teamId?: string | null }

/** A team badge (spec .av): the team's picture, or its initials; the reigning champion's in a gold ring. */
function Badge({ s }: { s: MuSide }) {
  const champ = useReigningChampion();
  return (
    <span className={cx("av", !!s.teamId && s.teamId === champ && "champ")} style={s.logo ? { overflow: "hidden", padding: 0 } : undefined}>
      {s.logo ? <img src={s.logo} alt="" width={36} height={36} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : initials(s.name)}
    </span>
  );
}

/** The matchup head (spec muHead): badge, name and record a side, the left team navy and the right green, the Bebas
 *  score between them over the status. A bye has no right side. */
export function MuHead({ left, right, leftScore, rightScore, status }: { left: MuSide; right: MuSide | null; leftScore: string; rightScore: string; status: ReactNode }) {
  const side = (s: MuSide, r: boolean) => (
    <span className={cx("mct", r && "r")}>
      <Badge s={s} />
      {s.onClick ? <b role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); s.onClick!(); }} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); s.onClick!(); } }} style={{ cursor: "pointer" }}>{s.name}</b> : <b>{s.name}</b>}
      <span>{s.line ?? ""}</span>
    </span>
  );
  return (
    <div className="mch">
      {side(left, false)}
      {right ? (
        <span className="mcs"><span className="sc"><b>{leftScore || "-"}</b><i>-</i><b className="g">{rightScore || "-"}</b></span><span className="st">{status}</span></span>
      ) : <span className="mcs"><span className="st">Bye</span></span>}
      {right ? side(right, true) : <span />}
    </div>
  );
}

/** The per-category winners of an h2h_categories result ("a", "b", "tie"), as today's CatChips reads them. */
export const winnersOf = (result: any): Record<string, string> => {
  const w: Record<string, string> = {};
  for (const p of result?.perCategory ?? []) w[String(p.cat)] = String(p.winner);
  return w;
};

/** The 18 boxes (spec .mcc), hitting then pitching, in today's colors: navy the left team won, green the right team, gray
 *  tied. One nine-column grid when both lines are as long (the spec); a grid a line otherwise. */
export function CatGrid({ categories, result, leftSide, sctx }: { categories: string[]; result: any; leftSide: "a" | "b"; sctx?: ScoringContext | null }) {
  const { hit, pit } = splitCats(categories, sctx);
  const w = winnersOf(result);
  const box = (c: string) => <span key={c} className={boxClass(w[c], leftSide)} title={catLabel(c, sctx)}>{catLabel(c, sctx)}</span>;
  if (hit.length === pit.length || !hit.length || !pit.length) {
    const n = Math.max(hit.length, pit.length, 1);
    return <div className="mcc" style={{ gridTemplateColumns: `repeat(${n},minmax(0,1fr))` }}>{[...hit, ...pit].map(box)}</div>;
  }
  return (
    <>
      <div className="mcc" style={{ gridTemplateColumns: `repeat(${hit.length},minmax(0,1fr))`, paddingBottom: 4 }}>{hit.map(box)}</div>
      <div className="mcc" style={{ gridTemplateColumns: `repeat(${pit.length},minmax(0,1fr))`, paddingTop: 0 }}>{pit.map(box)}</div>
    </>
  );
}

/** The key under the boxes (spec .mcl). */
export const MuLegend = ({ left, right }: { left: string; right: string }) => (
  <div className="mcl"><i className="l" />{left}<i className="r" />{right}<i className="t" />Tied</div>
);

export interface CatRow { cat: string; a: any; b: any; lead: "a" | "b" | null }

/** Ratio categories take the wider columns (spec CG: 6 counting at .86fr, 3 ratios at 1.2fr). */
const RATIO = new Set(["AVG", "OBP", "SLG", "OPS", "ERA", "WHIP", "K9", "K/9", "BB9", "K/BB"]);
const catCols = (cats: string[]) => `30px ${cats.map((c) => (RATIO.has(c.toUpperCase()) ? "minmax(0,1.2fr)" : "minmax(0,.86fr)")).join(" ")}`;

/** A category table (spec catTable .mdt): the label, the category heads, a row a team led by its initials (left navy,
 *  right green); the winner's figure bold and shaded, the left team's on gray, the right team's green. */
export function CatTable({ label, rows, leftSide, leftName, rightName, sctx }: { label: string; rows: CatRow[]; leftSide: "a" | "b"; leftName: string; rightName: string; sctx?: ScoringContext | null }) {
  if (!rows.length) return null;
  const rightSide: "a" | "b" = leftSide === "a" ? "b" : "a";
  const cols = catCols(rows.map((r) => r.cat));
  const val = (r: CatRow, s: "a" | "b") => { const v = s === "a" ? r.a : r.b; return v == null || v === "" ? "-" : typeof v === "number" ? fmtStat(r.cat, v) : String(v); };
  return (
    <div className="mdt">
      <p className="mdt-l">{label}</p>
      <div className="mdt-r h" style={{ gridTemplateColumns: cols }}><span />{rows.map((r) => <span key={r.cat}>{catLabel(r.cat, sctx)}</span>)}</div>
      <div className="mdt-r" style={{ gridTemplateColumns: cols }}><span className="tk">{initials(leftName)}</span>{rows.map((r) => <span key={r.cat} className={r.lead === leftSide ? "wa" : undefined}>{val(r, leftSide)}</span>)}</div>
      <div className="mdt-r" style={{ gridTemplateColumns: cols }}><span className="tk g">{initials(rightName)}</span>{rows.map((r) => <span key={r.cat} className={r.lead === rightSide ? "wb" : undefined}>{val(r, rightSide)}</span>)}</div>
    </div>
  );
}

/** Hitting and Pitching tables from a result's category rows, in the league's order. */
export function CatTables({ rows, categories, leftSide, leftName, rightName, sctx }: { rows: CatRow[]; categories: string[]; leftSide: "a" | "b"; leftName: string; rightName: string; sctx?: ScoringContext | null }) {
  const byCat = new Map(rows.map((r) => [String(r.cat), r]));
  const { hit, pit } = splitCats(categories.length ? categories : rows.map((r) => String(r.cat)), sctx);
  const pick = (cats: string[]) => cats.map((c) => byCat.get(c)).filter((r): r is CatRow => !!r);
  return (
    <>
      <CatTable label="Hitting" rows={pick(hit)} leftSide={leftSide} leftName={leftName} rightName={rightName} sctx={sctx} />
      <CatTable label="Pitching" rows={pick(pit)} leftSide={leftSide} leftName={leftName} rightName={rightName} sctx={sctx} />
    </>
  );
}

/** A result's per-category rows ({cat, a, b, lead}), as today's matchup screen reads them. */
export const catRowsOf = (result: any): CatRow[] => (Array.isArray(result?.perCategory) ? result.perCategory : []).map((c: any) => ({ cat: String(c.cat), a: c.a, b: c.b, lead: c.winner === "a" || c.winner === "b" ? c.winner : null }));

/** A list row that opens a screen (spec button.lrow.nodot with the chevron). */
export const LinkRow = ({ label, onClick, intent }: { label: ReactNode; onClick: () => void; intent?: object }) => (
  <button type="button" className="lrow nodot" style={{ minHeight: 48, width: "100%", textAlign: "left" }} onClick={onClick} {...(intent ?? {})}>
    <span>{label}</span><span className="chv"><HostedIcon name="chev" size="s" /></span>
  </button>
);

/** A section head's right-hand link (spec sh m2: "Full Standings ›"). */
export const MoreLink = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className="h3-more" onClick={onClick}>{label} ›</button>
);
