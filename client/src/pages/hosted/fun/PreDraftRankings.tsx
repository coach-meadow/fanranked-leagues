/**
 * Your Draft Rankings. Before a
 * Playoff Draft starts, the manager ranks the players they want, in order, on the My Team tab. The list IS their
 * draft queue: the draft room opens with it, and when their clock runs out (or auto-draft is on) the pick is the
 * top player still on the board, then the best available by projected points. The Auto-Draft switch lives here too.
 * The list is always read first: the old "Draft from my rankings first" box is gone.
 * Reads the pool before the room opens with ?rankings=1 (server: rankingsRead).
 *
 * Collapsed by default: a header with the count and auto-draft state, and a "Build rankings"
 * button. The pool and projections load only once it's opened.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Plus, Search, X } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { useToast } from "@/hooks/use-toast";
import { TeamBadge } from "@/components/ui/team-badge";
import { fmtPts } from "./numbers";
import { queueSaveBody } from "./draftRoomSync";

interface PoolRow { id: string; name: string; team: string | null; positions: string[]; rank: number; onIl?: boolean; prospect?: boolean }
interface Mine { status: string; queue: string[]; autoDraft: "chosen" | "missed" | null }

const PITCH = new Set(["SP", "RP", "P"]);
const isPitcher = (p: PoolRow, slot: number | null) => (slot != null ? slot === 1 : p.positions.length > 0 && p.positions.every((x) => PITCH.has(String(x).toUpperCase())));
const pts = (v: number | null | undefined) => (v == null ? "-" : fmtPts(v));
const iconBtn = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40";

export function PreDraftRankings({ draftId, compact = false }: { draftId: string; compact?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const mineKey = `/api/hosted/drafts/${draftId}/my-rankings`;
  const [open, setOpen] = useState(false);
  const mine = useQuery<Mine>({ queryKey: [mineKey] });
  const pool = useQuery<{ players: PoolRow[] }>({ queryKey: [`/api/hosted/drafts/${draftId}/pool?scope=mlb&rankings=1`], staleTime: 5 * 60_000, enabled: open });
  const stats = useQuery<any>({ queryKey: [`/api/hosted/drafts/${draftId}/pool-stats?rankings=1`], staleTime: 5 * 60_000, enabled: open });
  const [queue, setQueue] = useState<string[] | null>(null);
  const [q, setQ] = useState("");
  const [side, setSide] = useState<"A" | "H" | "P">("A");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (mine.data && queue == null) setQueue(mine.data.queue); }, [mine.data, queue]);

  const byId = useMemo(() => new Map((pool.data?.players ?? []).map((p) => [p.id, p])), [pool.data]);
  const statOf = (id: string): { proj: number | null; slot: number | null } => {
    const r = stats.data?.supported ? stats.data.players?.[id] : null;
    return r ? { proj: r[3] ?? null, slot: r[0] ?? null } : { proj: null, slot: null };
  };
  const list = queue ?? [];
  const inList = new Set(list);
  const candidates = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (pool.data?.players ?? [])
      .filter((p) => !inList.has(p.id))
      .filter((p) => (term ? p.name.toLowerCase().includes(term) : side === "A" || (side === "P") === isPitcher(p, statOf(p.id).slot)))
      .map((p) => ({ p, proj: statOf(p.id).proj }))
      .sort((a, b) => (b.proj ?? -1) - (a.proj ?? -1) || a.p.rank - b.p.rank)
      .slice(0, 25);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool.data, stats.data, q, side, list.join(",")]);

  const save = async (next: string[]) => {
    const prev = list;
    setQueue(next);
    try {
      // Only the queue (the room's save body, draftRoomSync.ts): a watch list sent here would wipe the one the app keeps.
      await apiRequest("PUT", `/api/hosted/drafts/${draftId}/queue`, queueSaveBody({ queue: next }, { franchiseId: null, auction: false }));
    } catch (e) { setQueue(prev); toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
  };
  const move = (i: number, by: number) => { const next = [...list]; const [x] = next.splice(i, 1); next.splice(Math.max(0, Math.min(next.length, i + by)), 0, x); void save(next); };
  const setAuto = async (on: boolean) => {
    setBusy(true);
    try { await apiRequest("POST", `/api/hosted/drafts/${draftId}/auto-draft`, { on }); qc.invalidateQueries({ queryKey: [mineKey] }); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  if (mine.isError) return null; // no team here (403) or no draft: nothing to rank
  const pad = compact ? "px-4" : "px-5";
  const row = (p: PoolRow | undefined, id: string) => (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="whitespace-nowrap text-[14px] font-semibold">{p?.name ?? "Player"}</span>
      <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        {p?.team && <TeamBadge team={p.team} sport="baseball" />}
        <span className="whitespace-nowrap">{(p?.positions ?? []).join(", ")}</span>
        {p?.onIl && <span className="rounded bg-destructive/15 px-1 text-[10px] font-bold text-destructive">IL</span>}
        <span className="whitespace-nowrap">· {pts(statOf(id).proj)} proj pts</span>
      </span>
    </span>
  );
  const ranked = (queue ?? mine.data?.queue ?? []).length;
  const summary = `${ranked === 0 ? "Nobody ranked yet" : `${ranked} ${ranked === 1 ? "player" : "players"} ranked`} · Auto-draft ${mine.data?.autoDraft ? "on" : "off"}`;
  if (!open) {
    return (
      <section className={`mb-4 rounded-[10px] border border-border bg-background ${compact ? "mx-4" : ""}`} data-testid="pre-draft-rankings">
        <div className={`${pad} flex flex-wrap items-center justify-between gap-3 py-3`}>
          <div className="min-w-0">
            <h2 className="font-display text-[24px] leading-none">Your Draft Rankings</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">{mine.data ? summary : "Loading."} Optional: rank players to set your draft queue.</p>
          </div>
          <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-primary px-3 text-[13px] font-semibold text-primary hover:bg-primary/10" data-testid="rankings-open">
            {ranked > 0 ? "Edit rankings" : "Build rankings"}<ChevronDown className="h-4 w-4" />
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className={`mb-4 rounded-[10px] border border-border bg-background ${compact ? "mx-4" : ""}`} data-testid="pre-draft-rankings">
      <div className={`${pad} border-b border-border py-3`}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-[24px] leading-none">Your Draft Rankings</h2>
          <button type="button" onClick={() => setOpen(false)} aria-expanded className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-[13px] font-semibold text-muted-foreground hover:text-foreground" data-testid="rankings-close">
            Close<ChevronUp className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-[13px] text-muted-foreground">Rank the players you want, in order. This is your draft queue: if your clock runs out, you get your top-ranked player still on the board. With nobody left from your rankings, you get the best available by projected points.</p>
        <div className="mt-2 flex flex-col gap-1.5 text-[13px]">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" disabled={busy || !mine.data} checked={!!mine.data?.autoDraft} onChange={(e) => void setAuto(e.target.checked)} data-testid="rankings-auto-draft" />
            <span><b>Auto-draft my picks.</b> Each pick goes in 2 seconds after I'm up, so nobody waits on my clock.</span>
          </label>
        </div>
      </div>

      <div className={compact ? "" : "grid gap-0 lg:grid-cols-2 lg:divide-x lg:divide-border"}>
        <div className="min-w-0">
          <div className={`${pad} pb-1 pt-3 text-[12px] font-bold text-muted-foreground`}>My Rankings ({list.length})</div>
          {list.length === 0 && <p className={`${pad} pb-3 text-[13px] text-muted-foreground`}>Nobody ranked yet. Add players from the list{compact ? " below" : " at the right"}.</p>}
          <ol>
            {list.map((id, i) => (
              <li key={id} className={`flex items-center gap-2 border-t border-border/60 ${pad} py-1.5`} data-testid={`ranked-${id}`}>
                <span className="w-6 shrink-0 text-right text-[13px] font-bold tabular-nums text-muted-foreground">{i + 1}</span>
                {row(byId.get(id), id)}
                <button type="button" className={iconBtn} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${byId.get(id)?.name ?? "player"} up`}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" className={iconBtn} disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${byId.get(id)?.name ?? "player"} down`}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" className={iconBtn} onClick={() => void save(list.filter((x) => x !== id))} aria-label={`Remove ${byId.get(id)?.name ?? "player"}`}><X className="h-4 w-4" /></button>
              </li>
            ))}
          </ol>
        </div>

        <div className="min-w-0 border-t border-border lg:border-t-0">
          <div className={`${pad} flex flex-wrap items-center gap-2 pb-2 pt-3`}>
            <label className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-[14px]">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a player" className="min-w-0 flex-1 bg-transparent outline-none" data-testid="rankings-search" />
            </label>
            <div className="inline-flex overflow-hidden rounded-md border border-input" role="group" aria-label="Players">
              {([["A", "All"], ["H", "Hitters"], ["P", "Pitchers"]] as const).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={side === k} onClick={() => setSide(k)} className={`h-9 px-3 text-[13px] font-semibold ${side === k ? "bg-secondary text-secondary-foreground" : "bg-background text-muted-foreground"}`}>{l}</button>
              ))}
            </div>
          </div>
          <div className={`${pad} pb-1 text-[12px] font-bold text-muted-foreground`}>Best Available by Projected Points</div>
          {(pool.isLoading || stats.isLoading) && <p className={`${pad} pb-3 text-[13px] text-muted-foreground`}>Loading the player pool.</p>}
          {pool.isError && <p className={`${pad} pb-3 text-[13px] text-muted-foreground`}>The player pool is not ready yet.</p>}
          <ul>
            {candidates.map(({ p }) => (
              <li key={p.id} className={`flex items-center gap-2 border-t border-border/60 ${pad} py-1.5`}>
                {row(p, p.id)}
                <button type="button" onClick={() => void save([...list, p.id])} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-primary px-3 text-[13px] font-semibold text-primary hover:bg-primary/10" data-testid={`rank-add-${p.id}`}>
                  <Plus className="h-4 w-4" />Add
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
