import type { CSSProperties } from "react";
import { getTeamColors } from "@/lib/team-colors";

interface TeamBadgeProps {
  team: string;
  /**
   * Where a player no MLB club holds plays (his school, his overseas club, or the word for his level), as the
   * server sends it (`clubLabel` in shared/baseball/playerLevels.ts). When set it is printed in place of the team
   * code, in the free agent grey; a long one may wrap.
   */
  club?: string | null;
  className?: string;
  /** Colors come from the sport's palette — football call sites must pass
   *  "football" (shared abbreviations like KC/BAL/MIA collide across leagues). */
  sport?: "baseball" | "football";
  /** Size only (the TV board sizes the pill to its stage); the club's colors always win. */
  size?: Pick<CSSProperties, "fontSize" | "padding">;
}

export function TeamBadge({ team, club, className, sport = "baseball", size }: TeamBadgeProps) {
  const { bg, text } = getTeamColors(club ? "FA" : team, sport);
  return (
    <span
      className={`inline-flex items-center px-1 py-px rounded text-[10px] font-mono font-semibold ${club ? "leading-tight" : "leading-none shrink-0"} ${className ?? ""}`}
      style={{ ...size, backgroundColor: bg, color: text }}
    >
      {club || team}
    </span>
  );
}
