import { connectionSport } from "@shared/constants/sports";

/**The football hub when
 * every league they synced is football, else the baseball hub (which is also
 * the answer for no leagues, a mix, or a list that has not loaded).
 */
export function syncMachineHref(
  connections: ReadonlyArray<{ provider?: string | null; sport?: string | null }> | undefined,
): string {
  if (!connections || connections.length === 0) return "/connections";
  return connections.every((c) => connectionSport(c) === "football") ? "/football/connections" : "/connections";
}
