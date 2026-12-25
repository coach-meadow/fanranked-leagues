/**
 * The keeper Front Office on the desktop league page, in the navy frame. One Front Office card
 * holds the views' tabs and the view itself; Draft Pool, Pick My Keepers and Team View put a second card or an Open Sheet
 * rail beside or under it, and Charts is a card a chart. Outside the frame (a synced league's Keepers tab) the page is
 * the one ../KeeperFrontOffice draws. A league whose keepers cost a pick keeps League Keepers' own table, every column of
 * it, inside the frame. A league that keeps by salary has its figures under the tabs (../salary/SalaryHead), and each
 * view's card carries the view's own name; its League Keepers is ../salary/SalaryKeepersDesk.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card, CardHead } from "../../../DesktopShell";
import { TextTabs, FO_FRAME } from "../../foParts";
import { Dates, FigureStrip } from "../../kdParts";
import { useFoEndpoints } from "../../foEndpoints";
import { KEEPER_VIEW_LABEL, type KeeperView } from "../../foRoute";
import { LeagueKeepers } from "../LeagueKeepers";
import { SalaryHead } from "../salary/SalaryHead";
import type { DeskProps } from "./deskParts";
import { LeagueKeepersDesk } from "./LeagueKeepersDesk";
import { EveryPlayerDesk } from "./EveryPlayerDesk";
import { DraftPoolDesk } from "./DraftPoolDesk";
import { PicksDesk } from "./PicksDesk";
import { ChartsDesk } from "./ChartsDesk";
import { PickMyKeepersDesk, TeamViewDesk } from "./TeamDesk";

/** What a view gives its card: the words behind the head's "i", its body, and the cards that follow or sit beside it. */
export type FrontCard = (o: { info?: ReactNode; children?: ReactNode; className?: string }) => ReactNode;

export function KeeperDesk({ fo, items, view, pick }: { fo: DeskProps; items: readonly { key: KeeperView; label: string }[]; view: KeeperView; pick: (v: KeeperView) => void }) {
  const ep = useFoEndpoints();
  const { page } = fo;
  const salary = page.shape.cost === "salary";
  const card: FrontCard = ({ info, children, className }) => (salary ? (children ? <Card className={cn("text-[13px]", className)}><CardHead title={KEEPER_VIEW_LABEL[view]} info={info} />{children}</Card> : null) : (
    <Card className={cn("text-[13px]", className)}>
      <CardHead title={ep.title} info={info} right={<TextTabs items={items} active={view} onChange={pick} label="Front Office views" />} />
      {children}
    </Card>
  ));
  const values = page.shape.values ? <span>{page.copy.values}</span> : null;
  return (
    <div className={cn("mx-auto", salary ? "max-w-[1296px]" : "max-w-[1280px]", FO_FRAME)} data-testid="front-office" data-fo-kind="keeper" data-fo-frame="navy">
      <Dates dates={page.dates} />
      {salary ? <SalaryHead tiles={page.tiles} items={items} view={view} pick={pick} /> : <FigureStrip tiles={page.tiles} />}
      <div className="mt-4">
        {view === "keepers" && (page.shape.cost === "none"
          ? card({ info: <><span>{page.copy.leagueNote}</span><span>{page.copy.leagueFoot}</span>{values}</>, children: <LeagueKeepersDesk fo={fo} /> })
          : card({ children: <LeagueKeepers fo={fo} /> }))}
        {view === "mine" && <PickMyKeepersDesk fo={fo} card={card} />}
        {view === "players" && card({ info: <><span>{page.copy.playersNote}</span>{page.shape.earned && <span>Under {page.baseSeason} Earned is where he finished.</span>}{values}</>, children: <EveryPlayerDesk fo={fo} /> })}
        {view === "pool" && <DraftPoolDesk fo={fo} card={card} />}
        {view === "picks" && <PicksDesk fo={fo} card={card} />}
        {view === "charts" && <>{card({ className: "[&>div]:border-0" })}<ChartsDesk fo={fo} /></>}
        {view === "team" && <TeamViewDesk fo={fo} card={card} />}
      </div>
    </div>
  );
}
