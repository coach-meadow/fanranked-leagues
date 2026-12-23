/**
 * The synced league page's one set of table parts. Every table, list and small part
 * of the new look is built from these, so a panel cannot drift from the rules
 * without writing custom classes. What only the synced league draws (tier squares,
 * ranked list rows, number rows, the note mark) is in lookParts.tsx.
 *
 * The rules in short: white 9px card with a Bebas title bar; 11px bold grey Title
 * Case headers on the light band; 36px rows (46px when the row holds a player);
 * numbers right-aligned in Inter with tabular figures; a grey rank column; names
 * never clipped; my team is the pale green row; the sorted column is tinted navy.
 */
import { createContext, useContext, useMemo, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TeamBadge } from "@/components/ui/team-badge";

export const PAD = "px-4 md:px-5";
/** First and last cells line up with the card's title bar. */
export const EDGE = "first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5";

/* ── Card ─────────────────────────────────────────────────────────────── */

/** The one card edge (the approved boards' panel, slice B5 Nov 22 2026): a 1px border, 9px corners, the page's white,
 *  no shadow. Panel draws it, and so does the hosted Card (DesktopShell CARD_CLS), so every card on a page reads alike. */
export const CARD_EDGE = "overflow-hidden rounded-[9px] border border-border bg-background";

export function Panel({ className, children, ...rest }: ComponentPropsWithoutRef<"section">) {
  return (
    <section className={cn("min-w-0", CARD_EDGE, className)} {...rest}>
      {children}
    </section>
  );
}

/** The title bar: Bebas 22 (20 on phone), Title Case. `right` holds view tabs plus at most one link or button. */
export function PanelHead({ title, right, anchor }: { title: ReactNode; right?: ReactNode; anchor?: string }) {
  return (
    <div id={anchor} className={cn("flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border", PAD, anchor && "scroll-mt-3")}>
      <h3 className="py-3 font-display text-[20px] leading-none md:text-[22px]">{title}</h3>
      {right && <div className="flex flex-wrap items-center gap-2 py-2">{right}</div>}
    </div>
  );
}

/** A second table or list inside one card: Bebas 18. */
export function PanelSub({ title, right }: { title: ReactNode; right?: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border/70 pb-2 pt-3.5", PAD)}>
      <h4 className="font-display text-[18px] leading-none">{title}</h4>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/** One or two sentences under the title bar that say what the table is. */
export function PanelNote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("border-b border-border/70 py-2 text-[12px] leading-snug text-muted-foreground", PAD, className)}>{children}</p>;
}

/** Padded content that is not a table (controls, charts, prose). */
export function PanelBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("py-3", PAD, className)}>{children}</div>;
}

/** Legend, footnote or pager under a table. */
export function PanelFoot({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-[11.5px] leading-snug text-muted-foreground", PAD, className)}>{children}</div>;
}

/* ── Table ────────────────────────────────────────────────────────────── */

/** The scroll wrapper and table. `minWidth` keeps a wide table readable on a phone (it swipes inside the card). */
export function KTable({ minWidth, className, children, ...rest }: ComponentPropsWithoutRef<"table"> & { minWidth?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full border-collapse text-[13px] tabular-nums", className)} style={minWidth ? { minWidth } : undefined} {...rest}>
        {children}
      </table>
    </div>
  );
}

type Align = "l" | "r" | "c";
const ALIGN: Record<Align, string> = { l: "text-left", r: "text-right", c: "text-center" };
const SORTED_HEAD = "bg-secondary/[0.06] text-secondary dark:bg-secondary/30 dark:text-foreground";
const SORTED_CELL = "bg-secondary/[0.06] font-semibold text-secondary dark:bg-secondary/30 dark:text-foreground";
export const SEP = "border-l border-border/70";

/**
 * The column header recipe: Inter 11px bold, muted, on the light band, the text in Title Case as written (never
 * uppercase, never letter-spaced). Th draws it with the card-edge padding; a table that sets its own first and last
 * padding (the hosted league history tables, whose cells line up with their Bebas heads) uses the class itself.
 */
export const kTh = "whitespace-nowrap border-b border-border bg-card px-2.5 py-2 text-[11px] font-bold text-muted-foreground";

/** kTh over a hand-built table whose cells pad px-2 (the hosted league history tables), so each header's edge sits
 *  on its column's edge; a right-aligned number lines up with the header above it. */
export const kThTight = cn(kTh, "px-2");

/** Column header. Numbers right-align (the default); pass `align="l"` for names. `onSort` makes it a sort button. */
export function Th({
  align = "r", sep, sorted, onSort, sticky, className, children, ...rest
}: Omit<ComponentPropsWithoutRef<"th">, "align"> & { align?: Align; sep?: boolean; sorted?: "asc" | "desc" | null | false; onSort?: () => void; sticky?: boolean }) {
  const arrow = sorted ? <span className="ml-1 text-[9px]" aria-hidden>{sorted === "asc" ? "▲" : "▼"}</span> : null;
  return (
    <th
      scope="col"
      aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
      className={cn(
        kTh, EDGE, ALIGN[align], sep && SEP, sorted && SORTED_HEAD, sticky && "sticky left-0 z-[2] shadow-[1px_0_0_hsl(var(--border))]", className,
      )}
      {...rest}
    >
      {onSort ? (
        <button type="button" onClick={onSort} className="inline-flex items-center font-bold hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          {children}{arrow}
        </button>
      ) : (
        <>{children}{arrow}</>
      )}
    </th>
  );
}

/** Solid (not see-through) pale green, so a frozen team cell hides what scrolls under it. */
export const MINE_BG = "!bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]";

/** A body row: hairline, light stripe on every other row, pale green when it is the viewer's team. */
export function Tr({ mine, dim, className, children, ...rest }: ComponentPropsWithoutRef<"tr"> & { mine?: boolean; dim?: boolean }) {
  return (
    <tr className={cn("border-b border-border/70 bg-background even:bg-card", mine && MINE_BG, dim && "opacity-50", rest.onClick && "cursor-pointer hover:bg-primary/5", className)} {...rest}>
      {children}
    </tr>
  );
}

/* ── The board band (the /projections board, the draft room's player table) ── */

/** A header cell in the navy band: 40px, 12px semibold, the text in Title Case as written. The row carries the navy
 *  (`bg-secondary text-secondary-foreground`). */
export const BAND_TH = "h-10 whitespace-nowrap px-2.5 align-middle text-[12px] font-semibold last:pr-4 md:last:pr-5";
/** The sorted column inside the navy band: a lighter navy, as the rankings board's group header. */
export const BAND_SORTED = "bg-[hsl(215,42%,30%)] dark:bg-[hsl(215,30%,42%)]";
export const ROW_HOVER = "hover:bg-[color-mix(in_srgb,hsl(var(--secondary))_6%,hsl(var(--background)))]";
export const ROW_HL_BAR = "shadow-[inset_3px_0_0_hsl(var(--primary))]";

/** A sort button inside a band header, and its ▲ / ▼ arrow (a header that holds two sorts uses them directly). */
export const BAND_SORT_BTN = "inline-flex items-center font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";
export function SortArrow({ dir }: { dir: "asc" | "desc" | null | false | undefined }) {
  return dir ? <span className="ml-1 text-[9px]" aria-hidden>{dir === "asc" ? "▲" : "▼"}</span> : null;
}

/** A column header in the navy band. Numbers right-align (the default); `onSort` makes it a sort button with the
 *  ▲ / ▼ arrow, and the sorted column takes the lighter navy. */
export function BandTh({
  align = "r", sorted, onSort, className, children, ...rest
}: Omit<ComponentPropsWithoutRef<"th">, "align"> & { align?: "l" | "r"; sorted?: "asc" | "desc" | null | false; onSort?: () => void }) {
  const arrow = <SortArrow dir={sorted} />;
  return (
    <th scope="col" aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
      className={cn(BAND_TH, align === "r" ? "text-right" : "text-left", sorted && BAND_SORTED, className)} {...rest}>
      {onSort ? (
        <button type="button" onClick={onSort} className={BAND_SORT_BTN}>
          {children}{arrow}
        </button>
      ) : (
        <>{children}{arrow}</>
      )}
    </th>
  );
}

/** A data cell. Numbers right-align (the default). `tone` colors a gain or loss; `tint` is a tierTint class. */
export function Td({
  align = "r", sep, sorted, muted, bold, tone, tint, wrap, className, children, ...rest
}: Omit<ComponentPropsWithoutRef<"td">, "align"> & { align?: Align; sep?: boolean; sorted?: boolean; muted?: boolean; bold?: boolean; tone?: "pos" | "neg" | null; tint?: string | null; wrap?: boolean }) {
  return (
    <td
      className={cn(
        "h-9 px-2.5", EDGE, ALIGN[align], !wrap && "whitespace-nowrap", sep && SEP, muted && "text-muted-foreground", bold && "font-semibold",
        tone === "pos" && "font-semibold text-success", tone === "neg" && "font-semibold text-destructive", tint, sorted && SORTED_CELL, className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}

/** A team name: semibold, never clipped (wraps); bold green on the viewer's row. */
export function TeamTd({ mine, sticky, className, children, ...rest }: ComponentPropsWithoutRef<"td"> & { mine?: boolean; sticky?: boolean }) {
  return (
    <td
      className={cn(
        "h-9 min-w-[130px] px-2.5 text-left leading-tight [overflow-wrap:anywhere]", EDGE, mine ? "font-bold text-primary" : "font-semibold",
        sticky && "sticky left-0 z-[1] bg-inherit shadow-[1px_0_0_hsl(var(--border))]", className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}

/** The cell that holds a PlayerLine; it makes the row 46px. */
export function PlayerTd({ className, children, ...rest }: ComponentPropsWithoutRef<"td">) {
  return <td className={cn("h-[46px] px-2.5 text-left", EDGE, className)} {...rest}>{children}</td>;
}

/** Player name over team badge, positions and status tags. The name stays on one line and is never clipped.
 *  `dense`: on phones, a 12.5px name over a 10.5px team line (a 36px row), for boards that show many stat columns.
 *  `club`: where a player no MLB club holds plays, as the server sends it; the badge prints it in place of the team. */
export function PlayerLine({ name, team, club, sport, sub, tags, dense }: { name: ReactNode; team?: string | null; club?: string | null; sport?: "baseball" | "football"; sub?: ReactNode; tags?: ReactNode; dense?: boolean }) {
  return (
    <div className="min-w-0 text-[13px]">
      <div className={cn("whitespace-nowrap font-semibold leading-[19px] text-primary", dense && "max-sm:text-[12.5px] max-sm:leading-[15px]")}>{name}</div>
      {(team || sub || tags) && (
        <div className={cn("flex items-center gap-1.5 whitespace-nowrap text-[11px] leading-4 text-muted-foreground", dense && "max-sm:gap-1 max-sm:text-[10.5px] max-sm:leading-[14px]")}>
          {team && <TeamBadge team={team} club={club} sport={sport} />}
          {sub}
          {tags}
        </div>
      )}
    </div>
  );
}

/** A grey dash for a value that does not exist. */
export function Dash() {
  return <span className="text-muted-foreground/60">-</span>;
}

/* ── Small parts ──────────────────────────────────────────────────────── */

export type TagTone = "il" | "dtd" | "prospect" | "minors" | "green" | "amber" | "red" | "navy" | "neutral";
const TAG_TONE: Record<TagTone, string> = {
  il: "bg-destructive text-white",
  dtd: "bg-amber-600 text-white",
  prospect: "bg-orange-500 text-white",
  minors: "bg-purple-600 text-white",
  green: "bg-primary/10 text-primary",
  amber: "bg-warning/15 text-warning",
  red: "bg-destructive/10 text-destructive",
  navy: "bg-secondary/10 text-secondary dark:bg-secondary/40 dark:text-foreground",
  neutral: "bg-muted text-muted-foreground",
};

/** The one tag shape: a small rectangle. `sm` sits on a player's team line; `md` stands alone (verdicts, league type). */
export function Tag({ tone = "neutral", size = "sm", className, children, ...rest }: ComponentPropsWithoutRef<"span"> & { tone?: TagTone; size?: "sm" | "md" }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded font-bold leading-none",
        size === "sm" ? "h-4 px-1 text-[10px]" : "h-5 px-1.5 text-[11px]", TAG_TONE[tone], className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}

/** The one view toggle: a bordered rectangle, navy when active. `itemClassName` tightens the items for a narrow
 *  column (the projections sidebar lays three across 268px); `label` names the group for screen readers and an
 *  item's `testId` marks it for tests. `active` is null when no item is the current one (Pick Your Sources' quick
 *  picks, with the slider between two of them), and an item can be `disabled`. */
export function Seg<T extends string>({ items, active, onChange, className, itemClassName, label }: { items: readonly { key: T; label: ReactNode; testId?: string; disabled?: boolean }[]; active: T | null; onChange: (k: T) => void; className?: string; itemClassName?: string; label?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn("inline-flex flex-wrap rounded-md border border-border bg-background p-[3px]", className)}>
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="tab"
          aria-selected={it.key === active}
          onClick={() => onChange(it.key)}
          disabled={it.disabled}
          data-testid={it.testId}
          className={cn(
            "whitespace-nowrap rounded px-2.5 py-1 text-[12px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
            it.key === active ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground",
            it.disabled && "cursor-not-allowed opacity-40",
            itemClassName,
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** The one stat tile: a big Bebas value over a Title Case label. */
export function StatTile({ value, label, sub, className }: { value: ReactNode; label: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-[9px] border border-border bg-background px-3 py-2.5", className)}>
      <div className="font-display text-[26px] leading-none tabular-nums text-secondary dark:text-foreground">{value}</div>
      <div className="mt-1 text-[11.5px] leading-tight text-muted-foreground">{label}</div>
      {sub && <div className="text-[11px] leading-tight text-muted-foreground/80">{sub}</div>}
    </div>
  );
}

/** The one notice strip (sync failed, reconnect, a setting that could not be read). */
export function Notice({ tone = "warning", title, children, action, className }: { tone?: "warning" | "info" | "error"; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const toneCls = tone === "warning" ? "border-warning/40 bg-warning/[0.08]" : tone === "error" ? "border-destructive/40 bg-destructive/[0.06]" : "border-primary/30 bg-primary/[0.05]";
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[9px] border px-3.5 py-2.5 text-[13px]", toneCls, className)}>
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-[12px] leading-snug text-muted-foreground">{children}</div>}
      </div>
      {action}
    </div>
  );
}

/** One grey sentence inside the card: what will show up here and when. */
export function Empty({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("py-6 text-[13px] text-muted-foreground", PAD, className)}>{children}</p>;
}

/** Grey bars at the real row height, so the page does not jump when the data lands. */
export function LoadingRows({ rows = 6, tall }: { rows?: number; tall?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("flex items-center border-b border-border/70", PAD, tall ? "h-[46px]" : "h-9", i % 2 === 1 && "bg-card")}>
          <div className="h-3 animate-pulse rounded bg-muted" style={{ width: `${68 - ((i * 13) % 31)}%` }} />
        </div>
      ))}
    </div>
  );
}

/** A failed load is not an empty league: one sentence and a retry. */
export function LoadFail({ what = "This section", onRetry }: { what?: string; onRetry?: () => void }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 py-4 text-[13px]", PAD)} data-testid="section-load-error">
      <span>{what} did not load.</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="h-8 rounded-md border border-border bg-background px-3 text-[12px] font-bold hover:bg-card">
          Try Again
        </button>
      )}
    </div>
  );
}

/* ── Teams: the name and its manager, never a circle ──────────────────── */

/**
 * How a team is marked: a hosted league draws its team circle ("avatar", the default), a
 * synced league never does ("none"): hosts' team images are not brought over, so a team is its name with the
 * manager's name under it. The hosted parts the look reuses (MatchupRows, MoveCard, MatchupHead, StandingsGrid,
 * TeamCard, TeamBlock) read this; with no provider they render exactly as they always have.
 */
export type TeamMarks = "avatar" | "none";
interface TeamMarksValue { marks: TeamMarks; managerOf: (teamId: string) => string | null }
const noManager = () => null;
const TeamMarksContext = createContext<TeamMarksValue>({ marks: "avatar", managerOf: noManager });

/** Sets how the parts below mark a team. `managerOf` names a team's manager where the host stores one, else null. */
export function TeamMarksProvider({ marks, managerOf, children }: { marks: TeamMarks; managerOf?: (teamId: string) => string | null; children: ReactNode }) {
  const value = useMemo(() => ({ marks, managerOf: managerOf ?? noManager }), [marks, managerOf]);
  return <TeamMarksContext.Provider value={value}>{children}</TeamMarksContext.Provider>;
}

/** The team marks in force: "avatar" with no manager names outside a provider. */
export function useTeamMarks(): TeamMarksValue {
  return useContext(TeamMarksContext);
}

/**
 * A team as the synced league shows it: the name (semibold, bold green on the viewer's team) with the manager in
 * muted 12px under it, or after it on the same line when `tight`. No manager draws nothing. `sub` is a line under
 * both (a record). Wraps, never clips.
 */
export function TeamLine({ name, manager, mine, tight, sub }: { name: ReactNode; manager?: string | null; mine?: boolean; tight?: boolean; sub?: ReactNode }) {
  const mgr = manager ? manager.trim() : "";
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <div className={cn("text-[13px] leading-tight md:text-[14px]", mine ? "font-bold text-primary" : "font-semibold")}>
        {name}
        {tight && mgr && <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">{mgr}</span>}
      </div>
      {!tight && mgr && <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{mgr}</div>}
      {sub != null && sub !== "" && <div className="text-[11px] leading-snug text-muted-foreground">{sub}</div>}
    </div>
  );
}
