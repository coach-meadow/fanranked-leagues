/**A contract's year boxes and their legend, the My Team | League switch, and
 * the League board (every team on one line, the team's name pinned on the left, every other column in one shared
 * sideways scroll with edge fades and the Swipe / All in View hint, centered sortable heads, rows that open to their top
 * contracts with Open Ledger). Part 2 (Salary Cap, Keeper and Dynasty Front Office) draws with these too.
 *
 * Display only: the board, its cells, its sort and the boxes come from shared/hosted/dynastyLedger.ts. Everything sits
 * inside <HostedRoot>. The ledger's head, stage line, room line, groups, seasons table and team sheet draw with the
 * screens' dynasty.css, so they sit under a "dlg" root (the screen's, or the sheet body's).
 */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import type { Board, BoardRow, BoardSort, YearBoxes as YearBoxesModel } from "@shared/hosted/dynastyLedger";
import type { StageLine } from "@shared/hosted/dynastyLedgerWords";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { errMsg } from "../../fun/Sheet";
import { syncWatchlist, toggleWatch, watchedIds } from "../../fun/watchlist";
import { HostedIcon } from "../icons";
import { HostedSheet } from "../shell/HostedSheet";
import { InfoTap } from "./InfoTap";
import { HostedCard, HostedRoot, type RowAction } from "./HostedKit";
import "./ledger.css";
import { clsx as cx } from "clsx";

/** A deal's year boxes under its salary: navy for each year played or under way, gray for each to come; one green box for
 *  a floating player. 10 by 10, 2px apart, 2px corners. */
export function YearBoxes({ boxes }: { boxes: YearBoxesModel | null | undefined }) {
  if (!boxes) return null;
  return (
    <span className="ybx" role="img" aria-label={boxes.label} title={boxes.label}>
      {boxes.floating ? <i className="flt" /> : Array.from({ length: boxes.n }, (_, i) => <i key={i} className={i < boxes.filled ? "f" : undefined} />)}
    </span>
  );
}

/** The (i) by the contracts heading: what the boxes mean, each key drawn as it shows on a row. */
export function YearBoxLegend({ legend }: { legend: { title: string; text: string; keys: { boxes: YearBoxesModel; line: string }[] } }) {
  return (
    <InfoTap title={legend.title} text={legend.text}>
      <div className="ilg">
        {legend.keys.map((k) => <div key={k.line} className="ylg"><YearBoxes boxes={k.boxes} /><span>{k.line}</span></div>)}
      </div>
    </InfoTap>
  );
}

export interface LeagueBoardProps {
  board: Board;
  /** The rows in the order to draw them (sortBoard). */
  rows: readonly BoardRow[];
  sort: BoardSort;
  onSort: (key: string) => void;
  /** The team opened under its row, or null. */
  open: string | null;
  onToggle: (id: string) => void;
  /** What an opened team shows: the line's words ("Top 8 Contracts by Salary") and its rows. */
  expand: (row: BoardRow) => { what: string; body: ReactNode };
  /** Open Ledger: My Team on that team. */
  onLedger: (row: BoardRow) => void;
  /** The team name column's width. */
  nameWidth?: number;
}

/**
 * Every team on one line: the name pinned on the left, the stage's column, the money by season and the counts in one
 * sideways scroll shared by the head and every row. A head sorts (a second tap flips it); a row opens to the team's top
 * players.
 */
export function LeagueBoard(p: LeagueBoardProps) {
  const [edgeRef, edges] = useScrollEdges<HTMLDivElement>();
  const tpl = `var(--lgn) ${p.board.cols.map((c) => `${c.width}px`).join(" ")}`;
  const how = `${p.board.info} Tap a head to sort by it, again to flip it. Tap a team for its players; Open Ledger shows its whole ledger.`;
  return (
    <div className="lgw">
      <div className={cx("lgh", !edges.over && "fits")}>
        <span className="lght">{p.rows.length} Teams · {p.board.what}<InfoTap title={p.board.what} text={how} /></span>
        <span className="b1sw">Swipe<HostedIcon name="chev" size="xs" /></span>
        <span className="b1all">All in View</span>
      </div>
      <div className="stack">
        <div className="card lgcard">
          <div ref={edgeRef} className={cx("lgt", !edges.left && "s0", !edges.right && "s1")} style={p.nameWidth ? { ["--lgn" as string]: `${p.nameWidth}px` } : undefined}>
            <div className="lgr lgH" style={{ gridTemplateColumns: tpl }}>
              <span className="lgL">Team</span>
              {p.board.cols.map((c) => {
                const on = c.key === p.sort.key;
                return (
                  <button key={c.key} type="button" className={on ? "on" : undefined} onClick={() => p.onSort(c.key)} aria-label={`Sort by ${c.label}`} aria-sort={on ? (p.sort.dir === "d" ? "descending" : "ascending") : undefined}>
                    <span className="lgl">{c.label}{on && <i className="lga" aria-hidden>{p.sort.dir === "d" ? "▼" : "▲"}</i>}</span>
                  </button>
                );
              })}
            </div>
            {p.rows.map((r) => {
              const isOpen = p.open === r.id;
              const ex = isOpen ? p.expand(r) : null;
              return (
                <Fragment key={r.id}>
                  <button type="button" className={cx("lgr lgB", r.me && "me", isOpen && "open")} aria-expanded={isOpen} style={{ gridTemplateColumns: tpl }} onClick={() => p.onToggle(r.id)} data-testid={`lg-row-${r.id}`}>
                    <span className="lgL"><span className="lgn">{r.name}</span><HostedIcon name="down" className="lgch" /></span>
                    {p.board.cols.map((c) => {
                      const cell = r.cells[c.key];
                      return <span key={c.key} className={cx("lgv", cell?.word && "wd", cell?.tone)}>{cell?.text ?? "-"}</span>;
                    })}
                  </button>
                  {ex && (
                    <div className="lgx">
                      <div className="lgxh"><span>{ex.what}</span><button type="button" className="link" onClick={() => p.onLedger(r)}>Open Ledger</button></div>
                      {ex.body}
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One cell of the head's strip: a season (or a fact) over its figure and what the figure is. */
export interface LedgerStripCell { key: string; head: string; value: string; label: string; on?: boolean; tone?: "dn" }

/** The ledger's head: the team switcher, whose ledger and the stage (or Back to Mine), the strip. */
export function LedgerHead({ name, other, stageName, today, strip, onTeams, onMine }: {
  name: string; other: boolean; stageName: string; today: string; strip: readonly LedgerStripCell[]; onTeams: () => void; onMine: (() => void) | null;
}) {
  return (
    <div className="ledh">
      <button type="button" className="tsw" onClick={onTeams} aria-haspopup="dialog">{name}<HostedIcon name="down" /></button>
      <div className="ledl">
        {other
          ? <><span>Another team&apos;s ledger</span>{onMine && <button type="button" className="link" onClick={onMine}>Back to Mine</button>}</>
          : <span>Your team · <b>{stageName}</b> · {fmtIsoDay(today, true)}</span>}
      </div>
      {strip.length > 0 && (
        <div className="sstrip" style={{ ["--n" as string]: Math.min(4, strip.length) }}>
          {strip.map((c) => <div key={c.key} className={cx("sst", c.on && "on")}><em>{c.head}</em><b className={c.tone}>{c.value}</b><i>{c.label}</i></div>)}
        </div>
      )}
    </div>
  );
}

/** The stage line: the stage and when it is due, What to Do opening its sheet. */
export function StageRow({ line, onJob }: { line: StageLine; onJob: () => void }) {
  return (
    <div className={cx("stln", line.calm && "calm")}>
      <span><b>{line.k}</b> · {line.due}</span>
      <button type="button" className="link" onClick={onJob}>What to Do</button>
    </div>
  );
}

/** A live draft's line: what is live and since when, Open Draft Room beside it. */
export function RoomRow({ head, when, draftId }: { head: string; when: string; draftId: string | null | undefined }) {
  const [, navigate] = useLocation();
  return (
    <div className="stln room">
      <span><b>{head}</b><span style={{ display: "block" }}>{when}</span></span>
      <button type="button" className="btn pa" onClick={() => { if (draftId) navigate(`/leagues/draft/${draftId}`); }} disabled={!draftId}>Open Draft Room</button>
    </div>
  );
}

/** The What to Do sheet's top: when, the sentence, the (i). */
export function JobHead({ line }: { line: StageLine }) {
  return <div className="ph-help"><span className="k">{line.due}</span>{line.line}{line.info && <InfoTap title={line.k} text={line.info} />}</div>;
}

export interface LedgerGroup { key: string; title: string; sub: string; rows: ReactNode[] }

/** The players in their groups, each under a head with its count and money. */
export function GroupCard({ groups }: { groups: readonly LedgerGroup[] }) {
  return <HostedCard>{groups.map((g) => <div key={g.key} className="grp"><div className="grh">{g.title}<span>{g.sub}</span></div>{g.rows}</div>)}</HostedCard>;
}

/** The Seasons view: one line per season. */
export function SeasonsCard({ table }: { table: { head: readonly string[]; rows: readonly (readonly string[])[] } }) {
  const cols = `1fr ${table.head.slice(1).map(() => "1fr").join(" ")}`;
  return (
    <HostedCard>
      <div className="yrtab h" style={{ gridTemplateColumns: cols }}>{table.head.map((h) => <span key={h}>{h}</span>)}</div>
      {table.rows.map((r) => <div key={r[0]} className="yrtab" style={{ gridTemplateColumns: cols }}>{r.map((c, i) => <span key={i}>{c}</span>)}</div>)}
    </HostedCard>
  );
}

/** A quiet card where a list has nothing in it yet. */
export function EmptyCard({ children, top }: { children: ReactNode; top?: boolean }) {
  return <div className="pad" style={top ? { paddingTop: 12 } : undefined}><div className="card ph-help">{children}</div></div>;
}

/** Whose Ledger: every team, yours marked, the one shown checked. */
export function LedgerTeamsSheet({ teams, on, onPick, onClose }: {
  teams: readonly { id: string; name: string; mine: boolean }[]; on: string | null | undefined; onPick: (id: string, mine: boolean) => void; onClose: () => void;
}) {
  return (
    <HostedRoot className="hp-layer">
      <HostedSheet title="Whose Ledger" onClose={onClose}>
        <div className="dlg"><HostedCard>{teams.map((t) => (
          <button key={t.id} type="button" className="lrow nodot" onClick={() => onPick(t.id, t.mine)}>
            <span><span className={t.mine ? "meT" : undefined}>{t.name}{t.mine ? " (You)" : ""}</span></span>
            <span className="chv">{on === t.id && <HostedIcon name="chev" size="s" />}</span>
          </button>
        ))}</HostedCard></div>
      </HostedSheet>
    </HostedRoot>
  );
}

/** Watch on a pool row: today's watch list, Saved once it is on it. */
export function useWatchAction(leagueId: string): (id: string, name: string) => RowAction {
  const { toast } = useToast();
  const [tick, setTick] = useState(0);
  useEffect(() => { void syncWatchlist(leagueId).then(() => setTick((t) => t + 1)); }, [leagueId]);
  const watched = (() => { void tick; return watchedIds(leagueId); })();
  const flip = (id: string) => {
    toggleWatch(leagueId, id, (e) => { setTick((t) => t + 1); toast({ title: "Watch list not saved", description: errMsg(e), variant: "destructive" }); });
    setTick((t) => t + 1);
  };
  return (id, name) => {
    const on = watched.has(id);
    return { label: on ? "Saved" : "Watch", kind: on ? "done" : "out", onClick: () => flip(id), ariaLabel: on ? `Stop watching ${name}` : `Watch ${name}` };
  };
}
