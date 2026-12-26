/**
 * The desktop Team tab before the draft: the Before the Draft checklist as Check Rows across the
 * page, and Roster to Fill as an empty lineup in the main column. PreDraftTeam draws the same facts on the phone. The
 * steps and the spots come from shared/hosted/preDraft.ts.
 */
import { useState } from "react";
import { useLocation } from "wouter";
import { Check } from "lucide-react";
import { preDraftSteps, rosterToFill, type PreDraftStep } from "@shared/hosted/preDraft";
import { draftName } from "@shared/hosted/draftHub";
import { fmtDraftStartEt } from "@shared/hosted/etTime";
import { HAS_BOARD_PAGES } from "@/lib/sitePages";
import { SmallButton } from "./AppShell";
import { BoardQueueSheet } from "./BoardQueueSheet";
import { Card, CardHead } from "./DesktopShell";
import { CommissionerLine, pendingDrafts, preDraftQueues, type PreDraftRead } from "./PreDraftTeam";
import { goWithin } from "./SetupChecklist";

function StepMark({ done }: { done: boolean }) {
  return <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] ${done ? "border-[color:var(--brand-ink)] bg-[color:var(--brand-ink)] text-white" : "border-[#B4BECB] bg-background"}`}>{done && <Check className="h-3 w-3" strokeWidth={3.5} />}</span>;
}

/** Before the Draft, on the manager's own team: each step, where it stands and the button that finishes it. */
export function PreDraftSteps({ meta, franchiseId, read, isCommissioner = false, onInvite }: { meta: any; franchiseId: string; read: PreDraftRead | null; isCommissioner?: boolean; onInvite?: () => void }) {
  const { league } = meta;
  const [rankFor, setRankFor] = useState<string | null>(null);
  const [, navigate] = useLocation();
  if (!read?.queues) return null;
  const drafts = pendingDrafts(meta);
  const team = ((meta.franchises ?? []) as { id: string; name: string; logoUrl?: string | null }[]).find((f) => f.id === franchiseId);
  const steps = preDraftSteps({ teamName: team?.name ?? "", hasLogo: !!team?.logoUrl, queues: preDraftQueues(meta, read), when: fmtDraftStartEt });
  const ranking = drafts.find((d) => d.id === rankFor) ?? null;
  // Draft Time leads to the room of the first draft to start.
  const first = [...drafts].filter((d) => d.scheduledAt).sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)))[0];
  const action = (s: PreDraftStep): { label: string; run: () => void } | null => {
    if (s.key === "team") return { label: "Edit", run: () => goWithin("?tab=settings&settings=team") };
    // Ranking starts from your boards. Where no one makes boards, it starts in the draft room.
    if (s.key === "queue" && s.draftId) { const id = s.draftId; return { label: "Rank Players", run: () => (HAS_BOARD_PAGES ? setRankFor(id) : navigate(`/leagues/draft/${id}`)) }; }
    if (s.key === "time" && isCommissioner && !s.done) return { label: "Set Start Times", run: () => goWithin("?tab=league") };
    return s.key === "time" && first ? { label: "Draft Room", run: () => navigate(`/leagues/draft/${first.id}`) } : null;
  };
  return (
    <Card>
      {ranking && <BoardQueueSheet leagueId={league.id} leagueType={league.leagueType} settings={league.settings} draft={{ id: ranking.id, name: draftName(ranking), type: ranking.type }} onClose={() => setRankFor(null)} />}
      <CardHead title="Before the Draft" right={<span className="text-[12px] text-muted-foreground">{steps.filter((s) => s.done).length} of {steps.length} Done</span>} />
      {steps.map((s) => {
        const a = action(s);
        return (
          <div key={`${s.key}${s.draftId ?? ""}`} className="flex min-h-[46px] items-center gap-2.5 border-b border-border/70 px-5 py-[9px] text-[13px] last:border-b-0">
            <StepMark done={s.done} />
            <b className="w-[190px] shrink-0 font-semibold">{s.label}<span className="sr-only">{s.done ? ", done" : ", to do"}</span></b>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{s.value.split(" · ").join(", ")}</span>
            {a && <SmallButton variant={s.done ? "outline" : "primary"} onClick={a.run}>{a.label}</SmallButton>}
          </div>
        );
      })}
      {isCommissioner && <CommissionerLine leagueId={league.id} compact={false} onInvite={onInvite} />}
    </Card>
  );
}

function SpotRow({ code, text, bench = false }: { code: string; text: string; bench?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-border/70 px-5 py-[9px] text-[13px] last:border-b-0">
      <span className={`w-12 shrink-0 font-display text-[18px] leading-none [overflow-wrap:anywhere] ${bench ? "text-muted-foreground" : "text-primary"}`}>{code}</span>
      <span className="text-muted-foreground">{text}</span>
    </div>
  );
}

/** The spots the draft fills, hitters beside pitchers with the bench under them, and the reserve spots it does not. */
export function RosterToFill({ meta, franchiseId, own }: { meta: any; franchiseId: string; own: boolean }) {
  const fill = rosterToFill(meta.league.settings);
  const names = pendingDrafts(meta).map((d) => draftName(d)).join(" and ") || "draft";
  const team = ((meta.franchises ?? []) as { id: string; name: string }[]).find((f) => f.id === franchiseId);
  const bench = fill.groups.find((g) => g.label === "Bench");
  const sides = fill.groups.filter((g) => g.label !== "Bench");
  return (
    <div data-testid="predraft-team">
      <CardHead title="Roster to Fill" info={<span>{own ? `Your roster fills at the ${names}.` : `${team?.name ?? "This team"} fills its roster at the ${names}.`}</span>}
        right={<span className="text-[12px] text-muted-foreground">{fill.draftable} Spots</span>} />
      <div className="grid grid-cols-2 [&>section+section]:border-l [&>section+section]:border-border">
        {sides.map((g, i) => (
          <section key={g.label} aria-label={g.label}>
            <div className="flex items-baseline justify-between gap-3 px-5 pb-[7px] pt-3.5"><h3 className="font-display text-[21px] leading-none text-secondary dark:text-foreground">{g.label}</h3><span className="text-[12px] text-muted-foreground">{g.slots.length} {g.slots.length === 1 ? "spot" : "spots"}</span></div>
            {g.slots.map((s, n) => <SpotRow key={`${s}${n}`} code={s} text="Empty" />)}
            {bench && i === sides.length - 1 && <SpotRow bench code="BN" text={`${bench.slots.length} empty ${bench.slots.length === 1 ? "spot" : "spots"}`} />}
          </section>
        ))}
      </div>
      {fill.reserve.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-muted/40 px-5 py-2.5 text-[12px] text-muted-foreground"><span className="flex-1">Not filled by the draft</span>{fill.reserve.map((r) => <b key={r.code} className="text-foreground">{r.code} {r.count}</b>)}</div>
      )}
    </div>
  );
}
