/**
 * A move handed from the player card to the tab that owns the flow (hardening plan 4.1):
 * the card says "add this player" or "trade for this player", switches tabs, and the
 * Players tab or the trade panel picks the note up once its data is in.
 */
import { openLeagueView } from "./tabParam";

type PlayerMove = { playerId: string; give?: string[]; partner?: string; /** Trade engine plan 4.3: a whole deal from the finder. */ assets?: any[] };
export type Pending = (PlayerMove & { kind: "add" }) | (PlayerMove & { kind: "trade" })
  /** Commissioner Tools' Trade for Other Teams: the trade panel opens its For Other Teams table. */
  | { kind: "tradeForOthers" };
let pending: Pending | null = null;
export function setPending(p: Pending) { pending = p; }
/** Whether a hand-off of this kind is waiting, without taking it. */
export function peekPending(kind: Pending["kind"]): boolean { return pending?.kind === kind; }
export function takePending<K extends Pending["kind"]>(kind: K): Extract<Pending, { kind: K }> | null {
  if (pending?.kind !== kind) return null;
  const p = pending as Extract<Pending, { kind: K }>; pending = null; return p;
}

/** Commissioner Tools' Trade for Other Teams: the Trade Market opens with its For Other Teams table up, the
 *  table its For Other Teams button opens (the trade panel takes the note as it mounts).
 */
export function openTradeForOthers(): void { setPending({ kind: "tradeForOthers" }); openLeagueView("trades"); }
