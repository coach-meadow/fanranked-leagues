/**
 * A manager's phone in a draft held in a room: who is on
 * the clock in that team's soft colors, your next pick, your open spots, the best players for you; on the clock, the
 * pick screen (search, players that fit an open spot, the spot, Send Pick). The words and what shows are the shared
 * model's (shared/hosted/draftPhone.ts); the pick goes through POST /pick, which the engine takes as a phone pick
 * (draftEngine.sendPhonePick). Mobile first.
 *
 * PendingPhonePickCard is the commissioner's side of Commissioner OKs Each: Put It In or Send Back.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg, errStatus } from "@/lib/errMsg";
import { splitPlayerName } from "@shared/hosted/draftTvStage";
import { bestForMe, myOpenSpots, phoneView, sendLabel, spotsForPlayer, type DraftPhoneRead } from "@shared/hosted/draftPhone";
import { stageTeams } from "@shared/hosted/draftTvStage";

interface PoolRow { id: string; name: string; team: string | null; positions: string[]; prospect?: boolean }

const BEBAS = "font-display";
const CARD = "rounded-lg border border-[#D5DBE2] bg-white px-3 py-2.5 dark:border-border dark:bg-card";
const KICK = "text-[12px] font-bold text-[#5C6F8A] dark:text-muted-foreground";
const ON = "border-2 border-[#498A28] bg-[#EEF6E9] dark:bg-primary/15";
const OFF = "border border-[#E2E6E9] bg-white dark:border-border dark:bg-card";

const softStyle = (s: { bg: string; fg: string; line: string } | null) => (s ? { background: s.bg, color: s.fg, boxShadow: `inset 0 0 0 1px ${s.line}` } : undefined);

/** Every 3 s, until the read says this is not your draft or there is no such draft (403, 404): then it stops. */
export const draftPhonePollMs = (error: unknown): number | false => {
  const status = errStatus(error);
  return status === 403 || status === 404 ? false : 3000;
};

export function useDraftPhone(draftId: string, enabled = true) {
  return useQuery<DraftPhoneRead>({ queryKey: [`/api/hosted/drafts/${draftId}/phone`], refetchInterval: (q) => draftPhonePollMs(q.state.error), enabled });
}

export function DraftPhoneScreen({ draftId, backHref, onFullRoom }: { draftId: string; backHref?: string; onFullRoom?: () => void }) {
  const { data: read, error } = useDraftPhone(draftId);
  const qc = useQueryClient();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<PoolRow | null>(null);
  const [busy, setBusy] = useState(false);
  const view = read ? phoneView(read) : null;
  const { data: pool } = useQuery<{ players: PoolRow[] }>({ queryKey: [`/api/hosted/drafts/${draftId}/pool`], enabled: view?.mode === "pick", staleTime: 10_000 });
  const open = read ? myOpenSpots(read) : { spots: [], minors: 0 };
  const known = !!read?.board.needs?.some((x) => x.franchiseId === read.mine);
  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (pool?.players ?? []).filter((p) => (!needle || p.name.toLowerCase().includes(needle)) && (!known || spotsForPlayer({ positions: p.positions, prospect: !!p.prospect }, open).length > 0)).slice(0, 5);
  }, [pool, q, known, open]);
  if (!read || !view) return <div className="p-6 text-center text-sm text-muted-foreground">{error ? errMsg(error) : "Loading the draft"}</div>;
  const last = sel ? splitPlayerName(sel.name).last : null;
  const reread = () => qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${draftId}/phone`] });
  const send = async () => {
    const clock = read.board.draft.currentPickNo;
    if (!sel || busy || clock == null) return;
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/drafts/${draftId}/pick`, { pickNo: clock, playerId: sel.id });
      setSel(null); setQ("");
      await reread();
    } catch (e) { toast({ title: "Not sent", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const pass = async () => {
    const clock = read.board.draft.currentPickNo;
    if (clock == null || busy) return;
    setBusy(true);
    try { await apiRequest("POST", `/api/hosted/drafts/${draftId}/pass`, { pickNo: clock }); await reread(); }
    catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const best = bestForMe(read);
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[480px] flex-col bg-[#F3F5F7] text-[14px] text-[#132339] dark:bg-background dark:text-foreground" data-testid="draft-phone">
      <div className="bg-[#0F1F33] px-[18px] pb-2.5 pt-[18px] text-white">
        <div className="flex items-center justify-between gap-2 text-[12px] text-[#C9D3E0]">
          <span>{read.board.league.name}</span>
          <span className="flex gap-3">
            {onFullRoom && <button type="button" onClick={onFullRoom} className="font-semibold text-[#C9D3E0] underline">Board and Chat</button>}
            {backHref && <Link href={backHref} className="font-semibold text-[#C9D3E0] underline">League</Link>}
          </span>
        </div>
        <div className={`${BEBAS} text-[24px] leading-[1.05]`}>{view.head}</div>
      </div>
      <div className="px-[18px] py-2 text-[14px] font-extrabold" style={softStyle(view.teamSoft)}>{view.team}</div>

      {view.mode === "pick" && (
        <div className="flex flex-col gap-2 px-3.5 py-3">
          <div className="rounded-lg bg-[#498A28] px-3 py-2.5 text-white">
            <div className="text-[17px] font-extrabold">You’re On the Clock · {view.pickNo}</div>
            <div className="mt-0.5 text-[12px]">{view.clockLine}</div>
          </div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search players" aria-label="Search players" className="rounded-lg border-[1.5px] border-[#B6BFC9] bg-white px-[11px] py-[9px] text-[15px] dark:border-border dark:bg-background" />
          {results.map((p) => {
            const on = sel?.id === p.id;
            return (
              <button key={p.id} type="button" onClick={() => setSel(on ? null : p)} className={`flex items-center gap-2 rounded-lg px-2.5 py-[9px] text-left text-[14px] ${on ? ON : OFF}`} data-testid="phone-player">
                <span className="flex-1 font-bold">{p.name}</span>
                <span className="text-[12px] text-[#5C6F8A] dark:text-muted-foreground">{[p.positions.join("/"), p.team, p.prospect ? "Prospect" : null].filter(Boolean).join(" · ")}</span>
              </button>
            );
          })}
          {results.length === 0 && <div className="px-1 text-[13px] text-[#5C6F8A] dark:text-muted-foreground">{pool ? "No player fits an open spot by that name." : "Loading players"}</div>}
          <button type="button" onClick={() => void send()} disabled={!sel || busy} aria-busy={busy || undefined} className={`rounded-lg p-[13px] text-[16px] font-extrabold ${sel ? "bg-[#498A28] text-white" : "bg-[#E2E6E9] text-[#8A99AD] dark:bg-muted"}`} data-testid="phone-send">{sendLabel(read, last, null)}</button>
          {read.passEnds && <button type="button" onClick={() => void pass()} disabled={busy} className="p-0.5 text-[13px] text-[#5C6F8A] underline dark:text-muted-foreground">I’m Done Drafting (Pass for the Rest)</button>}
        </div>
      )}

      {view.mode === "wait" && (
        <div className="flex flex-col gap-2.5 px-3.5 py-3">
          {view.clockTeam && (
            <div className="rounded-lg px-3 py-2.5" style={softStyle(view.clockSoft)} data-testid="phone-clock">
              <div className="text-[12px] font-bold opacity-85">{view.clockKicker}</div>
              <div className={`${BEBAS} text-[28px] leading-none`}>{view.clockTeam}</div>
            </div>
          )}
          {read.mine && <div className={CARD}><div className={KICK}>Your Next Pick</div><div className="mt-0.5 text-[18px] font-extrabold">{view.next}</div></div>}
          {read.mine && known && <div className={CARD}><div className={KICK}>Your Open Spots</div><div className="mt-0.5 text-[15px] font-bold">{view.open}</div></div>}
          {best.length > 0 && (
            <div className={CARD}>
              <div className={KICK}>{read.mine ? "Best Available for You" : "Best Available"}</div>
              {best.map((b) => (
                <div key={b.id} className="flex justify-between gap-2 border-b border-[#E2E6E9] py-[5px] last:border-b-0 dark:border-border">
                  <span className="font-bold">{b.name}</span>
                  <span className="text-[12px] text-[#5C6F8A] dark:text-muted-foreground">{[b.positions.join("/"), b.mlb].filter(Boolean).join(" · ")}</span>
                </div>
              ))}
            </div>
          )}
          <div className="text-[12px] text-[#5C6F8A] dark:text-muted-foreground">{view.waitNote}</div>
        </div>
      )}

      {view.mode === "msg" && (
        <div className="p-3.5">
          <div className="rounded-[10px] border border-[#D5DBE2] bg-white p-4 dark:border-border dark:bg-card" data-testid="phone-msg">
            <div className={`${BEBAS} text-[28px] leading-none`}>{view.msgTitle}</div>
            <div className="mt-1.5 text-[15px] text-[#42546E] dark:text-muted-foreground">{view.msg}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Commissioner OKs Each: the phone pick waiting, in the team's soft colors, with Put It In and Send Back. */
export function PendingPhonePickCard({ draftId }: { draftId: string }) {
  const { data: read } = useDraftPhone(draftId);
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const p = read?.pending;
  if (!read || !p) return null;
  const team = stageTeams(read.board.teams).get(p.franchiseId);
  const answer = async (put: boolean) => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/drafts/${draftId}/phone-pick`, { put });
      void qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${draftId}/phone`] });
      void qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${draftId}`] });
    } catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md px-3 py-2.5 sm:mx-0" style={softStyle(team?.soft ?? null)} data-testid="phone-pending">
      <span className="min-w-0 flex-1 text-[14px] font-bold">From {team?.manager ?? team?.name ?? "a manager"}’s phone: {p.player ?? "a pick"}</span>
      <button type="button" disabled={busy} onClick={() => void answer(true)} className="rounded-md bg-[#498A28] px-3 py-1.5 text-[13px] font-bold text-white">Put It In</button>
      <button type="button" disabled={busy} onClick={() => void answer(false)} className="rounded-md border-[1.5px] border-[#B6BFC9] bg-white px-3 py-1.5 text-[13px] font-semibold text-[#132339]">Send Back</button>
    </div>
  );
}
