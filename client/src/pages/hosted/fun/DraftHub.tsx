/**
 * Draft hub on the dynasty shell (dynasty build plan 2.7c): the draft line,
 * every draft the league has run (startup, rookie, auction) with a way into
 * its room, the draft-time poll before the season, and the schedule sheet
 * for the commissioner. Replaces the trip to the old lobby.
 */
import { Link } from "wouter";
import { Section } from "./AppShell";
import { DraftPoll } from "./DraftPanel";
import { DraftActions, ScheduledDraftTools } from "./ScheduleDraft";
import { clientNow } from "@/lib/sampleMode";
import { minorsSpotCount, offseasonDraftProblem } from "@shared/hosted/draftMath";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { leagueStartupRounds } from "@shared/hosted/setup";
import { draftHubButton, draftHubDetail, draftHubLabel, draftHubLine, draftHubShows, pollSeason, scheduleFormStart, startupChoiceLabel, type DraftHubRow } from "@shared/hosted/draftHub";

// The hub's words and its show rule live in the shared owner (the app's GET /leagues/:id/drafts prints the same).
export type DraftRow = DraftHubRow;

export function DraftHub({ meta, compact, withHeader = false, propose = true }: { meta: any; compact: boolean; withHeader?: boolean; /** The League tab drops the "Propose draft times" form; an open poll still shows for votes. */ propose?: boolean }) {
  const { league, isCommissioner } = meta;
  const drafts: DraftRow[] = meta.drafts ?? [];
  const preseason = pollSeason(league.state);
  if (!draftHubShows(meta)) return null;
  const pad = compact ? "px-4" : "px-6";
  // DRAFT-19: teams with no manager draft on autopilot; the Start Now ask and the schedule toast say how many.
  const openCount = ((meta.franchises ?? []) as { userId?: string | null }[]).filter((f) => !f.userId).length;
  // DRAFT-2: in the offseason next season's rookie draft waits for the rollover.
  const rolloverFirst = isCommissioner ? offseasonDraftProblem({ kind: league.kind ?? "dynasty", state: league.state, seasonYear: Number(league.seasonYear) }, "rookie") : null;
  return (
    <div className="border-b border-border">
      {withHeader && <Section label="Draft" />}
      <div className={`${pad} pt-3 text-[13px] font-semibold`}>{draftHubLine(meta.draft, league.state, drafts, clientNow())}</div>
      {rolloverFirst && <div className={`${pad} pt-1 text-[12px] text-muted-foreground`} data-testid="text-hub-rollover-first">{rolloverFirst}</div>}
      {drafts.map((d, i) => (
        <div key={d.id} className={`${pad} py-2 text-[13px] ${i > 0 ? "border-t border-border/70" : ""}`}>
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block leading-tight [overflow-wrap:anywhere] font-semibold">{draftHubLabel(d)}</span>
              <span className="block text-[11px] text-muted-foreground">{draftHubDetail(d)}</span>
            </span>
            <Link href={`/leagues/draft/${d.id}`} className={`shrink-0 rounded-md px-3 py-1.5 text-[12px] font-bold ${d.status === "active" ? "bg-primary text-primary-foreground" : "border border-border"}`}>{draftHubButton(d)}</Link>
          </div>
          {/* Change Time and Start Now: the commissioner moves or starts a scheduled draft from here. */}
          {isCommissioner && d.status === "scheduled" && !(d.mode === "offline" && d.format === "auction") && <div className="mt-2"><ScheduledDraftTools leagueId={league.id} kind="dynasty" openCount={openCount} compact={compact}
            draft={{ id: d.id, scheduledAt: d.scheduledAt, timezone: d.timezone ?? null, mode: d.mode, format: d.format ?? null, pickClockSeconds: d.pickClockSeconds ?? null }} /></div>}
        </div>
      ))}
      {preseason && (propose || meta.poll) && <DraftPoll leagueId={league.id} poll={meta.poll ?? null} myVote={meta.myVote ?? null} isCommissioner={!!isCommissioner} compact={compact} />}
      <div className={compact ? "pb-3" : "px-6 pb-3 pt-2"}>
        <DraftActions leagueId={league.id} kind="dynasty" state={league.state} draft={meta.draft} isCommissioner={!!isCommissioner} compact={compact} defaultRounds={leagueStartupRounds(league.settings)} rookieRounds={meta.rookieDraftRounds ?? undefined} allowMore hideOpen={drafts.length > 0} fantraxDraft={drafts.length === 0 ? league.settings?.fantraxDraft ?? null : null} minorsSpots={minorsSpotCount(league.settings)} seasonYear={Number(league.seasonYear)} openCount={openCount} settings={league.settings} startupLabel={startupChoiceLabel(contractModeOn(league.settings), drafts)} start={scheduleFormStart({ leagueType: league.leagueType, contract: contractModeOn(league.settings), preDraft: meta.preDraft, settings: league.settings, seasonYear: Number(league.seasonYear), hostOrderStands: meta.hostOrderStands })} leagueMode={league.mode ?? null} largestRoster={meta.largestRoster ?? null} />
      </div>
    </div>
  );
}
