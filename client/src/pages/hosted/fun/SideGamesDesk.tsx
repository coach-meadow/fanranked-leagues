/**
 * The Side Games page of the desktop Chat tab: the weekly pick-em with a side to pick per matchup, its
 * standings as bars beside it, and the prospect bracket as a whole tree. The rules are shared/hosted/sideGames.ts, the
 * reads and moves sideGamesState.ts.
 */
import { BRACKET_HOW, PICKEM_NONE_OPEN, PICKEM_TOP_QUESTION, ROUND_POINTS, SIDE_GAMES_OFF_LINE, bracketRoundName, seedNumber, type Bracket } from "@shared/hosted/sideGames";
import { andList } from "@shared/words";
import { TeamBadge } from "@/components/ui/team-badge";
import { Avatar, FOCUS, SmallButton, fmtDay } from "./AppShell";
import type { BracketTeamLook } from "./BracketTree";
import { Card, CardHead } from "./DesktopShell";
import { FrameBand, LeagueFrameProvider, MY_ROW } from "./leagueFrame";
import { inputCls } from "./Sheet";
import { useBracketPicks, usePickemPicks, useSideGames, type BracketView, type Pickem, type SideGameCall } from "./sideGamesState";
import { teamInitials } from "./teamInitials";

export interface SideTeams { list: { id: string; name: string; userId: string | null }[]; look: BracketTeamLook }
type Scored = { userId: string; team: string; points: number; of: number };

const BADGE = { fontSize: 11 };
const PICKED = "border-primary bg-primary/10";

function PickemCard({ v, teams, busy, onSave }: { v: Extract<Pickem, { on: true }>; teams: SideTeams; busy: boolean; onSave: (key: string, picks: any) => void }) {
  const { winners, setWinners, top, setTop } = usePickemPicks(v);
  const open = v.open;
  if (!open) return <Card><CardHead title="Weekly Pick-Em" /><div className="px-5 py-4 text-[13px] text-muted-foreground">{PICKEM_NONE_OPEN}</div></Card>;
  const games = open.matchups ?? [];
  const h2h = v.mode === "h2h";
  const n = games.filter((m) => winners[m.id]).length;
  const side = (m: (typeof games)[number], s: "a" | "b") => {
    const t = m[s], look = teams.look(t.id), on = winners[m.id] === s;
    return (
      <button type="button" data-no-touch-target aria-pressed={on} onClick={() => setWinners({ ...winners, [m.id]: s })} className={`flex min-w-0 items-center gap-2.5 rounded-[7px] border px-3 py-2 text-left ${on ? PICKED : "border-border hover:border-primary"} ${FOCUS}`}>
        <Avatar text={teamInitials(t.name)} src={look?.logo} size={30} textSize={11} title={t.name} teamId={t.id} />
        <span className="min-w-0 leading-tight"><span className="block font-semibold text-primary [overflow-wrap:anywhere]">{t.name}</span>{look?.record && <span className="block pt-0.5 text-[12px] tabular-nums text-muted-foreground">{look.record}</span>}</span>
      </button>
    );
  };
  return (
    <Card>
      <CardHead title={`Weekly Pick-Em, ${open.label}`} right={<span className="flex gap-3.5 text-[12px] text-muted-foreground"><span>Locks {fmtDay(open.locksOn)}</span><span>{v.entered} of {teams.list.length} have picked</span></span>} />
      <div className="text-[13px]">
        {h2h ? games.map((m) => <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_46px_minmax(0,1fr)] items-center border-b border-border/70 px-5 py-2">{side(m, "a")}<span className="text-center text-muted-foreground">vs</span>{side(m, "b")}</div>)
          : <div className="border-b border-border/70 px-5 py-3"><select aria-label={PICKEM_TOP_QUESTION} value={top} onChange={(e) => setTop(e.target.value)} className={`${inputCls} w-full`}><option value="">{PICKEM_TOP_QUESTION}</option>{(open.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
        <div className="flex items-center justify-between gap-4 px-5 py-2.5"><span>{[h2h ? `${n} of ${games.length} picked` : top ? "1 of 1 picked" : "0 of 1 picked", v.mine ? "yours are saved" : null].filter(Boolean).join(", ")}</span><SmallButton onClick={() => onSave(open.key, h2h ? { winners } : { top })} disabled={busy || (h2h ? n === 0 : !top)}>Save Picks</SmallButton></div>
      </div>
    </Card>
  );
}

/** A bar per entry, against the most anyone could have. */
function PointBars({ rows, teams, me, columns = 1 }: { rows: Scored[]; teams: SideTeams; me: string | null; /** 2: the second half runs beside the first. */ columns?: 1 | 2 }) {
  const most = Math.max(1, ...rows.map((r) => r.of));
  const even = rows.every((r) => r.of === most);
  return (
    <div className={columns === 2 ? "grid grid-flow-col grid-cols-2 gap-x-10" : ""} style={columns === 2 ? { gridTemplateRows: `repeat(${Math.ceil(rows.length / 2)}, auto)` } : undefined}>
      {rows.map((r, i) => {
        const t = teams.list.find((x) => x.userId === r.userId) ?? teams.list.find((x) => x.name === r.team);
        const mine = !!me && r.userId === me;
        return (
          <div key={r.userId} className={`grid grid-cols-[18px_24px_minmax(0,1fr)_minmax(0,1.15fr)_auto] items-center gap-2.5 border-b border-border/70 px-2 py-[7px] text-[13px] ${mine ? MY_ROW : ""}`}>
            <span className="font-display text-[20px] leading-none text-primary">{i + 1}</span>
            <Avatar text={teamInitials(r.team)} src={t ? teams.look(t.id)?.logo : null} size={24} textSize={11} title={r.team} teamId={t?.id} />
            <span className="font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{r.team}</span>
            <span aria-hidden className="h-2 overflow-hidden rounded-full bg-muted"><span className={`block h-full rounded-full ${mine ? "bg-primary" : "bg-secondary dark:bg-[#6E87B5]"}`} style={{ width: `${(r.points / most) * 100}%` }} /></span>
            <b className="min-w-6 text-right font-semibold tabular-nums">{r.points}{even ? "" : ` of ${r.of}`}</b>
          </div>
        );
      })}
    </div>
  );
}
const outOf = (rows: Scored[]) => (rows.length && rows.every((r) => r.of === rows[0].of) ? <span className="text-[12px] text-muted-foreground">Out of {rows[0].of}</span> : undefined);

/** One name in the tree: seed, player, MLB team; pressed when he is sent on. */
function Slot({ b, id, on, onPick, note }: { b: Bracket; id: string | undefined; on: boolean; onPick?: () => void; note?: string }) {
  const p = id ? b.seeds.find((s) => s.id === id) : null;
  if (!p) return <div className="flex h-[30px] items-center rounded-md border border-border bg-background px-[30px] text-[12px] text-muted-foreground">Winner</div>;
  const body = <><span className="w-4 shrink-0 text-muted-foreground tabular-nums">{seedNumber(b, p.id)}</span><b className="min-w-0 flex-1 whitespace-nowrap font-semibold">{p.name}</b>{note && <span className="tabular-nums text-muted-foreground">{note}</span>}{p.team && <TeamBadge team={p.team} size={BADGE} />}</>;
  const cls = `flex h-[30px] w-full items-center gap-1.5 rounded-md border px-2 text-left text-[12px] ${on ? PICKED : "border-border bg-background"}`;
  return onPick ? <button type="button" data-no-touch-target aria-pressed={on} onClick={onPick} className={`${cls} hover:border-primary ${FOCUS}`}>{body}</button> : <div className={cls}>{body}</div>;
}

const ROW = 33;

/** The tree, a column a round and the champion last. `picks` are the winners sent on: the viewer's, or the league's. */
function Tree({ b, picks, rounds, onPick }: { b: Bracket; picks: Record<string, string[]>; rounds: number; onPick?: (round: number, pair: number, id: string) => void }) {
  return (
    <div className="overflow-x-auto px-5 pb-2 pt-3.5">
      <div className="grid gap-3.5" style={{ gridTemplateColumns: `repeat(${rounds + 1}, minmax(${rounds > 3 ? 196 : 210}px, 1fr))` }}>
        {Array.from({ length: rounds + 1 }, (_, k) => {
          const r = k + 1, slots = b.size / 2 ** k, last = r > rounds;
          const ids = last ? [picks[`r${rounds}`]?.[0]] : r === 1 ? b.seeds.map((s) => s.id) : Array.from({ length: slots }, (_, i) => picks[`r${k}`]?.[i]);
          return (
            <div key={r}>
              <div className="pb-2 text-[12px] font-semibold text-muted-foreground">{last ? "Champion" : bracketRoundName(b.size, r)}</div>
              <div className="flex flex-col" style={{ height: b.size * ROW }}>
                {ids.map((id, i) => {
                  const pair = Math.floor(i / 2), beside = ids[i % 2 ? i - 1 : i + 1];
                  const on = last ? !!id : !!id && picks[`r${r}`]?.[pair] === id;
                  return <div key={i} className="flex flex-1 flex-col justify-center"><Slot b={b} id={id} on={on} onPick={onPick && !last && id && beside ? () => onPick(r, pair, id) : undefined} /></div>;
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BracketCard({ v, teams, busy, canRun, userId, call }: { v: Extract<BracketView, { on: true }>; teams: SideTeams; busy: boolean; canRun: boolean; userId: string | null; call: SideGameCall }) {
  const b = v.bracket;
  const mine = useBracketPicks(b, v.mine);
  const candidates = v.candidates ?? 0;
  if (!b) {
    return (
      <Card>
        <CardHead title="Prospect Bracket" info={<span>{BRACKET_HOW}</span>} right={canRun ? <span className="flex gap-2"><SmallButton variant="navy" size="xs" onClick={() => call("bracket/start", { size: 8 }, "Bracket is open")} disabled={busy || candidates < 8}>Start With 8 Prospects</SmallButton><SmallButton variant="navy" size="xs" onClick={() => call("bracket/start", { size: 16 }, "Bracket is open")} disabled={busy || candidates < 16}>Start With 16</SmallButton></span> : undefined} />
        <div className="px-5 py-4 text-[13px] leading-relaxed">
          <p className="text-muted-foreground">{[canRun ? "No bracket yet." : "No bracket yet. The commissioner can start one.", candidates < 8 ? `${candidates} rostered players available; a bracket needs 8.` : null].filter(Boolean).join(" ")}</p>
        </div>
      </Card>
    );
  }
  const filling = !!v.entriesOpen;
  const points = `${andList(ROUND_POINTS.slice(0, mine.rounds))} points a round`;
  const votes = v.pairs ?? [];
  const standings: Scored[] = (v.standings ?? []).map((s) => ({ ...s, of: s.max }));
  const vote = (p: (typeof votes)[number], id: string, n: number) => {
    const seed = b.seeds.find((s) => s.id === id);
    const on = p.mine === id;
    return <button type="button" data-no-touch-target aria-pressed={on} disabled={busy || !userId} onClick={() => call("bracket/vote", { pair: p.pair, playerId: id }, "Vote in")} className={`flex min-w-0 items-center gap-2 rounded-[7px] border px-3 py-1.5 text-left text-[13px] ${on ? PICKED : "border-border"} ${userId ? "hover:border-primary" : ""} ${FOCUS}`}><b className="min-w-0 flex-1 whitespace-nowrap font-semibold">{seed?.name ?? id}</b>{seed?.team && <TeamBadge team={seed.team} size={BADGE} />}<b className="min-w-5 text-right font-semibold tabular-nums">{n}</b></button>;
  };
  return (
    <Card>
      <CardHead title="Prospect Bracket" info={<span>{BRACKET_HOW}</span>} right={(
        <span className="flex flex-wrap items-center gap-3 text-[12px]">
          <span className="text-muted-foreground">{b.size} prospects, {b.champion ? "finished" : `voting on the ${v.roundName}`}, {v.entries} {v.entries === 1 ? "entry" : "entries"}</span>
          {canRun && !b.champion && <SmallButton variant="navy" size="xs" onClick={() => call("bracket/close", {}, "Round closed")} disabled={busy}>Close {v.roundName}</SmallButton>}
          {canRun && <SmallButton variant="navy" size="xs" onClick={() => call("bracket", {}, "Bracket cleared", "DELETE")} disabled={busy}>{b.champion ? "Clear Bracket" : "Cancel Bracket"}</SmallButton>}
        </span>
      )} />
      <Tree b={b} rounds={mine.rounds} picks={filling ? mine.picks : b.results} onPick={filling ? mine.setPick : undefined} />
      {filling && <div className="flex items-center justify-between gap-4 px-5 pb-3.5 pt-1 text-[13px]"><span>{mine.count} of {mine.games} picked. {points}.{v.mine ? " Yours is saved." : ""}</span><SmallButton onClick={() => call("bracket/entry", { picks: mine.picks }, "Bracket saved")} disabled={busy || !mine.complete}>Save Bracket</SmallButton></div>}
      {!b.champion && votes.length > 0 && (
        <>
          <FrameBand className="border-t">Vote on the {v.roundName}</FrameBand>
          <div className="grid grid-cols-2 gap-x-10 gap-y-2 px-5 py-3">{votes.map((p) => <div key={p.pair} className="grid grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)] items-center">{vote(p, p.a, p.votesA)}<span className="text-center text-[12px] text-muted-foreground">vs</span>{vote(p, p.b, p.votesB)}</div>)}</div>
        </>
      )}
      {standings.length > 0 && <><FrameBand className="justify-between border-t"><span>Bracket Standings</span>{outOf(standings)}</FrameBand><div className="px-3 py-1"><PointBars rows={standings} teams={teams} me={userId} columns={2} /></div></>}
    </Card>
  );
}

export function SideGamesDesk({ leagueId, isCommissioner, userId, teams }: { leagueId: string; isCommissioner: boolean; userId: string | null; teams: SideTeams }) {
  const { pk, br, busy, call } = useSideGames(leagueId);
  if (pk && !pk.on) return <Card><CardHead title="Side Games" /><div className="px-5 py-4 text-[13px] text-muted-foreground">{SIDE_GAMES_OFF_LINE}</div></Card>;
  const last = pk?.on ? pk.last : null;
  return (
    <>
      {pk?.on && (
        <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-6">
          <PickemCard v={pk} teams={teams} busy={busy} onSave={(key, picks) => call("pickem", { key, picks }, "Picks saved")} />
          <LeagueFrameProvider value="open">
            <Card>
              <CardHead title="Pick-Em Standings" right={outOf(pk.standings)} info={<>
                <span>{pk.mode === "h2h" ? "A point for every matchup called right." : "A point for naming the week's top team."}</span>
                {last && <span>{last.label} is settled{last.result?.topName ? `: ${last.result.topName} scored the most` : ""}.</span>}
              </>} />
              {pk.standings.length > 0 ? <PointBars rows={pk.standings} teams={teams} me={userId} /> : <div className="py-3 text-[13px] text-muted-foreground">No week is settled yet.</div>}
            </Card>
          </LeagueFrameProvider>
        </div>
      )}
      {br?.on && <BracketCard v={br} teams={teams} busy={busy} canRun={isCommissioner && br.canRun !== false} userId={userId} call={call} />}
    </>
  );
}
