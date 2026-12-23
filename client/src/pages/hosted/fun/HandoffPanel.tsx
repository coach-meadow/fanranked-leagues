/**
 * League Settings > Members, for a league set up for other people.
 *
 * Team Names: the commissioner names each team nobody manages yet, so the league shows its real team names before the
 * managers arrive. A team with a manager is named by its manager, from Team Settings.
 *
 * Hand Off League: a FanRanked admin's own league only (the server sends `canHandOff`). One link; whoever opens it
 * picks their team and becomes the commissioner, and the admin leaves the league. Every word is
 * shared/hosted/leagueHandoff.ts; the writes are server/hosted/leagueHandoff.ts.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { HANDOFF_SETTINGS_COPY } from "@shared/hosted/leagueHandoff";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton } from "./AppShell";

type Team = { id: string; name: string; userId?: string | null };

export function OpenTeamNamesPanel({ leagueId, franchises, compact = false }: { leagueId: string; franchises: Team[]; compact?: boolean }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const pad = compact ? "px-4" : "px-6";
  const open = franchises.filter((f) => !f.userId);
  const save = async (f: Team) => {
    const name = (names[f.id] ?? f.name).trim();
    setBusy(f.id);
    try {
      const out = await (await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/franchises/${f.id}/name`, { name })).json();
      toast({ title: `Team named ${out.name}` });
      setNames((n) => { const { [f.id]: _saved, ...rest } = n; return rest; });
      // Not awaited: the league's reads refetch in their own time, and the button must not wait on all of them.
      void invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Could not name the team", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  if (!open.length) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Every team has a manager. Each manager names their own team from Team Settings.</div>;
  return (
    <div className={`${pad} py-3`}>
      <div className="divide-y divide-border rounded-md border border-border">
        {open.map((f) => {
          const value = names[f.id] ?? f.name;
          return (
            <div key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]">
              <input id={`team-name-${f.id}`} aria-label={`Name for ${f.name}`} value={value} maxLength={TEAM_NAME_MAX} onChange={(e) => setNames((n) => ({ ...n, [f.id]: e.target.value }))} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[13px]" />
              <SmallButton size="xs" variant="navy" disabled={busy === f.id || value.trim() === f.name} onClick={() => save(f)}>Save</SmallButton>
            </div>
          );
        })}
      </div>
      <div className="mt-2 text-[11px] text-muted-foreground">Teams with no manager yet. Once a manager takes a team, they name it from Team Settings.</div>
    </div>
  );
}

export function HandoffPanel({ leagueId, link, compact = false }: { leagueId: string; link: { path: string } | null; compact?: boolean }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  // The address as this browser reaches the site (the live site, or a preview); a server render has no window.
  const url = link ? `${typeof window === "undefined" ? "" : window.location.origin}${link.path}` : "";
  const run = async (method: "POST" | "DELETE", done: string, failed: string) => {
    setBusy(true);
    try {
      await apiRequest(method, `/api/hosted/leagues/${leagueId}/fun/handoff`);
      toast({ title: done });
      // Not awaited: waiting on every league read left Cancel and Make disabled until a reload.
      void invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: failed, description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast({ title: "Link copied" }); }
    catch { toast({ title: "Could not copy the link", description: "Select it and copy it by hand.", variant: "destructive" }); }
  };
  return (
    <div className={`${pad} grid gap-2 py-3 text-[13px]`}>
      {link ? (
        <>
          <input id="handoff-link" aria-label="Hand-off link" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="h-9 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px]" />
          <div className="flex flex-wrap gap-2">
            <SmallButton onClick={copy}>{HANDOFF_SETTINGS_COPY.copy}</SmallButton>
            <SmallButton variant="outline" disabled={busy} onClick={() => run("DELETE", "Link cancelled", "Could not cancel the link")}>{HANDOFF_SETTINGS_COPY.cancel}</SmallButton>
          </div>
          <div className="text-[12px] text-muted-foreground">{HANDOFF_SETTINGS_COPY.waiting}</div>
        </>
      ) : (
        <div><SmallButton disabled={busy} onClick={() => run("POST", "Hand-off link made", "Could not make the link")}>{HANDOFF_SETTINGS_COPY.make}</SmallButton></div>
      )}
      <div className="text-[12px] text-muted-foreground">{HANDOFF_SETTINGS_COPY.after}</div>
    </div>
  );
}
