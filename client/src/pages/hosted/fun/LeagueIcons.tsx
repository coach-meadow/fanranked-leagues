/**
 * League tab icons. One hand-drawn set from the ballpark on Lucide's
 * 24px box, outline strokes in currentColor, so each one drops into BottomBar where a Lucide icon went.
 */
import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { className?: string };

function make(name: string, body: ReactNode) {
  const Icon = ({ className, ...rest }: IconProps) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className} {...rest}>
      {body}
    </svg>
  );
  Icon.displayName = name;
  return Icon;
}

/** Team: a jersey. */
export const JerseyIcon = make("JerseyIcon", <>
  <path d="M8.2 3.5 4.8 5 2.6 8.8l3 2 1.4-1.3V20.5h10V9.5l1.4 1.3 3-2L19.2 5l-3.4-1.5c-.8 1.6-2.2 2.4-3.8 2.4s-3-.8-3.8-2.4Z" />
  <path d="M12 6v3.2" /><path d="M10 13h4" />
</>);

/** Players: a baseball card. */
export const CardIcon = make("CardIcon", <>
  <rect x="4.5" y="2.5" width="15" height="19" rx="2" /><rect x="7" y="5" width="10" height="9.5" rx="1" />
  <circle cx="12" cy="8.6" r="1.7" /><path d="M8.8 14.5c.6-1.8 1.8-2.7 3.2-2.7s2.6.9 3.2 2.7" /><path d="M7.5 18h6" />
</>);

/** Matchups: a line score. */
export const LineScoreIcon = make("LineScoreIcon", <>
  <rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 12h19" /><path d="M8.5 5v14" />
  <path d="M12 8.5h.01M15 8.5h.01M18 8.5h.01M12 15.5h.01M15 15.5h.01M18 15.5h.01" strokeWidth={2.6} />
</>);

/** Dynasty (off-season): banners in the rafters. */
export const BannersIcon = make("BannersIcon", <>
  <path d="M3 3.5h18" /><path d="M5 3.5v12l2-1.7 2 1.7v-12" /><path d="M10.5 3.5v15l1.5-1.4 1.5 1.4v-15" /><path d="M15.5 3.5v9.5l1.75-1.5L19 13V3.5" />
</>);

/** League: a pennant. */
export const PennantIcon = make("PennantIcon", <>
  <path d="M5 21V3" /><path d="M5 4.2 19.5 8.6 5 13" />
  <path d="m9.4 7.2.6 1.4 1.5.1-1.2 1 .4 1.4-1.3-.8-1.3.8.4-1.4-1.2-1 1.5-.1Z" strokeWidth={1.1} />
</>);

/** More: the infield, four bases. */
export const InfieldIcon = make("InfieldIcon", <>
  <path d="M12 4.5 19.5 12 12 19.5 4.5 12Z" strokeDasharray="1.2 2.6" />
  <rect x="10.4" y="2.9" width="3.2" height="3.2" transform="rotate(45 12 4.5)" />
  <rect x="17.9" y="10.4" width="3.2" height="3.2" transform="rotate(45 19.5 12)" />
  <rect x="2.9" y="10.4" width="3.2" height="3.2" transform="rotate(45 4.5 12)" />
  <path d="m12 17.6 1.9 1.4v1.6h-3.8V19Z" />
</>);

/** Draft: the draft board. */
export const DraftBoardIcon = make("DraftBoardIcon", <>
  <rect x="3" y="3.5" width="18" height="17" rx="2" /><path d="M3 8.5h18M9 8.5v12M15 8.5v12M3 14.5h18" />
  <path d="M6 6h.01M12 6h.01M18 6h.01" strokeWidth={2.4} />
</>);

/** Today: a ticket stub. */
export const TicketIcon = make("TicketIcon", <>
  <path d="M3 7.5V6a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 6v1.5a2.5 2.5 0 0 0 0 5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18v-5.5a2.5 2.5 0 0 0 0-5Z" />
  <path d="M15 4.5v15" strokeDasharray="1.5 2" /><path d="M7 9.5h4.5M7 13.5h3" />
</>);

/** Calendar: the series schedule, a ball on the page. */
export const ScheduleIcon = make("ScheduleIcon", <>
  <rect x="3" y="4.5" width="18" height="16" rx="2" /><path d="M3 9.5h18M8 3v3M16 3v3" /><circle cx="12" cy="15" r="3" />
  <path d="M10.2 13.3c.6.9.6 2.5 0 3.4M13.8 13.3c-.6.9-.6 2.5 0 3.4" strokeWidth={1.1} />
</>);

/** Pool: the bleachers. */
export const BleachersIcon = make("BleachersIcon", <>
  <path d="M3 20.5h18" /><path d="M4 20.5v-4h16v4" /><path d="M6.5 16.5v-4h11v4" /><path d="M9 12.5v-4h6v4" /><circle cx="12" cy="5.2" r="1.6" />
</>);

/** Bombs (Long Ball): a ball on its way out. */
export const HomerIcon = make("HomerIcon", <>
  <circle cx="15.5" cy="8.5" r="5" /><path d="M12.4 4.6c1.6 1.2 2.1 3.3 1.4 5.3M18.6 12.4c-1.6-1.2-2.1-3.3-1.4-5.3" />
  <path d="M3 18.5 9.5 13M4.5 21.5 11 16M2.5 14.5l5.5-3.8" />
</>);

/** Entry (Box Pool): a score card. */
export const ScoreCardIcon = make("ScoreCardIcon", <>
  <rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 8h16M4 13h16M10 3v18" /><path d="m13 10.5 1.3 1.3 2.4-2.6" />
</>);

/** Rounds (Box Pool): Wild Card to World Series. */
export const RoundsIcon = make("RoundsIcon", <>
  <path d="M3 5h4v4H3zM3 15h4v4H3z" /><path d="M7 7h3v10H7M10 12h4" /><path d="M14 9.5h7v5h-7z" />
  <path d="m16.5 12 .6-.9.6.9-.6.9Z" strokeWidth={1} />
</>);

/** Bracket (Box Pool with the bracket on). */
export const BracketIcon = make("BracketIcon", <>
  <path d="M3 4.5h5v5H3zM3 14.5h5v5H3zM16 9.5h5v5h-5z" /><path d="M8 7h3v10H8M11 12h5" />
</>);
