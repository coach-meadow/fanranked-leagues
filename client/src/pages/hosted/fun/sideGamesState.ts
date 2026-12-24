/**
 * The side games' reads, picks and moves (weekly pick-em and the prospect bracket), for the Chat tab's list on phones
 * and other formats (SideGamesPanel.tsx) and for the desktop page (SideGamesDesk.tsx).
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { roundsFor, type Bracket } from "@shared/hosted/sideGames";
import { errMsg } from "./Sheet";

export type Pickem = { on: false } | { on: true; mode: "h2h" | "top"; open: { key: string; label: string; locksOn: string; matchups?: { id: string; a: { id: string; name: string }; b: { id: string; name: string } }[]; teams?: { id: string; name: string }[] } | null; mine: any; entered: number; standings: { userId: string; team: string; points: number; of: number; weeks: number }[]; settledWeeks: number; last: any };
export type BracketView = { on: false } | { on: true; /** The viewer may start, close or clear it (the league owner, COMM-1). */ canRun?: boolean; bracket: Bracket | null; candidates?: number; top?: any[]; entriesOpen?: boolean; entries?: number; mine?: { picks: Record<string, string[]> } | null; pairs?: { pair: number; a: string; b: string; votesA: number; votesB: number; mine: string | null }[]; standings?: { userId: string; team: string; points: number; max: number }[]; roundName?: string };
export type SideGameCall = (path: string, body: any, done: string, method?: string) => Promise<void>;

export function useSideGames(leagueId: string): { pk: Pickem | undefined; br: BracketView | undefined; busy: boolean; call: SideGameCall } {
  const base = `/api/hosted/leagues/${leagueId}/fun/side-games`;
  const pk = useQuery<Pickem>({ queryKey: [`${base}/pickem`] });
  const br = useQuery<BracketView>({ queryKey: [`${base}/bracket`] });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: [`${base}/pickem`] }); qc.invalidateQueries({ queryKey: [`${base}/bracket`] }); };
  const call = async (path: string, body: any, done: string, method = "POST") => {
    setBusy(true);
    try { await apiRequest(method, `${base}/${path}`, body); toast({ title: done }); refresh(); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { pk: pk.data, br: br.data, busy, call };
}

/** The viewer's pick-em picks as they change them: a side per matchup, or the week's top team. */
export function usePickemPicks(v: Extract<Pickem, { on: true }>) {
  const [winners, setWinners] = useState<Record<string, "a" | "b">>({});
  const [top, setTop] = useState<string>("");
  useEffect(() => { setWinners(v.mine?.winners ?? {}); setTop(v.mine?.top ?? ""); }, [v.open?.key, JSON.stringify(v.mine ?? null)]); // eslint-disable-line react-hooks/exhaustive-deps
  return { winners, setWinners, top, setTop };
}

/** The viewer's bracket as they fill it in: a pick clears the rounds after it, and it saves once every round is full. */
export function useBracketPicks(b: Bracket | null, mine: { picks: Record<string, string[]> } | null | undefined) {
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  useEffect(() => { setPicks(mine?.picks ?? {}); }, [JSON.stringify(mine ?? null), b?.openedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const rounds = b ? roundsFor(b.size) : 0;
  const picked = b ? Array.from({ length: rounds }, (_, k) => (picks[`r${k + 1}`] ?? []).filter(Boolean).length) : [];
  const setPick = (r: number, i: number, id: string) => {
    const next: Record<string, string[]> = { ...picks };
    const arr = [...(next[`r${r}`] ?? [])]; arr[i] = id; next[`r${r}`] = arr;
    for (let k = r + 1; k <= rounds; k++) delete next[`r${k}`];
    setPicks(next);
  };
  const complete = !!b && picked.every((n, k) => n === b.size / Math.pow(2, k + 1));
  return { picks, setPick, rounds, /** How many games are picked, of how many. */ count: picked.reduce((n, x) => n + x, 0), games: b ? b.size - 1 : 0, complete };
}
