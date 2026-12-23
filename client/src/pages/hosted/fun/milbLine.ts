/** A prospect's minor-league line stands in for the MLB columns he does not have, on the phone and the desktop board. */
const MILB_KEY: Record<string, string> = { HR: "HR", SB: "SB", R: "R", RBI: "RBI", H: "H", "2B": "2B", "3B": "3B", BB: "BB", K_B: "K_B", TB: "TB", AVG: "AVG", OBP: "OBP", SLG: "SLG", OPS: "OPS", ERA: "ERA", WHIP: "WHIP", K_P: "K", K: "K", IP: "IP", W: "W", SV: "SV", K9: "K9" };
export const milbVal = (p: any, c: string): number | null => {
  if (p?.hasLine || !p?.milb?.stats) return null;
  const v = p.milb.stats[MILB_KEY[c] ?? ""];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
