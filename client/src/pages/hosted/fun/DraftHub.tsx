/**
 * Draft hub on the dynasty shell (dynasty build plan 2.7c): the draft line,
 * every draft the league has run (startup, rookie, auction) with a way into
 * its room, the draft-time poll before the season, and the schedule sheet
 * for the commissioner. Replaces the trip to the old lobby.
 */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { FOCUS, Section } from "./AppShell";
import { DraftPoll } from "./DraftPanel";
import { DraftActions, ScheduledDraftTools } from "./ScheduleDraft";
import { clientNow } from "@/lib/sampleMode";
import { fmtWhenEt } from "@shared/hosted/etTime";
import { minorsSpotCount, offseasonDraftProblem } from "@shared/hosted/draftMath";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { leagueStartupRounds } from "@shared/hosted/setup";
import { lastAndNextDraft, type DraftCell } from "@shared/hosted/lastNextDraft";
import { InfoPop, useLeagueFrame } from "./leagueFrame";
import { RailFact } from "./railRows";
import { draftFacts, draftHubButton, draftHubDetail, draftHubLabel, draftHubLine, draftHubShows, draftName, pollSeason, scheduleFormStart, startupChoiceLabel, type DraftHubRow } from "@shared/hosted/draftHub";

// The hub's words and its show rule live in the shared owner (the app's GET /leagues/:id/drafts prints the same).
export type DraftRow = DraftHubRow;

export function DraftHub({ meta, compact, withHeader = false, propose = true, team }: { meta: any; compact: boolean; withHeader?: boolean; /** The League tab drops the "Propose draft times" form; an open poll still shows for votes. */ propose?: boolean; /** The desktop Team tab's Draft card: a row per draft in the offseason, a line per fact before the first draft. */ team?: "rows" | "facts" }) {
  const { league, isCommissioner } = meta;
  const drafts: DraftRow[] = meta.drafts ?? [];
  const preseason = pollSeason(league.state);
  // The desktop League tab's frames draw Last and Next; the phone, Settings and the Draft screen keep the list.
  const frame = useLeagueFrame();
  if (!draftHubShows(meta)) return null;
  const pad = compact ? "px-4" : "px-6";
  // DRAFT-19: teams with no manager draft on autopilot; the Start Now ask and the schedule toast say how many.
  const openCount = ((meta.franchises ?? []) as { userId?: string | null }[]).filter((f) => !f.userId).length;
  // DRAFT-2: in the offseason next season's rookie draft waits for the rollover.
  const rolloverFirst = isCommissioner ? offseasonDraftProblem({ kind: league.kind ?? "dynasty", state: league.state, seasonYear: Number(league.seasonYear) }, "rookie") : null;
  const actions = <DraftActions leagueId={league.id} kind="dynasty" state={league.state} draft={meta.draft} isCommissioner={!!isCommissioner} compact={frame ? false : compact} defaultRounds={leagueStartupRounds(league.settings)} rookieRounds={meta.rookieDraftRounds ?? undefined} allowMore hideOpen={drafts.length > 0} fantraxDraft={drafts.length === 0 ? league.settings?.fantraxDraft ?? null : null} minorsSpots={minorsSpotCount(league.settings)} seasonYear={Number(league.seasonYear)} openCount={openCount} settings={league.settings} startupLabel={startupChoiceLabel(contractModeOn(league.settings), drafts)} start={scheduleFormStart({ leagueType: league.leagueType, contract: contractModeOn(league.settings), preDraft: meta.preDraft, settings: league.settings, seasonYear: Number(league.seasonYear), hostOrderStands: meta.hostOrderStands })} leagueMode={league.mode ?? null} largestRoster={meta.largestRoster ?? null} />;
  const tools = (d: DraftRow) => isCommissioner && d.status === "scheduled" && !(d.mode === "offline" && d.format === "auction") && (
    <div className="mt-2"><ScheduledDraftTools leagueId={league.id} kind="dynasty" openCount={openCount} compact={frame ? false : compact}
      draft={{ id: d.id, scheduledAt: d.scheduledAt, timezone: d.timezone ?? null, mode: d.mode, format: d.format ?? null, pickClockSeconds: d.pickClockSeconds ?? null }} /></div>
  );
  if (frame) {
    const { last, older, open, next } = lastAndNextDraft({ league, drafts, draftDate: league.calendar?.draftDate, nowMs: clientNow() });
    const side = frame === "navy" ? "px-5" : "";
    const both = !!last && !!(next || open.length);
    const under = (
      <>
        {/* A start that failed says why, until the draft is moved. */}
        {meta.draft?.startError && <div className="mt-1 text-[12px] font-semibold text-destructive">{draftHubLine(meta.draft, league.state, drafts, clientNow())}</div>}
        {rolloverFirst && <div className="mt-1 text-[12px] text-muted-foreground" data-testid="text-hub-rollover-first">{rolloverFirst}</div>}
        {isCommissioner && <div className="mt-2.5 [&>div]:items-start">{actions}</div>}
      </>
    );
    const nextInfo = isCommissioner ? null : "The commissioner schedules the draft. Once it has a start time, you get a reminder one hour before it starts.";
    const poll = preseason && (propose || meta.poll) && <div className="border-t border-border"><DraftPoll leagueId={league.id} poll={meta.poll ?? null} myVote={meta.myVote ?? null} isCommissioner={!!isCommissioner} compact={frame === "open"} /></div>;
    if (team) {
      const done = [...(last?.row ? [last.row] : []), ...older];
      return (
        <div data-testid="team-draft">
          {open.map(({ row, status }) => team === "facts" ? (
            <div key={row.id} className="py-1">
              {open.length > 1 && <div className="flex items-baseline justify-between gap-3 pt-1.5 text-[13px]"><b>{draftName(row)}</b><Link href={`/leagues/draft/${row.id}`} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{draftHubButton(row)} <span aria-hidden>›</span></Link></div>}
              {draftFacts(row, status, (iso) => fmtWhenEt(iso, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })).map((f) => <RailFact key={f.label} label={f.label} value={f.value} />)}
              {tools(row)}
            </div>
          ) : <DraftLine key={row.id} d={row} label={draftHubLabel(row).split(" · ").join(", ")}>{tools(row)}</DraftLine>)}
          {next && <div className="border-b border-border/70 py-[9px] text-[13px] last:border-b-0"><div className="flex items-center gap-1.5 font-semibold">{next.name}{nextInfo && <InfoPop label="How the draft is scheduled">{nextInfo}</InfoPop>}</div><div className="text-[12px] text-muted-foreground">{[next.status, next.detail].filter(Boolean).join(", ")}</div></div>}
          {done.map((d) => <DraftLine key={d.id} d={d} label={draftName(d)} />)}
          {under}
          {poll}
        </div>
      );
    }
    return (
      <div data-testid="last-and-next">
        <div className={frame === "navy" && both ? "grid grid-cols-2" : ""}>
          {last && (
            <div className={`${side} py-3.5`}>
              <CellFacts cell={last} />
              {last.row && <RoomLink d={last.row} label="See Results" />}
              {older.map((d) => <div key={d.id} className="mt-2 text-[12px] text-muted-foreground">{draftHubLabel(d)} <Link href={`/leagues/draft/${d.id}`} className="font-semibold text-primary">{draftHubButton(d)}</Link></div>)}
            </div>
          )}
          <div className={`${side} py-3.5 ${both ? (frame === "navy" ? "border-l border-border" : "border-t border-border") : ""}`}>
            {open.map(({ row, ...cell }, i) => (
              <div key={row.id} className={i > 0 ? "mt-3.5 border-t border-border pt-3.5" : ""}>
                <CellFacts cell={cell} />
                <RoomLink d={row} label={draftHubButton(row)} />
                {tools(row)}
              </div>
            ))}
            {next && <CellFacts cell={next} info={nextInfo} />}
            {under}
          </div>
        </div>
        {poll}
      </div>
    );
  }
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
          {tools(d)}
        </div>
      ))}
      {preseason && (propose || meta.poll) && <DraftPoll leagueId={league.id} poll={meta.poll ?? null} myVote={meta.myVote ?? null} isCommissioner={!!isCommissioner} compact={compact} />}
      <div className={compact ? "pb-3" : "px-6 pb-3 pt-2"}>
        {actions}
      </div>
    </div>
  );
}

/** One side of Last and Next: which draft, where it stands, and its facts. */
function CellFacts({ cell, info }: { cell: DraftCell; info?: string | null }) {
  return (
    <>
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground">{cell.name}{info && <InfoPop label="How the draft is scheduled">{info}</InfoPop>}</div>
      <div className="mt-1 font-display text-[28px] leading-none text-secondary dark:text-foreground">{cell.status}</div>
      {cell.detail && <div className="mt-1.5 text-[12px] text-muted-foreground">{cell.detail}</div>}
    </>
  );
}

/** The way into a draft's room, filled in while the draft runs. */
function RoomLink({ d, label }: { d: DraftRow; label: string }) {
  return <Link href={`/leagues/draft/${d.id}`} className={`mt-2.5 inline-block rounded-md px-3 py-1.5 text-[12px] font-semibold ${FOCUS} ${d.status === "active" ? "bg-primary text-primary-foreground" : "border border-border bg-background hover:bg-muted"}`}>{label}</Link>;
}

/** One draft of the Team tab's Draft card: its name, when it is or that it is done, and its room. */
function DraftLine({ d, label, children }: { d: DraftRow; label: string; children?: ReactNode }) {
  return (
    <div className="border-b border-border/70 py-[9px] text-[13px] last:border-b-0">
      <div className="flex items-center gap-2.5">
        <span className="min-w-0 flex-1"><b className="font-semibold">{label}</b><span className="block text-[12px] text-muted-foreground">{draftHubDetail(d).replace(/^Starts /, "").split(" · ").join(", ")}</span></span>
        <Link href={`/leagues/draft/${d.id}`} className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[12px] font-semibold ${FOCUS} ${d.status === "complete" ? "border border-border bg-background hover:bg-muted" : "bg-primary text-primary-foreground"}`}>{draftHubButton(d)}</Link>
      </div>
      {children}
    </div>
  );
}

/** What sits at the right of the Team tab's Draft head: "In 21 Days" over the rows, the way into the room over the facts. */
export function TeamDraftHeadRight({ meta, team }: { meta: any; team: "rows" | "facts" }) {
  const { open } = lastAndNextDraft({ league: meta.league, drafts: meta.drafts ?? [], draftDate: meta.league?.calendar?.draftDate, nowMs: clientNow() });
  if (!open.length) return null;
  if (team === "rows") return <span className="text-[12px] text-muted-foreground">{open[0].status}</span>;
  // Two drafts to come each carry their own link.
  return open.length > 1 ? null : <Link href={`/leagues/draft/${open[0].row.id}`} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{draftHubButton(open[0].row)} <span aria-hidden>›</span></Link>;
}
