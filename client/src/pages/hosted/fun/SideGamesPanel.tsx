/**
 * Side games (dynasty build plan 7.8): weekly pick-em and the prospect
 * bracket, on the Chat tab of every league kind above the board.
 */
import { useEffect, useState } from "react";
import { fmtDay } from "./AppShell";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { BRACKET_HOW, PICKEM_NONE_OPEN, PICKEM_TOP_QUESTION, SIDE_GAMES_OFF_LINE, bracketRoundName, pairingsFor, roundsFor, type Bracket } from "@shared/hosted/sideGames";
import { Section, SmallButton, BigButton } from "./AppShell";
import { inputCls, errMsg } from "./Sheet";

type Pickem = { on: false } | { on: true; mode: "h2h" | "top"; open: { key: string; label: string; locksOn: string; matchups?: { id: string; a: { id: string; name: string }; b: { id: string; name: string } }[]; teams?: { id: string; name: string }[] } | null; mine: any; entered: number; standings: { userId: string; team: string; points: number; of: number; weeks: number }[]; settledWeeks: number; last: any };
type BracketView = { on: false } | { on: true; /** The viewer may start, close or clear it (the league owner, COMM-1). */ canRun?: boolean; bracket: Bracket | null; candidates?: number; top?: any[]; entriesOpen?: boolean; entries?: number; mine?: { picks: Record<string, string[]> } | null; pairs?: { pair: number; a: string; b: string; votesA: number; votesB: number; mine: string | null }[]; standings?: { userId: string; team: string; points: number; max: number }[]; roundName?: string };

export function SideGamesPanel({ leagueId, isCommissioner, userId, compact = false }: { leagueId: string; isCommissioner: boolean; userId: string | null; compact?: boolean }) {
  const base = `/api/hosted/leagues/${leagueId}/fun/side-games`;
  const pk = useQuery<Pickem>({ queryKey: [`${base}/pickem`] });
  const br = useQuery<BracketView>({ queryKey: [`${base}/bracket`] });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const refresh = () => { qc.invalidateQueries({ queryKey: [`${base}/pickem`] }); qc.invalidateQueries({ queryKey: [`${base}/bracket`] }); };
  const call = async (path: string, body: any, done: string, method = "POST") => {
    setBusy(true);
    try { await apiRequest(method, `${base}/${path}`, body); toast({ title: done }); refresh(); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  if (pk.data && !pk.data.on) return <><Section label="Side Games" /><div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{SIDE_GAMES_OFF_LINE}</div></>;
  return (
    <>
      <Section label="Weekly Pick-Em" />
      {pk.data?.on && <PickemBlock v={pk.data} pad={pad} busy={busy} onSave={(key, picks) => call("pickem", { key, picks }, "Picks saved")} />}
      <Section label="Prospect Bracket" />
      {br.data?.on && <BracketBlock v={br.data} pad={pad} busy={busy} isCommissioner={isCommissioner && br.data.canRun !== false} userId={userId} compact={compact} call={call} />}
    </>
  );
}

function PickemBlock({ v, pad, busy, onSave }: { v: Extract<Pickem, { on: true }>; pad: string; busy: boolean; onSave: (key: string, picks: any) => void }) {
  const [winners, setWinners] = useState<Record<string, "a" | "b">>({});
  const [top, setTop] = useState<string>("");
  useEffect(() => { setWinners(v.mine?.winners ?? {}); setTop(v.mine?.top ?? ""); }, [v.open?.key, JSON.stringify(v.mine ?? null)]);
  return (
    <div className={`${pad} flex flex-col gap-2 py-2 text-[13px]`}>
      {v.open ? (
        <>
          <div className="text-[12px] text-muted-foreground">{v.open.label}, picks lock {fmtDay(v.open.locksOn)}. {v.entered} {v.entered === 1 ? "manager has" : "managers have"} picked.{v.mine ? " Yours are in." : ""}</div>
          {v.mode === "h2h" ? (v.open.matchups ?? []).map((m) => (
            <div key={m.id} className="flex items-center gap-2">
              <SmallButton variant={winners[m.id] === "a" ? "primary" : "outline"} onClick={() => setWinners({ ...winners, [m.id]: "a" })}>{m.a.name}</SmallButton>
              <span className="text-[11px] text-muted-foreground">vs</span>
              <SmallButton variant={winners[m.id] === "b" ? "primary" : "outline"} onClick={() => setWinners({ ...winners, [m.id]: "b" })}>{m.b.name}</SmallButton>
            </div>
          )) : (
            <select value={top} onChange={(e) => setTop(e.target.value)} className={`${inputCls} w-full`}>
              <option value="">{PICKEM_TOP_QUESTION}</option>
              {(v.open.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <div><SmallButton onClick={() => onSave(v.open!.key, v.mode === "h2h" ? { winners } : { top })} disabled={busy || (v.mode === "h2h" ? Object.keys(winners).length === 0 : !top)}>Save Picks</SmallButton></div>
        </>
      ) : <div className="text-[12px] text-muted-foreground">{PICKEM_NONE_OPEN}</div>}
      {v.last && <div className="text-[12px] text-muted-foreground">{v.last.label} settled{v.last.result?.topName ? `: ${v.last.result.topName} scored the most` : ""}.</div>}
      {v.standings.length > 0 && (
        <div className="mt-1">
          <div className="text-[11px] font-bold text-muted-foreground">Pick-Em Standings</div>
          {v.standings.map((s, i) => <div key={s.userId} className="flex justify-between py-0.5"><span>{i + 1}. {s.team}</span><span className="tabular-nums">{s.points} of {s.of}</span></div>)}
        </div>
      )}
    </div>
  );
}

function BracketBlock({ v, pad, busy, isCommissioner, userId, compact, call }: { v: Extract<BracketView, { on: true }>; pad: string; busy: boolean; isCommissioner: boolean; userId: string | null; compact: boolean; call: (path: string, body: any, done: string, method?: string) => Promise<void> }) {
  const b = v.bracket;
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  useEffect(() => { setPicks(v.mine?.picks ?? {}); }, [JSON.stringify(v.mine ?? null), b?.openedAt]);
  const Btn = compact ? BigButton : SmallButton;
  if (!b) {
    return (
      <div className={`${pad} flex flex-col gap-2 py-2 text-[13px]`}>
        <div className="text-[12px] text-muted-foreground">{BRACKET_HOW}</div>
        {isCommissioner ? (
          <div className="flex gap-2">
            <Btn onClick={() => call("bracket/start", { size: 8 }, "Bracket is open")} disabled={busy || (v.candidates ?? 0) < 8}>Start an 8-Prospect Bracket</Btn>
            <Btn onClick={() => call("bracket/start", { size: 16 }, "Bracket is open")} disabled={busy || (v.candidates ?? 0) < 16}>16 Prospects</Btn>
          </div>
        ) : <div className="text-[12px] text-muted-foreground">No bracket yet. The commissioner can start one.</div>}
        {(v.candidates ?? 0) < 8 && <div className="text-[12px] text-muted-foreground">{v.candidates ?? 0} rostered players available; a bracket needs 8.</div>}
      </div>
    );
  }
  const nameOf = (id: string) => b.seeds.find((s) => s.id === id)?.name ?? id;
  const seedOf = (id: string) => { const i = b.seeds.findIndex((s) => s.id === id); return i < 0 ? "" : ""; };
  const rounds = roundsFor(b.size);
  const setPick = (r: number, i: number, id: string) => {
    const next: Record<string, string[]> = { ...picks };
    const arr = [...(next[`r${r}`] ?? [])]; arr[i] = id; next[`r${r}`] = arr;
    for (let k = r + 1; k <= rounds; k++) delete next[`r${k}`];
    setPicks(next);
  };
  const complete = Array.from({ length: rounds }, (_, k) => k + 1).every((r) => (picks[`r${r}`] ?? []).filter(Boolean).length === b.size / Math.pow(2, r));
  return (
    <div className={`${pad} flex flex-col gap-2 py-2 text-[13px]`}>
      <div className="text-[12px] text-muted-foreground">{b.champion ? `Champion: ${nameOf(b.champion)}.` : `${v.roundName}: the league is voting.`} {v.entries} {v.entries === 1 ? "entry" : "entries"}.</div>
      {v.entriesOpen && (
        <div className="rounded-md border border-border bg-background p-2">
          <div className="text-[11px] font-bold text-muted-foreground">Your bracket{v.mine ? " (saved)" : ""}</div>
          {Array.from({ length: rounds }, (_, k) => k + 1).map((r) => {
            const pairs = r === 1 ? pairingsFor(b, 1) : pairingsFor(b, r, picks);
            if (!pairs.length) return null;
            return (
              <div key={r} className="mt-1">
                <div className="text-[11px] text-muted-foreground">{bracketRoundName(b.size, r)}</div>
                {pairs.map(([x, y], i) => (
                  <div key={`${r}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 py-0.5">
                    <SmallButton variant={picks[`r${r}`]?.[i] === x ? "primary" : "outline"} onClick={() => setPick(r, i, x)}>{nameOf(x)}{seedOf(x)}</SmallButton>
                    <span className="text-[11px] text-muted-foreground">vs</span>
                    <SmallButton variant={picks[`r${r}`]?.[i] === y ? "primary" : "outline"} onClick={() => setPick(r, i, y)}>{nameOf(y)}</SmallButton>
                  </div>
                ))}
              </div>
            );
          })}
          <div className="mt-2"><SmallButton onClick={() => call("bracket/entry", { picks }, "Bracket saved")} disabled={busy || !complete}>Save Bracket</SmallButton></div>
        </div>
      )}
      {!b.champion && (
        <div>
          <div className="text-[11px] font-bold text-muted-foreground">Vote: {v.roundName}</div>
          {(v.pairs ?? []).map((p) => (
            <div key={p.pair} className="grid grid-cols-2 gap-1 py-0.5">
              <SmallButton variant={p.mine === p.a ? "primary" : "outline"} onClick={() => call("bracket/vote", { pair: p.pair, playerId: p.a }, "Vote in")} disabled={busy || !userId}>{nameOf(p.a)} ({p.votesA})</SmallButton>
              <span className="text-[11px] text-muted-foreground">vs</span>
              <SmallButton variant={p.mine === p.b ? "primary" : "outline"} onClick={() => call("bracket/vote", { pair: p.pair, playerId: p.b }, "Vote in")} disabled={busy || !userId}>{nameOf(p.b)} ({p.votesB})</SmallButton>
            </div>
          ))}
        </div>
      )}
      {(v.standings ?? []).length > 0 && (
        <div>
          <div className="text-[11px] font-bold text-muted-foreground">Bracket Standings</div>
          {(v.standings ?? []).map((s, i) => <div key={s.userId} className="flex justify-between py-0.5"><span>{i + 1}. {s.team}</span><span className="tabular-nums">{s.points} of {s.max}</span></div>)}
        </div>
      )}
      {isCommissioner && (
        <div className="flex gap-2">
          {!b.champion && <SmallButton onClick={() => call("bracket/close", {}, "Round closed")} disabled={busy}>Close {v.roundName}</SmallButton>}
          <SmallButton variant="outline" onClick={() => call("bracket", {}, "Bracket cleared", "DELETE")} disabled={busy}>{b.champion ? "Clear the Bracket" : "Cancel the Bracket"}</SmallButton>
        </div>
      )}
    </div>
  );
}
