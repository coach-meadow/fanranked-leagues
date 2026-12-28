/**
 * The Team screen's day in the hosted phone look (spec block `team`, tools/s1.mjs teamBody from the date row down):
 * the control bar, the line of dates
 * under it, the cap line (offseason), both totals lines, then Hitters and Pitchers (no buttons on the heads: Start Active
 * lives in Team Settings and Optimize is gone from the phone), each with its column heads, starters, Bench and IL,
 * Minors and the Total line. A keeper carries a K after his name and a salary a black chip after the positions. Today's DayView (fun/PlayoffDraft.tsx) holds every
 * value and handler and hands them over (dayModel.ts); this file only lays them out. Today's notices, sheets and trays
 * are drawn between the .smp roots, never inside one (CODEMAP section 4).
 */
import { Fragment, createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { slotCode, isReserveSlot, isCustomSlotKey, slotLabel, type SlotKey } from "@shared/hosted/rosterSlots";
import { collapseOpenRows } from "../../../fun/teamFirst";
import { gameParts } from "../../../fun/rosterRow";
import { posList, fmtTime } from "../../../fun/AppShell";
import { PhoneRowSheet, isBenchRow, moveTargetOk, type PhoneRow, type PhoneRowSheetState } from "../../../fun/PhoneRoster";
import { ColumnLine } from "../../../fun/RosterColumnCells";
import { InjuryTagBadge } from "../../../fun/InjuryTagBadge";
import { dropsTomorrow } from "../../../fun/AddFromTeam";
import { ColHead, HostedPlayerRow, HostedRoot } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import { useHostedSettingsOpener } from "../../shell/viewSettingsContext";
import { StatRangeSheet, TeamSettingsSheet } from "./TeamSettings";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import type { HostedDayModel, HostedDaySide } from "./dayModel";
import { RANK_HEAD, gameText, lineupMark, notInLineup, offseasonFigures, offseasonStatCols, openLine, statCols, teamTopLines, totalLabel } from "./teamRows";
import "./team.css";
import { clsx as cx } from "clsx";

/** The players on the team in view that carry a keeper's K (the Team screen's own team only; KeepersPanel.useKeeperMarks). */
export const HostedKeeperMarks = createContext<Set<string> | null>(null);

/** The Total label with today's What Total Counts beside the word Total (TotalInfo draws its hosted trigger here). */
function totalWithInfo(label: string, info: ReactNode): ReactNode {
  if (!info || !label.startsWith("Total")) return label;
  return <>Total{info}{label.slice("Total".length)}</>;
}

/** One totals line at the top (spec sumLine): the side's heads over its starters' totals. */
function SumLine({ labels, values, cols }: { labels: string[]; values: string[]; cols: string }) {
  return (
    <>
      <div className="th thc" style={{ gridTemplateColumns: cols, padding: "6px 10px 0" }}>{labels.map((l, i) => <span key={i}>{l}</span>)}</div>
      <div className="totrow" style={{ gridTemplateColumns: cols, background: "transparent", border: 0, paddingTop: 4 }}>{values.map((v, i) => <span key={i}>{v || "-"}</span>)}</div>
    </>
  );
}

/** The game at the right of the name line: the lineup mark, then "@ WSH F 5-3" (the score green or red), or No Game.
 *  Offseason Mode puts the $ there alone: whole dollars in Bebas Neue, the Players tab's size, for the
 *  season the bar names; the rank leads the stat line.
 */
function GameRight({ p, reserve, offseason, seasonValue, view }: { p: any; reserve: boolean; offseason: boolean; seasonValue: HostedDayModel["seasonValue"]; view: ValueView }) {
  if (offseason) return <span className="usd">{offseasonFigures(p, seasonValue, view).dollars}</span>;
  const g = gameText(p, fmtTime);
  if (g === null) return null;
  if (g === "none") return <span className="gmr">No Game</span>;
  const mark = lineupMark(p, reserve);
  return (
    <span className="gmr">
      {mark && <i className={cx("bo", mark.out && "x")} title={mark.out ? "Not in the lineup" : undefined}>{mark.text}</i>}
      {g.head}
      {g.when && <span className="hp-when">{g.when}</span>}
      {g.inning && <>&nbsp;{g.inning}</>}
      {g.score && <b className={g.tone === "up" ? "wn" : g.tone === "down" ? "ls" : undefined}>{g.score}</b>}
    </span>
  );
}

/** Line 2 after the club chip: the positions, the P (prospect) or M (minors) tag, the cost, and today's status marks.
 *  A salary is a black chip right after the positions, no word and no contract years; a keeper pick
 *  stays words.
 */
function PosLine({ p }: { p: any }) {
  const pick = p.cost?.kind === "pick" ? p.cost.label : null;
  return (
    <>
      {posList(p.positions).slice(0, 3).join(", ")}
      {p.prospect ? <i className="ptg">P</i> : p.inMinors ? <i className="ptg hp-m">M</i> : null}
      {p.cost?.kind === "salary" && p.cost.cell && <i className="sbadge" title="Salary">{p.cost.cell}</i>}
      {pick && <> · {pick}</>}
      {p.injuryTag && <> <InjuryTagBadge tag={p.injuryTag} /></>}
      {p.alive === false && <> · Out</>}
      {p.pendingNote && <> · <span className="hp-pend">{p.pendingNote}</span></>}
    </>
  );
}

interface SideProps {
  title: string;
  side: HostedDaySide;
  pitcher: boolean;
  t: NonNullable<HostedDayModel["tables"]>;
  setSheet: (s: { s: PhoneRowSheetState; rows: PhoneRow[] } | null) => void;
  seasonValue: HostedDayModel["seasonValue"];
  view: ValueView;
}

/** One side of the roster: the section head, the column heads, the rows with their bands, the Total line. */
function Side({ title, side, pitcher, t, setSheet, seasonValue, view }: SideProps) {
  const marks = useContext(HostedKeeperMarks);
  const { box, rows } = side;
  // Offseason Mode: the rank is the stat line's first cell, under a "#" head.
  const off = t.offseason;
  const cols = off ? offseasonStatCols(box.labels, pitcher) : statCols(box.labels, pitcher);
  const { moving } = t;
  const okHere = (r: PhoneRow) => moveTargetOk(moving, r, t.custom);
  const shown = collapseOpenRows(rows);
  const isBench = isBenchRow;
  const benchAt = shown.findIndex(isBench);
  const minorsAt = shown.findIndex((r) => r.slot === "MiLB");
  const nPlayers = rows.filter((r) => r.player).length;
  const slotText = (slot: SlotKey) => (isCustomSlotKey(slot) ? slotLabel(slot, t.custom) : slotCode(slot));
  const band = (label: string) => <div className="band" style={{ fontSize: 11, padding: "7px 12px" }}>{label}</div>;
  return (
    <>
      <div className="sech"><span className="h2">{title}</span></div>
      <ColHead cols={cols} heads={off ? [RANK_HEAD, ...box.labels] : box.labels} />
      {shown.map((r, i) => {
        const p = r.player;
        const reserve = isReserveSlot(r.slot);
        const bench = reserve || r.slot === "BN";
        const target = okHere(r);
        const isMoving = !!p && moving?.playerId === p.playerId;
        const drop = () => { if (target && moving) { t.onMove(moving.playerId, r.slot, p?.playerId ?? null); t.onPick(null); } };
        const tile = target ? (r.slot === "BN" && !p ? "Bench" : "Here") : slotText(r.slot);
        const slot = t.canEdit ? (
          <button type="button" className={cx("hp-slot", target && "tgt")}
            aria-label={p ? (isMoving ? "Cancel move" : p.locked ? `${p.name}: game started, options` : `Move ${p.name}`) : `${slotCode(r.slot)} spot`}
            onClick={(e) => { e.stopPropagation(); if (moving) { if (target) drop(); else if (isMoving) t.onPick(null); return; } if (p) setSheet({ s: { p, mode: p.locked ? "menu" : "swap" }, rows }); }}>{tile}</button>
        ) : <span className="hp-slot">{tile}</span>;
        const also = p?.game ? [gameParts(p.game, fmtTime).also, p.game.round].filter(Boolean).join(" · ") : "";
        const ilFlag = !!p?.onIl && !p.injuryTag;
        const cls = cx(p && notInLineup(p, reserve) && !target && !isMoving && "nl", p && !p.game && !t.offseason && "ng", target && "hp-tgt", (isMoving || (moving && !target)) && "hp-dim");
        return (
          <Fragment key={r.key}>
            {i === benchAt && band("Bench and IL")}
            {i === minorsAt && minorsAt !== benchAt && band("Minors")}
            <div className="hp-rowwrap" onClick={target ? drop : undefined} role={target ? "button" : undefined}>
              {p ? (
                <HostedPlayerRow
                  className={cls}
                  slot={slot}
                  bench={bench}
                  name={p.name}
                  mark={marks?.has(String(p.playerId)) ? <i className="kbadge" title="Keeper">K</i> : undefined}
                  playerId={p.playerId ?? null}
                  club={p.team ?? null}
                  pos={<PosLine p={p} />}
                  right={<GameRight p={p} reserve={reserve} offseason={t.offseason} seasonValue={seasonValue} view={view} />}
                  rightSub={ilFlag || also ? <>{also}{also && ilFlag ? " · " : ""}{ilFlag && <b className="hp-il">IL</b>}</> : undefined}
                  stats={off ? [offseasonFigures(p, seasonValue, view).rank, ...box.cells(p)] : box.cells(p)}
                  cols={cols}
                  act={t.dropFor && t.canEdit && !p.cantDrop ? { label: t.dropFor.picked === p.playerId ? "Dropping" : "Drop", kind: t.dropFor.picked === p.playerId ? "done" : "out", onClick: () => t.dropFor!.pick(p), ariaLabel: t.dropFor.picked === p.playerId ? `${p.name} picked to drop. Tap to change.` : `Drop ${p.name}${dropsTomorrow(p, t.dropFor.nextDay) ? ", effective tomorrow" : ""}` } : undefined}
                />
              ) : (
                <HostedPlayerRow className={cls} slot={slot} bench name={<span className="hp-open">{r.open ? openLine(r.slot, r.open) : "Empty"}</span>} />
              )}
              {p?.override && <div className="hp-cols"><b>{p.override}</b></div>}
              {p && t.columns.length > 0 && <div className="hp-cols"><ColumnLine columns={t.columns} values={p.cols} /></div>}
            </div>
          </Fragment>
        );
      })}
      {nPlayers > 0 && !t.noTotal && (
        <div className="totrow tot2" style={{ gridTemplateColumns: cols }}>
          <span className="tl">{totalWithInfo(totalLabel({ slots: !!t.slots, showPlayed: t.showPlayed, played: side.totals?.played }), t.totalInfo)}</span>
          {box.total.map((v, i) => <span key={i}>{v}</span>)}
        </div>
      )}
    </>
  );
}

/** The offseason's figures in words: what the bar shows ("2026 Season", "2027 Projected") and the line under it
 *  ("2026 Earned, Gross"). The season comes from team-day; nothing is worked out here. */
function seasonWords(m: HostedDayModel, rangeLabel: string): { show: string; line: string } {
  const sv = m.seasonValue;
  const year = sv?.season != null ? `${sv.season} ` : "";
  if (sv?.kind === "projected") return { show: `${year}Projected`, line: `${year}Projected` };
  return { show: `${year}${rangeLabel}`, line: sv ? `${year}Earned, ${VALUE_VIEW_COPY[m.read.view].label}` : "" };
}

/** The control bar, the totals, both sides, today's notices and sheets in today's order. */
export function HostedDay({ m }: { m: HostedDayModel }) {
  const [sheet, setSheet] = useState<{ s: PhoneRowSheetState; rows: PhoneRow[] } | null>(null);
  // Team Settings or Stat Range, open over the page. The title bar's settings button opens Team Settings too.
  const [panel, setPanel] = useState<"settings" | "range" | null>(null);
  const openSettings = useCallback(() => setPanel("settings"), []);
  useHostedSettingsOpener(openSettings);
  const closePanel = () => setPanel(null);
  const t = m.tables;
  const rangeLabel = m.rangeGroups.flatMap((g) => g.options).find((o) => o.value === m.span)?.label ?? "Today";
  const hitCols = statCols(m.totals.H.labels, false);
  const pitCols = statCols(m.totals.P.labels, true);
  const off = m.offseason ? seasonWords(m, rangeLabel) : null;
  // No totals strip and no dates line in the whole offseason.
  const { totals: showTotals, dates } = teamTopLines({ offseason: m.offseason, totalsShow: m.totals.show, coverDates: m.coverDates });
  const gear = <button type="button" className="ib cb-g" aria-label="Team settings" onClick={openSettings}><HostedIcon name="gear" /></button>;
  return (
    <>
      <HostedRoot>
        {off ? (
          <div className="cbar off">
            <button type="button" className="sel cb-r" aria-label={`Stat Range: ${off.show}`} onClick={() => setPanel("range")}>
              <span className="sl-l">Show</span><b>{off.show}</b><span className="end"><HostedIcon name="down" size="s" /></span>
            </button>
            {gear}
          </div>
        ) : (
          <div className="cbar">
            <div className="cb-day">
              <button type="button" className="ib" aria-label="Previous day" onClick={m.prevDay} {...m.stepIntents.prevIntent}><HostedIcon name="left" size="s" /></button>
              <span className="d" aria-label={m.dayLabel}>{fmtIsoMonthDay(m.date)}</span>
              <button type="button" className="ib" aria-label="Next day" onClick={m.nextDay} {...m.stepIntents.nextIntent}><HostedIcon name="chev" size="s" /></button>
            </div>
            <button type="button" className="sel cb-r" aria-label={`Stat Range: ${rangeLabel}`} onClick={() => setPanel("range")}>
              <span>{rangeLabel}</span><span className="end"><HostedIcon name="down" size="s" /></span>
            </button>
            {gear}
          </div>
        )}
        {(!m.isToday && !off) || m.live || dates || off?.line ? (
          <div className="cb-sub">
            {!m.isToday && !off && <button type="button" className="link" onClick={m.toToday}>Back to Today</button>}
            {(m.live || dates) && <span>{m.live && <b className="hp-live">Live</b>}{m.live && dates ? " · " : ""}{dates}</span>}
            {off?.line && <span>{off.line}</span>}
          </div>
        ) : null}
        {/* The cap line in the offseason only: in season the Team tab leaves it to the cap sheet. */}
        {off && m.capLine && <div className="capl"><span>Cap</span><b>{m.capLine}</b></div>}
      </HostedRoot>
      {m.noticesTop}
      {showTotals && (
        <HostedRoot>
          <div className="stack" style={{ marginTop: 8 }}><div className="card" style={{ paddingBottom: 6 }}>
            <SumLine labels={m.totals.H.labels} values={m.totals.H.total} cols={hitCols} />
            <SumLine labels={m.totals.P.labels} values={m.totals.P.total} cols={pitCols} />
          </div></div>
        </HostedRoot>
      )}
      {m.noticesMid}
      {t && (
        <HostedRoot>
          <Side title="Hitters" side={t.hitters} pitcher={false} t={t} setSheet={setSheet} seasonValue={m.seasonValue} view={m.read.view} />
          <Side title="Pitchers" side={t.pitchers} pitcher t={t} setSheet={setSheet} seasonValue={m.seasonValue} view={m.read.view} />
        </HostedRoot>
      )}
      {sheet && t && <PhoneRowSheet sheet={sheet.s} setSheet={(s) => setSheet(s ? { s, rows: sheet.rows } : null)} rows={sheet.rows} slots={t.slots} custom={t.custom} columns={t.columns} leagueId={t.leagueId} onMove={t.onMove} onDrop={t.onDrop} effectiveOn={t.effectiveOn} nextDay={t.nextDay} override={t.override} />}
      {panel === "settings" && <HostedRoot className="hp-layer"><TeamSettingsSheet m={m} onClose={closePanel} /></HostedRoot>}
      {panel === "range" && <HostedRoot className="hp-layer"><StatRangeSheet m={m} onClose={closePanel} /></HostedRoot>}
      {m.overlays}
    </>
  );
}
