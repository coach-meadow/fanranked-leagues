/**
 * Spec block `activity` (Transactions and Activity): one Moves screen with two green tabs. Transactions: the type as a
 * segmented control (All, Adds, Trades, Claims; drops fold into Adds), the team in a small menu button, the count line
 * with the league's trade review, then gray date bands and each move as one small line (who did what, with its tag)
 * and every player in it as the standard player row, what happened to him on the right and a claim's price in Bebas.
 * Activity: the rank trend, the league's feed with Load More in place of today's five-row pager, Scoring Corrections
 * only when there are some, and the commissioner's log.
 *
 * Everything runs through today's code: useLedgerMoves (fun/TransactionLedger.tsx: the read, the vote, veto and reverse
 * buttons and their sheets), toMove's words, moveDay and moveTeams; the feeds read today's keys. Today's buttons on a move are drawn outside the kit's scope
 * (CODEMAP section 4).
 */
import "./moves.css";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { teamIdsOf, moveTeams } from "@shared/hosted/historyMoves";
import { reviewModeName, type ReviewMode } from "@shared/hosted/transactions";
import { activityBadge, type ActivityPlayer, type ActivityView } from "@shared/hosted/activityView";
import { RANK_TREND_MIN_DAYS, rankTrendRows } from "@shared/hosted/rankTrend";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { moveDay, type MoveAsset, type MoveModel } from "../../../fun/MoveCard";
import { useLedgerMoves } from "../../../fun/TransactionLedger";
import { Spark, fmtWhen } from "../../../fun/LeagueStrip";
import { fmtMove } from "../../../fun/AppShell";
import { HostedCard, HostedPlayerRow, HostedRoot, QuietLine, SectionHead, Seg, ViewTabs, usd } from "../../primitives/HostedKit";
import { HostedSheet } from "../../shell/HostedSheet";
import { useHostedBar } from "../../shell/barContext";
import { HostedIcon } from "../../icons";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { MoreRow, ageText } from "../h4parts";
import { PHONE_MOVE_FILTERS, assetFate, moveHead, movesCountLine, phoneMoveShown, type LedgerKind, type PhoneMoveFilter } from "../h4words";

const MOVES_STEP = 25;
const FEED_STEP = 12;
const TABS = [{ id: "transactions", label: "Transactions" }, { id: "activity", label: "Activity" }];

export function MovesScreen({ ctx }: HostedScreenProps) {
  useHostedBar({ title: "Moves" });
  const tab = ctx.place.leaguePage === "activity" ? "activity" : "transactions";
  return (
    <>
      <HostedRoot><ViewTabs items={TABS} active={tab} onChange={(id) => { if (id !== tab) ctx.openLeaguePage(id); }} /></HostedRoot>
      {tab === "transactions" ? <TransactionsTab ctx={ctx} /> : <ActivityTab ctx={ctx} />}
    </>
  );
}

/* ---------- Transactions ---------- */

function TransactionsTab({ ctx }: { ctx: HostedScreenCtx }) {
  const { data, isLoading, moves, vetoSheet, ledgerOff } = useLedgerMoves(ctx.leagueId, 300);
  const [filter, setFilter] = useState<PhoneMoveFilter>("all");
  const [team, setTeam] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [limit, setLimit] = useState(MOVES_STEP);
  const teams = useMemo(() => moveTeams(moves), [moves]);
  const raw = useMemo(() => new Map<string, any>((data?.transactions ?? []).map((t: any) => [String(t.id), t])), [data?.transactions]);
  const players: Record<string, { age?: number | null }> = data?.players ?? {};
  const list = moves.filter((m) => phoneMoveShown(m.kind as LedgerKind, filter) && (team == null || teamIdsOf(m).includes(team)));
  const policy = data?.policy;
  const review = policy && policy.mode !== "none" ? reviewModeName({ mode: policy.mode as ReviewMode, windowHours: policy.windowHours }) : null;
  const teamName = team ? teams.find((t) => t.id === team)?.name ?? "Team" : "All Teams";
  const pick = (id: string | null) => { setTeam(id); setLimit(MOVES_STEP); setPicking(false); };

  const quiet = (text: string) => <HostedRoot><div className="body" style={{ paddingTop: 10 }}><HostedCard><QuietLine>{text}</QuietLine></HostedCard></div></HostedRoot>;
  if (ledgerOff) return quiet("The transaction log starts once the league database is updated. Adds, drops and trades still work.");

  // Moves with today's buttons (vote, veto, reverse, analyze) close the kit's scope for the buttons, so the list is cut
  // into roots: a run of plain moves in one, each set of buttons between.
  const shown = list.slice(0, limit);
  const parts: ReactNode[] = [];
  let run: ReactNode[] = [];
  let lastDay = "";
  const flush = (key: string) => { if (run.length) parts.push(<HostedRoot key={`r${key}`}>{run}</HostedRoot>); run = []; };
  shown.forEach((m, i) => {
    const day = moveDay(m.at);
    if (day !== lastDay) { run.push(<div key={`b${m.key}`} className={`band hmv-band${i === 0 ? " first" : ""}`}>{day}</div>); lastDay = day; }
    run.push(<MoveBlock key={m.key} m={m} t={raw.get(m.key)} players={players} />);
    if (m.actions) {
      flush(m.key);
      parts.push(<div key={`a${m.key}`} className="h4-acts flex flex-wrap gap-2 bg-background px-3 pb-2.5 pt-1">{m.actions}</div>);
    }
  });
  if (list.length > limit) run.push(<HostedCard key="more" style={{ marginTop: 10 }}><MoreRow onClick={() => setLimit(limit + MOVES_STEP)}>Load More</MoreRow></HostedCard>);
  flush("end");

  return (
    <>
      {vetoSheet}
      <HostedRoot>
        <div className="ctl">
          <div><Seg items={PHONE_MOVE_FILTERS} active={filter} onChange={(id) => { setFilter(id as PhoneMoveFilter); setLimit(MOVES_STEP); }} /></div>
          <button type="button" className="fbtn" onClick={() => setPicking(true)} aria-haspopup="dialog">{teamName} <HostedIcon name="down" size="xs" /></button>
        </div>
        {!isLoading && moves.length > 0 && <div className="onl" style={{ paddingBottom: 4 }}>{movesCountLine(moves.length, review)}</div>}
        {isLoading && !data && <div className="body" style={{ paddingTop: 10 }}><HostedCard><QuietLine>Loading moves.</QuietLine></HostedCard></div>}
        {!isLoading && list.length === 0 && (
          <div className="body" style={{ paddingTop: 10 }}><HostedCard><QuietLine>{moves.length ? "No moves of that kind yet." : "No transactions yet. Adds, drops, waiver claims and trades show here."}</QuietLine></HostedCard></div>
        )}
      </HostedRoot>
      {parts}
      <HostedRoot><div className="body" /></HostedRoot>
      {picking && (
        <HostedRoot className="hp-layer">
          <HostedSheet title="Team" onClose={() => setPicking(false)}>
            <div className="card">
              {[{ id: null as string | null, name: "All Teams" }, ...teams].map((t) => (
                <button key={t.id ?? "all"} type="button" className="lrow nodot" onClick={() => pick(t.id)} aria-pressed={team === t.id}>
                  <span style={{ fontWeight: team === t.id ? 700 : 400 }}>{t.name}</span>
                  <span className="chv">{team === t.id ? "✓" : ""}</span>
                </button>
              ))}
            </div>
          </HostedSheet>
        </HostedRoot>
      )}
    </>
  );
}

/** Bold team names joined with "and". */
function Teams({ names }: { names: string[] }) {
  return <>{names.map((n, i) => <Fragment key={i}>{i > 0 && (i === names.length - 1 ? " and " : ", ")}<b>{n}</b></Fragment>)}</>;
}

/** One move: its head line and tag, then every player in it as the standard row. */
function MoveBlock({ m, t, players }: { m: MoveModel; t: any; players: Record<string, { age?: number | null }> }) {
  const head = moveHead({ kind: m.kind as LedgerKind, teamName: m.teamName, sides: m.sides, added: m.added, dropped: m.dropped }, m.status ?? null, t?.review?.reason);
  const dead = !!m.status?.dead;
  const bid = m.kind === "claim" && !m.status && t?.payload?.bid != null ? usd(Number(t.payload.bid)) : undefined;
  const commish = m.kind === "commish";
  const row = (a: MoveAsset, fate: string, right?: string) => (
    <HostedPlayerRow key={`${fate}${a.key}`} name={a.name} playerId={a.kind === "player" ? a.playerId : undefined} club={a.mlb ?? undefined}
      pos={a.pos ?? undefined} meta={a.kind === "player" && a.playerId ? [ageText(players[a.playerId]?.age)] : []}
      right={right} rightSub={fate} detail={commish && typeof a.note === "string" ? a.note : undefined} />
  );
  return (
    <>
      <div className="hmv-head"><span><Teams names={head.teams} /> {head.verb}</span><span className={`tag${head.tag.tone ? ` ${head.tag.tone}` : ""}`}>{head.tag.label}</span></div>
      {m.kind === "trade"
        ? (m.sides ?? []).flatMap((s) => s.assets.map((a) => row(a, assetFate({ to: s.teamName }, dead))))
        : <>{m.added.map((a) => row(a, assetFate("added", dead), bid))}{m.dropped.map((a) => row(a, assetFate("dropped", dead)))}</>}
      {m.footnote && !(m.kind === "claim" && t?.review?.reason === "outbid") && <div className="hmv-foot">{m.footnote}</div>}
    </>
  );
}

/* ---------- Activity ---------- */

type FeedItem = { at: string; kind: string; text: string; view?: ActivityView };

function ActivityTab({ ctx }: { ctx: HostedScreenCtx }) {
  const L = `/api/hosted/leagues/${ctx.leagueId}`;
  const feed = useQuery<{ items: FeedItem[] }>({ queryKey: [`${L}/fun/activity`] });
  const items = feed.data?.items ?? [];
  const [limit, setLimit] = useState(FEED_STEP);
  return (
    <HostedRoot>
      <div className="body">
        <Trend ctx={ctx} />
        <SectionHead title="Activity" level={3} />
        <HostedCard>
          {feed.isLoading && <QuietLine>Loading activity.</QuietLine>}
          {!feed.isLoading && items.length === 0 && <QuietLine>Nothing has happened yet. Roster moves, trades and joins land here.</QuietLine>}
          {items.slice(0, limit).map((it, i) => <FeedRow key={i} it={it} />)}
          {items.length > limit && <MoreRow onClick={() => setLimit(limit + FEED_STEP)}>Load More</MoreRow>}
        </HostedCard>
        <Corrections leagueId={ctx.leagueId} />
        {ctx.isCommissioner && <AuditLog leagueId={ctx.leagueId} />}
      </div>
    </HostedRoot>
  );
}

/** Each team's place over the last days: rank, name, the line, the move. Six, then All. */
function Trend({ ctx }: { ctx: HostedScreenCtx }) {
  const q = useQuery<{ dates: string[]; series: Record<string, (number | null)[]> }>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/fun/trend`] });
  const [open, setOpen] = useState(false);
  const dates = q.data?.dates ?? [];
  if (dates.length < RANK_TREND_MIN_DAYS) return null;
  const franchises: { id: string; name: string }[] = ctx.meta?.franchises ?? ctx.franchises ?? [];
  const rows = rankTrendRows(franchises, q.data?.series ?? {});
  const shown = open ? rows : rows.slice(0, 6);
  return (
    <>
      <SectionHead title="Rank Trend" level={3} meta={`${dates.length} Days`} />
      <HostedCard>
        {shown.map((r) => (
          <div key={r.id} className={`trow${r.id === ctx.myFranchiseId ? " me" : ""}`} style={{ gridTemplateColumns: "26px minmax(0,1fr) 72px 34px" }}>
            <span className="trk">{r.last ?? "-"}</span>
            <span className="tn"><b>{r.name}</b></span>
            <Spark ranks={r.ranks} n={franchises.length} />
            <span className={`num hmv-delta${r.delta == null || r.delta === 0 ? "" : r.delta > 0 ? " up" : " dn"}`}>{r.delta == null ? "" : fmtMove(r.delta, "=")}</span>
          </div>
        ))}
        {rows.length > 6 && <MoreRow onClick={() => setOpen(!open)}>{open ? "Top 6" : `All ${rows.length} Teams`}</MoreRow>}
      </HostedCard>
    </>
  );
}

/** A feed player as the one player row: the read's id opens his card and gives the age; a name the read could not
 *  match to one player draws in the plain text color, since a tap has nowhere to go. */
const playerRow = (p: ActivityPlayer, key: string, more: { meta?: (string | null | undefined)[]; rightSub?: string; detail?: ReactNode }) => (
  <HostedPlayerRow key={key} name={p.name} playerId={p.playerId ?? undefined} className={p.playerId ? undefined : "h4-plain"} club={p.mlbTeam ?? undefined} pos={p.pos ?? undefined}
    meta={[ageText(p.age), ...(more.meta ?? [])].filter(Boolean) as string[]} rightSub={more.rightSub} detail={more.detail} />
);

/** One feed row: a player's news as the player row, a roster move as a move, a team or league line as one line. */
function FeedRow({ it }: { it: FeedItem }) {
  const v = it.view ?? { type: "plain" as const, text: it.text };
  const when = fmtWhen(it.at);
  if (v.type === "il") return playerRow(v.player, "il", { meta: [v.team], rightSub: when, detail: <span className="hmv-ok">{activityBadge(v)}</span> });
  if (v.type === "move") {
    return (
      <>
        <div className="hmv-head"><span><b>{v.team}</b> made a roster move{v.byCommissioner ? " by the commissioner" : ""}</span><span className="xs">{when}</span></div>
        {v.adds.map((p, i) => playerRow(p, `a${i}`, { rightSub: "Added" }))}
        {v.drops.map((p, i) => playerRow(p, `d${i}`, { rightSub: "Dropped" }))}
        {v.note && <div className="hmv-foot">{v.note}</div>}
      </>
    );
  }
  const text = v.type === "team" ? <><b>{v.team}</b> {v.rest}</> : v.text;
  return <div className="hmv-line"><span className={it.kind === "bomb" ? "hmv-strong" : undefined}>{text}</span><span className="xs">{when}</span></div>;
}

/** Scoring Corrections: hidden when there are none (the spec's change). */
function Corrections({ leagueId }: { leagueId: string }) {
  const q = useQuery<{ rows: { gameDate: string; playerName: string; stat: string; from: number; to: number }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/corrections`] });
  const rows = q.data?.rows ?? [];
  if (!rows.length) return null;
  return (
    <>
      <SectionHead title="Scoring Corrections" level={3} meta={`${rows.length} in 3 Weeks`} />
      <HostedCard>
        {rows.map((r, i) => (
          <div key={i} className="hmv-line"><span><b>{r.playerName}</b> {r.stat}</span><span className="num"><s className="hmv-was">{r.from}</s> to <b>{r.to}</b> · {fmtIsoMonthDay(r.gameDate)}</span></div>
        ))}
      </HostedCard>
    </>
  );
}

/** The commissioner's log, folded to its count. */
function AuditLog({ leagueId }: { leagueId: string }) {
  const q = useQuery<{ rows: { at: string; actor: string; action: string; text: string }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/audit`] });
  const rows = (q.data?.rows ?? []).filter((r) => r.action !== "settings_before");
  const [open, setOpen] = useState(false);
  return (
    <>
      <SectionHead title="Commissioner Log" level={3} meta={<button type="button" className="link" onClick={() => setOpen(!open)}>{open ? "Hide" : `${rows.length} Action${rows.length === 1 ? "" : "s"}`}</button>} />
      {open && (
        <HostedCard>
          {rows.length === 0 && <QuietLine>No commissioner actions yet.</QuietLine>}
          {rows.map((r, i) => <div key={i} className="hmv-line"><span>{r.text} <span className="xs">· {r.actor}</span></span><span className="xs">{fmtWhen(r.at)}</span></div>)}
        </HostedCard>
      )}
    </>
  );
}
