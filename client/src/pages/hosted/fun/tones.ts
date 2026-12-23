/**
 * Versus the League's good and bad tones (green ahead, red behind), light and dark: the phone's game score and the
 * desktop Team page's z-scores both read them, so the green on one is the green on the other.
 */
export const GOOD_TEXT = "text-[#2E7D32] dark:text-[#5cb85f]";
export const BAD_TEXT = "text-[#C62828] dark:text-[#e0605c]";
export const GOOD_BG = "bg-[#2E7D32] dark:bg-[#5cb85f]";
export const BAD_BG = "bg-[#C62828] dark:bg-[#e0605c]";

/** A row the last move changed on Set a Team's Lineup: tinted
 *  green, with its note in the Saved line's green. The desktop table and the phone rows both draw it.
 */
export const SAVED_ROW = { backgroundColor: "hsl(var(--primary) / 0.1)" } as const;
export const SAVED_NOTE = "whitespace-normal text-[11.5px] font-bold leading-snug text-[#2F6417] dark:text-primary";
