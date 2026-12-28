/**
 * My Team's roster on the league page's Navy Bar: DayTable's rows, lineup
 * moves, badges and totals in a crisper table. Games line up in one column, the Drop sits at the end of the row, the
 * bench is one even tint, open spots share a line, and zeros and dashes read light. Every view of the day view draws
 * here (Stats, the cell views, Projections, a points league, the offseason ranks). Without a frame DayTable draws.
 */
import { Fragment, useState, type ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { seasonValueRead } from "@shared/baseball/seasonValueRead";
import { isCustomSlotKey, isReserveSlot, slotCode, slotLabel } from "@shared/hosted/rosterSlots";
import { percentileBand } from "@shared/playerStatsCard";
import { FOCUS, fmtPts, fmtStat, fmtTime, posList } from "./AppShell";
import type { DayRow, DayTableProps } from "./DayView";
import { deskBandCells, type DeskBandInput } from "./DayTotals";
import { LineupMark } from "./LineupMark";
import { PhoneRowSheet, type PhoneRowSheetState } from "./PhoneRoster";
import { PlayerName } from "./PlayerCard";
import { ColumnValueInput } from "./RosterColumnCells";
import { seasonValueHeads } from "./seasonValueHeads";
import { TeamViewCell } from "./TeamViewCell";
import { useLeagueScoring } from "./leagueScoring";
import { fmtDollarTenths, fmtProjStat, fmtProjWhole } from "./numbers";
import { LEAD_LABEL, PTS_EMPHASIS, catLabel, gameParts, leadCell, lineupText, rowLeadCell, rowStat, type LeadKey } from "./rosterRow";
import { RowDrop, RowGrip, RowPending, RowTags, RowTradeButton, useRowMoves } from "./rosterRowParts";
import { collapseOpenRows, openLabel } from "./teamFirst";
import { IN_BAND, RANK_COLS, ROSTER_COL_W, type DeskGrid } from "./teamGrid";
import { columnKeys, type ViewColumn } from "./teamViews";
import { SAVED_NOTE, SAVED_ROW } from "./tones";

/** The light ink of a zero, a dash or "No game". */
export const FAINT = "text-[#A3AEBE] dark:text-muted-foreground/50";
/** Nothing there: a dash, or a value that is zero however it prints (0, 0.0, .000). */
export const isBlankStat = (v: ReactNode) => typeof v === "string" && (/^-(\/-)?$/.test(v) || (/^[\d.]+$/.test(v) && Number(v) === 0));
/** Nothing in H/AB is one dash. */
export const dashOnce = (v: string) => (v === "-/-" ? "-" : v);
export const TUNED_TABLE = "w-full table-fixed border-collapse text-[13px] tabular-nums";
export const TUNED_HEAD = "h-[29px] border-b border-[#CBD3DE] text-[11.5px] font-semibold text-muted-foreground dark:border-border [&>th]:font-semibold";
const LINE = "border-b border-[#EBEEF2] dark:border-border/50";
const TINT = "bg-[#F4F6F9] dark:bg-muted/40";
export const TUNED_ROW = `${LINE} hover:bg-[#F7FAF5] dark:hover:bg-muted/30`;
export const TUNED_TOTAL = "h-9 border-y-[1.5px] border-secondary bg-background font-bold dark:border-foreground/50";
/** The Total where no strip sits over the roster. */
const TUNED_TOTAL_GREEN = "h-9 border-y border-[#CFE0C8] bg-[#EDF4E9] font-bold dark:border-primary/40 dark:bg-primary/15";
/** A stat cell; the first (H/AB, IP) keeps its text clear of the next column and runs left when it is long. */
export const STAT_TD = "whitespace-nowrap px-[3px] text-right";
export const LeadText = ({ children }: { children: ReactNode }) => <span className="flex justify-end pr-2">{children}</span>;

/** The table's section head: Hitters or Pitchers, and what the day holds. */
export function TunedSection({ title, note }: { title: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 pb-0.5 pt-[18px]">
      <span className="font-display text-[21px] leading-none text-secondary dark:text-foreground">{title}</span>
      {note ? <span className="text-[12px] text-muted-foreground">{note}</span> : null}
    </div>
  );
}

const GridCols = ({ grid }: { grid: DeskGrid }) => (
  <colgroup>
    {grid.fixed.map((w, i) => <col key={`f${i}`} style={{ width: w }} />)}
    {grid.statW.map((w, i) => <col key={`s${i}`} style={w ? { width: w } : undefined} />)}
    {Array.from({ length: grid.roster }, (_, i) => <col key={`r${i}`} style={{ width: ROSTER_COL_W }} />)}
    <col style={{ width: grid.end }} />
  </colgroup>
);

/** The period's totals over the roster, on the tables' own columns (DayTotals' cells, deskBandCells). */
export function TunedTotals({ grid, ...band }: DeskBandInput & { grid: DeskGrid }) {
  const cells = deskBandCells(band);
  return (
    <div className="overflow-x-auto border-b border-border pb-0.5 pt-1" data-testid="day-totals">
      {([["H", "Hitters"], ["P", "Pitchers"]] as const).map(([side, name], bi) => {
        const at = (i: number) => (band.place ? band.place[side][i] ?? i : i);
        const byCol = new Map(cells[side].map((c, i) => [at(i), c]));
        const inBand = byCol.get(IN_BAND);
        const cols = Array.from({ length: grid.stats }, (_, i) => byCol.get(i));
        const text = (key: string, node: ReactNode) => (key === "lead-HAB" || key === "lead-IP" ? <LeadText>{node}</LeadText> : node);
        return (
          <table key={side} className={TUNED_TABLE} style={{ minWidth: grid.minWidth }}>
            <GridCols grid={grid} />
            <tbody>
              <tr className="h-6 align-bottom text-[11.5px] font-semibold text-muted-foreground">
                <td colSpan={grid.fixed.length} className="pr-3 text-right">{inBand?.label}</td>
                {cols.map((c, i) => <td key={i} className={STAT_TD}>{c && text(c.key, c.label)}</td>)}
                <td colSpan={grid.roster + 1} />
              </tr>
              <tr className={`h-7 font-semibold ${bi === 0 ? LINE : ""}`}>
                <td colSpan={grid.fixed.length} className="pl-4 pr-3"><span className="flex justify-between"><span>{name}</span><span>{inBand?.value}</span></span></td>
                {cols.map((c, i) => <td key={i} className={`${STAT_TD} ${c && isBlankStat(c.value) ? FAINT : ""} ${c?.key === "pts" ? PTS_EMPHASIS : ""}`}>{c && text(c.key, c.value)}</td>)}
                <td colSpan={grid.roster + 1} />
              </tr>
            </tbody>
          </table>
        );
      })}
    </div>
  );
}

/** The day's game: the lineup mark, home or away and the opponent, and the time or score under them. */
function GameCell({ p, reserve }: { p: any; reserve: boolean }) {
  const g = p.game;
  if (!g) return <span className={`block pl-[26px] ${FAINT}`}>No game</span>;
  const { state, when, score, also } = gameParts(g, fmtTime);
  return (
    <span className="grid grid-cols-[19px_minmax(0,1fr)] items-center gap-[7px]">
      <span className="flex justify-center">{!reserve && <LineupMark p={p} large />}</span>
      <span className="leading-tight">
        <span className="flex items-center"><span className="w-[15px] shrink-0 text-[12px] text-muted-foreground">{g.home ? "v" : "@"}</span>{g.opp && <TeamBadge team={g.opp} />}</span>
        <span className={`mt-0.5 block text-[11.5px] ${state === "live" ? "font-semibold text-primary" : "text-muted-foreground"}`}>{when}{score && <span className={state === "live" ? "font-bold text-foreground" : ""}> {score}</span>}</span>
        {also && <span className="block text-[11px] text-muted-foreground">{also}</span>}
      </span>
    </span>
  );
}

/** A Statcast cell's light green or red, from the site's own percentile bands. */
function statcastTint(c: ViewColumn, value: unknown): string {
  if (c.kind !== "statcast" || !value || typeof value !== "object") return "";
  const band = percentileBand((value as { p?: number | null }).p);
  return band ? `pct-band pct-${band}` : "";
}

export function RosterTable({ title, rows, cats, totals, format, canEdit, moving, onPick, onMove, onDrop, saved, dragging, setDragging, headNote, playsWhen = "play today", trade, dropFor, nextDay = false, effectiveOn = null, custom = [], columns = [], leagueId = "", grid, lead, projected = false, blank = false, cells = null, cellPct = false, cellTotal = null, cellTotalLabel = "Total", headLine = null, seasonValue = null, valueView = "gross", onValueView, totalInfo = null, noTotal = false, whole = false, note, greenTotal = false, onStartTrade, override = null }: DayTableProps & { /** A full projected season prints whole numbers. */ whole?: boolean; /** What the numbers are, in place of the day's play count; null for nothing. */ note?: string | null; /** The Total row stands in for the totals strip, so it reads green. */ greenTotal?: boolean; /** Another team's page: a green plus before each name starts a trade for him. */ onStartTrade?: (playerId: string) => void }) {
  const sctx = useLeagueScoring();
  // Commissioner Mode: a slot code opens the sheet a phone's slot chip does.
  const [sheet, setSheet] = useState<PhoneRowSheetState | null>(null);
  const { active, okHere, rowHandlers } = useRowMoves({ canEdit, moving, dragging, custom, onPick, setDragging, onMove });
  const shown = collapseOpenRows(rows);
  const nPlayers = rows.filter((r) => r.player).length;
  const points = format === "points" && !cells;
  const fmt = !projected ? fmtStat : whole ? fmtProjWhole : fmtProjStat;
  // Frank projects some players for part of a line: a stat he has no number for reads as a dash, never a zero.
  const leadText = (k: LeadKey, p: any) => (projected && k === "HAB" && p.played && !p.box?.AB ? "-" : rowLeadCell(k, p, projected, whole));
  const statText = (c: string, p: any) => (projected && p.stats?.[c] == null ? "-" : rowStat(c, p, fmt));
  const isBench = (r: DayRow) => r.slot === "BN" || isReserveSlot(r.slot);
  // The seats with a player or a hole in the lineup, then every open reserve spot on one line at the foot.
  const open = shown.filter((r) => !r.player && r.open && !(active && okHere(r)) && r.slot !== "BN");
  const lines = shown.filter((r) => !open.includes(r));
  const totalAt = lines.findIndex(isBench);
  const filler = Math.max(0, grid.stats - (blank ? 0 : cells ? columnKeys(cells).length : lead.length + cats.length + (points ? 1 : 0)));
  const fill = (tag: "th" | "td") => Array.from({ length: filler }, (_, i) => (tag === "th" ? <th key={`x${i}`} /> : <td key={`x${i}`} />));
  const value = grid.ranks && seasonValue ? seasonValueHeads({ pitcher: title === "Pitchers", seasonValue, valueView, onValueView }) : null;
  const align = (c: ViewColumn) => (c.center ? "whitespace-nowrap px-px text-center" : STAT_TD);
  const nCols = grid.fixed.length + grid.stats + columns.length + 1;

  const totalRow = () => {
    if (noTotal || blank || !nPlayers || (cells && !cellTotal)) return null;
    return (
      <tr className={greenTotal ? TUNED_TOTAL_GREEN : TUNED_TOTAL}>
        <td /><td className="whitespace-nowrap px-1"><span className="inline-flex items-center gap-1.5">{cells ? cellTotalLabel : "Total"}{!cells && totalInfo}</span></td>
        {(grid.game || grid.ranks) && <td colSpan={grid.ranks ? RANK_COLS : 1} className="px-1 pl-[30px] text-[12px] font-medium text-muted-foreground">{projected || cells ? "" : `${totals?.played ?? 0} played`}</td>}
        {cells && cells.map((c) => <td key={c.key} colSpan={c.span} className={align(c)}>{c.key in cellTotal! ? <TeamViewCell kind={c.kind} cat={c.key} value={cellTotal![c.key]} digits={c.digits} total tuned /> : null}</td>)}
        {points && <td className={`${STAT_TD} ${PTS_EMPHASIS}`}>{fmtPts(totals?.points ?? 0)}</td>}
        {!cells && lead.map((k, i) => <td key={k} className={STAT_TD}>{i === 0 ? <LeadText>{leadCell(k, totals ?? {}, projected, whole)}</LeadText> : leadCell(k, totals ?? {}, projected, whole)}</td>)}
        {!cells && cats.map((c) => <td key={c} className={STAT_TD}>{fmt(c, totals?.[c])}</td>)}
        {fill("td")}{columns.map((c) => <td key={c.id} />)}<td />
      </tr>
    );
  };

  const slotName = (r: DayRow) => (isCustomSlotKey(r.slot) ? <span className="block break-words font-sans text-[11px] font-semibold leading-tight" title={slotLabel(r.slot, custom)}>{slotLabel(r.slot, custom)}</span> : slotCode(r.slot));
  const slotCell = (r: DayRow, target: boolean) => (target && moving
    ? <button type="button" className="rounded bg-primary px-1.5 py-1 font-sans text-[11px] font-semibold text-primary-foreground">Here</button>
    : override && r.player && !moving ? <button type="button" onClick={(e) => { e.stopPropagation(); setSheet({ p: r.player, mode: r.player.locked ? "menu" : "swap" }); }} aria-label={`Move ${r.player.name}`} className={`rounded-sm text-left underline decoration-1 underline-offset-[3px] ${FOCUS}`}>{slotName(r)}</button>
    : slotName(r));

  const statCell = (key: string, text: string, i: number) => <td key={key} className={`${STAT_TD} ${isBlankStat(text) ? FAINT : ""}`}>{i === 0 ? <LeadText>{dashOnce(text)}</LeadText> : text}</td>;

  return (
    <div className="last:pb-2" data-testid="roster-table">
      <TunedSection title={title} note={note !== undefined ? note : headLine ?? <>{headNote ? `${headNote} · ` : ""}{totals?.playing ?? 0} of {nPlayers} {playsWhen}</>} />
      <div className="relative overflow-x-auto">
        <table className={TUNED_TABLE} style={{ minWidth: grid.minWidth }}>
          <GridCols grid={grid} />
          <thead>
            {value && (
              <tr className="h-7 text-[12px] font-semibold text-secondary dark:text-foreground">
                <th colSpan={grid.fixed.length - RANK_COLS} />
                <th colSpan={RANK_COLS} className="whitespace-nowrap text-center"><span className="inline-flex items-center gap-1.5">{value.label}{value.picker}</span></th>
                <th colSpan={grid.stats + columns.length + 1} />
              </tr>
            )}
            <tr className={TUNED_HEAD}>
              <th className="pl-4 text-left">Slot</th><th className="px-1 text-left">Player</th>
              {grid.game && <th className="px-1 pl-[30px] text-left">Game</th>}
              {grid.ranks && (value ? value.cols : [{ label: "Rank", title: "" }, { label: "Overall", title: "" }, { label: "$", title: "" }]).map((h) => <th key={h.label} title={h.title || undefined} className="px-[3px] text-center">{h.label}</th>)}
              {!blank && cells && cells.map((c) => <th key={c.key} colSpan={c.span} className={`leading-tight ${c.kind === "statcast" ? "whitespace-nowrap" : ""} ${c.center ? "px-[3px] text-center" : "px-[3px] text-right"}`}>{c.label}</th>)}
              {!blank && points && <th className={STAT_TD}>Pts</th>}
              {!blank && !cells && lead.map((k, i) => <th key={k} className={STAT_TD}>{i === 0 ? <LeadText>{LEAD_LABEL[k]}</LeadText> : LEAD_LABEL[k]}</th>)}
              {!blank && !cells && cats.map((c) => <th key={c} className={STAT_TD}>{catLabel(c, sctx)}</th>)}
              {fill("th")}
              {columns.map((c) => <th key={c.id} className="px-2 text-left">{c.label}</th>)}
              <th><span className="sr-only">{grid.drop ? "Drop" : ""}</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((r, i) => {
              const p = r.player;
              const target = okHere(r);
              const isMoving = !!p && active?.playerId === p.playerId;
              const bench = isBench(r);
              // A season's view shows no game, so nobody there is out of today's lineup.
              const out = grid.game && !!p && !bench && !p.pitcher && lineupText(p) === "Not starting" && !target && !isMoving;
              const savedNote = p ? saved?.get(p.playerId) ?? null : null;
              const tone = target ? "bg-primary/10 ring-1 ring-inset ring-primary/40"
                : out ? "bg-[#FEF5F4] hover:bg-[#FCEDEB] dark:bg-destructive/10 dark:hover:bg-destructive/20"
                : bench ? `${TINT} hover:bg-[#ECF1EE] dark:hover:bg-muted/60` : "bg-background hover:bg-[#F7FAF5] dark:hover:bg-muted/30";
              return (
                <Fragment key={r.key}>
                  {i === totalAt && totalRow()}
                  <tr className={`group/row h-[43px] ${LINE} ${tone} ${isMoving || (active && !target) ? "opacity-40" : ""} transition-colors data-[highlight=true]:bg-primary/15 data-[highlight=true]:shadow-[inset_3px_0_hsl(var(--primary))]`}
                    data-player-row={p?.playerId} data-saved={savedNote ? "" : undefined} style={savedNote ? SAVED_ROW : undefined} {...rowHandlers(r, target, isMoving)}>
                    <td className={`pl-4 pr-1 font-display text-[18px] font-normal leading-none ${bench ? "text-[#5C6B85] dark:text-muted-foreground" : "text-primary"}`}>{slotCell(r, target)}</td>
                    {p ? (
                      <td className="whitespace-nowrap px-1 py-1">
                        <div className="flex items-center gap-2">
                          {canEdit && <RowGrip p={p} isMoving={isMoving} onPick={onPick} effectiveOn={effectiveOn} />}
                          {onStartTrade && <button type="button" onClick={(e) => { e.stopPropagation(); onStartTrade(p.playerId); }} aria-label={`Start a trade for ${p.name}`} title={`Start a trade for ${p.name}`} className="flex h-7 w-4 shrink-0 items-center justify-center rounded text-[18px] font-bold leading-none text-primary hover:bg-primary/10">+</button>}
                          {trade && <RowTradeButton p={p} trade={trade} />}
                          <div className="min-w-0 flex-1 leading-tight">
                            <div className={`font-semibold ${p.alive === false ? "text-muted-foreground" : "text-primary"}`}>{p.playerId ? <PlayerName id={p.playerId} name={p.name} /> : p.name}{p.alive === false && <span className="ml-1.5 text-[11px] font-semibold text-muted-foreground">Out</span>}</div>
                            <div className="mt-0.5 flex items-center gap-[5px] text-[11.5px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}{posList(p.positions).join(", ")}{p.cost && <span className="-ml-0.5 whitespace-nowrap" title={p.cost.kind === "salary" ? `Salary ${p.cost.cell}` : undefined}>· {p.cost.kind === "salary" ? p.cost.cell : p.cost.label}</span>}<RowTags p={p} /></div>
                            {p.override && <div className="mt-0.5 whitespace-normal text-[11.5px] font-semibold leading-tight text-secondary dark:text-foreground">{p.override}</div>}
                            {savedNote && <div className={SAVED_NOTE}>{savedNote}</div>}
                            <RowPending p={p} />
                          </div>
                        </div>
                      </td>
                    ) : <td className="whitespace-nowrap px-1 text-[12.5px] text-muted-foreground">{r.open ? openLabel(r.slot, r.open) : "Empty"}</td>}
                    {grid.game && <td className="whitespace-nowrap px-1">{p && <GameCell p={p} reserve={isReserveSlot(r.slot)} />}</td>}
                    {grid.ranks && (() => {
                      const v = p ? seasonValueRead(p.seasonValue, value?.read ?? "gross") : null;
                      return <><td className="px-[3px] text-center">{v ? v.rank ?? "-" : ""}</td><td className="px-[3px] text-center text-muted-foreground">{v ? v.overall ?? "-" : ""}</td><td className={`px-[3px] text-center font-semibold ${(v?.dollars ?? 0) < 0 ? "text-destructive" : ""}`}>{v ? (v.dollars == null || !Number.isFinite(v.dollars) ? "-" : fmtDollarTenths(v.dollars)) : ""}</td></>;
                    })()}
                    {!blank && cells && cells.map((c) => <td key={c.key} colSpan={c.span} className={`${align(c)} ${p?.cells?.[c.key] === 0 ? FAINT : ""} ${p ? statcastTint(c, p.cells?.[c.key]) : ""}`}>{p ? <TeamViewCell kind={c.kind} cat={c.key} value={p.cells?.[c.key]} digits={c.digits} pct={cellPct} tuned /> : ""}</td>)}
                    {!blank && points && <td className={`${STAT_TD} text-[14px] ${p?.played ? PTS_EMPHASIS : FAINT}`}>{p?.played ? fmtPts(p.points ?? 0) : p ? "-" : ""}</td>}
                    {!blank && !cells && lead.map((k, j) => statCell(k, p ? leadText(k, p) : "", j))}
                    {!blank && !cells && cats.map((c) => statCell(c, p ? statText(c, p) : "", 1))}
                    {fill("td")}
                    {columns.map((c) => <td key={c.id} className="px-2 text-[12px]">{p ? <ColumnValueInput leagueId={leagueId} playerId={p.playerId} col={c} value={p.cols?.[c.id]} /> : ""}</td>)}
                    <td className="pr-3 text-right"><span className="inline-flex align-middle">{p && grid.drop && <RowDrop p={p} active={active} onDrop={onDrop} dropFor={dropFor} nextDay={nextDay} effectiveOn={effectiveOn} quiet />}</span></td>
                  </tr>
                </Fragment>
              );
            })}
            {totalAt < 0 && totalRow()}
            {open.length > 0 && (
              <tr className={`h-[38px] text-[12.5px] text-muted-foreground ${TINT}`}>
                <td colSpan={nCols} className="pl-4">{open.map((r) => <span key={r.key} className="mr-[26px] whitespace-nowrap"><span className="mr-[7px] font-display text-[16px] text-[#5C6B85] dark:text-muted-foreground">{slotCode(r.slot)}</span>{r.open} open spot{r.open === 1 ? "" : "s"}</span>)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {sheet && <PhoneRowSheet sheet={sheet} setSheet={setSheet} rows={rows} slots={override?.slots ?? null} custom={custom} columns={columns} leagueId={leagueId} onMove={onMove} onDrop={onDrop} effectiveOn={effectiveOn} nextDay={nextDay} override={override} />}
    </div>
  );
}
