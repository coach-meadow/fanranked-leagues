/**
 * Front Office, Draft Picks, for a keeper and a dynasty league alike. This is the
 * Draft Picks card the Dynasty and Keeper tabs showed before the Front Office took their place (../PicksBoard): By Team
 * cards and the round-by-round Board in each team's color, the Board first, with the Managers switch, every open pick
 * condition (the commissioner settles one there) and, where keepers cost a draft pick, Round Value on each pick and the
 * Keeper tag on the picks the keepers use. It is drawn the way those tabs drew it: on the desktop a card of its own
 * titled Draft Picks under the Front Office card, on the phone straight under the view buttons.
 *
 * The board reads its own picks, conditions and keeper marks (GET /picks/values, /picks/conditions and
 * /keeper-outlook?view=picks); nothing here comes from the Front Office page but who the teams and the viewer are.
 */
import { Card, CardHead } from "../DesktopShell";
import { PicksBoard } from "../PicksBoard";

/** The Front Office frame tightens the line height and lines figures up for its tables; the board keeps the league
 *  page's own, as it had on the old tabs. */
const TAB_TEXT = "leading-normal normal-nums";

export function FoDraftPicks({ leagueId, teams, myFranchiseId, isCommissioner, roundValues = false, phone = false }: {
  leagueId: string;
  /** The Front Office page's teams. */
  teams: readonly { franchiseId: string; name: string }[];
  myFranchiseId: string | null;
  isCommissioner: boolean;
  /** A league whose keepers cost a draft pick: Round Value on each pick and the Keeper tags. */
  roundValues?: boolean;
  phone?: boolean;
}) {
  const franchises = teams.map((t) => ({ id: t.franchiseId, name: t.name }));
  const board = <PicksBoard leagueId={leagueId} franchises={franchises} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} compact={phone} roundValues={roundValues} />;
  return <div className={TAB_TEXT} data-testid="fo-picks">{phone ? board : <Card><CardHead title="Draft Picks" />{board}</Card>}</div>;
}
