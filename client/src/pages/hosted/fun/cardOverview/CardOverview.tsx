/**
 * The league player card's Overview tab: the offseason view ("At a Glance") from
 * the day after the last regular-season game until Opening Day, the in-season view the rest of the year
 * (shared/hosted/cardOverview.ts overviewView). The website's card (PlayerProfile.tsx) and the hosted phone's card
 * (phone/screens/player/PlayerCardScreen.tsx) both draw it, in a hosted league and in a synced league's look alike: its
 * reads are the player's public reads by his FanRanked id, which both cards carry.
 *
 * Safe by construction (the draft room opens this card): the view sits in an error boundary, so a throw shows one quiet
 * line and the rest of the card keeps working, and every read of its own fails inside its own section. The card's
 * profile read is not changed by it. The commissioner's Injury Status form stays last, outside the boundary.
 */
import type { ReactNode } from "react";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { overviewStatSeason, overviewView } from "@shared/hosted/cardOverview";
import { scoringContext } from "@shared/hosted/scoringFormats";
import { InSeasonOverview } from "./InSeasonOverview";
import { OffseasonOverview } from "./OffseasonOverview";
import { Safe } from "./parts";
import { useOverviewReads } from "./reads";

export interface CardOverviewProps {
  /** The card's profile read (GET .../player/:id/profile, or a synced league's look read in the same shape). */
  d: any;
  leagueId: string;
  playerId: string;
  /** The league's read of Frank's seven seasons in its settings (ProfileSource.sevenYearUrl). */
  sevenYearUrl: string;
  /** Today on the league's clock (the card's etToday). */
  today: string;
  /** Who has him here, or his draft status while the draft runs ("Available"). */
  status: string;
  /** His owner's name as the card prints it, or null for a free agent. */
  ownerText: string | null;
  rostered: { label: string; value: string } | null;
  /** The card's tabs, so a link to one shows only where the card has it. */
  tabs: readonly string[];
  onTab: (tab: string) => void;
  /** The commissioner's Injury Status form, drawn last. */
  footer?: ReactNode;
}

export function CardOverview(p: CardOverviewProps) {
  // The offseason view is drawn from the player page's reads. A site without them shows the league's own numbers all year.
  const view = HAS_PLAYER_PAGES ? overviewView(p.today) : "in_season";
  const season = overviewStatSeason(p.today);
  const reads = useOverviewReads(p.playerId, { offseason: view === "offseason", sevenYearUrl: p.sevenYearUrl, season });
  const d = p.d;
  const pitcher = !!d?.player?.pitcher;
  const cats: string[] = d?.cats ?? [];
  const sctx = scoringContext(d?.scoring ?? {});
  const values = d?.values ? { dollars: Number(d.values.dollars), rank: d.values.rank ?? null } : null;
  const link = (tab: string) => (p.tabs.includes(tab) ? () => p.onTab(tab) : null);
  return (
    <div className="flex flex-col gap-5" data-testid="card-overview">
      <Safe>
        {view === "offseason"
          ? <OffseasonOverview reads={reads} leagueId={p.leagueId} pitcher={pitcher} cats={cats} sctx={sctx} season={season} values={values} valuesSeason={d?.statsSeason ?? null} status={p.status} link={link} />
          : <InSeasonOverview reads={reads} pitcher={pitcher} cats={cats} sctx={sctx} season={season} today={p.today} ranges={d?.ranges ?? []} gameLog={d?.gameLog ?? []} schedule={d?.schedule ?? []} splits={d?.splits ?? null} values={values} ownerText={p.ownerText} slot={d?.owner?.slot ?? null} rostered={p.rostered} link={link} />}
      </Safe>
      {p.footer}
    </div>
  );
}
