/**
 * The league's Transactions page on the desktop: each move on two lines under the day it
 * happened. The first names the team, how it got the player and when; the second puts Added beside Dropped, or what each
 * side of a trade gets. By type (the tabs) and by team (the select), 25 a page. The phone keeps MovesPage.
 */
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import { movesPage, type MoveFilter } from "@shared/hosted/historyMoves";
import { titleCase } from "@shared/hosted/titleCase";
import { Card, CardHead } from "./DesktopShell";
import { DeskCircle, DeskSelect, type TeamLogo } from "./historyDesk";
import { FrameTabs } from "./leagueFrame";
import { MOVE_TABS, PageNav, moveDay, moveTime, type MoveAsset, type MoveModel, type MoveSide } from "./MoveCard";
import { MovePiece } from "./movePieces";
import { useLedgerMoves } from "./TransactionLedger";

function Team({ id, name, flogo }: { id?: string | null; name: string; flogo: TeamLogo }) {
  return <span className="inline-flex min-w-0 items-center gap-2"><DeskCircle id={id ?? null} name={name} flogo={flogo} size={24} /><span className="font-semibold leading-tight [overflow-wrap:anywhere]">{name}</span></span>;
}

const Pieces = ({ list }: { list: readonly MoveAsset[] }) => <span className="min-w-0">{list.map((a) => <MovePiece key={a.key} a={a} />)}</span>;

/** The second line: one side, or two with a mark between them. A trade of three teams or more gets a line a team. */
function Sides({ sides, mark }: { sides: readonly ReactNode[]; mark: ReactNode }) {
  const cell = "flex min-w-0 items-center gap-2 px-4 py-[9px]";
  if (sides.length !== 2) return <div className="divide-y divide-border">{sides.map((s, i) => <div key={i} className={cell}>{s}</div>)}</div>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_38px_minmax(0,1fr)]">
      <div className={cell}>{sides[0]}</div>
      <div className="flex items-center justify-center border-x border-border text-muted-foreground">{mark}</div>
      <div className={cell}>{sides[1]}</div>
    </div>
  );
}

/** How the move came about, at the right of the first line: "Waivers, $11", "Free Agents", a losing claim's "Outbid at $23". */
function How({ m }: { m: MoveModel }) {
  const bid = m.added[0]?.bid;
  if (m.kind === "claim") {
    if (m.lost) return <span><b className="font-semibold text-destructive">{m.lost}</b>{bid ? ` at ${bid}` : ""}</span>;
    if (m.status) return <span><b className={`font-semibold ${m.status.dead ? "text-destructive" : "text-warning"}`}>{m.status.text}</b>{bid ? ` at ${bid}` : ""}</span>;
    return <span>Waivers{bid ? `, ${bid}` : ""}</span>;
  }
  if (m.kind === "commish") return <span>{(m.added[0] ?? m.dropped[0])?.note}</span>;
  return m.added.length ? <span>Free Agents</span> : null;
}

function MoveBox({ m, flogo }: { m: MoveModel; flogo: TeamLogo }) {
  const trade = m.kind === "trade" && !!m.sides?.length;
  // A claim that has not gone through moved nobody yet, so its words say what it asked for.
  const asked = m.kind === "claim" && !!m.status;
  const verb = (word: string, cls: string) => <b className={`w-[58px] shrink-0 text-[12px] font-semibold ${asked ? "text-muted-foreground" : cls}`}>{word}</b>;
  const sides: ReactNode[] = trade
    ? m.sides!.map((s: MoveSide) => <Fragment key={s.teamId}><Team id={s.teamId} name={s.teamName} flogo={flogo} /><span className="shrink-0 text-muted-foreground">gets</span><span className="ml-3 min-w-0">{s.assets.length ? <Pieces list={s.assets} /> : <span className="text-muted-foreground">Nothing</span>}</span></Fragment>)
    : [
      m.added.length > 0 && <>{verb(asked ? "Claimed" : "Added", "text-primary")}<Pieces list={m.added} /></>,
      m.dropped.length > 0 && <>{verb(asked ? "To Drop" : "Dropped", "text-destructive")}<Pieces list={m.dropped} /></>,
    ].filter(Boolean);
  // Why a claim lost is already on the first line.
  const foot = m.lost ? null : m.footnote;
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background text-[13px]">
      <div className="flex min-h-[38px] flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-[5px]">
        {trade ? <b className="font-semibold text-secondary dark:text-foreground">Trade</b> : m.teamName ? <Team id={m.teamId} name={m.teamName} flogo={flogo} /> : null}
        {m.status && m.kind !== "claim" && <span className={`text-[12px] font-semibold ${m.status.dead ? "text-destructive" : "text-warning"}`}>{m.status.text}</span>}
        <span className="ml-auto flex items-center gap-3.5 text-[12px] text-muted-foreground">
          {!trade && <How m={m} />}
          <span className="min-w-[58px] whitespace-nowrap text-right tabular-nums">{moveTime(m.at)}</span>
          {m.actions && !foot && <span className="flex shrink-0 items-center gap-1.5">{m.actions}</span>}
        </span>
      </div>
      {sides.length ? <Sides sides={sides} mark={trade ? <ArrowLeftRight className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />} /> : <div className="px-4 py-[9px] text-muted-foreground">Roster edit</div>}
      {foot && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-1.5 text-[12px] text-muted-foreground">
          <span className="min-w-0 flex-1">{foot}</span>
          {m.actions && <span className="flex items-center gap-1.5">{m.actions}</span>}
        </div>
      )}
    </div>
  );
}

export function MovesDesk({ leagueId }: { leagueId: string }) {
  const { moves, look, review, vetoSheet, isLoading: loading, ledgerOff: off } = useLedgerMoves(leagueId, 300);
  const flogo: TeamLogo = (id) => look(id).logo;
  const [q, setQ] = useState<{ filter: MoveFilter; team: string | null; page: number }>({ filter: "all", team: null, page: 1 });
  const r = useMemo(() => movesPage(moves, q), [moves, q]);
  const line = (words: string) => <p className="px-5 py-4 text-[13px] text-muted-foreground">{words}</p>;
  const days: { day: string; rows: MoveModel[] }[] = [];
  for (const m of r.items) {
    const day = moveDay(m.at);
    if (days[days.length - 1]?.day === day) days[days.length - 1].rows.push(m); else days.push({ day, rows: [m] });
  }
  const { page } = r;
  return (
    <Card>
      {vetoSheet}
      <CardHead title="Transactions" right={review && <span className="text-[13px]">Trade Review: {titleCase(review)}</span>} />
      {off ? line("The transaction log starts once the league database is updated. Adds, drops and trades still work.") : <>
        <FrameTabs label="Kind of move" items={MOVE_TABS} active={q.filter} onChange={(filter) => setQ({ ...q, filter, page: 1 })} right={
          <span className="flex shrink-0 items-center gap-4 py-1 text-[12px] text-muted-foreground">
            <DeskSelect label="Team" showLabel value={q.team ?? "all"} onChange={(t) => setQ({ ...q, team: t === "all" ? null : t, page: 1 })} items={[["all", "All Teams"], ...r.teams.map((t) => [t.id, t.name] as const)]} />
            <span className="tabular-nums">{page.total ? `${page.start + 1} to ${page.start + r.items.length} of ${page.total}` : "0 moves"}</span>
          </span>
        } />
        {loading ? line("Loading moves.") : !page.total ? line(r.stored ? "No moves match those filters." : "No transactions yet. Adds, drops, waiver claims and trades show here.") : (
          <div className="bg-[#F3F5F8] px-5 pb-5 pt-4 dark:bg-muted/40">
            {days.map((d, i) => (
              <section key={d.rows[0].key} className={i ? "mt-[18px]" : ""}>
                <h3 className="mb-2 font-display text-[20px] leading-none text-secondary dark:text-foreground">{d.day}</h3>
                <div className="grid gap-2">{d.rows.map((m) => <MoveBox key={m.key} m={m} flogo={flogo} />)}</div>
              </section>
            ))}
          </div>
        )}
        <PageNav page={page} onPage={(n) => setQ({ ...q, page: n })} pad="px-5" />
      </>}
    </Card>
  );
}
