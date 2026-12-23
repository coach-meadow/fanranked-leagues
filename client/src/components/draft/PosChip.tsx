/**
 * Position chip + palette shared by the draft rooms, the recap, the compare page
 * and the recap insight cards. Its own module, so a draft room can draw a chip
 * without loading the mock's recap.
 */

export const POS_CHIP: Record<string, string> = {
  QB: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  RB: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  WR: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  TE: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  K: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  DST: "bg-slate-500/15 text-slate-600 dark:text-slate-400",
  // Baseball — hitters in warm hues, pitchers in cool ones.
  C: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  "1B": "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  "2B": "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  "3B": "bg-red-500/15 text-red-600 dark:text-red-400",
  SS: "bg-pink-500/15 text-pink-600 dark:text-pink-400",
  OF: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-500",
  DH: "bg-stone-500/15 text-stone-600 dark:text-stone-400",
  SP: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  RP: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
};

export function PosChip({ pos }: { pos: string }) {
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-px text-[10px] font-bold ${POS_CHIP[pos] ?? "bg-muted text-muted-foreground"}`}>
      {pos}
    </span>
  );
}

/**
 * The live room's stats table (approved boards, Nov 1 2026): a light tint with a dark ink per position, the same
 * hue family as POS_CHIP. Dark mode keeps the hue over the card with a light ink. LF, CF and RF read as OF; P as SP.
 */
export const POS_TINT: Record<string, string> = {
  C: "bg-[#FCE9D2] text-[#8A4B00] dark:bg-[#8A4B00]/30 dark:text-[#F7C98F]",
  "1B": "bg-[#FDE2D8] text-[#A8361A] dark:bg-[#A8361A]/30 dark:text-[#F8B5A0]",
  "2B": "bg-[#FBDDE8] text-[#A21E52] dark:bg-[#A21E52]/30 dark:text-[#F5A9C6]",
  "3B": "bg-[#FBDDDF] text-[#A11F33] dark:bg-[#A11F33]/30 dark:text-[#F4A8B2]",
  SS: "bg-[#F3E0F5] text-[#8A2A92] dark:bg-[#8A2A92]/30 dark:text-[#E4B2EA]",
  OF: "bg-[#F7EDCB] text-[#7A5800] dark:bg-[#7A5800]/35 dark:text-[#EBD38A]",
  DH: "bg-[#E7E9ED] text-[#3F4654] dark:bg-[#3F4654]/50 dark:text-[#C9CED8]",
  SP: "bg-[#D9EEF6] text-[#0B5E78] dark:bg-[#0B5E78]/35 dark:text-[#9FD8EC]",
  RP: "bg-[#E6E2F8] text-[#4F3AA8] dark:bg-[#4F3AA8]/35 dark:text-[#C3B8F2]",
};
const TINT_ALIAS: Record<string, string> = { LF: "OF", CF: "OF", RF: "OF", P: "SP" };

/** A position's tint and ink (POS_TINT, LF/CF/RF as OF and P as SP); muted for any other. The chips and the league
 *  room's Draft Board cells (board B, Nov 2 2026). */
export function posTintClass(pos: string): string {
  return POS_TINT[pos] ?? POS_TINT[TINT_ALIAS[pos] ?? ""] ?? "bg-muted text-muted-foreground";
}

/** The stats table's position chip: 11px on the desktop, 10px in the phone's scrolling table (the boards' sizes). */
export function PosTintChip({ pos, size = "md" }: { pos: string; size?: "md" | "sm" }) {
  const tint = posTintClass(pos);
  const box = size === "sm" ? "rounded px-1.5 py-0.5 text-[10px]" : "rounded-[5px] px-[7px] py-[3px] text-[11px]";
  return <span className={`inline-block whitespace-nowrap font-bold leading-[1.15] ${box} ${tint}`}>{pos}</span>;
}

/** Position tint for cards on the navy pick ticker: the PosChip hue, strong
 *  enough to read on navy, white text. Same hue per position as POS_CHIP.
 */
export const POS_TICKER: Record<string, string> = {
  QB: "bg-rose-500/45",
  RB: "bg-emerald-500/45",
  WR: "bg-sky-500/45",
  TE: "bg-amber-500/45",
  K: "bg-violet-500/50",
  DST: "bg-slate-500/50",
  C: "bg-amber-500/45",
  "1B": "bg-orange-500/45",
  "2B": "bg-rose-500/45",
  "3B": "bg-red-500/45",
  SS: "bg-pink-500/45",
  OF: "bg-yellow-500/40",
  DH: "bg-stone-500/50",
  SP: "bg-cyan-500/45",
  RP: "bg-indigo-500/50",
};
