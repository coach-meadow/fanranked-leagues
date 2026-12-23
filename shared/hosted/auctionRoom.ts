/**
 * An auction held in the room. Pure: who may raise the bid and
 * to what, and every word the commissioner's panel and a manager's phone show. The lot itself is the auction engine's
 * (server/hosted/auctionEngine.ts, `inRoomAuction`): the nominating team puts a player up from its phone (or the
 * commissioner does for it) and opens at the minimum bid, bids come from phones or the commissioner taps a team in, and
 * the commissioner says Sold. There is no clock.
 *
 * Max Bid is the server's (auctionView books: maxBidFor, held to a hard cap's room): the money left less the minimum bid
 * for each other open spot.
 */
import { fmtMoney } from "./money";

/** Picks Come From set to Commissioner Only: a manager's own nomination or bid is refused with this. */
export const ROOM_COMMISH_ONLY = "This auction takes bids from the commissioner only. Call out your bid in the room.";

/** The commissioner's Jump: each tap raises by this much instead of the bid increment. */
export const ROOM_JUMP = 5;
export const ROOM_JUMP_LABEL = `Jump +${fmtMoney(ROOM_JUMP)}`;

/** The line under Bids in the Room. */
export const roomBidHelp = (increment: number): string => `Tap the team that raised. Each tap is +${fmtMoney(increment)} (or +${fmtMoney(ROOM_JUMP)} with Jump on).`;

/** A team's money as the room reads it (auctionView books). */
export interface RoomBooks { spent: number; filled: number; left: number; maxBid: number }

/** The lot as the room reads it (publicLot). */
export interface RoomLot {
  state: "nominating" | "bidding";
  lotNo: number;
  nominator: string | null;
  playerId: string | null;
  nominatedBy: string | null;
  price: number;
  leader: string | null;
}

/** The bid a raise of `step` makes. */
export const roomNextBid = (lot: Pick<RoomLot, "price"> | null | undefined, step: number): number => (lot?.price ?? 0) + step;

type LotUp = RoomLot & { state: "bidding"; playerId: string };
const upForBid = (lot: RoomLot | null | undefined): lot is LotUp => !!lot && lot.state === "bidding" && !!lot.playerId;

/** A team may take the bid up `step`: a player is up, it is not the high bid, and the new bid is within its Max Bid. */
export function roomCanBid(lot: RoomLot | null | undefined, franchiseId: string, books: RoomBooks | null | undefined, step: number): boolean {
  return upForBid(lot) && lot.leader !== franchiseId && !!books && roomNextBid(lot, step) <= books.maxBid;
}

/** Bids in the Room: one button per team in draft order, "Barry Bonds $3", live only where that team may raise. */
export function roomBidButtons(teams: readonly { id: string; name: string }[], lot: RoomLot | null | undefined, books: Readonly<Record<string, RoomBooks>>, step: number): { id: string; label: string; amount: number; can: boolean }[] {
  const amount = roomNextBid(lot, step);
  return teams.map((t) => ({ id: t.id, label: `${t.name} ${upForBid(lot) ? fmtMoney(amount) : "$-"}`, amount, can: roomCanBid(lot, t.id, books[t.id], step) }));
}

/** Sold is live: a running auction with a player up and a high bid. */
export const roomCanSell = (status: string, lot: RoomLot | null | undefined): boolean => status === "active" && upForBid(lot) && !!lot.leader;

type Names = ReadonlyMap<string, string>;
const nameOf = (names: Names, id: string | null | undefined, fallback = "A team") => (id ? names.get(id) ?? fallback : fallback);

/** The line over the commissioner's panel, and whether it is live (green) or not (grey: scheduled, paused, complete). */
/** `short`: the high bidder by his short name, as the room calls it (the team that nominates keeps its full name). */
export function roomEntryHead(o: { status: string; lot: RoomLot | null | undefined; player: string | null; names: Names; short?: Names; firstTeam: string | null }): { text: string; live: boolean } {
  if (o.status === "complete") return { text: "The auction is complete.", live: false };
  if (o.status === "scheduled" || !o.lot) return { text: `${nameOf(o.names, o.firstTeam)} nominates first. Pick the player they name to start the auction.`, live: o.status !== "paused" };
  const paused = o.status === "paused" ? "Paused. " : "";
  if (upForBid(o.lot)) return { text: `${paused}Bidding on ${o.player ?? "the player"}: ${fmtMoney(o.lot.price)} to ${nameOf(o.short ?? o.names, o.lot.leader)}`, live: !paused };
  return { text: `${paused}${nameOf(o.names, o.lot.nominator)} nominates next. Pick the player they name.`, live: !paused };
}

/** The last sale the commissioner can undo (keepers are never a sale): its lot number, or null. */
export function lastSale(selections: readonly { pickNo: number; round: number }[]): number | null {
  const won = selections.filter((s) => s.round > 0).sort((a, b) => b.pickNo - a.pickNo);
  return won[0]?.pickNo ?? null;
}

// ── A manager's phone ────────────────────────────────────────────────────────

export interface AuctionPhoneView {
  head: string;
  /** The team strip under the header: "Ferocious Guppies · Shane". */
  team: string;
  /** auction: the bid screen. msg: a message card (not started, complete). */
  mode: "auction" | "msg";
  msgTitle: string;
  msg: string;
  /** Up for Bid: the player, and "$2 to BENGAME 2.0" or whose turn it is to nominate. */
  lot: string;
  lotLine: string;
  /** "$164 left · Max Bid $152 · 13 spots open". */
  money: string;
  bidLabel: string;
  canBid: boolean;
  /** The bid the button sends. */
  bidAmount: number;
  /** Your Turn to Nominate shows. */
  nominate: boolean;
  note: string;
}

export function auctionPhoneView(o: {
  mine: string; names: Names; /** His own team in the strip under the header, by its full name (names are the short ones). */ myName?: string | null; manager?: string | null; status: string; lot: RoomLot | null | undefined; player: string | null;
  books: Readonly<Record<string, RoomBooks>>; spots: number; increment: number; commishOnly: boolean;
}): AuctionPhoneView {
  const b = o.books[o.mine] ?? { spent: 0, filled: 0, left: 0, maxBid: 0 };
  const lot = o.lot ?? null;
  const up = upForBid(lot);
  const amount = roomNextBid(lot, o.increment);
  const canBid = o.status === "active" && !o.commishOnly && roomCanBid(lot, o.mine, b, o.increment);
  const base: AuctionPhoneView = {
    head: "Auction Room",
    team: [o.myName ?? nameOf(o.names, o.mine, "Your Team"), o.manager].filter(Boolean).join(" · "),
    mode: "auction", msgTitle: "", msg: "",
    lot: up ? o.player ?? "A Player" : "Nobody Yet",
    lotLine: up ? `${fmtMoney(lot.price)} to ${nameOf(o.names, lot.leader)}` : lot?.nominator === o.mine ? "Your turn to nominate" : `${nameOf(o.names, lot?.nominator)} nominates next`,
    money: `${fmtMoney(b.left)} left · Max Bid ${fmtMoney(b.maxBid)} · ${Math.max(0, o.spots - b.filled)} spots open`,
    bidLabel: !up ? "Bidding Opens When a Player Is Up"
      : lot.leader === o.mine ? "You’re the High Bidder"
      : o.commishOnly ? "Call Out Your Bid in the Room"
      : o.status === "paused" ? "Draft Paused"
      : canBid ? `Bid ${fmtMoney(amount)}` : "Over Your Max Bid",
    canBid, bidAmount: amount,
    nominate: o.status === "active" && !o.commishOnly && !!lot && lot.state === "nominating" && lot.nominator === o.mine,
    note: o.commishOnly ? "This auction takes bids from the commissioner only. Your phone follows along." : "Bids sent from phones show on the TV at once. Bids called out in the room still work: the commissioner taps them in.",
  };
  if (o.status === "complete") return { ...base, mode: "msg", msgTitle: "Auction Complete", msg: "Your players are on your team page." };
  if (o.status === "scheduled" || !lot) return { ...base, mode: "msg", msgTitle: "The Auction Starts Soon", msg: "The commissioner puts the first player up. Then this screen shows the player, your money and your Bid button." };
  return base;
}
