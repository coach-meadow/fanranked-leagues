/**
 * Player notes on the profile: My Note, private to the member who
 * writes it, and League Notes every member reads. Who may write league notes is a league toggle
 * the commissioner sets here: the commissioner only, or any member. The card's Notes tab draws it (cardTabs/NotesTab.tsx)
 * above FanRanked Staff Notes. An admin outside the league reads it as a spectator (`readOnly`): the league's notes,
 * with nothing to write.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { useOptimisticAction } from "./useOptimisticAction";
import { exactKey, applyNoteSave } from "./optimistic";
import { SmallButton, fmtDay } from "./AppShell";
import { PLAYER_NOTE_MAX } from "@shared/hosted/playerNotes";

interface LeagueNote { id: string; author: string; text: string; at: string; canEdit: boolean; canDelete: boolean }
interface NotesView { mine: { text: string; at: string } | null; league: LeagueNote[]; canWrite: boolean; by: "commissioner" | "members"; readOnly?: boolean }

const areaCls = "min-h-[84px] w-full rounded-md border border-border bg-background px-3 py-2 text-[13.5px] leading-relaxed";

/** The notes read and every write on it (save, clear, post, edit, delete, who may post), for either card's look of them. */
export function usePlayerNotes(leagueId: string, playerId: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = `/api/hosted/leagues/${leagueId}/fun/player-notes?playerId=${encodeURIComponent(playerId)}`;
  const q = useQuery<NotesView>({ queryKey: [key] });
  const d = q.data;
  const [mine, setMine] = useState("");
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => { setMine(d?.mine?.text ?? ""); }, [d?.mine?.text]);
  // Speed pass: my note, a league note edit and a delete show on the tap; a new league note waits
  // for the server's id and author. A refusal puts the notes back and says why; the notes refetch either way.
  const save = useOptimisticAction<{ body: { scope: "mine" | "league"; text: string; noteId?: string }; ok: string }, any>({
    run: async (v) => (await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/player-notes`, { playerId, ...v.body })).json(),
    patches: (v) => [{ match: exactKey(key), patch: (old) => applyNoteSave(old, v.body) }],
    settle: (c) => c.invalidateQueries({ queryKey: [key] }),
    errorTitle: "Not saved",
    onSuccess: (j, v) => { if (j) qc.setQueryData([key], j); toast({ title: v.ok }); },
    exclusive: true,
  });
  const busy = save.pending;
  const put = (body: { scope: "mine" | "league"; text: string; noteId?: string }, ok: string) => save.fireAsync({ body, ok });
  const setBy = async (by: "commissioner" | "members") => {
    try { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/player-notes/settings`, { leagueNotesBy: by }); qc.invalidateQueries({ queryKey: [key] }); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
  };
  const dirty = mine.trim() !== (d?.mine?.text ?? "");
  return { q, d, mine, setMine, draft, setDraft, editing, setEditing, busy, put, setBy, dirty };
}

export function PlayerNotesPanel({ leagueId, playerId, commissioner }: { leagueId: string; playerId: string; commissioner: boolean }) {
  const { q, d, mine, setMine, draft, setDraft, editing, setEditing, busy, put, setBy, dirty } = usePlayerNotes(leagueId, playerId);
  if (q.isLoading) return <div className="text-[13px] text-muted-foreground">Loading notes...</div>;
  if (!d) return <div className="text-[13px] text-muted-foreground">Notes did not load. <button type="button" onClick={() => q.refetch()} className="font-semibold text-primary">Try again</button></div>;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3"><span className="font-display text-[22px] leading-none">My Note</span><span className="text-[11px] text-muted-foreground">Only you see this</span></div>
        {d.readOnly ? (
          <div className="rounded-xl border border-dashed border-[#C3C9D6] p-4 text-[13px] text-muted-foreground">You are not in this league, so you have no note to write here.</div>
        ) : (
          <div className="rounded-[10px] border border-border bg-card px-3.5 py-3">
            <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-muted-foreground">Your Note on Him
              <textarea value={mine} maxLength={PLAYER_NOTE_MAX} onChange={(e) => setMine(e.target.value)} placeholder="Private notes on this player: trade targets, what to watch, when to sell." className={`${areaCls} font-normal text-foreground`} />
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <SmallButton disabled={busy || !dirty} onClick={() => void put({ scope: "mine", text: mine }, mine.trim() ? "Note saved" : "Note cleared")}>Save Note</SmallButton>
              {d.mine && <SmallButton variant="outline" disabled={busy} onClick={() => { setMine(""); void put({ scope: "mine", text: "" }, "Note cleared"); }}>Clear</SmallButton>}
              {d.mine && <span className="text-[11px] text-muted-foreground">Saved {fmtDay(d.mine.at.slice(0, 10))}</span>}
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3"><span className="font-display text-[22px] leading-none">League Notes</span><span className="text-right text-[11px] text-muted-foreground">The commissioner sets who can post</span></div>
        <div className="rounded-[10px] border border-border bg-card px-3.5 py-3">
          {d.canWrite ? (
            <div className="mb-3">
              <textarea value={draft} maxLength={PLAYER_NOTE_MAX} onChange={(e) => setDraft(e.target.value)} placeholder="A note for the whole league." className={areaCls} aria-label="New league note" />
              <div className="mt-2"><SmallButton disabled={busy || !draft.trim()} onClick={async () => { if (await put({ scope: "league", text: draft }, "League note posted")) setDraft(""); }}>Post Note</SmallButton></div>
            </div>
          ) : !d.readOnly && <div className="mb-3 text-[12px] text-muted-foreground">The commissioner writes league notes in this league.</div>}
          {d.league.length === 0 ? <div className="rounded-xl border border-dashed border-[#C3C9D6] p-4 text-[13px] text-muted-foreground">No league notes on him yet.</div> : d.league.map((n) => (
            <div key={n.id} className="border-t border-border/60 py-2 first:border-t-0">
              <div className="flex flex-wrap items-baseline gap-x-2 text-[11px] text-muted-foreground"><b className="text-foreground">{n.author}</b><span>{fmtDay(n.at.slice(0, 10))}</span>
                <span className="ml-auto flex gap-3">
                  {n.canEdit && d.canWrite && editing?.id !== n.id && <button type="button" className="font-semibold text-primary" onClick={() => setEditing({ id: n.id, text: n.text })}>Edit</button>}
                  {n.canDelete && !d.readOnly && <button type="button" className="font-semibold text-destructive" onClick={() => void put({ scope: "league", noteId: n.id, text: "" }, "League note deleted")}>Delete</button>}
                </span>
              </div>
              {editing?.id === n.id ? (
                <div className="mt-1">
                  <textarea value={editing.text} maxLength={PLAYER_NOTE_MAX} onChange={(e) => setEditing({ id: n.id, text: e.target.value })} className={areaCls} aria-label="Edit league note" />
                  <div className="mt-2 flex gap-2"><SmallButton disabled={busy || !editing.text.trim()} onClick={() => { void put({ scope: "league", noteId: n.id, text: editing.text }, "League note saved"); setEditing(null); }}>Save</SmallButton><SmallButton variant="outline" onClick={() => setEditing(null)}>Cancel</SmallButton></div>
                </div>
              ) : <div className="mt-0.5 whitespace-pre-wrap text-[13.5px] leading-relaxed">{n.text}</div>}
            </div>
          ))}
          {commissioner && (
            <label className="mt-3 flex min-h-10 items-center justify-between gap-3 border-t border-border/60 pt-3 text-[13px]">Any member may write league notes. Off, only the commissioner does.
              <input type="checkbox" checked={d.by === "members"} onChange={(e) => void setBy(e.target.checked ? "members" : "commissioner")} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" />
            </label>
          )}
        </div>
      </div>
    </div>
  );
}
