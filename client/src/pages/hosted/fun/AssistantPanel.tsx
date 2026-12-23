/**
 * Commissioner assistant (dynasty build plan 6.7): ask about the league's
 * rules, get an answer with citations, and apply a drafted change through
 * the normal routes. Settings tab, commissioners only. A settings draft first
 * shows every setting it changes, before and after, and waits for Confirm
 *; the server merges the partial draft onto today's settings.
 * Turning the salary cap on is left to the Salary Cap Setup Wizard.
 *
 * The Ask box hands it a note, board post or constitution question: Ask the Commissioner Assistant
 * opens this section and the question is asked here, as if typed.
 */
import { useEffect, useRef, useState } from "react";
import { invalidateLeague } from "./leagueKeys";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton } from "./AppShell";
import { inputCls, errMsg } from "./Sheet";
import { CAP_UNDER_KEEPERS } from "@shared/hosted/keeperSalaryCap";

type Turn = { role: "user" | "assistant"; text: string; citations?: string[]; suggestion?: any };
type Change = { path: string; label: string; before: string; after: string };
type Preview = { loading?: boolean; changes?: Change[]; capWizard?: boolean; problem?: string | null; error?: string; applying?: boolean; applied?: boolean };

/** A question the Ask box handed over (a note, a board post, the constitution); `n` tells one hand-off from the next. */
export interface AssistantHandoff { question: string; n: number }

export function AssistantPanel({ leagueId, compact = false, handoff, onHandoffTaken }: { leagueId: string; compact?: boolean; handoff?: AssistantHandoff | null; onHandoffTaken?: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [previews, setPreviews] = useState<Record<number, Preview>>({});
  const setPreview = (i: number, p: Preview | null) => setPreviews((ps) => { const next = { ...ps }; if (p) next[i] = p; else delete next[i]; return next; });
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const { toast } = useToast();
  const pad = compact ? "px-4" : "px-6";
  const ask = () => send(q);
  const send = async (raw: string) => {
    const question = raw.trim(); if (!question) return;
    setBusy(true); setQ("");
    const history = turns.map((t) => ({ role: t.role, text: t.text }));
    setTurns((ts) => [...ts, { role: "user", text: question }]);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/assistant`, { question, history });
      const j = await r.json();
      setTurns((ts) => [...ts, { role: "assistant", text: j.answer, citations: j.citations, suggestion: j.suggestion }]);
    } catch (e) { setTurns((ts) => [...ts, { role: "assistant", text: `I could not answer that: ${errMsg(e)}` }]); }
    finally { setBusy(false); }
  };
  // A hand-off from the Ask box is asked once, as if typed here; the page then forgets it so a remount does not ask again.
  const taken = useRef(0);
  useEffect(() => {
    if (!handoff || taken.current === handoff.n) return;
    taken.current = handoff.n;
    void send(handoff.question);
    onHandoffTaken?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff?.n]);
  // Settings: ask the server what would change, then wait for Confirm.
  const previewSettings = async (i: number, s: any) => {
    setPreview(i, { loading: true });
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/assistant/settings/preview`, { settings: s.settings });
      setPreview(i, await r.json());
    } catch (e) { setPreview(i, { error: errMsg(e) }); }
  };
  const confirmSettings = async (i: number, s: any) => {
    setPreview(i, { ...previews[i], applying: true, error: undefined });
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/assistant/settings/apply`, { settings: s.settings });
      setPreview(i, { ...previews[i], applying: false, applied: true });
      toast({ title: "Applied", description: s.label });
      invalidateLeague(qc, leagueId);
    } catch (e) {
      setPreview(i, { ...previews[i], applying: false, error: errMsg(e) });
      toast({ title: "Not applied", description: errMsg(e), variant: "destructive" });
    }
  };
  const apply = async (s: any) => {
    try {
      if (s.kind === "note") await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/note`, { body: s.text });
      else if (s.kind === "board") await apiRequest("POST", `/api/hosted/leagues/${leagueId}/board`, { title: s.title ?? s.label, body: s.text ?? "" });
      else if (s.kind === "constitution") await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/constitution`, { body: s.text, summary: s.summary ?? s.label });
      toast({ title: "Applied", description: s.label });
      invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not applied", description: errMsg(e), variant: "destructive" }); }
  };
  return (
    <div>
      <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>Ask about your league's rules, the constitution, the calendar, or how other commissioners handle something. It can draft a settings change, a note, a board post or a constitution edit; you apply it.</div>
      <div className={`${pad} flex flex-col gap-2 pb-2`}>
        {turns.map((t, i) => (
          <div key={i} className={`rounded-md px-3 py-2 text-[13px] ${t.role === "user" ? "self-end bg-primary/10" : "bg-card"}`}>
            <div className="whitespace-pre-wrap">{t.text}</div>
            {t.citations && t.citations.length > 0 && <div className="mt-1 text-[11px] text-muted-foreground">From: {t.citations.join(" · ")}</div>}
            {t.suggestion && (
              <div className="mt-2 rounded-md border border-border bg-background p-2 text-[12px]">
                <div className="font-semibold">Draft: {t.suggestion.label}</div>
                {t.suggestion.text && <div className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{t.suggestion.title ? <b>{t.suggestion.title}. </b> : null}{t.suggestion.text}</div>}
                {t.suggestion.kind === "settings"
                  ? <SettingsDraft p={previews[i]} onApply={() => previewSettings(i, t.suggestion)} onConfirm={() => confirmSettings(i, t.suggestion)} onCancel={() => setPreview(i, null)} />
                  : <div className="mt-2"><SmallButton onClick={() => apply(t.suggestion)}>Apply This</SmallButton></div>}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="text-[12px] text-muted-foreground">Reading the league.</div>}
      </div>
      <div className={`${pad} flex gap-2 pb-3`}>
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} placeholder="Can teams trade picks after the deadline?" maxLength={1000} className={`${inputCls} min-w-0 flex-1`} />
        {compact ? <BigButton onClick={ask} disabled={busy || !q.trim()}>Ask</BigButton> : <SmallButton onClick={ask} disabled={busy || !q.trim()}>Ask</SmallButton>}
      </div>
    </div>
  );
}

/** A settings draft: Apply This, then the before and after of every changed setting with Confirm and Cancel. */
function SettingsDraft({ p, onApply, onConfirm, onCancel }: { p?: Preview; onApply: () => void; onConfirm: () => void; onCancel: () => void }) {
  if (!p) return <div className="mt-2"><SmallButton onClick={onApply}>Apply This</SmallButton></div>;
  if (p.loading) return <div className="mt-2 text-[11px] text-muted-foreground">Checking what this changes.</div>;
  if (p.applied) return <div className="mt-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Applied.</div>;
  const changes = p.changes ?? [];
  return (
    <div className="mt-2">
      {changes.length > 0 && (
        <ul className="space-y-0.5 text-[12px]">
          {changes.map((c) => <li key={c.path}><span className="font-semibold">{c.label}:</span> {c.before} <span aria-label="becomes">→</span> {c.after}</li>)}
        </ul>
      )}
      {p.capWizard ? (
        <div className="mt-2">
          <div className="text-[11px] text-muted-foreground">This turns a salary cap on. {CAP_UNDER_KEEPERS}</div>
          <div className="mt-2 flex gap-2">
            <SmallButton variant="outline" onClick={onCancel}>Cancel</SmallButton>
          </div>
        </div>
      ) : (
        <>
          {(p.problem || p.error) && <div className="mt-2 text-[11px] text-destructive">{p.error ?? p.problem}</div>}
          <div className="mt-2 flex gap-2">
            {!p.problem && changes.length > 0 && <SmallButton onClick={onConfirm} disabled={p.applying}>{p.applying ? "Applying" : "Confirm"}</SmallButton>}
            <SmallButton variant="outline" onClick={onCancel} disabled={p.applying}>Cancel</SmallButton>
          </div>
        </>
      )}
    </div>
  );
}
