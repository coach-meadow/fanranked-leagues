/**
 * The watch list as the Players board shows it on both screens: the star on every row. The server reads the
 * same list for its Watching view and the star sort, so a hosted league's list is saved to it when the board opens and
 * a board that shows either asks again once a flip is saved.
 */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { syncWatchlist, toggleWatch, watchedIds } from "./watchlist";

/** `base` is where the board reads its players; `serverUses`: the board on screen follows the watch list. */
export function usePlayersWatch({ leagueId, hosted, base, serverUses }: { leagueId: string; hosted: boolean; base: string; serverUses: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [tick, setTick] = useState(0);
  const again = () => setTick((t) => t + 1);
  useEffect(() => { if (hosted) void syncWatchlist(leagueId).then(again); }, [leagueId, hosted]);
  const watched = useMemo(() => watchedIds(leagueId), [leagueId, tick]);
  const flipWatch = (p: { id: string }) => {
    toggleWatch(leagueId, p.id, (e) => { again(); toast({ title: "Watch list not saved", description: errMsg(e), variant: "destructive" }); },
      serverUses ? () => void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith(base) }) : undefined);
    again();
  };
  return { watched, flipWatch };
}
