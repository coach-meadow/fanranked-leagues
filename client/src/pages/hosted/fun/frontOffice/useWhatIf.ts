/**
 * One team's what-if: the cuts and auction targets being tried, and the server's answer to them (POST
 * front-office/what-if). Nothing is saved. The Team View tries cuts with it and the Free-Agent Market's Add an Auction
 * Target tries signings; `keep` holds the scenario for the visit, so what one of them tried is on in the other.
 */
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import type { FoScenario, FoWhatIf } from "@shared/hosted/frontOfficeTypes";
import { errMsg } from "../Sheet";
import { NO_CHANGES, changesIn } from "./whatIfScenario";

export interface WhatIf { scenario: FoScenario; answer: FoWhatIf | null; busy: boolean; apply: (next: FoScenario) => void; reset: () => void }

/** The last scenario the server answered for each team, and its answer: gone when the page is reloaded. */
const kept = new Map<string, { scenario: FoScenario; answer: FoWhatIf }>();

/**
 * The buttons follow `scenario` at once; the books follow the server's last answer, which stays up while the next one
 * loads. A refusal shows as a toast and the scenario goes back to the last one the server answered.
 */
export function useWhatIf(leagueId: string, teamId: string, { keep = false }: { keep?: boolean } = {}): WhatIf {
  const { toast } = useToast();
  const key = `${leagueId}:${teamId}`;
  const [from] = useState(() => (keep ? kept.get(key) : undefined));
  const [scenario, setScenario] = useState<FoScenario>(from?.scenario ?? NO_CHANGES);
  const [answer, setAnswer] = useState<FoWhatIf | null>(from?.answer ?? null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const answered = useRef<FoScenario>(from?.scenario ?? NO_CHANGES);
  const apply = (next: FoScenario) => {
    const mine = ++turn.current;
    setScenario(next);
    if (changesIn(next) === 0) { answered.current = NO_CHANGES; if (keep) kept.delete(key); setAnswer(null); setBusy(false); return; }
    setBusy(true);
    apiRequest("POST", `/api/hosted/leagues/${leagueId}/front-office/what-if`, { team: teamId, scenario: next })
      .then((r) => r.json())
      .then((data: FoWhatIf) => { if (turn.current !== mine) return; answered.current = next; if (keep) kept.set(key, { scenario: next, answer: data }); setAnswer(data); setBusy(false); })
      .catch((e: unknown) => {
        if (turn.current !== mine) return;
        setScenario(answered.current);
        setBusy(false);
        toast({ title: "That what-if did not run", description: errMsg(e), variant: "destructive" });
      });
  };
  // A scenario carried over from the other view is asked again, so its answer is on today's books.
  const again = useRef(() => { if (from) apply(from.scenario); });
  useEffect(() => { again.current(); }, []);
  return { scenario, answer, busy, apply, reset: () => apply(NO_CHANGES) };
}
