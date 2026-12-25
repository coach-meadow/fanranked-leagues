/** The dynasty Front Office's five views in the league's navy frame, on the desktop.
 */
import type { DynastyView } from "../../foRoute";
import { DeskAssets } from "./DeskAssets";
import { DeskCharts } from "./DeskCharts";
import { DeskPicks } from "./DeskPicks";
import { DeskPlayers } from "./DeskPlayers";
import { DeskTeam } from "./DeskTeam";
import type { DeskProps } from "./deskParts";

export function DeskFrontOffice({ fo, view }: { fo: DeskProps; view: DynastyView }) {
  if (view === "players") return <DeskPlayers fo={fo} />;
  if (view === "picks") return <DeskPicks fo={fo} />;
  if (view === "charts") return <DeskCharts fo={fo} />;
  if (view === "team") return <DeskTeam fo={fo} />;
  return <DeskAssets fo={fo} />;
}
