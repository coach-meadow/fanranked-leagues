/**
 * The phone standings grid every format shares: the
 * grid One and Done built and the dynasty league took. Fixed number columns
 * so the team name gets the room and wraps rather than cuts, bold labels over
 * a heavy rule, the viewer's row tinted, and the leader in each number column
 * marked with a light green cell. The caller says which columns lead.
 */
import type { ReactNode } from "react";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Avatar, rowKeys } from "./AppShell";
import { seatInitials } from "./draftTab";
import { TeamLine, useTeamMarks } from "@/components/leagues/look/kit";

export interface StandingsHead { label: ReactNode; align?: "left" | "right" }
export interface StandingsRow { key: string; me?: boolean; onClick?: () => void; cells: ReactNode[]; /** drawn after the row: the playoff line */ after?: ReactNode;
  /** Speed pass: prefetch handlers for the screen the row opens. */
  intent?: { onPointerEnter?: () => void; onPointerDown?: () => void; onFocus?: () => void } }

/** A number cell: right-aligned, tabular, the column leader on the green tint in bold. */
export function standCell(text: string, lead: boolean, cls = "text-[12.5px]"): ReactNode {
  return <span className={`flex items-center justify-end self-stretch py-2 tabular-nums ${cls} ${lead ? "bg-primary/[0.08] font-bold text-primary" : ""}`}>{text}</span>;
}

/** A muted number cell that never leads (games back, a count). */
export function standMuted(text: string): ReactNode {
  return <span className="flex items-center justify-end self-stretch py-2 text-[12.5px] tabular-nums text-muted-foreground">{text}</span>;
}

/** The team's picture in a standings row: the uploaded logo, else the team's initials. Nothing under
 *  the synced league look's "none" marks, which never draws a team circle.
 */
export function StandingsLogo({ name, logo, size, teamId }: { name: string; logo: string | null; size: number; /** rings the reigning champion */ teamId?: string | null }) {
  const { marks } = useTeamMarks();
  if (marks === "none") return null;
  return <Avatar text={seatInitials(name)} src={logo} size={size} title={name} teamId={teamId} />;
}

/** The name cell of standName: the name, with the team's picture when `logo` is given; under "none" marks the name
 *  with its manager under it and no picture. */
function StandNameCell({ name, me, logo, teamId }: { name: string; me: boolean; logo?: string | null; teamId?: string | null }) {
  const { marks, managerOf } = useTeamMarks();
  if (marks === "none") {
    return <span className="min-w-0 py-1.5"><TeamLine name={name} manager={teamId ? managerOf(teamId) : null} mine={me} /></span>;
  }
  const text = <span className={`min-w-0 py-1.5 text-[12.5px] leading-[1.15] [overflow-wrap:anywhere] ${me ? "font-bold text-primary" : "font-semibold"}`}>{name}</span>;
  return logo === undefined ? text : <span className="flex min-w-0 items-center gap-2"><StandingsLogo name={name} logo={logo} size={22} teamId={teamId} />{text}</span>;
}

/** The rank and the name, the first two cells of every row. Pass `logo` (null for none uploaded) to show the team's picture; `inField` marks a team in the playoffs today (division standings); `teamId` names its manager under "none" marks. */
export function standName(rank: number | string, name: string, me: boolean, logo?: string | null, inField = false, teamId?: string | null): ReactNode[] {
  return [
    <span key="n" className={`text-[12px] tabular-nums ${inField ? "font-bold text-primary" : "text-muted-foreground"}`}>{rank}</span>,
    <StandNameCell key="name" name={name} me={me} logo={logo} teamId={teamId} />,
  ];
}

export function StandingsGrid({ cols, head, rows, groups, pad = "px-4", note }: {
  /** The grid template: "20px minmax(0,1fr) 52px 40px". */
  cols: string;
  head: StandingsHead[];
  rows?: StandingsRow[];
  /** Rows in labelled groups (divisions); `rows` when there is one group. */
  groups?: { label: string | null; rows: StandingsRow[] }[];
  pad?: string;
  /** The legend under the rows. */
  note?: ReactNode;
}) {
  const gs = groups ?? [{ label: null, rows: rows ?? [] }];
  return (
    <>
      <div className={`border-b-2 border-border ${pad} pb-1 pt-1`}>
        <div className="grid gap-x-1.5 text-[10px] font-bold text-muted-foreground" style={{ gridTemplateColumns: cols }}>
          {head.map((h, i) => <span key={i} className={h.align === "right" ? "text-right" : ""}>{h.label}</span>)}
        </div>
      </div>
      {gs.map((g) => (
        <div key={g.label ?? "all"}>
          {g.label && <div className={`${pad} pb-0.5 pt-2 text-[11px] font-bold text-muted-foreground`}>{g.label}</div>}
          {g.rows.map((r, i) => (
            <Fragment key={r.key}>
            <div {...(r.onClick ? rowKeys(r.onClick) : {})} {...(r.onClick ? r.intent : {})} className={`grid items-center gap-x-1.5 border-b border-border/70 ${pad} ${r.onClick ? "cursor-pointer" : ""} ${r.me ? "bg-primary/10" : i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
              {r.cells}
            </div>
            {r.after}
            </Fragment>
          ))}
        </div>
      ))}
      {note && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{note}</div>}
    </>
  );
}

export interface PhoneStandingsRow {
  key: string;
  rank: number | string;
  name: string;
  me?: boolean;
  /** Under the record: the last five weeks as dots (null in a league with no weekly results). */
  dots?: ReactNode;
  /** The numbers under the name, one per `band` label. */
  band: ReactNode[];
  /** The far-right number: the record (or points). */
  value: ReactNode;
  onClick?: () => void;
  intent?: StandingsRow["intent"];
  /** Drawn after the row: the playoff line. */
  after?: ReactNode;
  /** The team's uploaded picture (null for none, which shows its initials); leave out to show no picture. */
  logo?: string | null;
  /** In the playoffs today: the rank goes bold green (division standings, where one line cannot cut across the groups). */
  inField?: boolean;
  /** The team's id, for its manager's name under the synced league look's "none" marks (slice A1, Nov 22 2026). */
  teamId?: string | null;
}

/**
 * One line of text that never wraps and never clips: it starts at `max` px and steps down by half a
 * pixel until it fits its box, to `min`. A name still too wide at `min` wraps rather than lose letters.
 */
function FitLine({ text, max = 15, min = 11, className = "" }: { text: string; max?: number; min?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState(max);
  const [wrap, setWrap] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      let px = max;
      el.style.whiteSpace = "nowrap";
      el.style.fontSize = `${px}px`;
      while (px > min && el.scrollWidth > el.clientWidth + 0.5) { px -= 0.5; el.style.fontSize = `${px}px`; }
      const over = el.scrollWidth > el.clientWidth + 0.5;
      setSize(px); setWrap(over);
      el.style.whiteSpace = over ? "normal" : "nowrap";
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, max, min]);
  return <span ref={ref} className={`block min-w-0 overflow-hidden leading-[18px] [overflow-wrap:anywhere] ${className}`} style={{ fontSize: size, whiteSpace: wrap ? "normal" : "nowrap" }}>{text}</span>;
}

/**
 * The phone standings: rank; the team name on one line (a long name steps down
 * a size, never wraps or clips) with the small numbers (Pct, GB, Moves, FAAB or Waiver) centered on an even band under
 * it; and the record with the last five weeks as dots under it at the far right, so a long name never moves the dots.
 * The band's labels head the list on the same grid, centered over their numbers; a league with more band numbers than
 * fit wraps the band onto a second line in the head and the rows alike. Named groups each
 * open with their own band: the name in the title font over the same labels, so a long list never loses its head.
 */
export function PhoneStandingsList({ band, valueLabel, rows, groups, pad = "px-4", note }: {
  band: string[];
  valueLabel: string;
  rows?: PhoneStandingsRow[];
  groups?: { label: string | null; rows: PhoneStandingsRow[] }[];
  pad?: string;
  note?: ReactNode;
}) {
  const gs = groups ?? [{ label: null, rows: rows ?? [] }];
  const { marks, managerOf } = useTeamMarks();
  const cols = "22px minmax(0,1fr) 100px";
  const bandGrid = { gridTemplateColumns: `repeat(${Math.min(band.length, 4)}, minmax(0, 1fr))` };
  const labels = (rule: string, cls: string) => (
    <div className={`grid items-end gap-x-2.5 ${rule}${pad} ${cls}`} style={{ gridTemplateColumns: cols }}>
      <span>#</span>
      <span className="grid gap-y-0.5 text-center" style={bandGrid}>{band.map((b) => <span key={b} className="whitespace-nowrap">{b}</span>)}</span>
      <span className="text-center">{valueLabel}</span>
    </div>
  );
  return (
    <>
      {!gs.some((g) => g.label) && labels("border-b-2 border-border ", "pb-1.5 pt-2.5 text-[11px] font-bold text-muted-foreground")}
      {gs.map((g) => (
        <div key={g.label ?? "all"}>
          {g.label && (
            <div className="border-b border-border bg-muted">
              <div className={`${pad} pt-2 font-display text-[18px] leading-5`}>{g.label}</div>
              {labels("", "pb-1.5 pt-0.5 text-[11px] font-bold text-foreground/70")}
            </div>
          )}
          {g.rows.map((r, i) => (
            <Fragment key={r.key}>
              <div {...(r.onClick ? rowKeys(r.onClick) : {})} {...(r.onClick ? r.intent : {})} className={`grid min-h-[60px] items-center gap-x-2.5 border-b border-border/70 ${pad} py-2.5 ${r.onClick ? "cursor-pointer" : ""} ${r.me ? "bg-primary/10" : i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
                <span className={`text-[13px] tabular-nums ${r.inField ? "font-bold text-primary" : "text-muted-foreground"}`}>{r.rank}</span>
                <span className="flex min-w-0 flex-col gap-1.5">
                  {marks === "none"
                    ? <TeamLine name={<FitLine text={r.name} className={r.me ? "font-bold text-primary" : "font-semibold"} />} manager={r.teamId ? managerOf(r.teamId) : null} mine={r.me} />
                    : r.logo === undefined
                    ? <FitLine text={r.name} className={r.me ? "font-bold text-primary" : "font-semibold"} />
                    : <span className="flex min-w-0 items-center gap-2"><StandingsLogo name={r.name} logo={r.logo} size={24} teamId={r.teamId} /><FitLine text={r.name} className={`flex-1 ${r.me ? "font-bold text-primary" : "font-semibold"}`} /></span>}
                  <span className="grid gap-y-0.5 text-center text-[12.5px] tabular-nums text-foreground/80" style={bandGrid}>{r.band.map((v, j) => <span key={j} className="whitespace-nowrap">{v}</span>)}</span>
                </span>
                <span className="flex flex-col items-center gap-[7px]">
                  <span className="whitespace-nowrap text-[14.5px] font-bold tabular-nums">{r.value}</span>
                  {r.dots}
                </span>
              </div>
              {r.after}
            </Fragment>
          ))}
        </div>
      ))}
      {note && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{note}</div>}
    </>
  );
}
