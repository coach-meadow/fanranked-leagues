/**
 * The desktop Team tab's one column grid. The day totals
 * strip and both roster tables read it, so a stat column sits at the same x in all four: the strip's Hitters band,
 * its Pitchers band, the Hitters table and the Pitchers table.
 *
 *   Slot | Player | Drop (when on) | Game | stat columns, shared evenly | the league's roster columns
 *
 * Offseason Mode puts two rank columns where Game sits:
 * last season's rank and Frank's projected rank for the next one.
 *
 * The strip's band name spans the fixed columns ahead of the stats. Both sides get the same number of stat columns;
 * the side with fewer ends in blank ones, so a 6-hitting, 5-pitching league still lines up top to bottom. Where H/AB
 * has a table column of its own (Stats, Projections, Splits), it is a fixed LEAD_STAT_W, so a season's
 * "1165/4354" never runs into the next total in a nine-category league; the rest share what is
 * left. Pure.
 */

export const SLOT_COL_W = 44;
/** The Game column: the matchup over the inning and score ("Bot 10th 10-12" is about 82px of its 84 inside the padding). 100
 *  since Nov 1 2026 (was 112), so a nine-category league fits beside the rail on a 1366px iPad.
 */
export const GAME_COL_W = 100;
/** The Drop column: the red dash, standing and while an add picks who goes. */
export const DROP_COL_W = 32;
/**
 * My Team's framed table: a wider Slot and Game, the Drop at the end of the row,
 * and every stat column one width, H/AB too (a long season line runs left into the Game column's free room).
 */
/** What the framed table takes off the measured name column: its Drop sits at the row's end, not beside the name. */
export const FRAME_NAME_TRIM = 30;
export const FRAME_SLOT_W = 56;
export const FRAME_GAME_W = 122;
export const FRAME_DROP_W = 38;
/** H/AB up to this wide shares the framed table's room with the other stats. */
const FRAME_LEAD_SHARE_W = 60;
/** The room at the row's end where nothing drops. */
export const FRAME_END_W = 10;
/** The room the framed table takes to hold every period and the day's stepper on one line. */
export const FRAME_VIEW_W = 800;
/** The trade builder's Add / Give button sits in the player cell, which grows by this much while a deal is built. */
export const TRADE_BTN_W = 60;
/** The narrowest a stat column gets before the table scrolls sideways. */
export const STAT_COL_MIN_W = 42;
/** A commissioner's roster column (notes, contract text). */
export const ROSTER_COL_W = 120;
/** Each Offseason Mode rank column: a tinted rank under a two-line head ("2027 Proj" over "Rank"); two fill Game's room. */
export const RANK_COL_W = 56;
/** Offseason Mode's value columns: Rank, Overall and $. */
export const RANK_COLS = 3;
/** The stat column under the strip's H/AB total: "1165/4354" in 13px tabular figures with the cell's padding. */
export const LEAD_STAT_W = 80;

export interface DeskGrid {
  /** Slot, Player, Drop (when on) and Game, in pixels. */
  fixed: number[];
  drop: boolean;
  /** The Game column is on (Schedule drops it for its day columns; Offseason Mode puts the rank columns there). */
  game: boolean;
  /** Offseason Mode's two rank columns, where Game would sit. */
  ranks: boolean;
  /** What the strip's band name spans: the fixed columns added up. */
  lead: number;
  /** Stat columns in each table and each band. */
  stats: number;
  /** Each stat column's fixed width (the H/AB and IP column), or null where it shares the rest evenly. */
  statW: (number | null)[];
  /** Roster columns after the stats. */
  roster: number;
  /** The strip's grid-template-columns. */
  template: string;
  /** The framed table's last column: the Drop, or a margin. 0 where the Drop sits after the player. */
  end: number;
  /** Narrower than this and the table (and the strip) scroll sideways. */
  minWidth: number;
}

/**
 * About how wide a stat cell's text is, its padding included: 13px Inter tabular figures (the strip's Pts is 14px
 * bold). Sizes a column to its widest total.
 */
export function statTextW(text: string, px = 13, bold = false): number {
  let em = 0;
  for (const ch of text) em += /[.,:]/.test(ch) ? 0.3 : ch === "/" || ch === "-" ? 0.42 : 0.62;
  return Math.ceil(em * px * (bold ? 1.06 : 1)) + 10;
}

/**
 * `statMinW`: a view whose cells need more room than a number scrolls sideways sooner. `ranks`: Offseason Mode, in the
 * Game column's place (Schedule, which has none, keeps its room for its days). `wide`: the stat columns (0-based)
 * holding H/AB. `colMin`: each stat column's widest text (statTextW). H/AB keeps a width of its own; every other stat
 * column shares the room evenly, and the widest text sets how narrow they can all get before the table scrolls.
 * `ownW`: columns ahead of the line that keep a width of their own, so a long head there does not widen every number
 * beside it.
 * `frame`: My Team's framed table (the FRAME widths above).
 */
export function deskGrid(o: { nameColW: number; drop: boolean; trade: boolean; hitterStats: number; pitcherStats: number; roster: number; statMinW?: number; game?: boolean; ranks?: boolean; wide?: readonly number[]; colMin?: readonly (number | undefined)[]; ownW?: readonly number[]; frame?: boolean }): DeskGrid {
  const ranks = !!o.ranks && o.game !== false;
  const game = o.game !== false && !ranks;
  const fixed = [o.frame ? FRAME_SLOT_W : SLOT_COL_W, o.nameColW + (o.trade ? TRADE_BTN_W : 0), ...(o.drop && !o.frame ? [DROP_COL_W] : []), ...(game ? [o.frame ? FRAME_GAME_W : GAME_COL_W] : []), ...(ranks ? Array<number>(RANK_COLS).fill(RANK_COL_W) : [])];
  const lead = fixed.reduce((a, w) => a + w, 0);
  const stats = Math.max(1, o.hitterStats, o.pitcherStats);
  const roster = Math.max(0, o.roster);
  const end = o.frame ? (o.drop ? FRAME_DROP_W : FRAME_END_W) : 0;
  const wide = new Set((o.wide ?? []).filter((i) => i >= (o.frame && game ? 1 : 0) && i < stats));
  const statMin = Math.max(STAT_COL_MIN_W, o.statMinW ?? 0);
  const need = (i: number) => o.colMin?.[i] ?? 0;
  const own = (i: number) => (o.ownW?.[i] ? Math.max(statMin, o.ownW[i]) : null);
  // Framed, a day's short H/AB ("2/3") behind Pts shares the room like the rest; a season's long one keeps its own width.
  for (const i of wide) if (o.frame && need(i) > 0 && need(i) + 12 <= FRAME_LEAD_SHARE_W) wide.delete(i);
  const statW = Array.from({ length: stats }, (_, i) => own(i) ?? (wide.has(i) ? (o.frame && need(i) > 0 ? need(i) : Math.max(LEAD_STAT_W, need(i))) + (o.frame ? 12 : 0) : null));
  const shared = Math.max(statMin, ...Array.from({ length: stats }, (_, i) => (wide.has(i) || own(i) || (o.frame && o.wide?.includes(i)) ? 0 : need(i))));
  const statTemplate = statW.some((w) => w) ? statW.map((w) => (w ? `${w}px` : "minmax(0, 1fr)")).join(" ") : `repeat(${stats}, minmax(0, 1fr))`;
  const template = [`${lead}px`, statTemplate, ...(roster ? [`repeat(${roster}, ${ROSTER_COL_W}px)`] : []), ...(end ? [`${end}px`] : [])].join(" ");
  const statsMin = statW.reduce<number>((n, w) => n + (w ? Math.max(w, statMin) : shared), 0);
  return { fixed, drop: o.drop, game, ranks, lead, stats, statW, roster, template, end, minWidth: lead + statsMin + roster * ROSTER_COL_W + end };
}

/**
 * The cell view's columns that keep a width of their own (ViewColumn `w`), by grid column, the wider of the two sides
 * where both have one; a column spanning two (Trends' Recent Form) moves the next one over by two. deskGrid's `ownW`.
 */
export function cellOwnW(...sides: (readonly { w?: number; span?: number }[] | null | undefined)[]): number[] {
  const out: number[] = [];
  for (const cols of sides) {
    let i = 0;
    for (const c of cols ?? []) {
      if (c.w) out[i] = Math.max(out[i] ?? 0, c.w);
      i += c.span ?? 1;
    }
  }
  return Array.from(out, (w) => w ?? 0);
}

/** stripColumns' place for a lead total (H/AB, IP) with no column of its own: the end of the band name's column. */
export const IN_BAND = -1;

/**
 * Where each strip cell sits among the stat columns, 0-based, or IN_BAND (Team Page Views wave A, Oct 29 2026: a cell
 * view's table columns are not the scored line, but a category's total still sits over that category's column). The
 * first `leads` cells are the view's lead totals (H/AB, IP). A cell with a column of the same key takes it. A lead
 * without one sits at the end of the band name's column, right before the stats, so a season's "1165/4354" never
 * squeezes into a narrow stat column. A category without one takes the next free column after the
 * category before it. When fewer than half the cells have a column of their own (Trends, Schedule, a pitcher's
 * Splits), or the categories would leave the league's order, the leads sit in the band and the categories run left to right in the league's
 * order, ratio stats last. Pure.
 */
export function stripColumns(strip: readonly string[], table: readonly string[], leads = 0): number[] {
  const own = strip.map((k) => table.indexOf(k));
  const inOrder = () => strip.map((_, i) => (i < leads ? IN_BAND : i - leads));
  if (own.filter((i) => i >= 0).length * 2 < strip.length) return inOrder();
  const taken = new Set(own.filter((i) => i >= 0));
  const out: number[] = [];
  let prev = -1;
  for (let i = 0; i < strip.length; i++) {
    if (i < leads) { out.push(own[i] >= 0 ? own[i] : IN_BAND); continue; }
    let at = own[i];
    if (at < 0) { at = prev + 1; while (taken.has(at)) at++; taken.add(at); }
    if (at <= prev) return inOrder();
    out.push(at);
    prev = at;
  }
  return out;
}
