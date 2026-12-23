/**
 * An auction held in the room: the commissioner's panel
 * (put up the player the nominating team names, tap in the bids called out, Sold, Undo Sale) and a manager's phone (the
 * lot, his money and Max Bid, his Bid button and his turn to nominate). Every rule and word is
 * shared/hosted/auctionRoom.ts; the lot itself is the auction engine's.
 *
 * The phone's frame repeats the offline phone screen's header and team strip; once that
 * merges the two share one frame.
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import type { useDraftRoom } from "./FunDraftRoom";
import { draftOptionsOf } from "@shared/hosted/draftMath";
import { roomSettingsOf } from "@shared/hosted/draftRoomSettings";
import { franchiseColors, franchiseSoftColors } from "@shared/hosted/franchiseColors";
import { auctionPhoneView, lastSale, ROOM_JUMP, ROOM_JUMP_LABEL, roomBidButtons, roomBidHelp, roomCanSell, roomEntryHead, type RoomBooks, type RoomLot } from "@shared/hosted/auctionRoom";

type Room = ReturnType<typeof useDraftRoom>;

const BEBAS = "font-display";
const MUTED = "text-[#5C6F8A] dark:text-muted-foreground";
const SEG_ON = "rounded-md border-[1.5px] border-[#1C3354] bg-[#1C3354] px-[11px] py-[7px] font-bold text-white dark:border-primary dark:bg-primary";
const SEG_OFF = "rounded-md border-[1.5px] border-[#B6BFC9] bg-white px-[11px] py-[7px] font-semibold text-[#132339] dark:border-border dark:bg-card dark:text-foreground";
const RESULT = "flex items-center gap-2 rounded-md border border-[#E2E6E9] bg-white px-2.5 py-2 text-left text-[14px] dark:border-border dark:bg-card";

/** A manager in an auction held in the room gets the phone screen; the commissioner keeps the full room. */
export const auctionPhoneFor = (r: Room): boolean => !!r.offline && !!r.isAuction && !!r.data?.myFranchiseId && !r.data?.isCommissioner;

const lotOf = (r: Room): RoomLot | null => (r.auction?.lot ?? null) as RoomLot | null;
const booksOf = (r: Room): Record<string, RoomBooks> => (r.auction?.books ?? {}) as Record<string, RoomBooks>;
const metaOf = (p: { positions: string[]; team: string | null; club?: string | null }) => [p.positions.join("/"), p.team ?? p.club].filter(Boolean).join(" · ");

/** The players a search finds, best ranked first: the room's pool holds only players still available. */
function useSearch(r: Room, q: string, k: number) {
  return useMemo(() => {
    const needle = q.trim().toLowerCase();
    return r.pool.filter((p) => !needle || p.name.toLowerCase().includes(needle)).slice(0, k);
  }, [r.pool, q, k]);
}

/** The commissioner's In-Person Auction panel. */
export function AuctionRoomPanel({ r, compact }: { r: Room; compact?: boolean }) {
  const d = r.d!;
  const [q, setQ] = useState("");
  const [jump, setJump] = useState(false);
  const [busy, setBusy] = useState(false);
  const results = useSearch(r, q, 8);
  const lot = lotOf(r);
  const books = booksOf(r);
  const step = jump ? ROOM_JUMP : r.auction!.settings.increment;
  const teams = d.draftOrder.map((id) => ({ id, name: r.fshort.get(id) ?? "Team" }));
  const player = lot?.playerId ? r.poolById.get(lot.playerId)?.name ?? null : null;
  const head = roomEntryHead({ status: d.status, lot, player, names: r.fname, short: r.fshort, firstTeam: d.draftOrder[0] ?? null });
  const bids = roomBidButtons(teams, d.status === "active" ? lot : null, books, step);
  const undoNo = lastSale(r.auction!.selections);
  const live = d.status !== "complete";
  const run = async (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await fn(); r.refresh(); } finally { setBusy(false); } };
  const nominate = (p: { id: string; name: string }) => run(async () => {
    const out = await r.act("POST", `/api/hosted/drafts/${d.id}/nominate`, { playerId: p.id, bid: r.auction!.settings.minBid, lotNo: lot?.lotNo });
    if (out) setQ("");
  });
  const bid = (fid: string, amount: number) => run(() => r.act("POST", `/api/hosted/drafts/${d.id}/bid`, { franchiseId: fid, max: amount, lotNo: lot?.lotNo, playerId: lot?.playerId }));
  const sold = () => run(() => r.act("POST", `/api/hosted/drafts/${d.id}/sold`, { lotNo: lot?.lotNo, playerId: lot?.playerId }));
  const undo = () => run(() => r.act("POST", `/api/hosted/drafts/${d.id}/undo`, { pickNo: undoNo }));
  const canSell = roomCanSell(d.status, lot);
  return (
    <div className="text-[13px] leading-[1.35] text-[#132339] dark:text-foreground" data-testid="auction-room-panel">
      <div className={`rounded-md px-3 py-2.5 text-[16px] font-bold ${head.live ? "bg-[#E3F1DA] text-[#2F6418] dark:bg-primary/15 dark:text-primary" : "bg-[#F3F5F7] text-[#42546E] dark:bg-muted dark:text-muted-foreground"}`} data-testid="auction-entry-head">{head.text}</div>
      <div className={`mt-3 flex items-start gap-4 ${compact ? "flex-col" : ""}`}>
        {live && (
          <div className="min-w-0 flex-1 basis-0 self-stretch">
            <label className="flex flex-col gap-1 font-semibold">Nominate a Player
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a few letters of a name" className="rounded-md border-[1.5px] border-[#B6BFC9] px-3 py-2.5 text-[15px] font-normal dark:border-border dark:bg-background" data-testid="auction-search" />
            </label>
            <div className="mt-2 flex flex-col gap-1">
              {results.map((p) => (
                <button key={p.id} type="button" disabled={busy} onClick={() => void nominate(p)} className={RESULT} data-testid="auction-result">
                  <span className={`w-[30px] font-bold ${MUTED}`}>{p.rank || ""}</span>
                  <span className="flex-1 font-semibold">{p.name}</span>
                  <span className={MUTED}>{metaOf(p)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={compact ? "w-full" : "w-[360px] flex-none"}>
          <div className="font-semibold">Bids in the Room</div>
          <div className={`mb-1.5 mt-0.5 text-[12px] ${MUTED}`}>{roomBidHelp(r.auction!.settings.increment)}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {bids.map((b) => (
              <button key={b.id} type="button" disabled={!b.can || busy} onClick={() => void bid(b.id, b.amount)} data-testid="auction-bid"
                className={`rounded-md px-1.5 py-[9px] font-bold ${b.can ? "border-[1.5px] border-[#1C3354] bg-white text-[#1C3354] dark:border-primary dark:bg-card dark:text-primary" : "border-[1.5px] border-[#E2E6E9] bg-[#F3F5F7] text-[#A3AFBF] dark:border-border dark:bg-muted dark:text-muted-foreground"}`}>{b.label}</button>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            <button type="button" onClick={() => setJump((x) => !x)} aria-pressed={jump} className={jump ? SEG_ON : SEG_OFF} data-testid="auction-jump">{ROOM_JUMP_LABEL}</button>
            <button type="button" onClick={() => void sold()} disabled={!canSell || busy} className={`rounded-md border-0 p-2.5 font-extrabold text-white ${canSell ? "bg-[#498A28]" : "bg-[#498A28]/50"}`} data-testid="auction-sold">Sold</button>
            <button type="button" onClick={() => void undo()} disabled={undoNo == null || busy} className="rounded-md border-[1.5px] border-[#B6BFC9] bg-white p-2.5 font-semibold disabled:opacity-50 dark:border-border dark:bg-card" data-testid="auction-undo">Undo Sale</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a manager sees and sends in an auction held in the room: the phone's view, his bid and his nomination. */
function useAuctionBidder(r: Room) {
  const d = r.d!;
  const mine = r.data!.myFranchiseId!;
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const lot = lotOf(r);
  const commishOnly = roomSettingsOf(draftOptionsOf(d).room).source === "commish";
  const view = auctionPhoneView({
    mine, names: r.fshort, myName: r.fname.get(mine) ?? null, status: d.status, lot, player: lot?.playerId ? r.poolById.get(lot.playerId)?.name ?? null : null,
    books: booksOf(r), spots: r.auction!.spots, increment: r.auction!.settings.increment, commishOnly,
  });
  const results = useSearch(r, q, 5);
  const run = async (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await fn(); r.refresh(); } finally { setBusy(false); } };
  const bid = () => run(() => r.act("POST", `/api/hosted/drafts/${d.id}/bid`, { max: view.bidAmount, lotNo: lot?.lotNo, playerId: lot?.playerId }));
  const nominate = (p: { id: string }) => run(async () => {
    const out = await r.act("POST", `/api/hosted/drafts/${d.id}/nominate`, { playerId: p.id, bid: r.auction!.settings.minBid, lotNo: lot?.lotNo });
    if (out) setQ("");
  });
  return { view, q, setQ, busy, results, bid, nominate };
}

/** A manager's phone in an auction held in the room. */
export function AuctionPhoneScreen({ r, backHref, onFullRoom }: { r: Room; backHref?: string; onFullRoom?: () => void }) {
  const b = useAuctionBidder(r);
  const mine = r.data!.myFranchiseId!;
  const soft = useMemo(() => {
    const color = franchiseColors(r.data!.franchises).get(mine);
    return color ? franchiseSoftColors(color) : null;
  }, [r.data, mine]);
  const view = b.view;
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-[480px] flex-col bg-[#F3F5F7] text-[14px] text-[#132339] dark:bg-background dark:text-foreground" data-testid="auction-phone">
      <div className="bg-[#0F1F33] px-[18px] pb-2.5 pt-[18px] text-white">
        <div className="flex items-center justify-between gap-2 text-[12px] text-[#C9D3E0]">
          <span>{r.data?.league?.name}</span>
          <span className="flex gap-3">
            {onFullRoom && <button type="button" onClick={onFullRoom} className="font-semibold text-[#C9D3E0] underline">Board and Chat</button>}
            {backHref && <Link href={backHref} className="font-semibold text-[#C9D3E0] underline">League</Link>}
          </span>
        </div>
        <div className={`${BEBAS} text-[24px] leading-[1.05]`}>{view.head}</div>
      </div>
      <div className="px-[18px] py-2 text-[14px] font-extrabold" style={soft ? { background: soft.bg, color: soft.fg, boxShadow: `inset 0 -1px 0 ${soft.line}` } : undefined}>{view.team}</div>
      {view.mode === "msg" ? (
        <div className="p-3.5">
          <div className="rounded-[10px] border border-[#D5DBE2] bg-white p-4 dark:border-border dark:bg-card">
            <div className={`${BEBAS} text-[28px] leading-none`}>{view.msgTitle}</div>
            <div className="mt-1.5 text-[15px] text-[#42546E] dark:text-muted-foreground">{view.msg}</div>
          </div>
        </div>
      ) : <AuctionBidBody b={b} />}
    </div>
  );
}

/** The manager's bid card on a computer: the phone's lot, money, Bid button and nomination, without the phone's frame. */
export function AuctionBidCard({ r }: { r: Room }) {
  const b = useAuctionBidder(r);
  if (b.view.mode === "msg") return <div className="px-5 py-3 text-[13px]"><b>{b.view.msgTitle}</b> <span className={MUTED}>{b.view.msg}</span></div>;
  return <div className="text-[14px] text-[#132339] dark:text-foreground"><AuctionBidBody b={b} /></div>;
}

function AuctionBidBody({ b }: { b: ReturnType<typeof useAuctionBidder> }) {
  const { view, q, setQ, busy, results, bid, nominate } = b;
  return (
        <div className="flex flex-col gap-2.5 px-3.5 py-3">
          <div className="rounded-lg border border-[#D5DBE2] bg-white px-3 py-2.5 dark:border-border dark:bg-card">
            <div className={`text-[12px] font-bold ${MUTED}`}>Up for Bid</div>
            <div className={`${BEBAS} text-[30px] leading-none`} data-testid="auction-phone-lot">{view.lot}</div>
            <div className="mt-0.5 text-[15px] font-bold">{view.lotLine}</div>
          </div>
          <div className="text-[14px] font-bold" data-testid="auction-phone-money">{view.money}</div>
          <button type="button" onClick={() => void bid()} disabled={!view.canBid || busy} aria-busy={busy || undefined} data-testid="auction-phone-bid"
            className={`rounded-lg border-0 p-3.5 text-[18px] font-extrabold ${view.canBid ? "bg-[#498A28] text-white" : "bg-[#E2E6E9] text-[#8A99AD] dark:bg-muted dark:text-muted-foreground"}`}>{view.bidLabel}</button>
          {view.nominate && (
            <div className="flex flex-col gap-1.5">
              <div className="font-extrabold">Your Turn to Nominate</div>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search players" aria-label="Search players to nominate" className="rounded-lg border-[1.5px] border-[#B6BFC9] bg-white px-[11px] py-[9px] text-[15px] dark:border-border dark:bg-background" />
              {results.map((p) => (
                <button key={p.id} type="button" disabled={busy} onClick={() => void nominate(p)} className="flex items-center gap-2 rounded-lg border border-[#E2E6E9] bg-white px-2.5 py-2 text-left text-[14px] dark:border-border dark:bg-card" data-testid="auction-phone-nominate">
                  <span className="flex-1 font-bold">{p.name}</span>
                  <span className={`text-[12px] ${MUTED}`}>{metaOf(p)}</span>
                </button>
              ))}
            </div>
          )}
          <div className={`text-[12px] ${MUTED}`}>{view.note}</div>
        </div>
  );
}
