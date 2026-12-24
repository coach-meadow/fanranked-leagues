/**
 * My Trade Block's state and save, for the phone's sheet (TradeBlockPanel) and the desktop's dialog (MyBlockDesk): the
 * viewer's roster in groups, who is picked, what they want back as set words plus free text, and the optimistic save.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { exactKey, setTradeBlock } from "./optimistic";
import { useOptimisticAction } from "./useOptimisticAction";

export type BlockTab = "all" | "H" | "P" | "M";
export const WANT_CHIPS = ["SP", "RP", "C", "IF", "OF", "Prospects", "Draft Picks"];
/** Split a saved wants line back into the set words and the free text it was written from. */
export function splitWants(wants: string): { chips: Set<string>; rest: string } {
  const parts = String(wants ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const chips = new Set(parts.filter((x) => WANT_CHIPS.includes(x)));
  return { chips, rest: parts.filter((x) => !WANT_CHIPS.includes(x)).join(", ") };
}

export interface MyBlockProps { leagueId: string; myFranchiseId: string; block: any; queryKey: string; onClose: () => void }

const flip = (s: Set<string>, id: string) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; };

export function useMyBlock({ leagueId, myFranchiseId, block, queryKey, onClose }: MyBlockProps) {
  const { toast } = useToast();
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/trade-block/mine`] });
  const [players, setPlayers] = useState<Set<string>>(new Set(block?.players ?? []));
  const init = splitWants(block?.wants ?? "");
  const [chips, setChips] = useState<Set<string>>(init.chips);
  const [wantsText, setWantsText] = useState(init.rest);
  const [note, setNote] = useState<string>(block?.note ?? "");
  const [tab, setTab] = useState<BlockTab>("all");
  // Speed pass: the block shows as saved and the sheet closes on the tap; a refusal puts the old
  // block back and says why; the block refetches either way.
  const put = useOptimisticAction<{ players: string[]; wants: string; note: string; names: Record<string, string> }>({
    run: (v) => apiRequest("PUT", queryKey, { players: v.players, wants: v.wants, note: v.note }),
    patches: (v) => [{ match: exactKey(queryKey), patch: (old) => setTradeBlock(old, myFranchiseId, { players: v.players, wants: v.wants, note: v.note }, v.names) }],
    settle: (c) => c.invalidateQueries({ queryKey: [queryKey] }),
    errorTitle: "Not saved",
    onSuccess: () => toast({ title: "Trade block updated" }),
    exclusive: true,
  });
  const all: any[] = q.data?.players ?? [];
  const season: number | null = q.data?.season ?? null;
  const byValue = (a: any, b: any) => Number(b.dollars ?? -1e9) - Number(a.dollars ?? -1e9) || Number(a.rank ?? 1e9) - Number(b.rank ?? 1e9) || String(a.name).localeCompare(String(b.name));
  const groups: { key: Exclude<BlockTab, "all">; title: string; rows: any[] }[] = [
    { key: "H", title: "Hitters", rows: all.filter((p) => !p.minors && !p.pitcher).sort(byValue) },
    { key: "P", title: "Pitchers", rows: all.filter((p) => !p.minors && p.pitcher).sort(byValue) },
    { key: "M", title: "Minors", rows: all.filter((p) => p.minors).sort(byValue) },
  ];
  const tabs: { key: BlockTab; label: string; n: number }[] = [{ key: "all", label: "All", n: all.length }, ...groups.map((g) => ({ key: g.key, label: g.title, n: g.rows.length }))];
  const save = () => {
    const names: Record<string, string> = Object.fromEntries(all.map((p) => [p.playerId, p.name]));
    const wants = [...WANT_CHIPS.filter((c) => chips.has(c)), wantsText.trim()].filter(Boolean).join(", ");
    if (put.fire({ players: Array.from(players), wants, note: note.trim(), names })) onClose();
  };
  return {
    q, all, season, dollarsHead: season ? `${season} $` : "$", hitCats: (q.data?.hitCats ?? []) as string[], pitCats: (q.data?.pitCats ?? []) as string[],
    players, toggle: (id: string) => setPlayers((s) => flip(s, id)), chips, toggleChip: (c: string) => setChips((s) => flip(s, c)),
    wantsText, setWantsText, note, setNote, tab, setTab, tabs, shown: groups.filter((g) => (tab === "all" || tab === g.key) && g.rows.length > 0),
    pickedNames: all.filter((p) => players.has(p.playerId)).map((p) => String(p.name)), save, saving: put.pending,
  };
}
