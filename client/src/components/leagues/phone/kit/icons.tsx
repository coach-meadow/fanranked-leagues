/**
 * The spec's line icons (spec/index.html #s-shell, #s-drawer), drawn as the spec draws them: a 24px viewBox, the
 * stroke from `.ic` in phoneKit.css. One home, so a screen slice adds an icon here instead of a second copy.
 */
import type { CSSProperties, ReactNode } from "react";

const PATHS = {
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  sync: <><path d="M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6" /><path d="M17.5 3v3.6h-3.6M6.5 21v-3.6h3.6" /></>,
  back: <path d="m15 5-7 7 7 7" />,
  share: <><path d="M12 15V3M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></>,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronUp: <path d="m6 15 6-6 6 6" />,
  // The card's up and down arrows, Manage Leagues.
  upDown: <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  overview: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16" /></>,
  team: <path d="M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6Z" />,
  startsit: <path d="M5 12.5 9.5 17 19 7.5" />,
  projections: <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>,
  waiver: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  streamers: <path d="M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 1-5 1-8Z" />,
  brief: <><path d="M4 5h16v14H4z" /><path d="M8 9h8M8 13h5" /></>,
  league: <><path d="M5 21V3" /><path d="M5 4.2 19.5 8.6 5 13" /></>,
  moves: <path d="M7 7h11l-3-3M17 17H6l3 3" />,
  history: <><path d="M7 4h10v6a5 5 0 0 1-10 0z" /><path d="M12 15v4M8 20h8" /></>,
  livedraft: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
  draftkit: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></>,
  cap: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  // The Waiver screens' Filters button, the + on a row, and the card's Open on Yahoo (spec #s-waiver, #s-card).
  filters: <path d="M4 6h16M7 12h10M10 18h4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  // League home's rows (spec #s-leaguehome).
  standings: <path d="M4 18h4V9H4zM10 18h4V5h-4zM16 18h4v-6h-4z" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  diamond: <path d="M12 4 20 12 12 20 4 12Z" />,
  squares: <><rect x="4" y="4" width="6" height="6" /><rect x="14" y="4" width="6" height="6" /><rect x="4" y="14" width="6" height="6" /><rect x="14" y="14" width="6" height="6" /></>,
  trend: <path d="M3 17l6-6 4 4 8-8" />,
  people: <><circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path d="M3 20c.6-3.5 3-5 6-5s5.4 1.5 6 5M14.5 15.5c2.6-.4 5 .8 6 4" /></>,
  mail: <><path d="M4 6h16v12H4z" /><path d="m4 7 8 6 8-6" /></>,
  // collapse, the admin row, exit, your team.
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 10l-2 2 2 2" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" /></>,
  exit: <><path d="M15 4h4v16h-4" /><path d="M10 8l-4 4 4 4M6 12h10" /></>,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></>,
  play: <><circle cx="12" cy="12" r="9" /><path d="M10 8.5 15.5 12 10 15.5Z" /></>,
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />,
  // Classic View: back to today's page.
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>,
} satisfies Record<string, ReactNode>;

export type PhoneIconName = keyof typeof PATHS;

/** The Pro lock's padlock: a filled body under a stroked shackle, colored by the
 *  kit's own rules for `className` (fill the rect, stroke the path), not by .ic.
 */
export function LockGlyph({ className }: { className: string }) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.2" /><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" /></svg>;
}

/** The tick before a Pro lock's "stays free" line (both kits' ProLock), stroked by the kit's rule for its parent. */
export function TickGlyph() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>;
}

/** `size`: "" (22px), "s" (16px) or "xs" (13px), the spec's .ic sizes; "l" is the desktop kit's 22px (.dk .ic.l). */
export function Icon({ name, size = "", className, style }: { name: PhoneIconName; size?: "" | "s" | "xs" | "l"; className?: string; style?: CSSProperties }) {
  return (
    <svg className={["ic", size, className].filter(Boolean).join(" ")} viewBox="0 0 24 24" aria-hidden="true" style={style}>
      {PATHS[name]}
    </svg>
  );
}
