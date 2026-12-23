/**
 * Player page — shared presentational pieces for the dense redesign.
 * What only the player pages draw is in playerPageParts.tsx.
 * Flat cards, hairline borders, Bebas display numerals, mono stat figures.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { FALLBACK_TEAM_COLOR } from "@shared/constants/teamColors";
import { getTeamColors } from "@/lib/team-colors";
import { NavySelect } from "./cardControls";
import { useIsMobile } from "@/hooks/use-mobile";

/* ---- measurement (SVG charts size to their card) ---- */
export function useMeasure(): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0].contentRect.width;
      setW((prev) => (Math.abs(prev - cw) > 0.5 ? cw : prev));
    });
    ro.observe(el);
    setW(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/* ---- chart parts shared by the hand-drawn SVG charts (TimeChart, the projections bars, the trade report) ---- */

/** A dollar or count axis's left gutter, sized to its widest tick label so "100%" or "-$10" never clips. */
export function labelGutter(labels: string[], compact: boolean): number {
  return Math.max(compact ? 28 : 34, Math.max(...labels.map((l) => l.length)) * 6.2 + 12);
}

/** A bar with only its top corners rounded (radius r, never more than the bar allows). Empty when the bar has no height. */
export function barPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return "";
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** The readout row under a chart: what the crosshair (or a tapped bar) reads, the head in bold, then a dot and a value
 *  per series. It holds its height while empty, so the page does not jump. A series' dot takes a color, or a class
 *  that sets the text color (drawn with bg-current). */
export function ChartReadout({ head, items }: { head: ReactNode; items: { key: string; label: string; value: string; color?: string; className?: string }[] }) {
  return (
    <div className="mt-1 flex min-h-[18px] flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
      {head != null && head !== false && head !== "" && (
        <>
          <span className="font-semibold text-foreground">{head}</span>
          {items.map((it) => (
            <span key={it.key} className="inline-flex items-center gap-1">
              <span className={it.className ? `h-2 w-2 rounded-full bg-current ${it.className}` : "h-2 w-2 rounded-full"} style={it.color ? { background: it.color } : undefined} />
              {it.label} {it.value}
            </span>
          ))}
        </>
      )}
    </div>
  );
}

export function timeAgo(date: string | Date | null | undefined): string {
  if (!date) return "";
  try {
    return formatDistanceToNowStrict(new Date(date), { addSuffix: true });
  } catch {
    return "";
  }
}

/* ---- section header: Bebas title + optional right slot ---- */
/**
 * The element a SectionTitle renders its title in. "div" by default; the
 * baseball player page's tab panels provide "h2" so search engines read the
 * card titles as headings. Rail cards and football pages keep
 * "div". Tailwind's preflight zeroes h2 margins, size and weight, so the
 * title looks the same either way.
 */
export const SectionTitleTag = createContext<"div" | "h2">("div");

/** `info` is a CardInfo (cardControls.tsx), the (i) that holds the card's legend or explainer, set beside the title. */
export function SectionTitle({ children, right, info }: { children: ReactNode; right?: ReactNode; info?: ReactNode }) {
  const tag = useContext(SectionTitleTag);
  const titleCls = "font-display text-[20px] tracking-wide text-secondary dark:text-foreground whitespace-nowrap";
  const title = tag === "h2" ? <h2 className={titleCls}>{children}</h2> : <div className={titleCls}>{children}</div>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 mb-2.5">
      {info ? (
        <div className="flex min-w-0 items-center gap-1">
          {title}
          {info}
        </div>
      ) : (
        title
      )}
      {right}
    </div>
  );
}

export function Overline({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`text-[10px] font-semibold tracking-[0.1em] uppercase text-muted-foreground ${className}`}>
      {children}
    </span>
  );
}

/* ---- flat segmented control ----
 * Two looks. "green" (the site default): a tinted pill group with a green
 * fill on the picked option. "navy": separate small bordered buttons, the picked one navy with white
 * text in light mode; dark mode keeps the green fill. A page opts every Seg
 * inside it into a tone with <SegToneProvider>, so shared cards that also
 * render elsewhere keep the green look there.
 */
export type SegTone = "green" | "navy";
const SegToneContext = createContext<SegTone>("green");
export function SegToneProvider({ tone, children }: { tone: SegTone; children: ReactNode }) {
  return <SegToneContext.Provider value={tone}>{children}</SegToneContext.Provider>;
}

/** One navy-tone toggle button. */
export function navySegButtonCls(selected: boolean): string {
  return `text-[11.5px] font-bold px-[9px] py-1 rounded-md border whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
    selected
      ? "bg-secondary text-white border-secondary dark:bg-primary dark:text-primary-foreground dark:border-primary"
      : "bg-white text-muted-foreground border-border hover:text-foreground dark:bg-transparent"
  }`;
}

export function Seg<T extends string>({
  options,
  value,
  onChange,
  wrap = false,
  tone,
}: {
  options: { key: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  /** Let the buttons wrap onto a second row on narrow screens (long option lists). */
  wrap?: boolean;
  /** Overrides the page's SegToneProvider tone. */
  tone?: SegTone;
}) {
  const pageTone = useContext(SegToneContext);
  if ((tone ?? pageTone) === "navy") {
    return (
      <div className={`inline-flex gap-1${wrap ? " flex-wrap" : ""}`} role="group">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            aria-pressed={value === o.key}
            data-testid={`seg-${o.key}`}
            className={navySegButtonCls(value === o.key)}
          >
            {o.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className={`inline-flex bg-primary/10 rounded-md p-[3px] gap-0.5${wrap ? " flex-wrap" : ""}`}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          data-testid={`seg-${o.key}`}
          className={`text-xs font-semibold px-3.5 py-[5px] rounded-sm whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
            value === o.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---- team chip: team colors, short code ---- */
/** `club`: where a player no MLB club holds plays, as the server sends it; printed in place of the team code, in the free agent grey. */
export function TeamChip({ team, club, testId }: { team?: string | null; club?: string | null; testId?: string }) {
  if (!team && !club) return null;
  const c = teamChipColors(club ? "FA" : team);
  return (
    <span
      className="inline-flex items-center rounded px-[7px] py-0.5 text-xs font-bold leading-tight"
      style={{ background: c.bg, color: c.text }}
      data-testid={testId}
    >
      {club || team}
    </span>
  );
}

/** Navy (the site's secondary) when the team has no colors on file. */
const NAVY_CHIP = { bg: "hsl(var(--secondary))", text: "#FFFFFF" };
function teamChipColors(team?: string | null): { bg: string; text: string } {
  const c = team ? getTeamColors(team) : FALLBACK_TEAM_COLOR;
  return c === FALLBACK_TEAM_COLOR ? NAVY_CHIP : c;
}

/* ---- flat page card (player page sections and rail) ---- */
export function PageCard({ children, className = "", id, testId }: { children: ReactNode; className?: string; id?: string; testId?: string }) {
  return (
    <div id={id} className={`bg-card border border-card-border rounded-md px-3.5 py-3 ${className}`} data-testid={testId}>
      {children}
    </div>
  );
}

/* ---- season picker: a toggle when a few seasons fit, a dropdown otherwise ---- */
/** More choices than this always get the dropdown, on every screen. */
const SEASON_TOGGLE_MAX = 5;

/**
 * The season control for player page cards (Splits, Versus the League). A Seg
 * when a few seasons fit; a dropdown on phones and for long careers, where a
 * dozen seasons ran off the card. `menuFirst` lifts one key
 * (Career) to the top of the dropdown.
 */
export function SeasonPicker({
  options,
  value,
  onChange,
  menuFirst,
  testId,
}: {
  options: { key: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
  menuFirst?: string;
  testId?: string;
}) {
  const isMobile = useIsMobile();
  if (!isMobile && options.length <= SEASON_TOGGLE_MAX) return <Seg options={options} value={value} onChange={onChange} />;
  const menu = menuFirst ? [...options.filter((o) => o.key === menuFirst), ...options.filter((o) => o.key !== menuFirst)] : options;
  return <NavySelect options={menu} value={value} onChange={onChange} label="Season" testId={testId} />;
}
