/**
 * The Players board's table formatting, one home (the hosted league's Players tab, PlayersDesktop.tsx, and the synced
 * league look's ranked lists drawn to match it, leagueLook/players/PlayersBoardTable.tsx): the group row whose labels
 * sit on a rule, the plain column heads, the 52px rows on hairlines, and the tint under the sorted column. A board that
 * should read as the same table takes its classes from here, never from a copy.
 */

/** The table itself: separated borders (each cell draws its own row rule) at the board's text size. */
export const BOARD_TABLE = "border-separate border-spacing-0 text-[13.5px]";
/** A group head's cell, and the label inside it, on its rule. */
export const BOARD_GROUP_TH = "px-1.5 pt-3 align-bottom";
export const BOARD_GROUP_LABEL = "flex items-center justify-center border-b-2 border-border pb-[5px] text-[11.5px] font-semibold text-foreground/75";
/** The column heads' row, and a column head. */
export const BOARD_HEAD_ROW = "[&>th]:border-b [&>th]:border-border";
export const BOARD_HEAD_TH = "whitespace-nowrap px-1.5 pb-2 pt-2 text-[12px] font-semibold";
/** A column head's ink: the sorted column's, a plain one's. */
export const BOARD_HEAD_SORTED_INK = "text-secondary dark:text-foreground";
export const BOARD_HEAD_INK = "text-foreground/75";
/** The tint under the sorted column, head and cells. */
export const BOARD_SORTED_BG = "bg-secondary/[0.06] dark:bg-secondary/30";
/** A body row, and a number cell in it. */
export const BOARD_ROW = "h-[52px] [&>td]:border-b [&>td]:border-border/50";
export const BOARD_CELL = "whitespace-nowrap px-1.5 py-1 tabular-nums";
