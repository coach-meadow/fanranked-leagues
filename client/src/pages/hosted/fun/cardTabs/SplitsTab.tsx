/**
 * The player card's Splits tab: the player page's splits (SplitsCard: the
 * seasons and Career, the stat tabs, the hand by venue grid, the month bars, Every Split in Standard or Quality, a
 * pitcher's as batters did against him) with the league's categories marked in Every Split. Display only.
 */
import { SplitsCard } from "@/components/player/SplitsCard";
import { PageCard } from "@/components/player/shared";
import { cardStatFacts, TAB_NOTE } from "./statTabParts";

/** The tab's body; `d` is the card's profile answer. cardTabs/index.tsx draws it inside its boundary. */
export function SplitsTab({ d, playerId }: { d: any; playerId: string }) {
  const f = cardStatFacts(d, playerId);
  return (
    <div className="flex flex-col gap-1.5" data-testid="card-splits-tab">
      <PageCard>
        <SplitsCard playerId={f.id} leagueStats={f.leagueStats} />
      </PageCard>
      <p className={TAB_NOTE}>
        From Statcast pitch data, as on his page. Green beats his season line by a clear margin; red trails it. Quality swaps the columns for wOBA, xwOBA, K %, BB %, exit velocity, Barrel % and Hard-Hit %.
      </p>
    </div>
  );
}
