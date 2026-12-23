/**
 * The one phone player row:
 * the shell the dynasty roster rows use (PhoneRoster.tsx), lifted out so the
 * One and Done screens read the same way. A row is a position bubble, the
 * name, the team badge and positions, a lineup mark and the game line on the
 * right, a value on the far right, and one menu button in place of a stack of
 * small buttons. Under it, on its own full-width line, a StatBand: a bold
 * label row over a value row on the roster's column weights, so the lead
 * cell (H/AB or IP) and the ratio stats get more room than a count.
 *
 * The menu opens a RowMenuSheet, the same sheet the roster's row menu uses:
 * a Bebas label over a one-line explanation per action.
 */
import type { ReactNode } from "react";
import { Check, MoreHorizontal, X } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { PlayerName } from "./PlayerCard";
import { GameLine } from "./LineupMark";
import { Sheet } from "./Sheet";
import { HIT, fmtPts } from "./AppShell";
import { fmtStat } from "./numbers";
import { colWeight, catLabel, orderCats } from "./rosterRow";

/** Position bubble: green for hitters, navy for pitchers. 28px in a list row, 36px on a pick card. */
export function PosBubble({ pos, pitcher, size = 28 }: { pos: string; pitcher: boolean; size?: 28 | 36 }) {
  return (
    <div className={`flex shrink-0 items-center justify-center rounded-full font-bold ${size === 36 ? "h-9 w-9 text-[12px]" : "h-7 w-7 text-[11px]"} ${pitcher ? "bg-secondary/10 text-secondary" : "bg-primary/15 text-primary"}`}>
      {pos}
    </div>
  );
}

/** The lineup mark from the roster row (LineupMark.tsx), for payloads that only know confirmed or not. */
export function ConfirmedMark({ pitcher, confirmed }: { pitcher: boolean; confirmed: boolean | null | undefined }) {
  if (confirmed == null) return null;
  if (confirmed) {
    return (
      <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-none text-primary-foreground" title={pitcher ? "Probable starter" : "In the lineup"} aria-label={pitcher ? "Probable starter" : "In the lineup"}>
        {pitcher ? "P" : <Check className="h-3 w-3" strokeWidth={3} />}
      </span>
    );
  }
  return <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-destructive text-white" title={pitcher ? "Not the probable" : "Not in the lineup"} aria-label={pitcher ? "Not the probable" : "Not in the lineup"}><X className="h-3 w-3" strokeWidth={3} /></span>;
}

/** The 28px row menu button (the roster row's "Options for" button). */
export function MenuButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" data-no-touch-target="" onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={label} className={`${HIT} flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground`}>
      <MoreHorizontal className="h-4 w-4" />
    </button>
  );
}

export function PhonePlayerRow({ id, name, nameExtra, team, positions, pos, pitcher, game, sub, mark, right, onMenu, menuLabel, size = "sm", nameTone, dim, pad, children }: {
  id: string;
  name: ReactNode;
  /** Something after the name on its line: the saved star. */
  nameExtra?: ReactNode;
  team?: string | null;
  positions?: string;
  /** What the bubble says when it is not the first position: the roster slot (BN, IR) on a by-round row. */
  pos?: string;
  pitcher: boolean;
  /** A game the GameLine understands: { home, opp, start, status, live, final, score }. */
  game?: any;
  /** Replaces the game line on the right of the second line ("used Sep 3 · 14.5 pts"). */
  sub?: ReactNode;
  /** The lineup mark beside the game line. */
  mark?: ReactNode;
  /** The value on the far right: points, a projection, a rank. */
  right?: ReactNode;
  onMenu?: () => void;
  menuLabel?: string;
  /** "lg" is the pick card (36px bubble, 15px name); "sm" the list row. */
  size?: "sm" | "lg";
  /** Name color: the roster paints names primary; a list row keeps them foreground. */
  nameTone?: "primary" | "foreground" | "muted";
  dim?: boolean;
  /** Side padding for the band; a desktop card passes its own (px-3.5, px-6). */
  pad?: string;
  /** Anything under the player band, a StatBand as a rule. */
  children?: ReactNode;
}) {
  const lg = size === "lg";
  const tone = nameTone === "muted" ? "text-muted-foreground" : nameTone === "foreground" ? "text-foreground" : "text-primary";
  const nameText = typeof name === "string" ? name : undefined;
  return (
    <div className={dim ? "opacity-50" : ""}>
      <div className={`flex items-center gap-2.5 ${lg ? `${pad ?? "px-3"} pt-2 pb-1` : `${pad ?? "px-4"} py-1.5`}`}>
        <PosBubble pos={pos || positions?.split(",")[0]?.trim() || (pitcher ? "P" : "UT")} pitcher={pitcher} size={lg ? 36 : 28} />
        <div className="min-w-0 flex-1">
          <div className={`flex min-w-0 items-center gap-1 leading-[1.15] ${lg ? "text-[15px] font-bold" : "text-[13.5px] font-semibold"} ${tone}`}>
            {nameText ? <PlayerName id={id} name={nameText} className={`truncate ${HIT}`} noTouchTarget /> : <span className="min-w-0 truncate">{name}</span>}
            {nameExtra}
          </div>
          <div className="flex min-w-0 items-center gap-x-1.5 text-[11px] leading-[1.15] text-muted-foreground">
            {team && <TeamBadge team={team} />}
            {positions && <span className="shrink-0 whitespace-nowrap">{positions}</span>}
            <span className="ml-auto inline-flex min-w-0 items-center gap-1.5 pl-1">
              {mark}
              {sub !== undefined ? <span className="min-w-0 truncate">{sub}</span> : <span className="min-w-0 truncate"><GameLine g={game ?? null} /></span>}
            </span>
          </div>
        </div>
        {right}
        {onMenu && <MenuButton label={menuLabel ?? `Options for ${nameText ?? "player"}`} onClick={onMenu} />}
      </div>
      {children}
    </div>
  );
}

/** Category keys as a One and Done league scores them, printed the way the shell prints them. */
export const scoreCatLabel = (c: string): string => {
  const k = String(c).toUpperCase();
  if (k === "K_B" || k === "K_P") return "K";
  if (k === "BB_P") return "BB";
  if (k === "H_P") return "H";
  if (k === "CS_B") return "CS";
  if (k === "OUTS") return "Outs";
  return catLabel(c);
};

/**
 * The stat line under a row: a bold label row over a value row, the lead
 * cell left-aligned, the rest right-aligned (the roster's look) or every
 * cell centered with the matchup grid's rules (the team page's totals look).
 * Past ten columns the band splits in two so nothing scrolls sideways.
 */
export function StatBand({ cols, vals, look = "row", tone = "text-foreground", pad = "px-4 pb-1.5", wrapAt = 10 }: {
  cols: string[];
  vals: string[];
  look?: "row" | "grid";
  tone?: string;
  pad?: string;
  /** Past this many columns the band splits in two. Ten columns (the season line) stay on one row, denser. */
  wrapAt?: number;
}) {
  const wrap = cols.length > wrapAt;
  // The season line's ten cells stay on ONE row on a phone too. Past eight columns the band goes
  // dense: smaller type, a tighter gap, and the lead cell ("133/519") takes the room the counting cells give up.
  const dense = !wrap && cols.length > 8;
  const weight = (x: string, lead: boolean) => (dense ? (lead ? 1.9 : colWeight(x) >= 1.3 ? 1.2 : 0.85) : colWeight(x, lead));
  const per = wrap ? Math.ceil(cols.length / 2) : cols.length;
  const parts = wrap ? [[0, per], [per, cols.length]] : [[0, cols.length]];
  const dim = (v: string) => v === "0" || v === "0.0" || v === "-" || v === "0/0" || v === "-/-";
  return (
    <div className={pad}>
      {parts.map(([a, b], k) => {
        const c = cols.slice(a, b);
        const v = vals.slice(a, b);
        const grid = { gridTemplateColumns: c.map((x, i) => `minmax(0, ${weight(x, k === 0 && i === 0)}fr)`).join(" ") };
        const align = (i: number) => (look === "grid" ? (k === 0 && i === 0 ? "text-left" : "text-center") : k === 0 && i === 0 ? "text-left" : "text-right");
        return (
          <div key={k} className={k === 0 ? "" : "mt-1"}>
            <div className={`grid ${dense ? "gap-x-0.5 text-[9px]" : "gap-x-1 text-[10px]"} font-bold text-muted-foreground ${look === "grid" ? "border-b-2 border-border pb-1" : ""}`} style={grid}>
              {c.map((x, i) => <span key={x + i} className={align(i)}>{x}</span>)}
            </div>
            <div className={`grid ${dense ? "gap-x-0.5" : "gap-x-1"} tabular-nums ${look === "grid" ? `border-b border-border/70 ${dense ? "text-[11px]" : "text-[12px]"}` : `${dense ? "text-[11px]" : "text-[12.5px]"} leading-tight`} ${tone}`} style={grid}>
              {v.map((x, i) => <span key={i} className={`${align(i)} ${look === "grid" ? "py-1.5" : ""} ${dim(x) ? "text-muted-foreground/60" : ""}`}>{x}</span>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A One and Done line: H/AB or IP first, then the categories the league
 * weights, in the weights' order, singles folded into H/AB. Values come from
 * a StatLine (the ledger's keys), a dash pair before the player has played.
 */
export function scoreLine(slot: "H" | "P", weights: Record<string, number> | undefined, box: Record<string, number | null | undefined> | null | undefined): { cols: string[]; vals: string[] } {
  // Singles fold into H/AB and innings are the pitcher's lead cell, so neither repeats as a column; the rest in the site's order.
  const keys = orderCats(Object.keys(weights ?? {}).filter((k) => k !== "1B" && k !== "OUTS" && k !== "IP"), slot);
  const cols = [slot === "H" ? "H/AB" : "IP", ...keys.map(scoreCatLabel)];
  if (!box) return { cols, vals: cols.map((c, i) => (i === 0 && slot === "H" ? "-/-" : "-")) };
  const n = (k: string) => Number(box[k] ?? 0);
  // The ledger counts innings as outs, so IP comes from OUTS when it is there.
  const lead = slot === "H" ? `${n("H")}/${n("AB")}` : fmtStat("IP", box.IP ?? (box.OUTS != null ? Number(box.OUTS) / 3 : 0));
  return { cols, vals: [lead, ...keys.map((k) => fmtStat(k, n(k)))] };
}

/**
 * The regular-season line under a One and Done row: year-to-date
 * stats, never a projection, in the roster row's shape. H/AB or IP leads, the
 * counting stats follow, the ratios close: AVG, OBP, SLG for a hitter, ERA,
 * WHIP and K/9 for a pitcher. Values come from the row's `season` (the value
 * lines, server oadSeason.ts); a dash pair when the year has nothing on him.
 */
export const SEASON_COLS: Record<"H" | "P", { key: string; label: string }[]> = {
  H: [{ key: "R", label: "R" }, { key: "HR", label: "HR" }, { key: "RBI", label: "RBI" }, { key: "SB", label: "SB" }, { key: "BB", label: "BB" }, { key: "K_B", label: "K" }, { key: "AVG", label: "AVG" }, { key: "OBP", label: "OBP" }, { key: "SLG", label: "SLG" }],
  P: [{ key: "K_P", label: "K" }, { key: "W", label: "W" }, { key: "QS", label: "QS" }, { key: "SV", label: "SV" }, { key: "HLD", label: "HLD" }, { key: "ER", label: "ER" }, { key: "ERA", label: "ERA" }, { key: "WHIP", label: "WHIP" }, { key: "K9", label: "K/9" }],
};
export function seasonLine(slot: "H" | "P", season: Record<string, number | null | undefined> | null | undefined): { cols: string[]; vals: string[] } {
  const cols = [slot === "H" ? "H/AB" : "IP", ...SEASON_COLS[slot].map((c) => c.label)];
  if (!season) return { cols, vals: cols.map((_, i) => (i === 0 && slot === "H" ? "-/-" : "-")) };
  const lead = slot === "H" ? `${Number(season.H ?? 0)}/${Number(season.AB ?? 0)}` : fmtStat("IP", season.IP ?? 0);
  return { cols, vals: [lead, ...SEASON_COLS[slot].map((c) => fmtStat(c.key === "K9" ? "K9" : c.key, season[c.key]))] };
}
/**
 * The band under a row for the season line: one row of ten, dense on a phone. `look="grid"` is the
 * team page's day-totals grid, labels over a heavy rule and centered values under a light one, the way the
 * dynasty team page and the matchup page read; the phone screens use it.
 */
/**
 * Today's Picks right side: points and how many members picked him, each in a fixed-width
 * column so every row's numbers line up. A final shows Points; a game in progress So Far; not started a dash.
 */
export function PickedByCols({ points, livePoints, count }: { points: number | null | undefined; livePoints: number | null | undefined; count: number }) {
  const pts = points != null ? points : livePoints;
  return (
    <div className="flex shrink-0 items-start text-right">
      <div className="w-14">
        <div className="text-sm font-bold tabular-nums">{pts != null ? fmtPts(pts) : "-"}</div>
        <div className="text-[10px] text-muted-foreground">{points != null ? "Points" : livePoints != null ? "So Far" : "Points"}</div>
      </div>
      <div className="w-14">
        <div className="text-sm font-bold tabular-nums">{count}</div>
        <div className="text-[10px] text-muted-foreground">Picked By</div>
      </div>
    </div>
  );
}

export function SeasonBand({ slot, season, pad, tone, look = "row" }: { slot: "H" | "P"; season: Record<string, number | null | undefined> | null | undefined; pad?: string; tone?: string; look?: "row" | "grid" }) {
  const l = seasonLine(slot, season);
  return <StatBand cols={l.cols} vals={l.vals} pad={pad} tone={tone} look={look} />;
}

export type RowMenuRow = { key: string; label: string; sub: string; tone?: string };

/** The row menu's choices. `hasMore`: the menu offers something besides them, so an empty list says nothing. */
export function RowMenuRows<K extends string>({ rows, onAct, hasMore = false }: { rows: (RowMenuRow & { key: K })[]; onAct: (k: K) => void; hasMore?: boolean }) {
  return (
    <div className="-mx-2">
      {rows.map((r) => (
        <button key={r.key} type="button" onClick={() => onAct(r.key)} className="flex min-h-14 w-full items-center gap-3 border-b border-border/70 px-2 py-2 text-left last:border-b-0">
          <span className="min-w-0 flex-1">
            <span className={`block font-display text-[18px] leading-none ${r.tone ?? ""}`}>{r.label}</span>
            <span className="mt-0.5 block text-[12px] text-muted-foreground">{r.sub}</span>
          </span>
        </button>
      ))}
      {rows.length === 0 && !hasMore && <div className="px-2 py-3 text-[13px] text-muted-foreground">Nothing to do with this player right now.</div>}
    </div>
  );
}

/** The row menu sheet: what the roster row opens from its menu button, for any row. */
export function RowMenuSheet({ title, sub, rows, onAct, onClose }: { title: string; sub?: ReactNode; rows: RowMenuRow[]; onAct: (k: string) => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      {sub && <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">{sub}</div>}
      <RowMenuRows rows={rows} onAct={onAct} />
    </Sheet>
  );
}

/** A GameLine-shaped game from a One and Done board row or day game, so the row paints it like the roster does. */
export function oadGame(g: { home?: boolean; opp?: string | null; start?: string | null; status?: string | null; round?: string | null; live?: boolean; final?: boolean; score?: any; gameScore?: any } | null | undefined): any {
  if (!g) return null;
  const status = String(g.status ?? "Scheduled");
  const final = /^(Final|Game Over|Completed Early)/i.test(status);
  const upcoming = status === "Scheduled" || status === "Pre-Game" || /^Warmup/i.test(status);
  const off = /^(Postponed|Cancelled|Canceled|Suspended)/i.test(status);
  return { home: !!g.home, opp: g.opp ?? null, start: g.start ?? null, status, final: g.final ?? final, live: g.live ?? (!final && !upcoming && !off), score: g.gameScore ?? (g.score && typeof g.score === "object" ? g.score : null), round: g.round ?? null };
}
