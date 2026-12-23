/**
 * The colored band across the top of a league card: the format's trading card color (leagueFormats.ts accent),
 * its name on the left and a short fact on the right. The landing's sample leagues and the Public Leagues page
 * share it, so a format looks the same wherever a league is offered.
 */
import type { LeagueFormatCard } from "@/lib/leagueFormats";

export function FormatBand({ card, right }: { card: Pick<LeagueFormatCard, "name" | "accent">; right?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 pb-2.5 pt-3 text-white" style={{ background: `linear-gradient(145deg, color-mix(in srgb, ${card.accent} 72%, #000), color-mix(in srgb, ${card.accent} 48%, #000))` }}>
      <span className="font-display text-[22px] leading-none">{card.name}</span>
      {right != null && <span className="whitespace-nowrap text-[12px] font-semibold opacity-90">{right}</span>}
    </div>
  );
}
