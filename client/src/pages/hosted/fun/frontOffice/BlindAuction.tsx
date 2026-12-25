/**
 * Front Office, Free-Agent Auction: the blind daily auction of a contract
 * league whose Free-Agent Auction is set to Blind Daily. Today's nomination (pick a free agent, enter a salary and years,
 * nominate), the players up for bid with the time left and this team's own bid (bid, change, withdraw), the results
 * of every lot that closed (winner, salary, years, number of bids), and every team's room to bid.
 *
 * The server does all of it (GET /api/hosted/leagues/:id/contracts/blind-auction, shared/hosted/blindAuction.ts): what
 * a team may bid, the years it may offer, whether it may nominate and why not, the time left and every sentence. This
 * prints those fields and posts the three writes. The page carries no other team's bid, so there is none to hide here.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { cn } from "@/lib/utils";
import { Empty, LoadFail, LoadingRows, PanelFoot, Seg } from "@/components/leagues/look/kit";
import type { BlindAuctionPage, BlindClosedLot, BlindMe, BlindOpenLot } from "@shared/hosted/blindAuction";
import { invalidateLeague } from "../leagueKeys";
import { Cell, GHead, GRow, HC, PhoneHead, Pn, Sub, TeamName, TryButton, foFmt, playerSub, rowTone, yrs, type FoFmt } from "./foParts";

/** The page's query key (the default query function fetches the URL). */
export const blindAuctionKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/contracts/blind-auction`;

/** A free agent as the league's player search lists him. */
export interface FreeAgent { id: string; name: string; team: string | null; positions: string[] }

/** A bid being typed: the salary as the box holds it, and the years picked. */
export interface Draft { salary: string; years: number }

interface Shared { page: BlindAuctionPage; me: BlindMe | null; f: FoFmt; busy: boolean }

const FIELD = "text-[11px] font-bold text-muted-foreground";
const BOX = "rounded-md border border-[#d5dae0] bg-background px-2 text-[13px] tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary dark:border-border";

/** A sentence inside a section, padded to the table's edge. */
function Line({ className, children }: { className?: string; children: ReactNode }) {
  return <p className={cn("m-0 py-2 text-[12px] leading-snug text-muted-foreground", "px-3.5", className)}>{children}</p>;
}

/** The two things a bid is: a starting salary and a number of years, from the lengths this team has a slot for. */
function BidFields({ s, draft, onChange, id }: { s: Shared; draft: Draft; onChange: (d: Draft) => void; id: string }) {
  const { page, me, f } = s;
  if (!me) return null;
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
      <label className="block" htmlFor={`${id}-salary`}>
        <span className={cn("mb-1 block", FIELD)}>Starting Salary</span>
        <span className="flex items-center gap-1">
          <span className="text-[13px] text-muted-foreground">{page.unit}</span>
          <input id={`${id}-salary`} data-testid={`${id}-salary`} type="number" inputMode="numeric" min={page.minBid} max={me.topBid} step={1} value={draft.salary}
            onChange={(e) => onChange({ ...draft, salary: e.target.value })} className={cn(BOX, "w-[88px]", "h-11")} />
        </span>
      </label>
      <div>
        <span className={cn("mb-1 block", FIELD)}>Years</span>
        <Seg items={me.yearChoices.map((y) => ({ key: String(y), label: yrs(y), testId: `${id}-years-${y}` }))} active={String(draft.years)} onChange={(k) => onChange({ ...draft, years: Number(k) })}
          itemClassName={"min-h-[36px]"} label="Years" />
      </div>
      <div className="min-w-0 pb-0.5 text-[12px] leading-snug text-muted-foreground">
        Top Bid <b className="font-semibold text-foreground">{f.usd(me.topBid)}</b> · Open Roster Spots <b className="font-semibold text-foreground">{me.openSpots}</b>
        <span className="block">{me.slotsLine}</span>
      </div>
    </div>
  );
}

// ── Today's nomination ───────────────────────────────────────────────────────

/** The free agents a nomination can pick, by name (two letters at least): the league's player search. */
export function useFreeAgentSearch(leagueId: string, term: string, enabled: boolean) {
  return useQuery<{ players: FreeAgent[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/free-agents?auction=blind&q=${encodeURIComponent(term)}`], enabled: term.length >= 2 && enabled });
}

function Nominate({ s, leagueId, onNominate }: { s: Shared; leagueId: string; onNominate: (playerId: string, draft: Draft) => Promise<boolean> }) {
  const { page, me, busy } = s;
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<FreeAgent | null>(null);
  const [draft, setDraft] = useState<Draft>({ salary: String(page.minBid), years: 1 });
  const term = q.trim();
  const fas = useFreeAgentSearch(leagueId, term, !pick && !!me?.canNominate);
  const up = new Set(page.open.map((l) => l.playerId));
  const pad = "px-3.5";
  if (!me) return <Line>{page.help.noTeam}</Line>;
  if (!me.canNominate) {
    return (
      <div data-testid="blind-nominate-closed">
        {me.nominatedToday.map((n) => <Line key={n.lotId} className="pb-0 text-foreground">Nominated Today: <Pn id={n.playerId} name={n.name} phone /></Line>)}
        <Line>{me.nominateWhy}</Line>
      </div>
    );
  }
  const cols = "minmax(0,1fr) 96px";
  const found = fas.data?.players ?? [];
  return (
    <div data-testid="blind-nominate">
      <Line className="pb-1">{page.help.nominate}</Line>
      {!pick && (
        <>
          <div className={cn("pb-2.5", pad)}>
            <label className="block" htmlFor="blind-search">
              <span className={cn("mb-1 block", FIELD)}>Free Agent</span>
              <input id="blind-search" data-testid="blind-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Player name" autoComplete="off" className={cn(BOX, "w-full max-w-[320px]", "h-11")} />
            </label>
          </div>
          {term.length < 2 ? <Line className="pt-0">{page.help.search}</Line>
            : fas.isLoading ? <LoadingRows rows={3} />
            : found.length === 0 ? <Line className="pt-0">{page.help.noMatch}</Line>
            : found.slice(0, 8).map((p, i) => (
              <GRow key={p.id} cols={cols} phone tone={rowTone(i)}>
                <Cell l><Pn id={p.id} name={p.name} phone /><Sub team={p.team}>{playerSub({ positions: p.positions ?? [], age: null })}</Sub></Cell>
                <Cell>{up.has(p.id) ? <span className="text-[12px] text-muted-foreground">Up for Bid</span> : <TryButton phone data-testid={`blind-pick-${p.id}`} onClick={() => setPick(p)}>Pick</TryButton>}</Cell>
              </GRow>
            ))}
        </>
      )}
      {pick && (
        <div className={cn("pb-3", pad)}>
          <div className="pb-2.5"><Pn id={pick.id} name={pick.name} phone /><Sub team={pick.team}>{playerSub({ positions: pick.positions ?? [], age: null })}</Sub></div>
          <BidFields s={s} draft={draft} onChange={setDraft} id="blind-nominate" />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <TryButton state="go" phone disabled={busy} data-testid="blind-nominate-go"
              onClick={async () => { if (await onNominate(pick.id, draft)) { setPick(null); setQ(""); } }}>{busy ? "Saving" : "Nominate"}</TryButton>
            <TryButton phone disabled={busy} onClick={() => setPick(null)}>Pick Another Player</TryButton>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Up for bid ───────────────────────────────────────────────────────────────

interface OpenProps { s: Shared; editing: string | null; draft: Draft; setDraft: (d: Draft) => void; onEdit: (lot: BlindOpenLot | null) => void; onSave: (lot: BlindOpenLot) => void; onWithdraw: (lot: BlindOpenLot) => void }

/** What this team can do on a lot: bid, change or withdraw, or the sentence that says bidding is closed. */
function LotActions({ lot, p }: { lot: BlindOpenLot; p: OpenProps }) {
  const { page, me, busy } = p.s;
  if (!lot.biddable) return <Sub wrap>{page.help.closing}</Sub>;
  if (!me) return null;
  if (!lot.myBid) return <TryButton state="go" phone disabled={busy || !!me.bidWhy} title={me.bidWhy ?? undefined} data-testid={`blind-bid-${lot.lotId}`} onClick={() => p.onEdit(lot)}>Bid</TryButton>;
  return (
    <span className="grid w-full grid-cols-2 gap-1.5">
      <TryButton phone disabled={busy} data-testid={`blind-change-${lot.lotId}`} onClick={() => p.onEdit(lot)}>Change</TryButton>
      {lot.myBid.canWithdraw && <TryButton phone disabled={busy} data-testid={`blind-withdraw-${lot.lotId}`} onClick={() => p.onWithdraw(lot)}>Withdraw</TryButton>}
    </span>
  );
}

/** The bid form under a lot's row. */
function LotForm({ lot, p }: { lot: BlindOpenLot; p: OpenProps }) {
  const { page, busy } = p.s;
  return (
    <div className="border-b border-border/70 bg-[#f6f8fa] py-3 dark:bg-muted/40 px-3.5" data-testid={`blind-form-${lot.lotId}`}>
      <BidFields s={p.s} draft={p.draft} onChange={p.setDraft} id={`blind-lot-${lot.lotId}`} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <TryButton state="go" phone disabled={busy} data-testid={`blind-save-${lot.lotId}`} onClick={() => p.onSave(lot)}>{busy ? "Saving" : lot.myBid ? "Save My Bid" : "Place My Bid"}</TryButton>
        <TryButton phone disabled={busy} onClick={() => p.onEdit(null)}>Cancel</TryButton>
      </div>
      <p className="m-0 mt-2.5 text-[11.5px] leading-snug text-muted-foreground">{page.help.bid}{lot.myBid?.keepWhy ? ` ${lot.myBid.keepWhy}` : ""}</p>
    </div>
  );
}

function OpenLots(p: OpenProps) {
  const { page, me, f } = p.s;
  if (page.open.length === 0) return <Empty className="px-3.5 py-4">{page.help.openEmpty}</Empty>;
  // The bid and, under it, what it is worth when the lot is won (the server's blindBidValue).
  const myBid = (lot: BlindOpenLot) => (lot.myBid
    ? <><b className="font-semibold">{lot.myBid.line}</b><Sub wrap>Bid Value {f.usd(lot.myBid.value)}</Sub></>
    : <span className="text-muted-foreground">No Bid</span>);
  const cols = "minmax(0,1fr) 132px";
  return (
    <div data-testid="blind-open">
      {me?.bidWhy && <Line>{me.bidWhy}</Line>}
      <GHead phone cols={cols}><HC l>Player</HC><HC>Time Left</HC></GHead>
      {page.open.map((lot, i) => (
        <div key={lot.lotId}>
          <GRow phone cols={cols} tone={rowTone(i, lot.nominatedBy.mine)} className="border-b-0">
            <Cell l><Pn id={lot.playerId} name={lot.name} phone /><Sub team={lot.mlbTeam}>{playerSub(lot)}</Sub><Sub wrap>Nominated by {lot.nominatedBy.name}</Sub></Cell>
            <Cell b>{lot.timeLeft}<Sub wrap>{lot.closesText}</Sub></Cell>
          </GRow>
          <div className={cn("border-b border-border/70 px-3.5 pb-2.5", rowTone(i, lot.nominatedBy.mine) === "alt" && "bg-card")}>
            <div className="pb-2 text-[12.5px]">My Bid: {myBid(lot)}</div>
            {p.editing !== lot.lotId && <LotActions lot={lot} p={p} />}
          </div>
          {p.editing === lot.lotId && <LotForm lot={lot} p={p} />}
        </div>
      ))}
    </div>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────

function ClosedLots({ s }: { s: Shared }) {
  const { page, f } = s;
  if (page.closed.length === 0) return <Empty className="px-3.5 py-4">{page.help.closedEmpty}</Empty>;
  const winner = (lot: BlindClosedLot) => (lot.winner ? <TeamName mine={lot.winner.mine}>{lot.winner.name}</TeamName> : <span className="text-muted-foreground">No Valid Bid</span>);
  const cols = "minmax(0,1fr) 62px 46px";
  return (
    <div data-testid="blind-closed">
      <GHead phone cols={cols}><HC l>Player</HC><HC>Salary</HC><HC>Years</HC></GHead>
      {page.closed.map((lot, i) => (
        <GRow key={lot.lotId} phone cols={cols} tone={rowTone(i, !!lot.winner?.mine)}>
          <Cell l>
            <Pn id={lot.playerId} name={lot.name} phone /><Sub team={lot.mlbTeam}>{playerSub(lot)}</Sub>
            <Sub wrap>{winner(lot)} · {lot.bidsText} · {lot.closedText}</Sub>
            {lot.myLine && <Sub wrap>{lot.myLine}</Sub>}
          </Cell>
          <Cell b>{f.usd(lot.price)}</Cell>
          <Cell>{lot.years ?? "-"}</Cell>
        </GRow>
      ))}
    </div>
  );
}

// ── Who can bid, and how it works ────────────────────────────────────────────

function WhoCanBid({ s }: { s: Shared }) {
  const { page, f } = s;
  const cols = "minmax(0,1fr) 62px 46px 62px";
  return (
    <div data-testid="blind-teams">
      <GHead phone cols={cols}><HC l>Team</HC><HC>Room</HC><HC>Spots</HC><HC>Top Bid</HC></GHead>
      {page.teams.map((t, i) => (
        <GRow key={t.franchiseId} phone cols={cols} tone={rowTone(i, t.mine)}>
          <Cell l><TeamName mine={t.mine}>{t.name}</TeamName></Cell>
          <Cell b>{f.usd(t.room)}</Cell>
          <Cell>{t.openSpots}</Cell>
          <Cell>{f.usd(t.topBid)}</Cell>
        </GRow>
      ))}
      <PanelFoot className="px-3.5">{page.help.teams}</PanelFoot>
    </div>
  );
}

function Rules({ s }: { s: Shared }) {
  const { page } = s;
  return (
    <ul className="m-0 list-none space-y-1.5 pb-3.5 pt-1 text-[12px] leading-snug text-muted-foreground px-3.5" data-testid="blind-rules">
      {page.rules.map((line) => <li key={line}>{line}</li>)}
    </ul>
  );
}

// ── The view ─────────────────────────────────────────────────────────────────

/**
 * The auction's read and its three writes (nominate, bid or change, withdraw), with the bid being typed: what the view
 * below, the desktop's (./contract/AuctionDesk) and the hosted phone screen (pages/hosted/phone/screens/frontOffice/AuctionScreen.tsx) all run.
 */
export function useBlindAuction(leagueId: string) {
  const key = blindAuctionKey(leagueId);
  // The time left on each lot is the server's; a fresh read every minute keeps it honest while the page is open.
  const query = useQuery<BlindAuctionPage>({ queryKey: [key], refetchInterval: 60_000 });
  const page = query.data;
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ salary: "", years: 1 });
  const write = async (path: string, body: Record<string, unknown>, said: (j: { name: string; bid: string | null }) => { title: string; description?: string }, league = false): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `${key}/${path}`, body);
      toast(said(await r.json()));
      await qc.invalidateQueries({ queryKey: [key] });
      if (league) void invalidateLeague(qc, leagueId);
      return true;
    } catch (e) {
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
      return false;
    } finally { setBusy(false); }
  };
  const bidOf = (d: Draft) => ({ salary: Number(d.salary), years: d.years });
  // A nomination posts a line to the league chat, so the league's other reads are refreshed with it.
  const onNominate = (playerId: string, d: Draft) => write("nominate", { playerId, ...bidOf(d) }, (j) => ({ title: `${j.name} nominated`, description: j.bid ? `Your bid: ${j.bid}.` : undefined }), true);
  const onEdit = (lot: BlindOpenLot | null) => {
    setEditing(lot?.lotId ?? null);
    if (lot) setDraft({ salary: String(lot.myBid?.salary ?? page?.minBid ?? ""), years: lot.myBid?.years ?? 1 });
  };
  const onSave = async (lot: BlindOpenLot) => { if (await write("bid", { lotId: lot.lotId, ...bidOf(draft) }, (j) => ({ title: "Bid saved", description: j.bid ? `${j.name}: ${j.bid}.` : undefined }))) setEditing(null); };
  const onWithdraw = (lot: BlindOpenLot) => write("bid", { lotId: lot.lotId, withdraw: true }, (j) => ({ title: "Bid withdrawn", description: j.name }));
  return { query, page, busy, editing, draft, setDraft, onNominate, onEdit, onSave, onWithdraw };
}

/** The Free-Agent Auction view of the Front Office on the phone. */
export function BlindAuctionPhone({ leagueId }: { leagueId: string }) {
  const a = useBlindAuction(leagueId);
  const { page, busy, editing, draft, setDraft, onNominate, onEdit, onSave } = a;
  const { isLoading, error, refetch } = a.query;
  if (isLoading) return <LoadingRows rows={6} tall />;
  if (error || !page) return <LoadFail what="The Free-Agent Auction" onRetry={() => { void refetch(); }} />;
  // A league whose auction is live, or whose auction tables are not in place yet: the server's one sentence.
  if (!page.on || !page.ready) return <div data-testid="blind-auction"><Empty>{page.line}</Empty></div>;

  const s: Shared = { page, me: page.me, f: foFmt(page.unit), busy };
  const onWithdraw = (lot: BlindOpenLot) => { void a.onWithdraw(lot); };
  const open: OpenProps = { s, editing, draft, setDraft, onEdit, onSave, onWithdraw };

  return (
    <div data-testid="blind-auction">
      <PhoneHead>{page.title}</PhoneHead>
      <Line className="pt-0">{page.line}</Line>
      {page.state === "open" && <><PhoneHead>Today's Nomination</PhoneHead><Nominate s={s} leagueId={leagueId} onNominate={onNominate} /></>}
      <PhoneHead>Up for Bid</PhoneHead>
      <OpenLots {...open} />
      <PhoneHead>Results</PhoneHead>
      <ClosedLots s={s} />
      <PhoneHead>Who Can Bid</PhoneHead>
      <WhoCanBid s={s} />
      <PhoneHead>How It Works</PhoneHead>
      <Rules s={s} />
    </div>
  );
}
