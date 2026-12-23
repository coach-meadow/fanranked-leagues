/**
 * The offseason screens' two parts, drawn from what
 * shared/hosted/offseasonScreens.ts says:
 *
 *   NoScheduleCardView   the Matchups tab with no schedule: one card, Offseason tag, the key dates up to the season's
 *                        start, and the commissioner's row with Build Schedule (the League Settings sheet).
 *   OffseasonStateView   a My Team view with nothing to show in the offseason: the tag, a title, one or two sentences
 *                        with the date, and links to the views that have something now.
 *
 * Desktop and phone (`compact`) both: the phone's tiles share the row, a third each.
 */
import type { ReactNode } from "react";
import { CARD_EDGE, Tag } from "@/components/leagues/look/kit";
import { FOCUS, etToday } from "./AppShell";
import { keyDateUses } from "@shared/hosted/leagueType";
import { noScheduleCard, type NoScheduleCard, type OffseasonLink, type OffseasonLinkTo, type TeamViewOffseason } from "@shared/hosted/offseasonScreens";

/**
 * The card's facts from the league read (GET /api/hosted/leagues/:id/fun): the league and its calendar, its drafts, its
 * teams and their managers, and whether this viewer is a commissioner (the flag the schedule routes check).
 */
export function noScheduleCardFor(meta: any): NoScheduleCard {
  const league = meta.league;
  return noScheduleCard({
    league, uses: keyDateUses(league), drafts: meta.drafts ?? [], teams: meta.franchises ?? [], today: etToday(),
    offseason: league?.seasonMode?.mode === "offseason", hasTeam: !!meta.myFranchiseId, canBuild: !!meta.isCommissioner,
  });
}

/**
 * What My Team's offseason states need from the page: the league's next first scored day
 * (offseasonScreens.ts nextSeasonStart), where the league came from (settings.importedFrom), and the ways to the views
 * a state links to that sit outside the Team view: League History where the page has the tab, and on the phone's Team
 * Log page the Team tab's stats.
 */
export interface OffseasonViewFacts { seasonStart: string | null; importedFrom?: { provider?: unknown; season?: unknown } | null; onHistory?: () => void; onStats?: () => void }

/** The Matchups card with no schedule. `build` is the commissioner's Build Schedule (BuildScheduleButton), drawn only where the card has the row. */
export function NoScheduleCardView({ card, build, compact = false }: { card: NoScheduleCard; build?: ReactNode; compact?: boolean }) {
  const pad = compact ? "px-4" : "px-6";
  return (
    <div className={`${CARD_EDGE} ${compact ? "mx-3 my-3" : "mb-4"}`} data-testid="no-schedule-card">
      <div className={`flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border ${pad}`}>
        <span className="py-3 font-display text-[22px] leading-none">Matchups</span>
        {card.tag && <Tag tone="navy" size="md">{card.tag}</Tag>}
      </div>
      <div className={`${compact ? "px-4 pb-5 pt-6" : "px-4 pb-[26px] pt-8"} text-center`}>
        <div className="font-display text-[22px] leading-none">{card.title}</div>
        <p className="mx-auto mt-1.5 max-w-[460px] text-[13px] leading-[1.625] text-muted-foreground">{card.body}</p>
        {card.dates.length > 0 && (
          <div className={compact ? "mt-[18px] grid grid-cols-3 gap-2" : "mt-[18px] flex flex-wrap justify-center gap-3"}>
            {card.dates.map((t) => (
              <div key={t.key} className={`rounded-[9px] border border-border bg-background text-left ${compact ? "min-w-0 px-2.5 py-2.5" : "w-[170px] px-3.5 py-[11px]"}`}>
                <div className={`font-display leading-none text-secondary dark:text-foreground ${compact ? "text-[24px]" : "text-[28px]"}`}>{t.day}</div>
                <div className="mt-[5px] text-[11.5px] font-semibold leading-tight">{t.label}</div>
                <div className="text-[11px] text-muted-foreground">{t.when}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      {card.commissioner && (
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/70 ${pad} py-2.5 text-[12px] text-muted-foreground`} data-testid="no-schedule-commissioner">
          <b className="font-semibold text-foreground">Commissioner</b>
          <span>{card.commissioner.line}</span>
          {build}
        </div>
      )}
    </div>
  );
}

/**
 * One view's Offseason state. `go` follows a link; a link the page cannot follow (League History where it has no tab)
 * is left out by the caller's facts, not here.
 */
export function OffseasonStateView({ state, go, tag, padY = 44, compact = false }: { state: TeamViewOffseason; go: (to: OffseasonLinkTo) => void; tag: string; /** The board's room above and below: 72 under the Team Log's tabs, 44 elsewhere. */ padY?: number; compact?: boolean }) {
  return (
    <div role="status" className={`text-center ${compact ? "px-4" : "px-6"}`} style={{ paddingTop: padY, paddingBottom: padY }} data-testid="offseason-state">
      <Tag tone="navy" size="md">{tag}</Tag>
      <div className="mt-2.5 font-display text-[22px] leading-none">{state.title}</div>
      <p className="mx-auto mt-1.5 max-w-[460px] text-[13px] leading-[1.625] text-muted-foreground">{state.body}</p>
      {state.links.length > 0 && (
        <div className="mt-3.5 flex flex-wrap justify-center gap-x-[18px] gap-y-2">
          {state.links.map((l: OffseasonLink) => (
            <button key={l.to} type="button" onClick={() => go(l.to)} className={`whitespace-nowrap rounded-sm text-[12px] font-bold text-primary hover:underline ${FOCUS}`}>{l.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
