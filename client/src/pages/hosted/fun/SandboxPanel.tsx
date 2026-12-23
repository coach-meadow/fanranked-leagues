/**
 * Season simulation mode (dynasty build plan 7.7): make a private sandbox
 * copy of the league to try rollover, trades or settings changes, and
 * delete it when done. Settings tab, commissioners only.
 */
import { useState } from "react";
import { fmtDay } from "./AppShell";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton } from "./AppShell";
import { errMsg } from "./Sheet";

type Ref = { of: string; name: string; createdAt: string } | null;
type Existing = { id: string; name: string; createdAt: string; state: string }[];

export function SandboxPanel({ leagueId, sandbox, sandboxes, compact = false }: { leagueId: string; sandbox: Ref | undefined; sandboxes: Existing | null | undefined; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const pad = compact ? "px-4" : "px-6";
  const Btn = compact ? BigButton : SmallButton;
  const list = sandboxes ?? [];
  const make = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/sandbox`, {});
      const j = await r.json();
      toast({ title: "Sandbox ready", description: `${j.copied.franchises} teams, ${j.copied.rosters} rostered players copied.` });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/hosted") });
      navigate(`/leagues/fun/${j.id}`);
    } catch (e) { toast({ title: "No sandbox", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await apiRequest("DELETE", `/api/hosted/leagues/${leagueId}/fun/sandbox`);
      toast({ title: "Sandbox deleted" });
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/hosted") });
      navigate(sandbox ? `/leagues/fun/${sandbox.of}` : "/leagues");
    } catch (e) { toast({ title: "Not deleted", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  if (sandbox) {
    return (
      <div>
        <div className={`${pad} py-2 text-[13px]`}>This is a sandbox copy of <Link href={`/leagues/fun/${sandbox.of}`} className="underline">{sandbox.name}</Link>, made {fmtDay(sandbox.createdAt.slice(0, 10))}. Nothing you do here reaches the real league. Only you own a team; the rest are open so commissioner tools can act on them.</div>
        <div className={`${pad} flex gap-2 pb-3`}>
          {confirm ? <Btn onClick={remove} disabled={busy}>Confirm: Delete This Sandbox</Btn> : <Btn variant="outline" onClick={() => setConfirm(true)} disabled={busy}>Delete Sandbox</Btn>}
          {confirm && <SmallButton variant="outline" onClick={() => setConfirm(false)}>Keep It</SmallButton>}
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>A sandbox is a private copy of this league: same settings, teams, rosters, salaries, picks, schedule and history. Run the rollover, test a rule change or a trade there, then delete it. One sandbox at a time.</div>
      <div className={`${pad} flex flex-col gap-2 pb-3`}>
        {list.map((s) => <div key={s.id} className="text-[13px]">Open sandbox: <Link href={`/leagues/fun/${s.id}`} className="underline">{s.name}</Link> <span className="text-[11px] text-muted-foreground">made {fmtDay(s.createdAt.slice(0, 10))}</span></div>)}
        <div><Btn onClick={make} disabled={busy || list.length > 0}>{busy ? "Copying" : "Make a Sandbox Copy"}</Btn></div>
      </div>
    </div>
  );
}
