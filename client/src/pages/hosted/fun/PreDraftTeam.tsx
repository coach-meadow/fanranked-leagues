/**
 * My Team before the draft. Until a draft fills the team in view, the
 * team page drops its stat views, dates and trade button and shows what the draft will fill: on the manager's own
 * team a Before the Draft checklist first, then the roster as open spots. The header's record gives way to the draft's start
 * (preDraftHead), and the rail's Keepers card waits for a roster (TeamRail).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Check } from "lucide-react";
import { draftPending, preDraftSteps, preDraftTeam, rosterToFill, type PreDraftQueue, type PreDraftStep } from "@shared/hosted/preDraft";
import { daysAwayText, resolveCalendar } from "@shared/hosted/calendar";
import { etDate, fmtDraftStartEt, fmtIsoDay, fmtWhenEt, daysBetween } from "@shared/hosted/etTime";
import { etToday } from "./AppShell";
import { draftName, type DraftHubRow as DraftRow } from "@shared/hosted/draftHub";
import { goWithin } from "./SetupChecklist";
import { BoardQueueSheet } from "./BoardQueueSheet";
import { HAS_BOARD_PAGES } from "@/lib/sitePages";

interface PreDraftRead { rosterCount: number; queues: { draftId: string; queued: number }[] | null }

const pendingDrafts = (meta: any): DraftRow[] => ((meta.drafts ?? []) as DraftRow[]).filter((d) => d.status !== "complete");

/** Whether the team in view shows the pre-draft page: a draft is pending and the team holds nobody. `loading` while that is not known yet. */
export function usePreDraft(meta: any, franchiseId: string | null | undefined): { on: boolean; loading: boolean; read: PreDraftRead | null } {
  const pending = draftPending(meta.league?.state, meta.drafts);
  const q = useQuery<PreDraftRead | null>({
    queryKey: [`/api/hosted/leagues/${meta.league.id}/fun/predraft?franchiseId=${franchiseId ?? ""}`],
    enabled: pending && !!franchiseId,
    staleTime: 30_000,
  });
  const read = q.data ?? null;
  return { on: preDraftTeam(pending, read?.rosterCount), loading: pending && !!franchiseId && q.isLoading, read };
}

/** The header's big line before the draft: the next draft's day and time, or "Not Scheduled" over the season's start. */
export function preDraftHead(meta: any): { value: string; sub: string } {
  const next = pendingDrafts(meta).map((d) => d.scheduledAt).filter((s): s is string => !!s).sort()[0];
  if (next) {
    const day = etDate(Date.parse(next));
    return { value: fmtIsoDay(day), sub: `${fmtWhenEt(next, { hour: "numeric", minute: "2-digit" })} · ${daysAwayText(daysBetween(etToday(), day))}` };
  }
  // A league made after Opening Day waits on its draft, not on the season.
  const opening = resolveCalendar(meta.league?.calendar, Number(meta.league?.seasonYear)).openingDay;
  return { value: "Not Scheduled", sub: opening >= etToday() ? `Season starts ${fmtIsoDay(opening, true)}` : "No draft time set yet" };
}

function StepMark({ done }: { done: boolean }) {
  return done
    ? <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-primary"><Check className="h-3.5 w-3.5 text-primary-foreground" strokeWidth={3.2} aria-hidden="true" /></span>
    : <span className="inline-block h-[22px] w-[22px] shrink-0 rounded-full border-2 border-border" aria-hidden="true" />;
}

/** Where a step is finished: the team settings, the boards sheet for a draft's queue, the League tab's setup checklist
 *  for the commissioner's draft times. */
function StepAction({ step, isCommissioner, onRank }: { step: PreDraftStep; isCommissioner: boolean; /** Open the boards sheet for a queue step's draft. */ onRank: (draftId: string) => void }) {
  const cls = "text-[13px] font-bold text-primary hover:underline";
  if (step.key === "team") return <button type="button" className={cls} onClick={() => goWithin("?tab=settings&settings=team")}>Edit</button>;
  // Ranking starts from your boards (BoardQueueSheet), not a bare list in the room.
  if (step.key === "queue" && step.draftId) { const id = step.draftId; return <button type="button" className={cls} onClick={() => onRank(id)}>Rank players</button>; }
  if (step.key === "time" && isCommissioner && !step.done) return <button type="button" className={cls} onClick={() => goWithin("?tab=league")}>Set start times</button>;
  return null;
}

/** The commissioner's line under the checklist: the League tab's setup checklist (SetupChecklist), counted. */
function CommissionerLine({ leagueId, compact, onInvite }: { leagueId: string; compact: boolean; onInvite?: () => void }) {
  const q = useQuery<{ items: { key: string; done: boolean; optional?: boolean }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/setup`], staleTime: 30_000 });
  const items = (q.data?.items ?? []).filter((i) => !i.optional);
  if (!items.length) return null;
  const done = items.filter((i) => i.done).length;
  const seatsOpen = items.some((i) => i.key === "seats" && !i.done);
  return (
    <div className={`flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border bg-muted/40 py-3 text-[13px] ${compact ? "px-4" : "px-6"}`}>
      <span className="font-bold">Commissioner</span>
      <span>League Setup <b className="tabular-nums">{done} of {items.length}</b> done</span>
      {seatsOpen && onInvite && <button type="button" className="font-bold text-primary hover:underline" onClick={onInvite}>Invite managers</button>}
      <button type="button" className="font-bold text-primary hover:underline" onClick={() => goWithin("?tab=league")}>Open the setup checklist</button>
    </div>
  );
}

export function PreDraftTeam({ meta, franchiseId, own, read, compact = false, isCommissioner = false, onInvite }: {
  meta: any; franchiseId: string; own: boolean; read: PreDraftRead | null; compact?: boolean; isCommissioner?: boolean; onInvite?: () => void;
}) {
  const { league } = meta;
  const team = ((meta.franchises ?? []) as { id: string; name: string; logoUrl?: string | null }[]).find((f) => f.id === franchiseId);
  const drafts = pendingDrafts(meta);
  const queues: PreDraftQueue[] = drafts.map((d) => {
    const q = read?.queues?.find((x) => x.draftId === d.id);
    return { draftId: d.id, name: draftName(d), queued: q?.queued ?? 0, scheduledAt: d.scheduledAt };
  });
  const steps = own && read?.queues ? preDraftSteps({ teamName: team?.name ?? "", hasLogo: !!team?.logoUrl, queues, when: fmtDraftStartEt }) : [];
  const fill = rosterToFill(league.settings);
  const names = drafts.map((d) => draftName(d)).join(" and ");
  const pad = compact ? "px-4" : "px-6";
  const [rankFor, setRankFor] = useState<string | null>(null);
  const ranking = drafts.find((d) => d.id === rankFor) ?? null;
  const [, navigate] = useLocation();
  // Where no one makes boards of their own, ranking starts in the draft room.
  const onRank = HAS_BOARD_PAGES ? setRankFor : (id: string) => navigate(`/leagues/draft/${id}`);
  return (
    <div data-testid="predraft-team">
      {ranking && <BoardQueueSheet leagueId={league.id} leagueType={league.leagueType} settings={league.settings} draft={{ id: ranking.id, name: draftName(ranking), type: ranking.type }} onClose={() => setRankFor(null)} />}
      <div className={`border-b border-border bg-muted/40 py-2.5 text-[13px] text-muted-foreground ${pad}`}>
        {own ? `Before the draft: your roster fills at the ${names || "draft"}.` : `${team?.name ?? "This team"} fills its roster at the ${names || "draft"}.`}
      </div>
      {steps.length > 0 && (
        <section className="border-b border-border" aria-label="Before the Draft">
          <div className={`flex items-baseline justify-between gap-3 pt-4 ${pad}`}>
            <h3 className="font-display text-[24px] leading-none text-secondary dark:text-foreground">Before the Draft</h3>
            <span className="text-[13px] font-semibold text-muted-foreground">{steps.filter((s) => s.done).length} of {steps.length} done</span>
          </div>
          {compact ? (
            <ul className="mt-2 px-4 pb-2">
              {steps.map((s) => (
                <li key={`${s.key}${s.draftId ?? ""}`} className="flex min-h-[56px] items-center gap-3 border-b border-border/70 last:border-b-0">
                  <StepMark done={s.done} />
                  <span className="min-w-0 flex-1"><span className="block text-[14px] font-bold">{s.label}</span><span className="block text-[13px] text-muted-foreground">{s.value}</span></span>
                  <StepAction step={s} isCommissioner={isCommissioner} onRank={onRank} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="grid gap-3 px-6 pb-4 pt-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
              {steps.map((s) => (
                <div key={`${s.key}${s.draftId ?? ""}`} className="flex flex-col items-start gap-1.5 rounded-lg border border-border p-3.5">
                  <StepMark done={s.done} />
                  <div className="mt-0.5 text-[14px] font-bold">{s.label}</div>
                  <div className="text-[13px] text-muted-foreground">{s.value}</div>
                  <StepAction step={s} isCommissioner={isCommissioner} onRank={onRank} />
                </div>
              ))}
            </div>
          )}
          {isCommissioner && <CommissionerLine leagueId={league.id} compact={compact} onInvite={onInvite} />}
        </section>
      )}
      {fill.groups.map((g) => (
        <section key={g.label} className={`${pad} pt-5`} aria-label={g.label}>
          <div className="mb-2.5 flex items-baseline justify-between gap-3">
            <h3 className="font-display text-[24px] leading-none text-secondary dark:text-foreground">{g.label}</h3>
            <span className="text-[13px] text-muted-foreground tabular-nums">0 of {g.slots.length} filled</span>
          </div>
          {g.label === "Bench" ? (
            <div className={`flex items-center gap-3 rounded-md border border-border px-3 ${compact ? "h-11" : "h-[42px]"}`}>
              <span className="inline-flex h-7 w-11 items-center justify-center rounded-md border border-border text-[13px] font-bold text-primary">BN</span>
              <span className="text-[14px] text-muted-foreground">{g.slots.length} open {g.slots.length === 1 ? "spot" : "spots"}</span>
            </div>
          ) : compact ? (
            <div className="grid grid-cols-5 gap-1.5">
              {g.slots.map((s, i) => (
                <div key={`${s}${i}`} className="flex h-11 flex-col items-center justify-center rounded-md border-[1.5px] border-dashed border-border bg-muted/30">
                  <span className="text-[13px] font-bold">{s}</span><span className="text-[11px] text-muted-foreground">Open</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-md border border-border">
              <div className="grid h-9 grid-cols-[76px_minmax(0,1fr)] items-center border-b border-border bg-muted/50 px-3 text-[12px] font-bold text-muted-foreground"><span>Slot</span><span>Player</span></div>
              {g.slots.map((s, i) => (
                <div key={`${s}${i}`} className="grid h-[42px] grid-cols-[76px_minmax(0,1fr)] items-center border-b border-border/70 px-3 last:border-b-0">
                  <span className="inline-flex h-7 w-11 items-center justify-center rounded-md border border-border text-[13px] font-bold text-primary">{s}</span>
                  <span className="text-[14px] text-muted-foreground">Open</span>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
      {fill.reserve.length > 0 && (
        <div className={`${pad} pb-5 pt-4 text-[13px] text-muted-foreground`}>
          Reserve: {fill.reserve.map((r) => `${r.code} ${r.count} open`).join(" · ")}
        </div>
      )}
      {!fill.reserve.length && <div className="pb-5" />}
    </div>
  );
}

/** The phone's and the desktop's wait while the pre-draft read loads: the card's height, no table flashing first. */
export function PreDraftWait({ compact = false }: { compact?: boolean }) {
  return <div className={`${compact ? "px-4" : "px-6"} py-6 text-[13px] text-muted-foreground`} role="status">Loading the roster.</div>;
}

