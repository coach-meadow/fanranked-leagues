/**
 * The season podium's geometry: 2nd, 1st and 3rd on one
 * grid, each place a step smaller than the place above it, with room for two lines of name under every badge. Kept
 * apart from the podium so its loading placeholder can draw on the same numbers and the podium lands where the
 * placeholder was.
 */
export type PodiumPlace = 1 | 2 | 3;

const PLACE_SIZE = { 1: { av: 92, num: 40, name: 15 }, 2: { av: 74, num: 32, name: 14 }, 3: { av: 62, num: 27, name: 13 } } as const;
/** The desktop card: the same steps a size up, the three columns kept to a centered 640px. */
const PLACE_SIZE_DESK = { 1: { av: 120, num: 52, name: 19 }, 2: { av: 96, num: 42, name: 17 }, 3: { av: 80, num: 34, name: 15.5 } } as const;

/** One place's badge, number and name sizes, in pixels. */
export const placeSize = (desktop: boolean, place: PodiumPlace) => (desktop ? PLACE_SIZE_DESK : PLACE_SIZE)[place];

/** The line height of a place's name, and the box that holds its two lines. */
export const podiumNameLine = (desktop: boolean) => (desktop ? 22 : 18);
export const podiumNameBox = (desktop: boolean) => podiumNameLine(desktop) * 2 + 2;

/** The three columns' grid and its padding. */
export const PODIUM_COLUMNS = "repeat(3, minmax(0, 1fr))";
export const podiumGridPad = (desktop: boolean) => (desktop ? "mx-auto max-w-[640px] gap-x-4 px-6 pb-6 pt-4" : "gap-x-1.5 px-5 pb-3.5 pt-2");

/** One place's column: its number, its badge, two lines of name, the manager and the record. */
export const PLACE_COLUMN = "grid min-w-0 items-end justify-items-center gap-y-1.5 text-center";
export const placeRows = (desktop: boolean, place: PodiumPlace) => `${desktop ? 46 : 34}px ${placeSize(desktop, place).av}px ${podiumNameBox(desktop)}px 16px 16px`;

/** The phone podium's head row: the season's title and the season picker. */
export const PODIUM_PHONE_HEAD = "flex items-center justify-between gap-2.5 px-4 pb-1 pt-3.5";
