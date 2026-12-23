/**
 * The player card's Stats, Game Log and Splits tabs as both cards draw them (the website's PlayerProfile and the hosted
 * phone's PlayerCardScreen): each loads with its tab, not with the card, and each sits inside a boundary, so a tab that
 * throws reads "This view did not load." while the card (and the draft room that opens it) stays up.
 */
import { lazy, Suspense, type ComponentType } from "react";
import { Loading } from "../AppShell";
import { StatTabBoundary } from "./statTabParts";

type TabProps = { d: any; playerId: string };

const StatsTab = lazy(() => import("./StatsTab").then((m) => ({ default: m.StatsTab })));
const GameLogTab = lazy(() => import("./GameLogTab").then((m) => ({ default: m.GameLogTab })));
const SplitsTab = lazy(() => import("./SplitsTab").then((m) => ({ default: m.SplitsTab })));

function bounded(Tab: ComponentType<TabProps>) {
  return function CardTab(props: TabProps) {
    return (
      <StatTabBoundary>
        <Suspense fallback={<Loading pad="px-0" />}>
          <Tab {...props} />
        </Suspense>
      </StatTabBoundary>
    );
  };
}

export const CardStatsTab = bounded(StatsTab);
export const CardGameLogTab = bounded(GameLogTab);
export const CardSplitsTab = bounded(SplitsTab);
