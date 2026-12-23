/**"the different views on your roster page
 * (statcast/z-score/etc) would be very helpful on the waiver wire as well"): My Team's views over one page of the
 * Players board. The board (GET /fun/available) still filters, sorts and pages; GET /fun/available-view answers the
 * page's players only, with the cells My Team's cell views draw (teamViewCells.ts) or, for Projections, Frank's line
 * for the period as My Team prints it. What the request may name is here, so the client and the server agree. Pure.
 */
import { parseTeamCellView, type TeamCellView } from "./teamViewCells";

/** Projections: My Team's view of Frank's line, not a cell view (its numbers are the scored line). */
export const PLAYERS_PROJ_VIEW = "proj";
export type PlayersView = TeamCellView | typeof PLAYERS_PROJ_VIEW;

/** One board page is fifty rows; a few more leave room, and no request can ask for the whole pool. */
export const PLAYERS_VIEW_MAX_IDS = 60;

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;

/** The view, side and players a request names, or `{ error }`. Each player once, in the order given. */
export function parsePlayersViewQuery(q: { view?: unknown; slot?: unknown; ids?: unknown }): { view: PlayersView; slot: "H" | "P"; ids: string[] } | { error: string } {
  const view: PlayersView | null = q.view === PLAYERS_PROJ_VIEW ? PLAYERS_PROJ_VIEW : parseTeamCellView(q.view);
  if (!view) return { error: "Unknown view" };
  if (q.slot !== "H" && q.slot !== "P") return { error: "slot must be H or P" };
  const ids = Array.from(new Set(String(q.ids ?? "").split(",").map((s) => s.trim()).filter(Boolean)));
  if (ids.some((id) => !ID.test(id))) return { error: "Bad player id" };
  if (ids.length > PLAYERS_VIEW_MAX_IDS) return { error: `At most ${PLAYERS_VIEW_MAX_IDS} players` };
  return { view, slot: q.slot, ids };
}
