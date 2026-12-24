/**
 * The add and claim flow for the Players tab, shared by the phone list and the desktop table (moved here
 * unchanged from AvailablePlayers, Sep 27 2026). Add or Claim goes to My Team to pick the drop when the
 * shell passes `onAddViaTeam`, else a confirmation sheet opens. Adds are optimistic (#2281).
 * `off` (a synced league's board, whose adds are made on the host): no hosted reads and no add.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { takePending } from "./pending";
import { useOptimisticAction } from "./useOptimisticAction";
import { isFreeAgentBoardKey, takeFromBoard } from "./optimistic";
import { invalidateLeague } from "./leagueKeys";
import { ConfirmMoveSheet } from "./ConfirmSheet";
import { AddPlayerSheet } from "./AddPlayerSheet";
import { dropNoteFor, queuedWhen, moveReceipt, claimReceipt, type AddViaTeam } from "./AddFromTeam";
import { fromBoardRow, fromRosterRow } from "./PlayerMoveCard";
import type { PickupRule } from "@shared/hosted/salaryCost";
import { rowClaimSystem } from "@shared/hosted/waivers";
import { moveBudgetLine } from "@shared/hosted/rules";

export type RosterInfo = { count: number; max: number; movesOpen: boolean; addsClosed?: string | null; budget?: { weekUsed: number; seasonUsed: number; weekLeft: number | null; seasonLeft: number | null; weeklyLimit: number; seasonLimit: number; reason?: string | null; /** The period the weekly counts are for, in words ("this week", "today"; server legality.ts moveBudget). */ thisPeriod?: string } | null } | null;
export type WaiverInfo = { mode: string; nextRunAt: string | null; minBid: number; postDropDays: number | null; freeAgents?: string; addEffective?: string; effectiveOn?: string | null; requireDrop?: boolean;
  /** How a free agent is acquired right now and the system that decides a claim on one (the server's acquisitionOf). */
  freeAgentsNow?: { how: string; system: string } | null;
  /** The open pickups window, where the league runs one. */
  openPickups?: { open: boolean; closesAt: string | null; nextOpensAt: string | null; line: string | null } | null } | null;

export function usePlayerAdds({ leagueId, data, list, onAddViaTeam, off = false, onPage = false }: { leagueId: string; data: any; list: any[]; onAddViaTeam?: (a: AddViaTeam) => void; off?: boolean;
  /** The desktop Players tab in its frame: the add opens a sheet here, with My Team one link away (AddPlayerSheet). */ onPage?: boolean }) {
  const { toast } = useToast();
  // Add a free agent: the gutter button opens a confirmation sheet; the sheet refuses when the
  // roster is at its ceiling unless a drop is chosen. My roster (for the drop picker) loads when the sheet opens.
  const roster = data?.roster as RosterInfo;
  // The commissioner's add limits: the engines refuse an add or claim past them,
  // so the board greys the control first and says what is left. Claims count when they are awarded.
  const budget = roster?.budget ?? null;
  // Off-Season Mode: free agent adds closed by the commissioner grey the control the same way.
  // The limit sentence is the engine's own (moveAllowance via moveBudget), so the board and the refusal read the same.
  const limitReason = roster?.addsClosed ? roster.addsClosed : budget?.reason ?? null;
  // In the league's period's words (rules.ts moveBudgetLine over the server's thisPeriod).
  const budgetCounts = !limitReason ? moveBudgetLine(budget, "adds") : null;
  const budgetLine = budgetCounts ? `${budgetCounts}.` : null;
  const [adding, setAdding] = useState<any | null>(null);
  const [via, setVia] = useState<AddViaTeam | null>(null);
  // Hardening plan 4.5: the claim sheet knows what this week's claims already cost.
  const wv = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/waivers`], staleTime: 30_000, enabled: !off });
  const myPending: any[] = (wv.data?.claims ?? []).filter((c: any) => c.status === "pending" && c.franchiseId === wv.data?.mine);
  // What the team has left to bid, from the waivers payload (the server's faabRemaining: FAAB, or in a contract league
  // its cap room, as bidLimit says), beside the bid.
  const faabRemaining: number | null = wv.data?.faabRemaining ?? null;
  const bidLimit = wv.data?.bidLimit;
  // Show Pending High Bids: the server sends null when the league keeps bids blind.
  const highBidOf = (id: string | undefined) => (wv.data?.highBids ? wv.data.highBids[id ?? ""] ?? null : undefined);
  const [dropId, setDropId] = useState<string | null>(null);
  const [bid, setBid] = useState<number>(0);
  const contract = (data?.contract ?? null) as PickupRule | null;
  const waivers = data?.waivers as WaiverInfo;
  // A claim league that adds free agents at once only claims players inside the post-drop hold. The server
  // says how a free agent is acquired right now (open pickups after the run, Nov 17 2026), and which system decides a
  // claim on him; a player on waivers goes by the waiver mode.
  const claimSystemFor = (p: any): string | null => (waivers ? rowClaimSystem(waivers.mode, waivers.freeAgentsNow, p?.waiversUntil) : null);
  const claimFor = (p: any) => claimSystemFor(p) != null;
  const mine = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/team-day`], enabled: !!adding || !!via });
  const myPlayers: any[] = [...(mine.data?.hitters ?? []), ...(mine.data?.pitchers ?? [])];
  // Speed pass: an add that lands now leaves the free-agent lists on the tap and the sheet closes;
  // a claim, or an add that waits for midnight, keeps the player listed. A refusal puts him back and says why.
  const addMove = useOptimisticAction<{ p: any; dropId: string | null; dropName: string | null; dropRow: any | null; claim: boolean; bid: number }, any>({
    run: async (v) => { const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/move`, { add: v.p.id, drop: v.dropId, bid: v.claim ? v.bid : undefined }); return res.json().catch(() => ({})); },
    patches: (v) => (v.claim || v.p.locked ? [] : [{ match: isFreeAgentBoardKey(`/api/hosted/leagues/${leagueId}`), patch: (old) => takeFromBoard(old, v.p.id, !!v.dropId) }]),
    settle: (c) => invalidateLeague(c, leagueId),
    errorTitle: "Not added",
    onSuccess: (j, v) => {
      if (j?.claimed && j.instant) toast({ title: `Added ${v.p.name}`, description: `He joins your roster ${queuedWhen(j.joinsOn)}${v.dropId ? `, and ${v.dropName ?? "the drop"} goes then. ${dropNoteFor(waivers?.postDropDays, { effectiveOn: j.joinsOn, deferred: true, name: v.dropName }) ?? ""}` : "."}`.trim() });
      else if (j?.claimed) toast(claimReceipt(v.p.name, j.processAt ?? null));
      else toast(moveReceipt({ add: fromBoardRow(v.p), addedSlot: j?.addedSlot, drop: v.dropRow ? fromRosterRow(v.dropRow) : null, dropNote: v.dropRow ? dropNoteFor(waivers?.postDropDays, { name: v.dropRow.name }) : null }));
    },
    exclusive: true,
  });
  const confirmAdd = async () => {
    const dropRow = myPlayers.find((p) => p.playerId === dropId) ?? null;
    const fired = addMove.fire({ p: adding, dropId, dropName: dropRow?.name ?? null, dropRow, claim: claimFor(adding), bid });
    if (fired) { setAdding(null); setDropId(null); }
  };
  const canAdd = !off && !!roster?.movesOpen;
  // Add or Claim: to My Team to pick the drop in the roster's own format, else the confirmation sheet.
  const startAdd = (p: any) => {
    if (onAddViaTeam) {
      (onPage ? setVia : onAddViaTeam)({
        add: fromBoardRow(p),
        claim: claimFor(p) && waivers ? { mode: claimSystemFor(p) ?? waivers.mode, nextRunAt: p?.claimRunsAt ?? waivers.nextRunAt, minBid: waivers.minBid, faabRemaining, bidLimit, pendingCount: myPending.length, pendingBids: myPending.reduce((s: number, c: any) => s + Number(c.bid ?? 0), 0), highBid: highBidOf(p?.id) } : null,
        contract,
        effective: waivers?.addEffective === "next_day" ? "next_day" : "same_day",
        effectiveOn: waivers?.effectiveOn ?? null,
        addLocked: !!p.locked,
        postDropDays: waivers?.postDropDays ?? null,
        dropRequired: !!waivers?.requireDrop,
      });
      return;
    }
    setAdding(p); setDropId(null); setBid(waivers?.minBid ?? 0);
  };
  // Hardening plan 4.1: the player card hands an add over; it opens once the pool is in.
  useEffect(() => {
    if (off || !list.length) return;
    const pend = takePending("add");
    if (!pend) return;
    const p = list.find((x: any) => x.id === pend.playerId);
    if (p) { startAdd(p); return; }
    // The board is paged on the server: a player off this page is asked for by id.
    void apiRequest("GET", `/api/hosted/leagues/${leagueId}/fun/available?id=${encodeURIComponent(pend.playerId)}`)
      .then((r) => r.json()).then((j) => { const hit = j?.players?.[0]; if (hit) startAdd(hit); }).catch(() => { /* the card's add stays a tap away */ });
  }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const sheet = via ? (
    <AddPlayerSheet key={via.add.id} leagueId={leagueId} adding={via} roster={{ count: roster?.count ?? 0, max: roster?.max ?? 0 }} players={myPlayers} loading={mine.isLoading}
      onPickOnTeam={onAddViaTeam ? () => { setVia(null); onAddViaTeam(via); } : undefined} onClose={() => setVia(null)} />
  ) : adding ? (
    <ConfirmMoveSheet leagueId={leagueId} add={fromBoardRow(adding)}
      drop={dropId ? (() => { const d = myPlayers.find((p) => p.playerId === dropId); return d ? fromRosterRow(d) : null; })() : null}
      roster={{ count: roster?.count ?? 0, max: roster?.max ?? 0 }}
      dropRequired={!!waivers?.requireDrop}
      dropOptions={myPlayers.filter((p) => !p.locked && !p.cantDrop).map((p) => ({ id: p.playerId, name: p.name, team: p.team, positions: p.positions }))}
      dropNote={dropId && !claimFor(adding) ? dropNoteFor(waivers?.postDropDays, { effectiveOn: waivers?.effectiveOn ?? null, deferred: waivers?.addEffective === "next_day" }) : null}
      claim={claimFor(adding) && waivers ? { mode: claimSystemFor(adding) ?? waivers.mode, nextRunAt: adding?.claimRunsAt ?? waivers.nextRunAt, minBid: waivers.minBid, faabRemaining, bidLimit, onBidChange: setBid, pendingCount: myPending.length, pendingBids: myPending.reduce((s: number, c: any) => s + Number(c.bid ?? 0), 0), highBid: highBidOf(adding?.id) } : null}
      contract={contract}
      onDropChange={setDropId} onConfirm={confirmAdd} onClose={() => { setAdding(null); setDropId(null); }} />
  ) : null;
  return { roster, budget, limitReason, budgetLine, waivers, claimFor, canAdd, startAdd, sheet };
}
