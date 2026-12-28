/**
 * Phone roster rows. A row is two tiers: the player band (slot, name, the
 * game, team and positions) and, under it on its own full-width line, H/AB
 * or IP plus every category the league scores.
 *
 * The Cleaner Layout:
 *  - The slot chip says whether the player can still move: dark green until his game starts (or all day with no
 *    game), white after. Tapping it opens the move sheet, which also holds what the row menu held (drop); the lock
 *    glyph and the menu button are gone.
 *  - The game reads like a scoreboard beside the name: "vs PIT 4:05 PM", "@ PIT T5 0-1", "vs PIT F 7-8".
 *  - The stat line is set like a box score: one row at 11.5px, each column as wide as its widest value or label,
 *    the space left over shared out as equal gaps. Past the phone's width (a smaller phone, or more than nine
 *    categories) the stats scroll sideways with no scroll bar, the header and rows together, while the chip, name
 *    and game stay pinned.
 *  - A "Bench and IL" label where the bench starts, and the starters' Total row closing the table.
 */
import { Fragment, useMemo, useState, type ReactNode } from "react";

import { PlayerName } from "./PlayerCard";
import { ArrowUpDown, Lock } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { SalaryBox } from "@/components/ui/salary-box";
import { posList, fmtDay, fmtTime, HIT } from "./AppShell";
import { fmtSurplus, fmtValue, fmtDollarTenths } from "./numbers";
import { usePress, PRESS_CLS } from "./usePress";
import { Sheet } from "./Sheet";
import { slotEligible, slotCount, isReserveSlot, isCustomSlotKey, slotLabel, slotCode, type CustomSlot, type RosterSlots, type SlotKey } from "@shared/hosted/rosterSlots";
import { ColumnLine, ColumnValueInput, type ShownColumn } from "./RosterColumnCells";
import { collapseOpenRows, openLabel } from "./teamFirst";
import { GOOD_TEXT, BAD_TEXT, SAVED_NOTE, SAVED_ROW } from "./tones";
import { lineupText, catLabel, gameRun, gameParts, chipState, boxRowCells, boxTotalCells, boxWidths, boxTemplate, boxMinWidth, PTS_EMPHASIS, type ScoreTone } from "./rosterRow";
import { measureBox, useFontsVersion } from "./textWidth";
import { useLeagueScoring } from "./leagueScoring";
import { catsAfterLead } from "@shared/hosted/categoryOrder";
import { SWIPE_BODY, SWIPE_HEAD, SWIPE_PINNED, useSwipeLine } from "./swipeLine";
import { LineupMark, GameLine } from "./LineupMark";
import { DropForButton, dropsTomorrow, type DropForControl } from "./AddFromTeam";
import { InjuryTagBadge } from "./InjuryTagBadge";
import { seasonValueRead } from "@shared/baseball/seasonValueRead";
import type { ValueView } from "@shared/baseball/valueViews";
import { RowMenuRows } from "./PhonePlayerRow";
import { useCommishMode } from "./CommishMode";
import { REMOVE_OVERRIDE, type OverrideOffer } from "@shared/hosted/slotOverrides";
import { OverrideConfirm, OverrideSection } from "./lazyParts";
import type { OverrideControl } from "./OverrideSteps";

export interface PhoneRow { key: string; slot: SlotKey; player: any | null }

/** Whether a row lights up as a target for the player being moved: neither is locked, it is not his own row, and the
 *  slot takes him. Both phone rosters (today's and the hosted phone's) draw their targets with it. */
export const moveTargetOk = (moving: any | null, r: PhoneRow, custom: CustomSlot[]): boolean =>
  !!moving && !moving.locked && moving.playerId !== r.player?.playerId && !r.player?.locked && slotEligible(moving, r.slot, custom);

/** A bench row: BN or a reserve spot (the line above the bench starts here). */
export const isBenchRow = (r: PhoneRow): boolean => r.slot === "BN" || isReserveSlot(r.slot);

/** One group's box score columns: the labels, each row's cells, the totals and the widths they share with the strip. */
export interface PhoneBox { labels: string[]; widths: number[]; template: string; minWidth: number; total: string[]; cells: (p: any) => string[]; /** The first column is Pts (a points league). */ points: boolean }

/**
 * The hitters' or pitchers' columns, measured over every row in the group plus the totals line, so the table and the
 * totals strip at the top of the page set the same widths.
 */
/** A column past the line on the phone's stat band: its label and each row's text. */
export interface PhoneBoxColumn { label: string; cell: (p: any) => string }
const NO_BEFORE: readonly PhoneBoxColumn[] = [];

export function usePhoneBox({ players, totals, cats, pitcher, points, projected = false, before = NO_BEFORE }: { players: any[]; totals: any; cats: string[]; pitcher: boolean; points: boolean; projected?: boolean; /** Columns after the line (the synced Stats view's Final Rank and Final $). */ before?: readonly PhoneBoxColumn[] }): PhoneBox {
  const fonts = useFontsVersion();
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const catKey = cats.join(",");
  return useMemo(() => {
    // After the H/AB or IP lead, each category once (a league that scores IP has one IP column).
    const keys = catsAfterLead(catKey ? catKey.split(",") : [], pitcher ? "P" : "H");
    const labels = [...before.map((c) => c.label), ...(points ? ["Pts"] : []), pitcher ? "IP" : "H/AB", ...keys.map((c) => catLabel(c, sctx))];
    const cells = (p: any) => [...before.map((c) => c.cell(p)), ...boxRowCells(p, keys, pitcher, points, projected)];
    const total = [...before.map(() => ""), ...boxTotalCells(totals, keys, pitcher, points, projected)];
    return phoneBoxOf(labels, cells, players, total, points);
    // `fonts` re-measures once web fonts load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players, totals, catKey, pitcher, points, projected, before, fonts, sctx]);
}

/**
 * A group's box score columns measured from its labels, each row's cells and the totals line: usePhoneBox's measure,
 * for a page that sets its own columns (the synced league look's Projections and Board, Nov 3 2026).
 */
export function phoneBoxOf(labels: string[], cells: (p: any) => string[], players: any[], total: string[], points: boolean): PhoneBox {
  const lines = [...players.map(cells), total];
  const widths = boxWidths(labels.map((label, i) => ({ label, values: lines.map((l) => l[i] ?? "") })), measureBox);
  return { labels, widths, template: boxTemplate(widths), minWidth: boxMinWidth(widths), total, cells, points };
}

/** Score tones (Versus the League's green and red), tied in gray. */
const TONE: Record<ScoreTone, string> = { up: GOOD_TEXT, down: BAD_TEXT, flat: "text-muted-foreground" };

/**
 * Offseason Mode: beside the name, his rank and league
 * dollars for the season the page shows,
 * as the desktop's Rank and $ columns read them.
 */
export function seasonValueParts(p: any, which: { kind: "earned" | "projected"; season: number | null } | null, view: ValueView = "gross"): { label: string; rank: string; dollars: string } {
  // The read (Gross, Rate or Net) applies to an earned season; a projected one carries Gross only (seasonValueRead).
  const v = seasonValueRead(p?.seasonValue, which?.kind === "earned" ? view : "gross");
  const label = !which ? "" : which.kind === "projected" ? `${which.season ?? "Next"} Proj` : `${which.season ?? "Last Season"}`;
  const dollars = v.dollars == null ? "-" : fmtDollarTenths(v.dollars);
  return { label, rank: v.rank != null ? `#${v.rank}` : "-", dollars };
}

function SeasonValueRun({ p, which }: { p: any; which: { kind: "earned" | "projected"; season: number | null } | null }) {
  const { label, rank, dollars } = seasonValueParts(p, which);
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-semibold tabular-nums text-foreground">
      {label && <span className="font-medium text-muted-foreground">{label}</span>}
      <span>{rank}</span>
      <span className="text-muted-foreground">·</span>
      <span>{dollars}</span>
    </span>
  );
}

/** The game run beside the name: the lineup mark, vs or @ and the opponent, then the time, or the inning and the score. */
function GameRun({ p, mark }: { p: any; mark: boolean }) {
  // On the IL his team's game is not his: the second line flags IL instead.
  if (p.onIl && !p.injuryTag) return null;
  const r = gameRun(p.game, fmtTime);
  if (!r) return <span className="ml-auto whitespace-nowrap text-[12px] font-medium text-muted-foreground">No game</span>;
  return (
    <span className="ml-auto inline-flex items-center gap-[5px] whitespace-nowrap text-[12px] font-semibold text-foreground">
      {mark && <LineupMark p={p} />}
      <span>{r.at} {r.opp}</span>
      {r.when && <span className="font-medium text-muted-foreground">{r.when}</span>}
      {r.inning && <span>{r.inning}</span>}
      {r.score && <span className={`tabular-nums ${r.tone ? TONE[r.tone] : ""}`}>{r.score}</span>}
    </span>
  );
}

/** The 28px navy buttons in the Hitters header: Start Active, and Optimize beside it. */
function StartActiveButton({ onClick, label = "Start Active" }: { onClick: () => unknown; label?: string }) {
  const { busy, press } = usePress(onClick);
  return (
    <button type="button" data-no-touch-target="" onClick={press} disabled={busy} aria-busy={busy || undefined} className={`${HIT} ${PRESS_CLS} inline-flex h-7 shrink-0 items-center rounded-md bg-secondary px-2.5 text-[12px] font-semibold text-secondary-foreground disabled:opacity-50`}>{label}</button>
  );
}

export function PhoneDayTable({ title, rows, totals, canEdit, moving, onPick, onMove, onDrop, saved, slots, box, onStartActive, onOptimize, showPlayed = true, dropFor, nextDay = false, effectiveOn = null, custom = [], columns = [], leagueId = "", offseason = false, seasonValue = null, totalInfo = null, noTotal = false, noGames = false, override = null }: {
  title: string; rows: PhoneRow[]; cats: string[]; totals: any; format: string; canEdit: boolean;
  /** Commissioner Mode is on: the move sheet offers the Minors and IL override. */
  override?: OverrideControl | null;
  /** The synced league look: no Total row (it has no counted starters' line). Hosted pages leave it off. */
  noTotal?: boolean;
  /** The synced league look: no game feed, so no game beside the name and no fade for a game he has not got. */
  noGames?: boolean;
  /** The info beside Total where it counts each day's starters from the ledger (TotalInfo; it opens the Team Log). */
  totalInfo?: ReactNode;
  /** Set a Team's Lineup: the rows the last move changed, each with its note, tinted green (tones.ts SAVED_ROW). */
  saved?: ReadonlyMap<string, string>;
  /** Commissioner-defined slots and roster columns. Column values show as a small line under the stats. */
  custom?: CustomSlot[]; columns?: ShownColumn[]; leagueId?: string;
  moving: any | null; onPick: (p: any | null) => void; onMove: (playerId: string, slot: SlotKey | "auto", displace?: string | null) => void;
  onDrop?: (p: any) => void; slots: RosterSlots | null;
  /** The group's box score columns (usePhoneBox), shared with the totals strip. */
  box: PhoneBox;
  /** Start Active Players, as the Hitters header's button (Cleaner Layout). */
  onStartActive?: () => unknown;
  /** Optimize Lineup: opens the suggestion sheet, beside Start Active. */
  onOptimize?: () => unknown;
  /** A one-day view: the Total row says how many starters have played. */
  showPlayed?: boolean;
  /** Add from the team page: every row offers Drop while a player waits to come in. */
  dropFor?: DropForControl;
  /** The league runs every move at the day boundary, so a drop is always offered, effective tomorrow. */
  nextDay?: boolean;
  /** Weekly leagues: the day a drop lands while the week is locked, "Mon, Sep 28". */
  effectiveOn?: string | null;
  /** Offseason Mode: the ranks take the game run's place and no row fades for a game it has not got. */
  offseason?: boolean;
  /** Offseason Mode: which season the rank and dollars beside each name read, from team-day; each row's seasonValue holds them. */
  seasonValue?: { kind: "earned" | "projected"; season: number | null } | null;
}) {
  // One sheet for a row. The Cleaner Layout opens it from the slot chip: the move list with the drop
  // under it while he can move, the lock note and the drop once his game has started. A closing sheet pops its
  // history entry, so the sheet changes its contents rather than closing one sheet and opening another.
  const [sheet, setSheet] = useState<PhoneRowSheetState | null>(null);
  // A commissioner with Commissioner Mode off: another team's chips are plain, since none of them can be pressed.
  const viewOnly = useCommishMode().commish && !canEdit;
  const okHere = (r: PhoneRow) => moveTargetOk(moving, r, custom);
  // A custom slot's chip shows its label, small, wrapping inside the chip (no truncation). The slot code reads in Bebas Neue, as on the desktop roster.
  const chipText = (slot: SlotKey) => (isCustomSlotKey(slot) ? <span className="block max-w-full break-words text-center text-[8px] leading-[1.05]">{slotLabel(slot, custom)}</span> : <span className="font-display text-[16px] font-normal leading-none">{slotCode(slot)}</span>);
  const nPlayers = rows.filter((r) => r.player).length;
  const shown = collapseOpenRows(rows);
  const isBench = isBenchRow;
  const benchAt = shown.findIndex(isBench);
  // The header row sits in the sticky block above the rows, so its scroll box and the rows' follow each other.
  const swipe = useSwipeLine();
  const rowMin = { minWidth: box.minWidth + 32 };
  const grid = { gridTemplateColumns: box.template };
  const statLine = (vals: string[], tone: string) => (
    <div className={`grid justify-between gap-x-1.5 text-[11.5px] leading-[1.25] tabular-nums ${tone}`} style={grid}>
      {vals.map((v, i) => <span key={i} className={`whitespace-nowrap ${i === 0 ? "text-left" : "text-right"} ${box.points && i === 0 ? PTS_EMPHASIS : ""}`}>{v}</span>)}
    </div>
  );
  // The chip, name and game stay put while the stats scroll: as wide as the scroll box (container units), pinned left.
  const pinned = SWIPE_PINNED;
  return (
    <div>
      <div className="sticky z-10 bg-background" style={{ top: "var(--fr-commish-bar-h, 0px)" }}>
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
          <span className="font-display text-[18px] leading-none">{title}</span>
          {(onStartActive || onOptimize) && (
            <span className="flex shrink-0 items-center gap-1.5">
              {onOptimize && <StartActiveButton onClick={onOptimize} label="Optimize" />}
              {onStartActive && <StartActiveButton onClick={onStartActive} />}
            </span>
          )}
        </div>
        <div {...swipe.head} className={`${SWIPE_HEAD} border-b border-border/70 bg-card`}>
          <div className="grid justify-between gap-x-1.5 px-4 py-1 text-[10px] font-bold leading-[1.4] text-muted-foreground" style={{ ...grid, ...rowMin }}>
            {box.labels.map((c, i) => <span key={c + i} className={`whitespace-nowrap ${i === 0 ? "text-left" : "text-right"}`}>{c}</span>)}
          </div>
        </div>
      </div>
      <div {...swipe.body} className={SWIPE_BODY}>
        {shown.map((r, i) => {
          const p = r.player;
          const target = okHere(r);
          const isMoving = !!p && moving?.playerId === p.playerId;
          const reserve = isReserveSlot(r.slot);
          const cls = `border-b border-border/50 pb-1.5 pt-2 leading-[1.4] ${reserve || r.slot === "BN" ? "bg-muted" : i % 2 ? "bg-secondary/[0.04]" : "bg-background"} ${target ? "bg-primary/10 ring-1 ring-inset ring-primary/40" : ""} ${isMoving ? "opacity-40" : ""} ${moving && !target && !isMoving ? "opacity-40" : ""} transition-colors data-[highlight=true]:bg-primary/15 data-[highlight=true]:shadow-[inset_3px_0_hsl(var(--primary))]`;
          // No game today (or a reserve spot): the name and the stat line fade, never the chip. Offseason
          // Mode has no games to miss, so only a reserve spot fades.
          const fade = !isMoving && !!p && (reserve || (!p.game && !offseason && !noGames)) ? "opacity-60" : "";
          // A hitter left out of the posted lineup while he sits in a starting spot tints the row very gently red; on the bench, nothing.
          const outTint = !!p && !reserve && r.slot !== "BN" && !p.pitcher && lineupText(p) === "Not starting" && !target && !isMoving;
          const drop = () => { if (target && moving) { onMove(moving.playerId, r.slot, p?.playerId ?? null); onPick(null); } };
          const savedNote = p ? saved?.get(p.playerId) ?? null : null;
          // Dark green while he can still move, white once his game has started.
          const chipTone = target && moving ? "border border-primary bg-primary text-primary-foreground"
            : isMoving ? "border border-primary/20 bg-primary/20 text-primary"
            : !p ? `border border-border bg-background ${r.slot === "BN" ? "text-muted-foreground" : "text-primary"}`
            : chipState(p) === "go" && !viewOnly ? "border border-[hsl(100_55%_26%)] bg-[hsl(100_55%_26%)] text-white"
            : "border border-border bg-background text-muted-foreground";
          const chipInner = target && moving ? (r.slot === "BN" && !p ? <span className="text-[10px]">Bench</span> : "Here") : <span className="flex flex-col items-center leading-none"><span>{chipText(r.slot)}</span></span>;
          const chipCls = `flex h-[30px] w-[38px] shrink-0 items-center justify-center rounded-md text-[11.5px] font-bold ${chipTone}`;
          // A doubleheader's other game and a postseason round ride at the end of the second line, where IL sits.
          const also = p?.game ? [gameParts(p.game, fmtTime).also, p.game.round].filter(Boolean).join(" · ") : "";
          const ilFlag = !!p?.onIl && !p.injuryTag;
          return (
            <Fragment key={r.key}>
              {i === benchAt && <div className={`${pinned} border-b border-border/70 bg-muted px-4 pb-1 pt-1.5 text-[11px] font-bold leading-[1.4] text-muted-foreground`}>Bench and IL</div>}
              <div className={cls} data-player-row={p?.playerId} data-saved={savedNote ? "" : undefined} style={{ ...rowMin, ...(savedNote ? SAVED_ROW : outTint ? { backgroundColor: "hsl(var(--destructive) / 0.06)" } : {}) }} role={moving ? "button" : undefined} onClick={() => { if (moving && target) drop(); }}>
                <div className={`${pinned} flex items-center gap-2.5 px-4 pb-[3px]`}>
                  {/* Read-only: the chip is a plain label, not a button. */}
                  {canEdit ? <button
                    type="button"
                    data-no-touch-target=""
                    onClick={(e) => { e.stopPropagation(); if (moving) { if (target) drop(); else if (isMoving) onPick(null); return; } if (p) setSheet({ p, mode: p.locked ? "menu" : "swap" }); }}
                    aria-label={p ? (isMoving ? "Cancel move" : p.locked ? `${p.name}: ${p.lockNote ? "locked" : "game started"}, options` : `Move ${p.name}`) : `${slotCode(r.slot)} spot`}
                    title={p && !isMoving && !(target && moving) ? (p.locked ? lockNote(p, effectiveOn) : "Can still move") : undefined}
                    className={`${HIT} ${chipCls}`}
                  >{chipInner}</button>
                  : <span className={chipCls} title={p ? (p.locked ? (p.lockNote ?? "Game started") : "Can still move") : undefined}>{chipInner}</span>}
                  {p ? (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className={`flex flex-wrap items-center gap-x-1.5 ${fade}`}>
                          <span className="whitespace-nowrap text-[14px] font-semibold text-primary">{p.playerId ? <PlayerName id={p.playerId} name={p.name} className={HIT} noTouchTarget /> : p.name}</span>
                          {noGames ? null : offseason ? <SeasonValueRun p={p} which={seasonValue} /> : <GameRun p={p} mark={!reserve} />}
                        </div>
                        <div className={`mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0 text-[11px] text-muted-foreground ${fade}`}>
                          {p.team && <TeamBadge team={p.team} />}
                          <span className="shrink-0 whitespace-nowrap">{posList(p.positions).slice(0, 3).join(", ")}</span>
                          {/* The cost beside the position: a salary in its navy box, a pick league's keeper cost in words. */}
                          {p.cost?.kind === "salary" ? <SalaryBox amount={p.cost.cell} /> : p.cost?.kind === "pick" && <span className="shrink-0 whitespace-nowrap">{p.cost.label}</span>}
                          {p.injuryTag && <InjuryTagBadge tag={p.injuryTag} />}
                          {p.alive === false && <span className="shrink-0 rounded border border-border px-1 text-[10px] font-bold text-muted-foreground" title="Team eliminated">Out</span>}
                          {p.pendingNote && <span className="shrink-0 rounded border border-orange-500/60 px-1 text-[10px] font-bold text-orange-700">{p.pendingNote}</span>}
                          {p.prospect && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-orange-500 text-[10px] font-bold leading-none text-white" title="Prospect" aria-label="Prospect">P</span>}{!p.prospect && p.inMinors && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-purple-600 text-[10px] font-bold leading-none text-white" title="In the minors" aria-label="In the minors">M</span>}
                          {(ilFlag || also) && (
                            <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap">
                              {also && <span>{also}</span>}
                              {ilFlag && <span className="font-bold text-[#C62828] dark:text-[#e0605c]" title="On the injured list">IL</span>}
                            </span>
                          )}
                        </div>
                        {p.override && <div className="mt-0.5 text-[12px] font-semibold leading-tight text-secondary dark:text-foreground">{p.override}</div>}
                        {savedNote && <div className={`mt-0.5 ${SAVED_NOTE}`}>{savedNote}</div>}
                      </div>
                      {dropFor && canEdit && <DropForButton p={p} control={dropFor} wide />}
                    </>
                  ) : (
                    <span className="text-[12px] text-muted-foreground">{r.open ? openLabel(r.slot, r.open) : "Empty"}</span>
                  )}
                </div>
                {p && (
                  <div className={`px-4 ${fade}`}>
                    {statLine(box.cells(p), p.game?.live && p.played ? "font-semibold text-foreground" : p.played ? "text-foreground" : "text-muted-foreground/70")}
                    {columns.length > 0 && <div className="sticky left-4 w-[calc(100cqw-32px)]"><ColumnLine columns={columns} values={p.cols} /></div>}
                  </div>
                )}
              </div>
            </Fragment>
          );
        })}
        {/* The starters' Total row closes the table. */}
        {nPlayers > 0 && !noTotal && (
          <div className="border-y-2 border-border bg-card pb-1.5 pt-2 leading-[1.4]" style={rowMin}>
            <div className={`${pinned} flex items-center justify-between px-4 pb-0.5 text-[11px]`}>
              <span className="inline-flex items-center gap-1.5 font-bold">Total{totalInfo}</span>
              <span className="text-muted-foreground">{[slots ? "Starters" : "", showPlayed ? `${totals?.played ?? 0} played` : ""].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="px-4">{statLine(box.total, "font-bold")}</div>
          </div>
        )}
      </div>
      {sheet && <PhoneRowSheet sheet={sheet} setSheet={setSheet} rows={rows} slots={slots} custom={custom} columns={columns} leagueId={leagueId} onMove={onMove} onDrop={onDrop} effectiveOn={effectiveOn} nextDay={nextDay} override={override} />}
    </div>
  );
}

/** A row's sheet: the move list (or the menu while he is locked), then the drop and the notes. */
export type PhoneRowSheetState = { p: any; mode: "menu" | "swap" };

/**
 * The sheet a row's slot chip opens: the move list with the drop under it while he can
 * move, the lock note and the drop once his game has started. A closing sheet pops its history entry, so the sheet
 * changes its contents rather than closing one sheet and opening another. Today's phone table and the hosted phone's
 * Team screen (pages/hosted/phone/screens/team) both open it.
 */
export function PhoneRowSheet({ sheet, setSheet, rows, slots, custom = [], columns = [], leagueId = "", onMove, onDrop, effectiveOn = null, nextDay = false, override = null }: {
  /** Commissioner Mode is on: the spots the rules refuse him (p.overrides) lead the sheet, and a pick opens its confirm step. */
  override?: OverrideControl | null;
  sheet: PhoneRowSheetState; setSheet: (s: PhoneRowSheetState | null) => void; rows: PhoneRow[]; slots: RosterSlots | null; custom?: CustomSlot[]; columns?: ShownColumn[]; leagueId?: string;
  onMove: (playerId: string, slot: SlotKey | "auto", displace?: string | null) => void; onDrop?: (p: any) => void; effectiveOn?: string | null; nextDay?: boolean;
}) {
  const [offer, setOffer] = useState<OverrideOffer | null>(null);
  if (offer && override) return (
    <Sheet title={sheet.p.name} onClose={() => setSheet(null)}>
      <OverrideConfirm player={sheet.p} offer={offer} control={override} onBack={() => setOffer(null)} onDone={() => setSheet(null)} />
    </Sheet>
  );
  const offers = override && sheet.p.overrides?.length ? <OverrideSection offers={sheet.p.overrides} onPick={setOffer} /> : null;
  return (
    <Sheet title={sheet.p.name} onClose={() => setSheet(null)}>
      {sheet.mode === "menu" && offers}
      {sheet.mode === "swap" && <SwapList p={sheet.p} rows={rows} slots={slots} custom={custom} overriding={!!override} top={offers} onMove={(id, slot, displace) => { setSheet(null); onMove(id, slot, displace); }} />}
      <RowMenu p={sheet.p} slots={slots} columns={columns} leagueId={leagueId} canDrop={!!onDrop && !sheet.p.cantDrop} dropTomorrow={!!effectiveOn || dropsTomorrow(sheet.p, nextDay)} effectiveOn={effectiveOn} extras={sheet.mode === "swap"}
        onAct={(k) => {
          const p = sheet.p;
          if (k === "move") { setSheet({ p, mode: "swap" }); return; }
          setSheet(null);
          if (k === "drop") onDrop?.(p);
          else onMove(p.playerId, k as SlotKey | "auto");
        }} />
    </Sheet>
  );
}

/**
 * Why a row is locked and when it opens (L13), on the lock glyph and at the top of the row menu: the server's line for
 * the row (`lockNote`, from the lock's owner). The words under it stand in for an answer that carries none.
 */
export const lockNote = (p: { lockNote?: string | null } | null | undefined, effectiveOn: string | null | undefined) => p?.lockNote ?? (effectiveOn ? `Locked for the week. Lineups reopen ${effectiveOn}.` : "Locked: his game has started. Lineup changes reopen tomorrow.");

/** The row menu's contents; the caller owns the sheet. */
type MenuKey = "move" | "BN" | "IR" | "IR60" | "MiLB" | "NA" | "TAXI" | "RES" | "auto" | "drop";
function RowMenu({ p, slots, canDrop, dropTomorrow = false, effectiveOn = null, onAct, columns = [], leagueId = "", extras = false }: { p: any; slots: RosterSlots | null; canDrop: boolean; dropTomorrow?: boolean; effectiveOn?: string | null; onAct: (k: MenuKey) => void; columns?: ShownColumn[]; leagueId?: string;
  /** Under the move list (Cleaner Layout): the list already offers every spot, so only the drop and the notes follow. */
  extras?: boolean }) {
  const parked = isReserveSlot(p.slot);
  const rows: { key: MenuKey; label: string; sub: string; tone?: string }[] = [];
  // A locked player keeps his seat today; only Drop (effective later) is left to offer. Under the move list the
  // spots are already offered, so the bench, IL, minors and activate rows step aside.
  const moves = !p.locked && !extras;
  if (moves) rows.push({ key: "move", label: "Move to a Spot", sub: "Pick the spot from the list. Landing on a player swaps them." });
  if (moves && !parked && p.slot !== "BN") rows.push({ key: "BN", label: "Bench", sub: "Out of the lineup, still on the roster." });
  if (moves && !parked && p.onIl && slotCount(slots, "IR") > 0) rows.push({ key: "IR", label: "Park in an IL Spot", sub: "Opens a roster spot while the player is hurt." });
  if (moves && !parked && p.onIl60 && slotCount(slots, "IR60") > 0) rows.push({ key: "IR60", label: RESERVE_COPY.IR60.label, sub: RESERVE_COPY.IR60.sub });
  if (moves && !parked && p.prospect && slotCount(slots, "MiLB") > 0) rows.push({ key: "MiLB", label: "Park in a Minors Spot", sub: "Does not count against the roster." });
  if (moves && !parked && p.notActive && slotCount(slots, "NA") > 0) rows.push({ key: "NA", label: "Park in an NA Spot", sub: "For a player who fits the league's NA rule. Does not score." });
  if (moves && !parked && p.taxiOk && slotCount(slots, "TAXI") > 0) rows.push({ key: "TAXI", label: "Park in a Taxi Spot", sub: "Holds a player who fits the league's taxi rule. Does not score." });
  // Reserve spots: any player fits; he does not play or score.
  if (moves && !parked && slotCount(slots, "RES") > 0) rows.push({ key: "RES", label: "Park in a Reserve Spot", sub: "Any player. He does not play or score, and counts toward the roster total but not the active roster." });
  if (moves && parked) rows.push({ key: "auto", label: "Activate", sub: "Back on the roster, in an open spot or on the bench." });
  if (canDrop) rows.push(dropTomorrow
    ? { key: "drop", label: `Drop, effective ${effectiveOn ?? "tomorrow"}`, sub: effectiveOn ? "Lineups are locked for the week; he plays for you until then. You confirm on the next screen." : "The move runs after midnight Eastern; he plays for you today. You confirm on the next screen.", tone: "text-orange-700" }
    : { key: "drop", label: "Drop", sub: "You confirm on the next screen.", tone: "text-destructive" });
  const shownCols = columns.filter((c) => c.editable || p.cols?.[c.id] != null);
  if (extras && rows.length === 0 && !p.cantDrop && !p.cost && shownCols.length === 0 && !p.value) return null;
  return (
    <div className={extras ? "mt-4 border-t border-border pt-1" : ""}>
      {p.locked && <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground"><Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{lockNote(p, effectiveOn)}</div>}
      {p.cantDrop && <div className="mt-1 text-[12px] font-semibold text-muted-foreground">On the league's can't-drop list. Only the commissioner can drop him.</div>}
      {p.cost?.kind === "salary"
        ? <div className="mt-1 flex items-center gap-1.5 text-[12px] text-muted-foreground"><SalaryBox amount={p.cost.cell} />{p.cost.line.split(" · ").slice(1).join(" · ")}</div>
        : p.cost && <div className="mt-1 text-[12px] text-muted-foreground">{p.cost.line}</div>}
      {shownCols.length > 0 && (
        <div className="mt-2 grid gap-1.5">
          {shownCols.map((c) => (
            <label key={c.id} className="grid grid-cols-[110px_1fr] items-center gap-2 text-[12px]"><span className="font-semibold text-muted-foreground">{c.label}</span><ColumnValueInput leagueId={leagueId} playerId={p.playerId} col={c} value={p.cols?.[c.id]} className="h-9 text-[13px]" /></label>
          ))}
        </div>
      )}
      {p.value && <div className="mt-1 text-[12px] text-muted-foreground">Player Values: {fmtValue(p.value.dollars)}, rank {p.value.rank}{p.since ? ` (${fmtSurplus(p.since.delta)} since ${fmtDay(p.since.asOf)})` : ""}.</div>}
      <RowMenuRows rows={rows} onAct={onAct} hasMore={!!extras} />
    </div>
  );
}

/**
 * Swap list: the player sits at the top and under
 * him is every spot he can take right now. Lineup spots he qualifies for come first; a taken spot
 * swaps the two players. Then the bench: the open bench spot, and the bench players who qualify
 * for his spot, so a starter can pull a reserve straight into his place. IR and MiLB show when he
 * qualifies. A spot whose player's game has started is left out, and the rows carry no stat line
 *. One tap makes the move.
 */
interface SwapTarget { key: string; slot: SlotKey; player: any | null; label?: string; sub?: string; go: () => void }

const RESERVE_COPY: Record<string, { label: string; sub: string }> = {
  IR: { label: "Park in an IL Spot", sub: "Opens a roster spot while he is hurt." },
  IR60: { label: "Park in a 60-Day IL Spot", sub: "For a player on the MLB 60-day IL. Keeps the regular IL spot open." },
  MiLB: { label: "Park in a Minors Spot", sub: "Does not count against the roster." },
  NA: { label: "Park in an NA Spot", sub: "For a player who fits the league's NA rule. Does not score." },
  TAXI: { label: "Park in a Taxi Spot", sub: "Holds a player who fits the league's taxi rule. Does not score." },
};

function SwapList({ p, rows, slots, onMove, custom = [], overriding = false, top = null }: {
  /** Commissioner Mode is on, so an overridden player's way back is named for what it ends. */ overriding?: boolean; /** Under the player, over the list. */ top?: ReactNode;
  p: any; rows: PhoneRow[]; slots: RosterSlots | null; custom?: CustomSlot[];
  onMove: (playerId: string, slot: SlotKey | "auto", displace?: string | null) => void;
}) {
  const parked = isReserveSlot(p.slot);
  const onBench = p.slot === "BN";
  const isReserve = (k: SlotKey) => isReserveSlot(k);
  const lineup: SwapTarget[] = [];
  const openSeen = new Set<SlotKey>();
  for (const r of rows) {
    if (r.slot === "BN" || isReserve(r.slot) || r.player?.playerId === p.playerId || r.player?.locked || !slotEligible(p, r.slot, custom)) continue;
    if (!r.player) { if (openSeen.has(r.slot)) continue; openSeen.add(r.slot); }
    lineup.push({ key: r.key, slot: r.slot, player: r.player, go: () => onMove(p.playerId, r.slot, r.player?.playerId ?? null) });
  }
  const bench: SwapTarget[] = [];
  if (!onBench && !parked) {
    bench.push({ key: "BN-open", slot: "BN", player: null, label: "Bench", sub: "Out of the lineup, still on the roster.", go: () => onMove(p.playerId, "BN") });
    // A bench player who qualifies for this spot takes it, and the starter goes to the bench: a true swap.
    for (const r of rows) {
      if (r.slot !== "BN" || !r.player || r.player.playerId === p.playerId || r.player.locked || !slotEligible(r.player, p.slot, custom)) continue;
      bench.push({ key: r.key, slot: "BN", player: r.player, go: () => onMove(r.player.playerId, p.slot, p.playerId) });
    }
  }
  const reserve: SwapTarget[] = [];
  if (parked && p.override && overriding) reserve.push({ key: "auto", slot: p.slot, player: null, ...REMOVE_OVERRIDE, go: () => onMove(p.playerId, "BN") });
  else if (parked) reserve.push({ key: "auto", slot: p.slot, player: null, label: "Activate", sub: "Back on the roster, in an open spot or on the bench.", go: () => onMove(p.playerId, "auto") });
  for (const r of rows) {
    if (!isReserve(r.slot) || r.slot === p.slot || r.player?.playerId === p.playerId || r.player?.locked || !slotEligible(p, r.slot) || slotCount(slots, r.slot) === 0) continue;
    if (!r.player) { if (openSeen.has(r.slot)) continue; openSeen.add(r.slot); }
    reserve.push({ key: r.key, slot: r.slot, player: r.player, label: RESERVE_COPY[r.slot]?.label ?? `Park in ${slotCode(r.slot)}`, sub: RESERVE_COPY[r.slot]?.sub ?? "Does not score.", go: () => onMove(p.playerId, r.slot, r.player?.playerId ?? null) });
  }
  const chip = (slot: SlotKey, tone: string) => <span className={`flex h-7 w-9 shrink-0 items-center justify-center rounded-md border border-border text-[11px] font-bold ${tone}`}>{isCustomSlotKey(slot) ? <span className="block max-w-full break-words text-center text-[8px] leading-[1.05]">{slotLabel(slot, custom)}</span> : <span className="font-display text-[15px] font-normal leading-none">{slotCode(slot)}</span>}</span>;
  const cell = (q: any) => (
    <span className="flex-1">
      <span className="block whitespace-nowrap text-[13.5px] font-semibold leading-[1.15] text-primary">{q.name}</span>
      <span className="flex min-w-0 items-center gap-x-1.5 text-[11px] leading-[1.15] text-muted-foreground">
        {q.team && <TeamBadge team={q.team} />}
        <span className="shrink-0">{posList(q.positions).slice(0, 3).join(", ")}</span>
        <span className="ml-auto inline-flex min-w-0 items-center gap-1 pl-1">
          <span className="inline-flex w-4 shrink-0 justify-center">{!isReserve(q.slot) && <LineupMark p={q} />}</span>
          <span className="min-w-0 truncate"><GameLine g={q.game} /></span>
        </span>
      </span>
    </span>
  );
  const row = (t: SwapTarget) => (
    <button key={t.key} type="button" onClick={t.go}
      className="flex min-h-12 w-full items-center gap-2 border-b border-border/60 px-1 py-1.5 text-left last:border-b-0 active:bg-primary/10">
      {chip(t.slot, t.slot === "BN" || isReserve(t.slot) ? "text-muted-foreground" : "text-primary")}
      {t.player ? cell(t.player) : (
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold leading-[1.15]">{t.label ?? `Open ${slotCode(t.slot)} spot`}</span>
          {t.sub && <span className="mt-0.5 block text-[11px] text-muted-foreground">{t.sub}</span>}
        </span>
      )}
    </button>
  );
  const section = (label: string, items: SwapTarget[]) => items.length > 0 && (
    <div className="mt-3">
      <div className="font-display text-[16px] leading-none text-muted-foreground">{label}</div>
      <div className="mt-1">{items.map(row)}</div>
    </div>
  );
  const none = lineup.length + bench.length + reserve.length === 0;
  return (
    <>
      <div className="flex items-center gap-2 rounded-md bg-muted px-1 py-1.5">
        {chip(p.slot, onBench || parked ? "text-muted-foreground" : "text-primary")}
        {cell(p)}
      </div>
      {p.override && <div className="px-1 pt-1.5 text-[12px] font-semibold text-secondary dark:text-foreground">{p.override}</div>}
      {top}
      <div className="mt-3 flex items-center justify-center gap-1.5 text-[12px] font-semibold text-muted-foreground"><ArrowUpDown className="h-3.5 w-3.5" />Choose the spot he goes to</div>
      {section("Lineup", lineup)}
      {section("Bench", bench)}
      {section("Reserve", reserve)}
      {none && <div className="mt-3 text-[13px] text-muted-foreground">No spot he can take right now. Spots whose player's game has started are left out.</div>}
    </>
  );
}
