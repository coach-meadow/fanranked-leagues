/**
 * A past season's Moves on the desktop: a slim row a move under the day it happened, by type (the tabs)
 * and by team (the select), 25 a page from the server. The phone keeps PastMovesPage.
 */
import { useState, type ReactNode } from "react";
import { MOVES_PER_PAGE, type MoveCardData, type MoveKind, type MovesQuery } from "@shared/hosted/historyMoves";
import { fmtMoney } from "@shared/hosted/money";
import { plural } from "@shared/words";
import { TeamBadge } from "@/components/ui/team-badge";
import { LoadError, SeasonBody } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { DeskCircle } from "./historyDesk";
import { TeamName } from "./seasonDesk";
import { useSeasonMoves } from "./historyQueries";
import { FrameBand, FrameTabs } from "./leagueFrame";
import { MOVE_TABS, PageNav, type MoveAsset } from "./MoveCard";
import { PlayerName } from "./PlayerCard";
import type { SeasonFinalProps } from "./SeasonFinal";
import { inputCls } from "./Sheet";
import { reportHref, useOpenTradeReport } from "./tradeReportNav";

const KIND: Record<MoveKind, string> = { add: "Add", drop: "Drop", add_drop: "Add and drop", claim: "Claim won", trade: "Trade", commish: "Commissioner edit", other: "Move" };
const FIRST_PAGE: MovesQuery = { filter: "all", team: null, page: 1 };
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) : "Undated");

/** One player, pick or sum of money, on one line. Where a player came from or went is his hover text. */
function Piece({ a }: { a: Pick<MoveAsset, "kind" | "name" | "playerId" | "pos" | "mlb"> & { note?: string | null } }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 leading-[19px]" title={a.note ?? undefined}>
      <span className={`whitespace-nowrap font-semibold ${a.kind === "player" ? "text-primary" : ""}`}>{a.playerId ? <PlayerName id={a.playerId} name={a.name} /> : a.name}</span>
      {a.pos && <span className="whitespace-nowrap text-[12px] text-muted-foreground">{a.pos}</span>}
      {a.mlb && <TeamBadge team={a.mlb} className="text-[11px]" />}
    </span>
  );
}

function Row({ m, my, flogo, onTeam }: { m: MoveCardData; my: string | null; flogo: SeasonFinalProps["flogo"]; onTeam?: (id: string) => void }) {
  const open = useOpenTradeReport();
  // A team that never linked to a franchise here carries its host key, which opens nothing.
  const linked = (id: string | null | undefined) => (id && m.franchiseIds.includes(id) ? id : null);
  const mine = !!my && m.franchiseIds.includes(my);
  const kind = <span className="text-muted-foreground">{KIND[m.kind]}{m.status && <span className="block text-[12px] font-semibold text-destructive">{m.status.text}</span>}</span>;
  const row = `grid items-center gap-x-3 border-b border-border/70 px-5 py-2.5 text-[13px] ${mine ? "bg-primary/10" : ""} ${m.status?.dead ? "opacity-70" : ""}`;
  if (m.kind === "trade" && m.sides?.length) {
    return (
      <div className={row} style={{ gridTemplateColumns: `90px repeat(${m.sides.length}, minmax(0,1fr)) 64px` }}>
        {kind}
        {m.sides.map((s) => (
          <span key={s.teamId} className="flex min-w-0 items-center gap-2.5">
            <DeskCircle id={linked(s.teamId) ?? null} former={!linked(s.teamId)} name={s.teamName} flogo={flogo} size={28} />
            <span className="min-w-0"><span className="block leading-[19px]"><TeamName id={linked(s.teamId)} name={s.teamName} onTeam={onTeam} /> gets</span>{s.assets.length ? s.assets.map((a) => <Piece key={a.key} a={a} />) : <span className="text-muted-foreground">Nothing</span>}</span>
          </span>
        ))}
        <span className="text-right">{open && m.tradeId && <a href={reportHref(m.tradeId)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); open(m.tradeId!); }} className="font-semibold text-primary hover:underline">Analyze</a>}</span>
      </div>
    );
  }
  const side = (word: string, cls: string, list: MoveCardData["added"]) => (
    <span className="flex min-w-0 items-start gap-1.5">{list.length > 0 && <><b className={`leading-[19px] ${cls}`}>{word}</b><span className="min-w-0">{list.map((a) => <Piece key={a.key} a={a} />)}</span></>}</span>
  );
  const empty = !m.added.length && !m.dropped.length;
  return (
    <div className={row} style={{ gridTemplateColumns: "90px minmax(0,1fr) minmax(0,1.1fr) minmax(0,1.1fr) 64px" }}>
      {kind}
      <span className="flex min-w-0 items-center gap-2.5"><DeskCircle id={linked(m.teamId) ?? null} former={!linked(m.teamId)} name={m.teamName ?? "A team"} flogo={flogo} size={28} /><TeamName id={linked(m.teamId)} name={m.teamName ?? "A team"} onTeam={onTeam} /></span>
      {empty ? <span className="text-muted-foreground">Roster edit</span> : side("Added", "text-primary", m.added)}
      {side("Dropped", "text-destructive", m.dropped)}
      <b className="text-right tabular-nums">{m.bid != null ? fmtMoney(m.bid) : ""}</b>
    </div>
  );
}

export function SeasonMovesDesk({ leagueId, season, myFranchiseId, flogo, onTeam }: Pick<SeasonFinalProps, "leagueId" | "season" | "myFranchiseId" | "flogo" | "onTeam">) {
  // The filter, team and page start over when the season changes.
  const [state, setState] = useState<{ season: number; q: MovesQuery }>({ season, q: FIRST_PAGE });
  const query = state.season === season ? state.q : FIRST_PAGE;
  const set = (patch: Partial<MovesQuery>) => setState({ season, q: { ...query, ...patch } });
  const q = useSeasonMoves(leagueId, season, query);
  const page = q.data?.page;
  const items = q.data?.items ?? [];
  const line = (words: string) => <p className="px-5 py-4 text-[13px] text-muted-foreground">{words}</p>;
  let day = "";
  const rows: ReactNode[] = items.flatMap((m) => {
    const d = dayOf(m.at);
    const band = d === day ? [] : [<FrameBand key={`day-${m.key}`}>{d}</FrameBand>];
    day = d;
    return [...band, <Row key={m.key} m={m} my={myFranchiseId} flogo={flogo} onTeam={onTeam} />];
  });
  const count = page ? (page.pages > 1 ? `${page.start + 1} to ${page.start + items.length} of ${plural(page.total, "move")}` : plural(page.total, "move")) : "";
  return (
    <Card>
      <CardHead title={`${season} Moves`} right={<span className="text-[12px] tabular-nums text-muted-foreground">{count}</span>} />
      <FrameTabs label="Kind of move" items={MOVE_TABS} active={query.filter} onChange={(filter) => set({ filter, page: 1 })} right={
        <label className="flex items-center gap-2 py-1 text-[12px]"><span className="text-muted-foreground">Team</span>
          <select value={query.team ?? "all"} onChange={(e) => set({ team: e.target.value === "all" ? null : e.target.value, page: 1 })} className={`${inputCls.replace("w-full ", "")} h-8 w-auto max-w-[240px] text-[13px]`}>
            <option value="all">All Teams</option>
            {(q.data?.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      } />
      {q.isLoading ? line("Loading moves.") : q.isError ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} />
        : !page?.total ? line(q.data?.stored ? "No moves match those filters." : `No moves are stored for ${season}.`)
        : <SeasonBody busy={q.isPlaceholderData}>{rows}</SeasonBody>}
      {page && page.total > MOVES_PER_PAGE && <PageNav page={page} onPage={(n) => set({ page: n })} dim={q.isPlaceholderData} pad="px-5" />}
    </Card>
  );
}
