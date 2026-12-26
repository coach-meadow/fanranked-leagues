/**
 * The TV's auction stage: every value the auction held in the
 * room shows on the 1600 x 900 stage, from the feed (DraftTvAuctionData) and the clock. Pure, so the page
 * (client/src/pages/hosted/DraftTvBoard.tsx) only draws what this returns.
 *
 * Up for Bid with the Current Bid, a card per team (money left, Max Bid, open spots, its last two buys; the high bid
 * ringed in green), Nominates Next, Just Sold, How the Auction Runs, and the full-screen Sold (The Pick Is In's
 * announcement, never in suspense; Off hides it).
 */
import { fmtMoney } from "./money";
import { draftTitle, type DraftTvAuctionData, type TvAuctionSale } from "./draftTvBoard";
import { nominatorFor, seatAfter, teamsShortOfMinimum, type AuctionSettings } from "./auction";
import { roomSettingsOf } from "./draftRoomSettings";
import { ANNOUNCE_FRESH_MS, splitPlayerName, stageTeams, startStatus, type Announce, type AnnounceView } from "./draftTvStage";

const settingsOf = (data: Pick<DraftTvAuctionData, "draft">) => data.draft.room ?? roomSettingsOf(null);
const teamName = (data: DraftTvAuctionData, id: string | null | undefined, fallback = "A team") => data.teams.find((t) => t.id === id)?.name ?? fallback;
const sold = (data: DraftTvAuctionData): TvAuctionSale[] => data.sales.filter((s) => !s.keeper);
const upForBid = (data: DraftTvAuctionData) => data.lot?.state === "bidding" && !!data.lotPlayer;
const posLine = (p: { positions: string[]; mlb: string | null }) => [p.positions.join("/"), p.mlb].filter(Boolean).join(" · ");

/** "Auction Draft · In the Room" (a startup auction), or the draft's own title for any other. */
export function auctionSubtitle(data: DraftTvAuctionData): string {
  const title = data.draft.type === "startup" ? "Auction Draft" : draftTitle(data.draft.type, data.league.seasonYear, data.league.kind);
  return `${title} · In the Room`;
}

/** The header's right side: Bidding or Waiting for Nomination, and "18 sold · $888 spent" (keepers left out). */
export function auctionHeader(data: DraftTvAuctionData): { status: string; line: string; paused: boolean } {
  const s = sold(data);
  const line = `${s.length} sold · ${fmtMoney(s.reduce((a, x) => a + x.price, 0))} spent`;
  const paused = data.draft.status === "paused";
  if (data.draft.status === "complete") return { status: "Auction Complete", line, paused };
  if (data.draft.status === "scheduled") return { status: startStatus(data.draft), line, paused };
  if (paused) return { status: "Paused", line, paused };
  return { status: upForBid(data) ? "Bidding" : "Waiting for Nomination", line, paused };
}

export interface LotCardView { label: string; player: string; meta: string; bid: string; bidder: string; size: number }

/** The player's name as big as fits the card's left side: 92px, smaller for a long name (it wraps past 56px). */
export function lotNameSize(name: string): number {
  const len = Math.max(1, name.length);
  return Math.max(56, Math.min(92, Math.floor(1000 / (len * 0.37))));
}

/** The team that nominates first: the first in draft order with a spot it can pay for. */
function firstNominator(data: DraftTvAuctionData): string | null {
  return data.lot?.nominator ?? nextNominator(data, null);
}

/** Up for Bid: the player, who put him up, his line and rank, and the bid; or, waiting, the team that nominates. */
export function lotCard(data: DraftTvAuctionData): LotCardView {
  const p = data.lotPlayer;
  if (upForBid(data) && p && data.lot) {
    return {
      label: `Up for Bid · Nominated by ${teamName(data, data.lot.nominatedBy)}`, player: p.name, size: lotNameSize(p.name),
      meta: [posLine(p), p.rank != null ? `Rank ${p.rank}` : null].filter(Boolean).join(" · "),
      bid: fmtMoney(data.lot.price), bidder: teamName(data, data.lot.leader),
    };
  }
  if (data.draft.status === "complete") {
    const text = `${sold(data).length} Players Sold`;
    return { label: "Auction Complete", player: text, meta: "Every roster is full or the commissioner closed it", bid: "-", bidder: "", size: lotNameSize(text) };
  }
  const id = firstNominator(data);
  const name = teamName(data, id, "Open Team");
  return { label: "Waiting for Nomination", player: name, meta: data.lot ? "Nominates next" : "Nominates first", bid: "-", bidder: "", size: lotNameSize(name) };
}

export interface AuctionTeamCard { id: string; name: string; left: string; max: string; spots: string; buys: string; lead: boolean }

/** One card per team in draft order: money left, Max Bid, open spots, its last two buys newest first. */
export function auctionTeamCards(data: DraftTvAuctionData): AuctionTeamCard[] {
  const spots = data.settings.spots;
  return data.teams.map((t) => {
    const b = data.books[t.id] ?? { spent: 0, filled: 0, left: data.settings.budget, maxBid: 0 };
    const buys = sold(data).filter((s) => s.franchiseId === t.id).slice(-2).reverse().map((s) => `${splitPlayerName(s.player.name).last} ${fmtMoney(s.price)}`);
    return {
      id: t.id, name: t.name, left: fmtMoney(b.left), max: `Max Bid ${fmtMoney(b.maxBid)}`, spots: `${Math.max(0, spots - b.filled)} of ${spots} spots open`,
      buys: buys.length ? buys.join(" · ") : "No buys yet", lead: upForBid(data) && data.lot?.leader === t.id,
    };
  });
}

/** Columns of team cards: five, more past fifteen teams so three rows fit the stage. */
export const teamCardColumns = (teams: number): number => (teams <= 15 ? 5 : Math.ceil(teams / 3));

/**
 * The team that nominates after the lot up now (the seat after its nominator), or the one nominating now when nothing is
 * up; a team that is full or cannot pay the minimum bid for its open spots is passed over, as the engine passes it.
 */
export function nextNominator(data: DraftTvAuctionData, lot = data.lot): string | null {
  const order = data.teams.map((t) => t.id);
  const spots = data.settings.spots;
  if (lot && lot.state === "nominating") return lot.nominator;
  // A lot being bid on counts for its high bidder (AU-10), as the engine's books will once it sells, so a lot that
  // fills the leader's roster passes it over.
  const won = lot && lot.state === "bidding" && lot.leader ? { id: lot.leader, price: Number(lot.price) || 0 } : null;
  const filled = Object.fromEntries(order.map((id) => [id, (data.books[id]?.filled ?? 0) + (won?.id === id ? 1 : 0)]));
  const spent = Object.fromEntries(order.map((id) => [id, (data.books[id]?.spent ?? 0) + (won?.id === id ? won.price : 0)]));
  const s = { budget: data.settings.budget, minBid: data.settings.minBid } as AuctionSettings;
  const broke = teamsShortOfMinimum(s, order, Object.fromEntries(order.map((id) => [id, { spent: spent[id], filled: filled[id] }])), spots);
  return nominatorFor(order, 1, filled, spots, broke, lot ? seatAfter(order, lot.nominator) : null);
}

/** Nominates Next on the rail. */
export function nominatesNext(data: DraftTvAuctionData): string {
  if (data.draft.status === "complete") return "Nobody";
  return teamName(data, nextNominator(data), "Nobody");
}

/** Just Sold, newest first: "$47", the player, "Honey Nut · SP TEX". */
export function justSold(data: DraftTvAuctionData, k = 5): { key: string; price: string; name: string; meta: string }[] {
  return sold(data).slice().sort((a, b) => b.at - a.at || b.lotNo - a.lotNo).slice(0, k).map((s) => ({
    key: `${s.lotNo}-${s.at}`, price: fmtMoney(s.price), name: s.player.name,
    meta: [teamName(data, s.franchiseId), [s.player.positions[0], s.player.mlb].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
  }));
}

/** How the Auction Runs, in the league's own budget, spots and minimum bid. */
export function howTheAuctionRuns(data: DraftTvAuctionData): string {
  const { budget, spots, minBid } = data.settings;
  const keepers = data.sales.some((s) => s.keeper) ? " Keepers count against it." : "";
  const who = settingsOf(data).source === "commish" ? "the commissioner enters each bid and says Sold." : "bids come from phones or the commissioner enters them, and the commissioner says Sold.";
  return `Teams nominate in draft order. Every team starts with ${fmtMoney(budget)} for ${spots} spots.${keepers} Max Bid keeps ${fmtMoney(minBid)} for each spot still open. Held in the room, ${who}`;
}

/** The line along the foot of the stage. */
export function auctionTicker(data: DraftTvAuctionData): string {
  return [`Budgets ${fmtMoney(data.settings.budget)}`, `${data.settings.spots} spots each`, "Teams nominate in draft order", data.sales.some((s) => s.keeper) ? "Keepers count against budgets" : null].filter(Boolean).join(" · ");
}

// ── Sold ─────────────────────────────────────────────────────────────────────

/** Every sale (keepers never), keyed so a sale undone and made again reads as new. */
export function soldEvents(data: DraftTvAuctionData): { key: string; kind: "sold"; pickNo: number; at: number }[] {
  return sold(data).map((s) => ({ key: `sold:${s.lotNo}:${s.at}`, kind: "sold" as const, pickNo: s.lotNo, at: s.at })).sort((a, b) => a.at - b.at || a.pickNo - b.pickNo);
}

/**
 * The Sold announcements a new feed brings: the fresh sales the TV has not seen, in order, unless The Pick Is In is off.
 * A sale never waits in suspense. Show Last Pick Again shows the last sale once more.
 */
export function newSoldAnnouncements(data: DraftTvAuctionData, seen: ReadonlySet<string>, localNow: number, lastReplayAt: number): Announce[] {
  const room = settingsOf(data);
  if (room.reveal === "off") return [];
  const out: Announce[] = soldEvents(data).filter((e) => !seen.has(e.key) && data.serverNow - e.at < ANNOUNCE_FRESH_MS)
    .map((e) => ({ key: e.key, kind: "sold", pickNo: e.pickNo, startedAt: localNow, suspense: false }));
  const replay = room.replay;
  if (replay && replay.at > lastReplayAt && data.serverNow - replay.at < ANNOUNCE_FRESH_MS && sold(data).some((s) => s.lotNo === replay.pickNo)) {
    out.push({ key: `replay:${replay.at}`, kind: "sold", pickNo: replay.pickNo, startedAt: localNow, suspense: false });
  }
  return out;
}

/** The Sold card: the price in the band, the team, the player, his line and the team's money left. */
export function soldView(data: DraftTvAuctionData, a: Announce): AnnounceView | null {
  const s = sold(data).find((x) => x.lotNo === a.pickNo);
  if (!s) return null;
  const t = stageTeams(data.teams).get(s.franchiseId);
  const { first, last } = splitPlayerName(s.player.name);
  const tags: AnnounceView["tags"] = [];
  const pos = posLine(s.player);
  if (pos) tags.push({ text: pos, tone: "plain" });
  const b = data.books[s.franchiseId];
  if (b) tags.push({ text: `${fmtMoney(b.left)} left`, tone: "slot" });
  return { kind: "sold", no: fmtMoney(s.price), team: t?.name ?? "A team", source: "", first, last, tags, soft: t?.soft ?? { bg: "#E7EBEF", fg: "#132339", line: "#D5DBE2" } };
}
