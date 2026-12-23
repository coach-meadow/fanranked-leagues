/**
 * Table-stakes commissioner tools:
 * the can't-drop list and team locks (with Team Permissions, Dec 12 2026). Both act at once, like the other tool panels, and
 * each change is logged and announced in league chat by the server.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ToolLineSlot, useToolToast, useToolUndo } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton } from "./AppShell";
import { Field, Select, Toggle, inputCls, errMsg } from "./Sheet";
import { TEAM_MOVE_KINDS, TEAM_MOVE_LABEL, teamGuardUndo, teamPermissionsMap, type TeamGuardWrite, type TeamMoveKind } from "@shared/hosted/leagueGuards";
import { invalidateLeague } from "./leagueKeys";
import { fmtIsoDate } from "@shared/hosted/etTime";

interface CantDropRow { playerId: string; until: string | null; note: string | null; name: string | null; team: string | null; positions: string[] | null; active: boolean }

export function CantDropPanel({ leagueId, franchises, compact = false }: { leagueId: string; franchises: { id: string; name: string }[]; compact?: boolean }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const key = `/api/hosted/leagues/${leagueId}/cant-drop`;
  const list = useQuery<{ players: CantDropRow[] }>({ queryKey: [key] });
  const [team, setTeam] = useState<string>(franchises[0]?.id ?? "");
  const roster = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/roster?franchiseId=${team}`], enabled: !!team });
  const [playerId, setPlayerId] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const rows = list.data?.players ?? [];
  const onList = new Set(rows.map((r) => r.playerId));
  const choices = ((roster.data?.roster ?? []) as any[]).filter((r) => r.playerId && !onList.has(r.playerId)).sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const save = async (next: { playerId: string; until: string | null; note: string | null }[], done: string) => {
    setBusy(true);
    try {
      await apiRequest("PUT", key, { players: next });
      toast({ title: done });
      await qc.invalidateQueries({ queryKey: [key] });
      invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Could not update the list", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const current = rows.map((r) => ({ playerId: r.playerId, until: r.until, note: r.note }));
  const add = () => {
    if (!playerId) return;
    const name = choices.find((c) => c.playerId === playerId)?.name ?? "Player";
    save([...current, { playerId, until: until || null, note: note.trim() || null }], `${name} added to the can't-drop list`)
      .then(() => { setPlayerId(""); setUntil(""); setNote(""); });
  };
  const remove = (r: CantDropRow) => save(current.filter((x) => x.playerId !== r.playerId), `${r.name ?? "Player"} removed`);

  return (
    <div className={`${pad} py-3`}>
      {rows.length === 0 && !list.isLoading && <div className="pb-3 text-[12px] text-muted-foreground">Nobody is protected. Managers can drop any player on their roster.</div>}
      {rows.length > 0 && (
        <div className="mb-4 divide-y divide-border rounded-md border border-border">
          {rows.map((r) => (
            <div key={r.playerId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]">
              <span className="font-semibold">{r.name ?? r.playerId}</span>
              <span className="text-[11px] text-muted-foreground">{[r.team, (r.positions ?? []).join(",")].filter(Boolean).join(" · ")}</span>
              <span className={`text-[11px] ${r.active ? "text-muted-foreground" : "text-destructive"}`}>{r.until ? (r.active ? `Through ${fmtIsoDate(r.until)}` : `Expired ${fmtIsoDate(r.until)}`) : "Until removed"}{r.note ? ` · ${r.note}` : ""}</span>
              <span className="ml-auto"><SmallButton size="xs" variant="ghost" disabled={busy} onClick={() => remove(r)}>Remove</SmallButton></span>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Team"><Select value={team} onChange={(v) => { setTeam(v); setPlayerId(""); }}>{franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
        <Field label="Player"><Select value={playerId} onChange={setPlayerId}><option value="">{roster.isLoading ? "Loading the roster" : choices.length ? "Pick a player" : "No one left to add"}</option>{choices.map((c) => <option key={c.playerId} value={c.playerId}>{c.name}{c.team ? ` (${c.team})` : ""}</option>)}</Select></Field>
        <Field label="Protected Through" hint="Blank keeps him protected until you remove him."><input id="cant-drop-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={inputCls} /></Field>
        <Field label="Reason" hint="Managers see this when a drop is refused."><input id="cant-drop-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="First-round pick, protected through May" className={inputCls} /></Field>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <SmallButton disabled={busy || !playerId} onClick={add}>Add to the List</SmallButton>
        <span className="text-[11px] text-muted-foreground">Protected players can still be traded. A claim or trade that would drop one is refused, and one made earlier fails when it runs.</span>
      </div>
    </div>
  );
}

type Locks = Record<string, { at?: string; note?: string | null } | undefined> | null | undefined;

/**
 * Team Locks and Permissions: pick a team, then lock it (every move,
 * lineups too) or turn off one kind of move for it: trades, adds and claims, drops. Each switch acts at once; the server
 * logs the change and posts it to league chat. Under the switches, every team with a lock or a move turned off.
 * Under its Commissioner Tools row each switch's Saved line offers Undo, which sends the save that
 * puts the team back as it was (teamGuardUndo) through the same route.
 */
export function TeamLocksPanel({ leagueId, franchises, locks, permissions, compact = false }: { leagueId: string; franchises: { id: string; name: string }[]; locks: Locks; /** settings.teamPermissions as saved. */ permissions?: unknown; compact?: boolean }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const [team, setTeam] = useState<string>(franchises[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const settings = { teamPermissions: permissions };
  const offMap = teamPermissionsMap(settings);
  const f = franchises.find((x) => x.id === team) ?? null;
  const lock = f ? locks?.[f.id] : undefined;
  const off: TeamMoveKind[] = f ? offMap[f.id] ?? [] : [];
  const offerUndo = useToolUndo();
  /** One save for one team, by its route; `undo` offers the way back where the tool has a line to carry it. */
  const act = async (team: { id: string; name: string }, w: TeamGuardWrite, done: string | { title: string; description: string }, fail: string, undo = true) => {
    const was = locks?.[team.id];
    const before = { locked: !!was, note: was?.note ?? null, off: offMap[team.id] ?? [] };
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/franchises/${team.id}/${w.kind === "lock" ? "lock" : "permissions"}`, w.kind === "lock" ? { locked: w.locked, note: w.note } : { off: w.off });
      if (w.kind === "lock") setNote("");
      // The switches draw the league as read: the line waits for the read, so "Undone" never shows beside a switch that
      // has not moved yet (live test, Dec 13 2026: about two seconds behind).
      await invalidateLeague(qc, leagueId);
      toast(typeof done === "string" ? { title: done } : done);
      if (undo) offerUndo?.(() => void act(team, teamGuardUndo(before, w), { title: "Undone", description: `${team.name} is back as it was` }, fail, false));
      return true;
    } catch (e) { toast({ title: fail, description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  const setLock = (locked: boolean, done?: string) => f && act(f, { kind: "lock", locked, note: note.trim() || null }, done ?? (locked ? `${f.name} locked` : `${f.name} unlocked`), "Could not change the lock");
  // A locked team keeps the Reason box (live test, Dec 12 2026): a reason given after the tick saves on its own button.
  const reasonChanged = !!lock && !!note.trim() && note.trim() !== (lock.note ?? "");
  const setMove = (kind: TeamMoveKind, allowed: boolean) => {
    if (!f) return;
    const next = allowed ? off.filter((k) => k !== kind) : [...off, kind];
    void act(f, { kind: "permissions", off: next }, `${TEAM_MOVE_LABEL[kind]} ${allowed ? "on" : "off"} for ${f.name}`, "Could not change the permission");
  };
  // Every team with a lock or a move off, for the list under the switches.
  const held = franchises.flatMap((x) => {
    const l = locks?.[x.id];
    const o = offMap[x.id] ?? [];
    return l || o.length ? [{ id: x.id, name: x.name, line: l ? `Locked${l.note ? `: ${l.note}` : ""}` : `${o.map((k) => TEAM_MOVE_LABEL[k]).join(", ")} Off` }] : [];
  });
  return (
    <div className={`${pad} py-3`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Team"><Select value={team} onChange={(v) => { setTeam(v); setNote(""); }}>{franchises.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
        <Field as="div" label="Reason for a Lock" hint={lock ? "The manager and league chat see it. Save Reason tells them." : "Optional. Type it before you tick Lock the Team. The manager and league chat see it."}>
          <div className="flex items-center gap-2">
            <input id="lock-note" aria-label="Reason for a Lock" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={lock?.note ?? "Dues not paid"} className={inputCls} />
            {lock && <SmallButton disabled={busy || !reasonChanged} onClick={() => setLock(true, `Reason saved for ${f?.name ?? "the team"}`)}>Save Reason</SmallButton>}
          </div>
        </Field>
      </div>
      {f && (
        <div className="tool-switches mt-3 grid max-w-[420px] gap-2">
          <Toggle label="Lock the Team" hint={lock ? `Locked${lock.note ? `: ${lock.note}` : ""}. Lineups, adds, drops, claims and trades are paused.` : "Pauses every move, lineups too."} checked={!!lock} disabled={busy} onChange={setLock} />
          {TEAM_MOVE_KINDS.map((k) => (
            <Toggle key={k} label={`Allow ${TEAM_MOVE_LABEL[k]}`} hint={TEAM_MOVE_HINT[k]} checked={!lock && !off.includes(k)} disabled={busy || !!lock} onChange={(v) => setMove(k, v)} />
          ))}
        </div>
      )}
      <div className="mt-3 empty:hidden"><ToolLineSlot /></div>
      {held.length > 0 && (
        <div className="mt-4 divide-y divide-border rounded-md border border-border">
          {held.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 font-semibold">{h.name}</span>
              <span className="text-[11px] font-semibold text-destructive">{h.line}</span>
              {h.id !== team && <SmallButton size="xs" variant="ghost" onClick={() => { setTeam(h.id); setNote(""); }}>Change</SmallButton>}
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 text-[11px] text-muted-foreground">A locked team keeps its roster and still scores. Its manager cannot change the lineup, add, drop, claim, trade or declare keepers, and other teams cannot trade with it. With one kind of move off, the manager is told the commissioner turned it off: pending claims fail when waivers run, and a trade waiting to go through is stopped. You can still make moves for the team.</div>
    </div>
  );
}

/** What each box does: ticked, the team may make the move; unticked stops it (live test, Dec 12 2026: "Off:" under a tick read backwards). */
const TEAM_MOVE_HINT: Record<TeamMoveKind, string> = {
  trades: "Ticked, it may trade. Untick to stop its offers and accepts; other teams cannot trade with it either.",
  adds: "Ticked, it may add and claim. Untick to stop free agent adds and waiver claims.",
  drops: "Ticked, it may drop. Untick to stop drops, alone or with an add.",
};
