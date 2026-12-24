/**
 * Setup checklist (on-ramp PRD, Sep 24 2026): what the commissioner still has to
 * do before the season opens. Sits at the top of the League tab while the league
 * is in setup or predraft; every row links to the place that finishes it. The
 * server decides which rows carry a button (Open the Season, Build the schedule);
 * Open the Season always asks first, in plain words, since it cannot be undone.
 */
import { useSiteEmails } from "./PushSettings";
import { useState, type ReactNode } from "react";
import { trackSeasonOpened } from "@/lib/analytics";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { SAMPLES_PATH } from "@/lib/siteSamples";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { useLeagueFrame } from "./leagueFrame";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import { setupStateLine, OPEN_SEASON_CONFIRM, openWithUnclaimedLine } from "@shared/hosted/setup";
import { beforeDraftState } from "@shared/hosted/leaguePage";

/** A row's button, decided on the server (leagueSetup.ts SetupAction). */
type Action = { kind: "open_season"; unclaimed: number; blocked: string | null } | { kind: "build_schedule" };
interface Item { key: string; label: string; done: boolean; detail: string; href: string; optional?: boolean; recommended?: boolean; action?: Action }
interface Invite { email: string; at: string; claimed: boolean }
interface Checklist { items: Item[]; complete: boolean; rosters: "draft" | "manual" | "later"; state: string; invites?: Invite[]; commissionerName?: string | null }

/** goWithin moved to ./tabParam so the league page can jump without this chunk; its callers keep this path. */
import { goWithin } from "./tabParam";
export { goWithin };

/** An open step as a member who cannot act on it reads it: what is missing, never how to do it. */
const NOT_YET: Record<string, string> = {
  settings: "Scoring and roster spots are not set yet", keepers: "The number of keepers is not set yet", schedule: "The weekly matchups are not built yet",
  draft: "No draft is scheduled yet", start: "The season is not open yet", discord: "No server connected",
};

/** An inline link into the league's settings (an href from settingsHref), drawn as text in a sentence. */
export function SettingsLink({ href, children }: { href: string; children: ReactNode }) {
  return <button type="button" onClick={() => goWithin(href)} className="font-bold text-primary hover:underline">{children}</button>;
}

export function SetupChecklist({ leagueId, state, isCommissioner, compact = false, onInvite }: { leagueId: string; state: string; isCommissioner: boolean; compact?: boolean; onInvite?: () => void }) {
  // The same "still in setup" test the import card reads (shared/hosted/importStory.ts).
  const preseason = beforeDraftState(state);
  const q = useQuery<Checklist>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/setup`], enabled: preseason, staleTime: 30_000 });
  const emails = useSiteEmails();
  const framed = useLeagueFrame() === "open" && !compact;
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState<Record<string, boolean>>({});
  // The Open the Season confirm (F3): open while set, with the open teams it asks about; `okOpenTeams` is that tick.
  const [confirming, setConfirming] = useState<{ unclaimed: number } | null>(null);
  const [okOpenTeams, setOkOpenTeams] = useState(false);
  if (!preseason || !q.data) return null;
  const { items, complete, rosters } = q.data;
  const pending = (q.data.invites ?? []).filter((i) => !i.claimed);
  const resend = async (email: string) => {
    setBusy(true);
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/invite/email`, { emails: [email], resend: true }); setResent({ ...resent, [email]: true }); toast({ title: `Invite sent again to ${email}` }); }
    catch (e) { toast({ title: "Not sent", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  // Takes an address off the list (and out of the reminder before the draft): its manager joined under another address.
  const dismiss = async (email: string) => {
    setBusy(true);
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/invite/dismiss`, { email }); await q.refetch(); toast({ title: `${email} taken off the list` }); }
    catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  // A manager, not the commissioner: the league's setup state in one read-only card (onboarding gap 1).
  if (!isCommissioner && !framed) {
    const padM = compact ? "px-4" : "px-6";
    const seats = items.find((i) => i.key === "seats");
    const draft = items.find((i) => i.key === "draft");
    const line = [seats?.detail?.split(".")[0], draft?.detail?.split(".")[0]].filter(Boolean).join(". ");
    const inner = (
      <div className={`${padM} py-3 text-[13px]`}>
        <div className="font-semibold">{setupStateLine(q.data.commissionerName, items, complete)}{SAMPLES_PATH && <> <a href={SAMPLES_PATH} className="font-bold text-primary">See a finished league.</a></>}</div>
        <div className="mt-1 text-muted-foreground">{line}{line ? "." : ""} Matchups and standings fill in once the season opens; your team page and the Rules tab work now.</div>
      </div>
    );
    return compact ? <div className="border-b border-border">{inner}</div> : <div className="mb-4 overflow-hidden rounded-[9px] border border-border bg-background"><CardHead title="League Setup" />{inner}</div>;
  }
  const done = items.filter((i) => i.done).length;
  const openSeason = async () => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/setup/start-season`, confirming && confirming.unclaimed > 0 ? { confirmUnclaimed: true } : {});
      trackSeasonOpened(String(leagueId), "manual"); toast({ title: "The season is open" }); setConfirming(null); invalidateLeague(qc, leagueId);
    }
    catch (e) { toast({ title: "Not opened", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const buildSchedule = async () => {
    setBusy(true);
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/schedule/default`, {}); toast({ title: "Schedule built" }); invalidateLeague(qc, leagueId); q.refetch(); }
    catch (e) { toast({ title: "Schedule not built", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const rowButton = (it: Item) => {
    const a = it.action;
    if (a?.kind === "open_season") return a.blocked ? null : <SmallButton size="xs" onClick={() => { setOkOpenTeams(false); setConfirming({ unclaimed: a.unclaimed }); }} disabled={busy}>Open the Season</SmallButton>;
    if (a?.kind === "build_schedule") return <SmallButton size="xs" variant="outline" onClick={buildSchedule} disabled={busy}>Build</SmallButton>;
    if (it.key === "start") return null;
    if (it.key === "seats" && !it.done && onInvite) return <SmallButton size="xs" variant="outline" onClick={onInvite}>Invite</SmallButton>;
    return !it.done ? <SmallButton size="xs" variant="outline" onClick={() => goWithin(it.href)}>Go</SmallButton> : null;
  };
  const mustTick = (confirming?.unclaimed ?? 0) > 0;
  const dialog = (
    <AlertDialogPrimitive.Root open={!!confirming} onOpenChange={(open) => { if (!open) setConfirming(null); }}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-900/55" />
        <AlertDialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-32px)] max-w-[470px] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-background p-6 shadow-[0_24px_64px_rgba(15,23,42,0.35)]">
          <AlertDialogPrimitive.Title className="text-[19px] font-bold leading-[1.3]">{OPEN_SEASON_CONFIRM.title}</AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description asChild>
            <ul className="mt-2.5 space-y-1.5 text-[14px] leading-[1.55] text-foreground/85">{OPEN_SEASON_CONFIRM.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          </AlertDialogPrimitive.Description>
          {mustTick && (
            <label className="mt-3.5 flex items-start gap-2.5 text-[13px]">
              <input type="checkbox" checked={okOpenTeams} onChange={(e) => setOkOpenTeams(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" />
              <span>{openWithUnclaimedLine(confirming?.unclaimed ?? 0)}</span>
            </label>
          )}
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <AlertDialogPrimitive.Cancel className="h-12 rounded-[10px] border border-border bg-background text-[14px] font-semibold" disabled={busy}>{OPEN_SEASON_CONFIRM.keep}</AlertDialogPrimitive.Cancel>
            <button type="button" onClick={openSeason} disabled={busy || (mustTick && !okOpenTeams)} className="h-12 rounded-[10px] bg-destructive text-[14px] font-semibold text-destructive-foreground disabled:opacity-60">{OPEN_SEASON_CONFIRM.go}</button>
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
  if (framed) {
    // The rail's list: the state of each step on the left, what it is and where it stands on the right.
    const need = items.filter((i) => !i.optional);
    const leagueSize = items.find((i) => i.key === "seats")?.detail.match(/of (\d+ teams)/)?.[1];
    const state = (it: Item) => (it.done ? { word: "Done", tone: "text-primary" } : it.optional ? { word: "Optional", tone: "text-muted-foreground" } : { word: "To Do", tone: "text-[#B42318] dark:text-red-400" });
    // A finished step, and any step for a member who cannot act on it, says its fact alone (the sentences with a number in
    // them, else the first); the commissioner's open steps keep the how.
    const detail = (it: Item) => {
      const d = it.detail.replace(/^Optional\.\s+/, "");
      if (it.key === "settings" && it.done) return [d.split(" · ")[0], leagueSize].filter(Boolean).join(", ");
      if (isCommissioner && !it.done) return d;
      if (!it.done && NOT_YET[it.key] && !/\d/.test(d)) return NOT_YET[it.key];
      const parts = d.split(/[.:]\s+/).map((x) => x.replace(/\.$/, ""));
      const facts = parts.filter((x) => /\d/.test(x));
      return facts.length ? facts.join(", ") : parts[0];
    };
    return (
      <Card>
        <CardHead title="League Setup" right={<span className="text-[12px] text-muted-foreground">{need.filter((i) => i.done).length} of {need.length} Done</span>} />
        <ol>
          {items.map((it) => {
            const s = state(it), button = isCommissioner ? rowButton(it) : null;
            return (
              <li key={it.key} className="flex items-start gap-2.5 border-b border-border/70 py-[9px] text-[13px] last:border-b-0">
                <span className={`w-[62px] shrink-0 font-semibold ${s.tone}`}>{s.word}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{it.label}{it.optional && it.recommended && !it.done && <span className="ml-1.5 text-[12px] text-primary">Recommended</span>}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{detail(it)}</span>
                  {isCommissioner && it.action?.kind === "open_season" && it.action.blocked && <span className="mt-1 block text-[12px]">{it.action.blocked}</span>}
                  {isCommissioner && it.key === "seats" && !it.done && pending.length > 0 && (
                    <span className="mt-1.5 block text-[12px]"><span className="text-muted-foreground">Emailed, not yet in:</span>
                      {pending.map((p) => <span key={p.email} className="mt-0.5 flex flex-wrap items-center gap-x-2">{p.email}{emails && <button type="button" onClick={() => resend(p.email)} disabled={busy || resent[p.email]} className="font-bold text-primary disabled:opacity-50">{resent[p.email] ? "Sent" : "Resend"}</button>}<button type="button" onClick={() => dismiss(p.email)} disabled={busy} title="Take this address off the list. Use it when the manager joined with another address." className="font-bold text-muted-foreground disabled:opacity-50">Dismiss</button></span>)}
                    </span>
                  )}
                </span>
                {button}
              </li>
            );
          })}
        </ol>
        {(isCommissioner ? complete : !!SAMPLES_PATH) && <p className="border-t border-border/70 py-2.5 text-[12px] leading-snug text-muted-foreground">
          {isCommissioner ? (complete ? (rosters === "manual" ? "Everything is in. Open the season when you are ready." : "Everything is in. The season opens when the draft finishes.") : null) : null}
          {SAMPLES_PATH && !isCommissioner && <><a href={SAMPLES_PATH} className="whitespace-nowrap font-semibold text-primary hover:underline">See a Finished League <span aria-hidden>›</span></a></>}
        </p>}
        {isCommissioner && dialog}
      </Card>
    );
  }
  const pad = compact ? "px-4" : "px-6";
  const rows = (
    <ol>
      {items.map((it, i) => (
        <li key={it.key} className={`flex items-start gap-3 ${pad} py-2.5 text-[13px] ${i > 0 ? "border-t border-border/70" : ""}`}>
          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${it.done ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`} aria-label={it.done ? "Done" : "To do"}>{it.done ? <Check className="h-3 w-3" /> : <span className="text-[11px] font-bold">{i + 1}</span>}</span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{it.label}{it.optional && <span className={`ml-1.5 text-[11px] ${it.recommended ? "font-semibold text-primary" : "font-normal text-muted-foreground"}`}>{it.recommended ? "Recommended" : "Optional"}</span>}</span>
            <span className="block text-[12px] text-muted-foreground">{it.detail}</span>
            {it.action?.kind === "open_season" && it.action.blocked && <span className="mt-1 block text-[12px]">{it.action.blocked}</span>}
            {it.key === "seats" && !it.done && pending.length > 0 && (
              <span className="mt-1 block text-[12px]">
                <span className="text-muted-foreground">Emailed, not yet in:</span>
                {pending.map((p) => <span key={p.email} className="ml-2 inline-flex items-center gap-1.5">{p.email}{emails && <button type="button" onClick={() => resend(p.email)} disabled={busy || resent[p.email]} className="font-bold text-primary disabled:opacity-50">{resent[p.email] ? "Sent" : "Resend"}</button>}<button type="button" onClick={() => dismiss(p.email)} disabled={busy} title="Take this address off the list. Use it when the manager joined with another address." className="font-bold text-muted-foreground disabled:opacity-50">Dismiss</button></span>)}
              </span>
            )}
          </span>
          {it.key === "seats" && !it.done && pending.length > 0 && (
            <span className="hidden" />
          )}
          {rowButton(it)}
        </li>
      ))}
    </ol>
  );
  const title = complete ? "Setup Complete" : "Setup Checklist";
  const sub = complete ? (rosters === "manual" ? "Everything is in. Open the season when you are ready." : "Everything is in. The season opens when the draft finishes.") : `${done} of ${items.length} done`;
  if (compact) {
    return (
      <div className="border-b border-border">
        <div className={`flex items-baseline justify-between ${pad} pb-1 pt-3`}><span className="font-display text-[18px] leading-none tracking-wide">{title}</span><span className="text-[12px] text-muted-foreground">{sub}</span></div>
        {rows}
        {dialog}
      </div>
    );
  }
  return (
    <div className="mb-4 overflow-hidden rounded-[9px] border border-primary/40 bg-background">
      <CardHead title={title} right={<span className="text-[12px] text-muted-foreground">{sub}</span>} />
      {rows}
      {dialog}
    </div>
  );
}
