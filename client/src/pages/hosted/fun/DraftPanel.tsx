/**
 * Pre-draft onboarding pieces (spec §10): "Drafting in N days" line, the
 * draft-time poll, invite link with regenerate, auto-hidden when the league
 * is full. Used by the phone and desktop Draft tabs.
 */
import { useState } from "react";


import { Field, inputCls } from "./Sheet";
import { errMsg } from "@/lib/errMsg";
import { clientNow } from "@/lib/sampleMode";
import { invalidateLeague } from "./leagueKeys";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton } from "./AppShell";
import { draftLineAt, fmtWhen, pollOptionTag, pollStatusLine, pollTitle, type DraftMeta, type PollMeta } from "@shared/hosted/draftHub";

// The draft line and the poll's words live in the Draft hub's shared owner (the app's draft hub prints them too).
export { fmtWhen, type DraftMeta, type PollMeta };

/** The draft line (shared draftLineAt) on the page's clock: a sample league's frozen day, else now. */
export function draftLine(draft: DraftMeta | null | undefined, state: string, kind?: string | null, untimedRows = 0): string {
  return draftLineAt(draft, state, { kind, untimedRows, nowMs: clientNow() });
}

export function DraftPoll({ leagueId, poll, myVote, isCommissioner, compact = false }: { leagueId: string; poll: PollMeta | null; myVote: number | null; isCommissioner: boolean; compact?: boolean }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [opts, setOpts] = useState<string[]>(["", "", ""]);
  // WP4 4.5: when voting closes (optional) and whether the draft moves to the winner on its own.
  const [closesAt, setClosesAt] = useState("");
  const [autoApply, setAutoApply] = useState(false);
  const [busy, setBusy] = useState(false);
  // Post a New Poll (as the app's Draft hub): the commissioner opens the form over a poll, open or closed.
  const [replacing, setReplacing] = useState(false);
  const refresh = () => invalidateLeague(qc, leagueId);
  const closed = !!poll?.closedAt;
  const vote = async (i: number) => {
    if (closed) return;
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/draft-poll/vote`, { option: i }); refresh(); }
    catch (e: any) { toast({ title: "Vote not saved", description: errMsg(e), variant: "destructive" }); }
  };
  const propose = async () => {
    const options = opts.filter(Boolean).map((v) => new Date(v).toISOString());
    if (options.length < 2) { toast({ title: "Add at least two times" }); return; }
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/draft-poll`, { options, closesAt: closesAt ? new Date(closesAt).toISOString() : null, autoApply: closesAt ? autoApply : false });
      toast({ title: "Poll posted", description: "Members can vote from the draft block." }); setReplacing(false); setOpts(["", "", ""]); setClosesAt(""); setAutoApply(false); refresh();
    }
    catch (e: any) { toast({ title: "Poll not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const useWinner = async () => {
    setBusy(true);
    try {
      const r = await (await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/draft-poll/apply`, {})).json();
      toast(r.applied ? { title: "Draft moved to the winning time", description: r.winner ? fmtWhen(r.winner) : undefined } : { title: "Poll closed", description: r.reason ? `The draft was not moved: ${r.reason}` : "No winning time to apply." });
      refresh();
    }
    catch (e: any) { toast({ title: "Could not use the winner", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };

  const Btn = compact ? BigButton : SmallButton;
  if (poll && !replacing) {
    const winnerLine = pollStatusLine(poll);
    return (
      <div className={compact ? "px-4" : ""}>
        <div className="pb-1.5 pt-3 text-[11px] font-bold text-muted-foreground">{pollTitle(poll)}</div>
        <div className="flex flex-col gap-1.5">
          {poll.options.map((o, i) => {
            const on = myVote === i; const tag = pollOptionTag(poll, i);
            return (
              <button key={o} type="button" onClick={() => vote(i)} disabled={closed} className={`flex items-center justify-between rounded-md border px-3 py-2 text-left text-sm ${on ? "border-primary bg-primary/10" : "border-border bg-background"} ${closed ? "opacity-80" : ""}`}>
                <span className={on ? "font-bold" : "font-medium"}>{fmtWhen(o)}{tag && <span className="ml-2 text-[11px] font-bold text-primary">{tag}</span>}</span>
                <span className="tabular-nums text-xs text-muted-foreground">{poll.counts[i]}</span>
              </button>
            );
          })}
        </div>
        {winnerLine && <div className="pt-2 text-xs text-muted-foreground">{winnerLine}</div>}
        {isCommissioner && (
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Btn variant="outline" onClick={useWinner} disabled={busy}>Use the Winner</Btn>
            <span className="text-xs text-muted-foreground">{closed ? "Moves the scheduled draft to the winning time." : "Closes the poll and moves the scheduled draft to the leading time. Ties go to the earliest."}</span>
          </div>
        )}
        {isCommissioner && (
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Btn variant="outline" onClick={() => setReplacing(true)} disabled={busy}>Post a New Poll</Btn>
            <span className="text-xs text-muted-foreground">A new poll replaces this one and its votes.</span>
          </div>
        )}
      </div>
    );
  }
  if (!isCommissioner) return null;
  return (
    <div className={compact ? "px-4" : ""}>
      <div className="pb-1.5 pt-3 text-sm font-semibold">{replacing ? "Post a New Poll" : "Propose Draft Times (Optional)"}</div>
      {!replacing && <div className="pb-1.5 text-xs text-muted-foreground">Skip the poll if you like: schedule the draft with a start time and it opens on its own.</div>}
      <div className="flex flex-col gap-2">
        {opts.map((v, i) => <Field key={i} label={`Option ${i + 1}`}><input type="datetime-local" value={v} onChange={(e) => setOpts(opts.map((x, k) => (k === i ? e.target.value : x)))} className={inputCls} /></Field>)}
        <Field label="Voting Closes (Optional)"><input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} className={inputCls} /></Field>
        {closesAt && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={autoApply} onChange={(e) => setAutoApply(e.target.checked)} />
            <span>Move the scheduled draft to the winning time when voting closes</span>
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2 pt-2">
        <Btn variant="outline" onClick={propose} disabled={busy}>Post Poll</Btn>
        {replacing && <Btn variant="outline" onClick={() => setReplacing(false)} disabled={busy}>Cancel</Btn>}
      </div>
    </div>
  );
}

export function useRegenerateInvite(leagueId: string) {
  const { toast } = useToast();
  const qc = useQueryClient();
  return async () => {
    if (!window.confirm("Create a new invite link? The old link stops working.")) return;
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/invite/regenerate`, {}); toast({ title: "New invite link ready" }); invalidateLeague(qc, leagueId); }
    catch (e: any) { toast({ title: "Could not regenerate", description: errMsg(e), variant: "destructive" }); }
  };
}

export const isFull = (kind: string, draft: DraftMeta | null | undefined, state: string) =>
  kind === "long_ball" && !!draft && draft.members > 0 && draft.claimed >= draft.members && state !== "setup" ? true : kind === "long_ball" && !!draft && draft.claimed >= draft.members;
