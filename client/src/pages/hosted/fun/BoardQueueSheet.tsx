/**
 * Rank players from your boards. The Before the Draft checklist's queue step opens it: every board the manager owns, the ones made for
 * this draft first, and Use This Board copies that board's order into the draft's queue (server/hosted/boardQueue.ts).
 * Links go to My Boards to edit one or start one (a new board takes a CSV), the Ranking Wizard and the draft room.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useMyBoards, type MyBoardSummary } from "@/hooks/use-my-board";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { boardChoiceLine, boardModeForDraft, boardQueueIntro, boardQueuedLine, boardsForDraft } from "@shared/hosted/preDraft";
import { Sheet } from "./Sheet";
import { SmallButton } from "./AppShell";

export function BoardQueueSheet({ leagueId, leagueType, settings, draft, onClose }: {
  leagueId: string; leagueType: string | null | undefined; settings: unknown;
  draft: { id: string; name: string; type: string };
  onClose: () => void;
}) {
  const { boards, isLoading } = useMyBoards();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const fits = boardModeForDraft(draft.type, leagueType, settings);
  // The boards made for this draft first, the default of each mode ahead of the rest, then the newest edit.
  const ordered = boardsForDraft(boards, fits);
  const use = async (b: MyBoardSummary) => {
    setBusy(b.id);
    try {
      const res = await apiRequest("POST", `/api/hosted/drafts/${draft.id}/queue/board`, { boardId: b.id });
      const j = await res.json();
      // DE6: before a keeper league's cut the board has no rostered players; the answer says why some were skipped.
      toast({ title: `${draft.name} queue set`, description: `${boardQueuedLine(Number(j.queued ?? 0), b.name)}${typeof j.boardNote === "string" && j.boardNote ? ` ${j.boardNote}` : ""}` });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith(`/api/hosted/leagues/${leagueId}/fun/predraft`) });
      onClose();
    } catch (e) {
      toast({ title: "Queue not set", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const link = "text-[13px] font-bold text-primary hover:underline";
  return (
    <Sheet title={`${draft.name} Rankings`} onClose={onClose}>
      <p className="text-[13px] text-muted-foreground">
        {boardQueueIntro(draft.name)}
      </p>
      <div className="mt-3">
        {isLoading ? <div className="py-4 text-[13px] text-muted-foreground" role="status">Loading your boards.</div>
          : ordered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-5 text-center">
              <div className="text-[14px] font-bold">No boards yet</div>
              <div className="mt-1 text-[13px] text-muted-foreground">Start one from the staff or consensus rankings, import a CSV, or rank with the wizard.</div>
              <Link href="/rankings/mine" className={`mt-2 inline-block ${link}`}>Create a Board</Link>
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {ordered.map((b) => (
                <li key={b.id} className="flex items-center gap-3 px-3.5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-bold">{b.name}</span>
                    <span className="block text-[12px] text-muted-foreground">
                      {boardChoiceLine(b)}
                    </span>
                  </span>
                  <SmallButton variant={b.mode === fits ? "primary" : "outline"} onClick={() => use(b)} disabled={!!busy || b.entryCount === 0}>
                    {busy === b.id ? "Setting" : "Use This Board"}
                  </SmallButton>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-3">
        <Link href="/rankings/mine" className={link}>Edit My Boards</Link>
        <Link href="/rankings/mine" className={link}>New Board or Import a CSV</Link>
        <Link href="/rankings/mine/wizard" className={link}>Ranking Wizard</Link>
        <Link href={`/leagues/draft/${draft.id}`} className={link}>Rank in the Draft Room</Link>
      </div>
    </Sheet>
  );
}
