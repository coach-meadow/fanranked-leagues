/**
 * A Players board that is not a hosted league's own. The hosted boards pass no source and read GET /fun/available with the hosted Views,
 * watch list and Add; a board with a source reads its own URL (same params, same page shape) and takes its Views,
 * its Show choices and its row action from here. Nothing else about the board changes.
 *
 * League look Round 2: the optional
 * pieces below let a source arrange the Stats lens's columns around the hosted ones and add to the name's sub line, the
 * count band and the MLB Team filter. A hosted board passes no source, so it draws none of them.
 */
import type { ReactNode } from "react";
import type { ColumnPrefs, Filters, Show, Slot, ViewDef } from "./playersFilters";

/** Where a row's action draws: the desktop gutter, the phone's detailed row, or the phone's 38px compact row. */
export type BoardActionSize = "desk" | "phone" | "compact";

/** One column of the desktop board. */
export interface BoardCol {
  key: string;
  /** Its group header: the hosted "opp", "value", "owned" and "stats", or one a source names (groupLabel). */
  group: string;
  label: ReactNode;
  w: number;
  sortKey: string | null;
  left?: boolean;
  /** Centered (a schedule day, a sparkline: the Players tab's views, Dec 10 2026). */
  center?: boolean;
  ctx?: boolean;
  tip?: string;
  cell: (p: any) => ReactNode;
  /** Classes for the whole cell (Statcast's percentile shade), in the desktop frame. */
  cellClass?: (p: any) => string;
  bold?: boolean;
  last?: boolean;
}

/** What a source's pieces read: the view on screen (null under a search), the page's answer, and the filters. */
export interface BoardContext {
  view: string | null;
  board: any;
  slot: Slot;
  filters: Filters;
  setFilters: (update: (f: Filters) => Filters) => void;
}

/** One number on the phone's four-number row. */
export interface PhoneBoardCol { key: string; label: string; sortKey: string | null; cell: (p: any) => ReactNode }

export interface BoardSource {
  /** The board's read, ending in "?", answering GET /fun/available's params with its page shape. */
  url: string;
  /** The Views row (desktop) and the phone's Show choices, per slot, in place of the hosted views. A view may switch the slot. */
  views: (slot: Slot) => ViewDef[];
  /** The view the board opens on (its key), else the first. */
  initialView?: string | null;
  /** The Show choices offered, in place of every hosted one (a synced league keeps no waivers and no watch list). */
  shows: Show[];
  /** The row's action, in place of the watch star and the hosted Add; `board` is the page's answer. Null draws nothing. */
  action: (p: any, size: BoardActionSize, board: any) => ReactNode;
  /** The card's title, drawn over the Views row. */
  head?: ReactNode;
  /** A click on a player's name, in place of the hosted player card (the league look opens its own card). */
  openPlayer?: (playerId: string) => void;
  /** A line over the list (the Pro prompt after a free member taps an add). */
  notice?: ReactNode;
  /** The Stats lens's columns: the hosted ones, for the source to drop, keep and add to. */
  arrange?: (hosted: BoardCol[], ctx: BoardContext) => BoardCol[];
  /** Columns after the Stats lens's own (a synced league's tracked stats); the lens is otherwise the hosted one. */
  moreColumns?: (ctx: BoardContext) => BoardCol[];
  /** The direction a first click on a column sorts in, for the columns a source adds. Undefined leaves the hosted rule. */
  firstDir?: (key: string, slot: Slot) => 1 | -1 | undefined;
  /** A column group's head, for the groups a source adds. Undefined leaves the hosted head. */
  groupLabel?: (group: string, ctx: BoardContext) => ReactNode | undefined;
  /** The stat group's words in place of "Season 2026". */
  statsHead?: (ctx: BoardContext) => string | undefined;
  /** The foot note in place of the board's own. */
  foot?: (ctx: BoardContext) => string | undefined;
  /** After the age on the name's sub line, and that text for measuring the name column. */
  nameExtra?: (p: any, ctx: BoardContext) => ReactNode;
  nameExtraText?: (p: any, ctx: BoardContext) => string;
  /** The count band: words in place of the count, a note after it, and what sits on its right. */
  band?: (ctx: BoardContext) => { count?: string | null; note?: string | null; right?: ReactNode } | null;
  /** Choices the MLB Team filter offers ahead of the clubs (AL, NL). */
  teamChoices?: { key: string; label: string }[];
  /** The row is the reader's own: tinted. */
  tint?: (p: any) => boolean;
  /** Column defaults over the hosted ones, and the Columns menu's boxes this board leaves out. */
  columnDefaults?: Partial<ColumnPrefs>;
  hiddenColumns?: (keyof ColumnPrefs)[];
  /** The phone: a name and four sortable numbers, with Filters and Columns sheets, in place of the hosted list. */
  phone?: {
    /** Every number on offer; `first` are the ones a row opens with. */
    columns: (ctx: BoardContext, slotCats: string[]) => { all: PhoneBoardCol[]; first: string[] };
    /** The row's sub line, after the positions and age. */
    sub?: (p: any, ctx: BoardContext) => ReactNode;
  };
}

/** The filters a source's view opens with, on the slot it names (Streamers opens on pitchers). */
export function sourceViewFilters(source: BoardSource, key: string | null | undefined, slot: Slot) {
  const views = source.views(slot);
  return (views.find((v) => v.key === key) ?? views[0]).build(slot);
}
