/**
 * My Team's value views in the Navy Bar frame: Board, Z-Scores, Ranks and Ownership
 * as plain numbers, in place of the tinted tiles and the bars. TeamViewCell asks here first when its table is `tuned`;
 * `undefined` leaves the cell as it is everywhere else.
 */
import type { ReactNode } from "react";
import { CELL_KEY } from "@shared/hosted/teamViewCells";
import { BOARD_KEY } from "@shared/hosted/teamViewBoard";
import { OWN_KEY } from "@shared/hosted/teamViewOwnership";
import { fmtInt } from "./numbers";
import type { ViewCellKind } from "./teamViews";

const BOARD_RANKS: ReadonlySet<string> = new Set([BOARD_KEY.board, BOARD_KEY.dynasty, BOARD_KEY.redraft]);

const UP = "text-primary", DOWN = "text-[#B42318] dark:text-[#e0605c]", FLAT = "text-muted-foreground";
/** Half a standard deviation from the average rostered player, and further, is worth a color. */
const Z_TONE = 0.5;
/** The ranks that read green. */
export const TOP_RANK = 25;

const sign = (v: number, digits: number) => { const a = Math.abs(v).toFixed(digits); return Number(a) === 0 ? a : `${v > 0 ? "+" : "−"}${a}`; };

/** Each view's own answer (the staff board rank, Overall, the average share, the z-score total) prints in bold. */
export function plainViewCell(kind: ViewCellKind, cat: string, value: unknown): ReactNode | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const zTone = value >= Z_TONE ? UP : value <= -Z_TONE ? DOWN : "";
  switch (kind) {
    case "z": return <span className={zTone}>{sign(value, 2)}</span>;
    case "zTotal": return <b className={zTone}>{sign(value, 2)}</b>;
    // Ranks: the top 25 in green. The board's three ranks are plain, its own in bold.
    case "rank": {
      const top = !BOARD_RANKS.has(cat) && value <= TOP_RANK;
      return <span className={`${top ? UP : ""} ${top || cat === CELL_KEY.overall || cat === BOARD_KEY.board ? "font-bold" : ""}`}>{fmtInt(value)}</span>;
    }
    // Board's ages come as whole years.
    case "age": return cat === BOARD_KEY.age ? <>{fmtInt(value)}</> : undefined;
    case "move": return <span className={value === 0 ? FLAT : value > 0 ? UP : DOWN}>{sign(value, 0)}</span>;
    case "share": return cat === OWN_KEY.average ? <b>{`${value.toFixed(1)}%`}</b> : undefined;
    // A points league's Z-Scores, and Board's $ Earned: red below zero.
    case "pointsMargin": return <b className={value > 0 ? UP : value < 0 ? DOWN : ""}>{sign(value, 1)}</b>;
    case "dollars": {
      const d = Math.round(value);
      return cat === BOARD_KEY.earned ? <span className={d < 0 ? DOWN : ""}>{`${d < 0 ? "−" : ""}$${Math.abs(d)}`}</span> : undefined;
    }
    case "shareMove": return <span className={Math.abs(value) < 0.05 ? FLAT : value > 0 ? UP : DOWN}>{sign(value, 1)}</span>;
    default: return undefined;
  }
}
