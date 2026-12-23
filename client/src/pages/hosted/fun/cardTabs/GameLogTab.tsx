/**
 * The player card's Game Log tab: the player page's game log
 * (GameLogCard: the season picker, Last 10 / Last 30 / Season / Dates, the Total row, each game's own rates) in its card
 * look (W/L and 3B for a hitter, the Total row's games and record), the league's categories marked, and over the table
 * a tile a category for the games shown, so a manager reads the stretch in the league's own scoring. Every tile is the
 * scoring owner's figure off the games' summed line (valueLineCategory). Display only.
 */
import { Link } from "wouter";
import { GameLogCard, usePlayerGameLogSeasons } from "@/components/player/GameLogCard";
import { PageCard, SectionTitle } from "@/components/player/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import type { GameLogGroup } from "@shared/baseball/gameLog";
import { valueLineCategory } from "@shared/hosted/ledgerLines";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { catLabel, isPitchCat } from "../rosterRow";
import { fmtStat } from "../numbers";
import { cardStatFacts, TAB_NOTE } from "./statTabParts";

/** The league's categories over the games shown: one tile each, his side of the log's. */
function LeagueTiles({ total, group, cats, sctx }: { total: Record<string, number | null>; group: GameLogGroup; cats: string[]; sctx: ScoringContext }) {
  const pitching = group === "pitching";
  const shown = cats.filter((c) => isPitchCat(c, sctx) === pitching);
  if (!shown.length) return null;
  return (
    <div className="mb-3" data-testid="game-log-league-tiles">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(68px,1fr))] gap-2">
        {shown.map((c) => (
          <div key={c} className="rounded-[10px] bg-muted px-2.5 py-2">
            <div className="text-[11px] text-muted-foreground">{catLabel(c, sctx)}</div>
            <div className="text-[18px] font-bold tabular-nums">{fmtStat(c, valueLineCategory(total, c, pitching ? "P" : "H", sctx))}</div>
          </div>
        ))}
      </div>
      <p className={`${TAB_NOTE} mt-1.5`}>The league's categories over the games shown, so a manager sees the stretch in their own scoring.</p>
    </div>
  );
}

/** The tab's body; `d` is the card's profile answer. cardTabs/index.tsx draws it inside its boundary. */
export function GameLogTab({ d, playerId }: { d: any; playerId: string }) {
  const f = cardStatFacts(d, playerId);
  const { seasons, hasLog, pending } = usePlayerGameLogSeasons(f.id, f.pitcher ? "pitcher" : "hitter", true);
  if (!hasLog) return <PageCard testId="card-game-log"><SectionTitle>Game Log</SectionTitle>{pending ? <Skeleton className="h-40" /> : <p className="text-sm text-muted-foreground" data-testid="text-no-games">No MLB games yet.</p>}</PageCard>;
  return (
    <div className="flex flex-col gap-1.5" data-testid="card-log-tab">
      <GameLogCard
        playerId={f.id}
        seasons={seasons}
        il={undefined}
        variant="card"
        leagueStats={f.leagueStats}
        summary={(total, group) => <LeagueTiles total={total} group={group} cats={f.sideCats} sctx={f.sctx} />}
      />
      <div className={`${TAB_NOTE} flex flex-wrap justify-between gap-x-4 gap-y-1`}>
        <span>Newest first. The Total row sums the games shown{f.pitcher ? "." : "; games with a home run are tinted."}</span>
        {HAS_PLAYER_PAGES && <Link href={`/player/${f.id}`} className="whitespace-nowrap font-semibold text-foreground hover:text-primary" data-testid="link-card-full-game-log">Full game log on his page</Link>}
      </div>
    </div>
  );
}
