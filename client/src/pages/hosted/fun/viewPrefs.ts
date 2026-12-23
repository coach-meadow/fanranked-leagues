/**
 * Phone view settings: each person picks how the Players list reads on their phone,
 * Detailed (three lines a player) or Compact (one row with his stats). Kept per browser, like row density.
 */
import { useEffect, useState } from "react";

export type PlayerRows = "detailed" | "compact";
const KEY = "fr.players.rows";
const EVENT = "fr:players-rows";

export function readPlayerRows(): PlayerRows {
  try { return localStorage.getItem(KEY) === "compact" ? "compact" : "detailed"; } catch { return "detailed"; }
}

/** The saved choice, and a setter that tells every open list on the page. */
export function usePlayerRows(): [PlayerRows, (v: PlayerRows) => void] {
  const [rows, setRows] = useState<PlayerRows>(readPlayerRows);
  useEffect(() => {
    const on = () => setRows(readPlayerRows());
    window.addEventListener(EVENT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener("storage", on); };
  }, []);
  const set = (v: PlayerRows) => {
    try { localStorage.setItem(KEY, v); } catch { /* private window: the choice lasts this visit */ }
    setRows(v);
    window.dispatchEvent(new Event(EVENT));
  };
  return [rows, set];
}

/** "Nolan Arenado" to "N. Arenado" for the compact row; one-word and initial-led names stay whole. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2 || parts[0].length <= 2 || parts[0].endsWith(".")) return name;
  return `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
}
