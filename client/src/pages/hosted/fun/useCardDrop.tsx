/**
 * Drop from a player's card or profile: one flow for both, moved out of PlayerCard and
 * PlayerProfile, which each posted the drop with no catch, so a refusal failed silently. The confirm
 * sheet says what happens to him (dropOutcome); a refusal toasts the server's sentence; a refusal because
 * his game has started brings the sheet back offering the drop effective tomorrow.
 */
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errCode, errMsg } from "@/lib/errMsg";
import type { MovePlayer } from "./ConfirmSheet";
import { lazyPart } from "./lazyPart";
import { dropNoteFor, queuedWhen } from "./AddFromTeam";

const ConfirmMoveSheet = lazyPart(() => import("./ConfirmSheet"), "ConfirmMoveSheet", "none");

export function useCardDrop({ leagueId, player, myRoster, onDone }: {
  leagueId: string;
  player: MovePlayer;
  myRoster: { count: number; max: number; postDropDays?: number | null } | null | undefined;
  /** After the drop lands: refetch and close the card. */
  onDone: () => void;
}) {
  const { toast } = useToast();
  // null = closed; locked = his game has started, so the drop runs after midnight Eastern.
  const [dropping, setDropping] = useState<{ locked: boolean } | null>(null);
  const postDropDays = myRoster?.postDropDays;
  const drop = async () => {
    const locked = !!dropping?.locked;
    try {
      const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/move`, { drop: player.id, effective: locked ? "tomorrow" : "now" });
      const j = await res.json().catch(() => ({}));
      toast(j?.instant
        ? { title: `${player.name} drops ${queuedWhen(j.joinsOn)}`, description: `He plays for you until then. ${dropNoteFor(postDropDays, { effectiveOn: j.joinsOn, deferred: true }) ?? ""}`.trim() }
        : { title: `${player.name} dropped`, description: dropNoteFor(postDropDays) ?? undefined });
      setDropping(null);
      onDone();
    } catch (e) {
      toast({ title: "Not dropped", description: errMsg(e), variant: "destructive" });
      if (!locked && errCode(e) === "locked") setDropping({ locked: true });
    }
  };
  const sheet = dropping ? (
    <ConfirmMoveSheet leagueId={leagueId} drop={player} roster={{ count: myRoster?.count ?? 0, max: myRoster?.max ?? 0 }} effective={dropping.locked ? "locked" : undefined}
      dropNote={dropNoteFor(postDropDays, { deferred: dropping.locked })} onConfirm={drop} onClose={() => setDropping(null)} />
  ) : null;
  return { open: () => setDropping({ locked: false }), sheet };
}
