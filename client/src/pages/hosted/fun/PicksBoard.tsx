/**
 * Draft Picks card:
 * every team has a color, and two views share it. By Team (the default) is one
 * card per team with its picks by round as chips in the ORIGINAL team's color.
 * Board lays the draft out round by round, picks 1 to N in row one, N+1 to 2N
 * in row two, each cell in the HOLDER's color. The viewer's picks carry a navy
 * ring. Rounds after the last traded one collapse to a line, since every team
 * holds its own pick there. The order is provisional until the commissioner
 * sets it (worst record first, or the league's draft positions before standings
 * exist). League tab card on desktop; the Draft Picks screen on the phone.
 *
 * Keeper and Dynasty Values, Phase 3: in a league whose keepers cost a round
 * (`roundValues`), every pick carries its Round Value ("Rd 4 · $17.9" in the league's team count) and the coming
 * draft's picks a team's keepers will use carry a Keeper tag, seated the way the draft seats them (a traded pick moves
 * a keeper to the next round the team holds), so a pick trade shows what it does to a keeper. Both come from GET
 * /keeper-outlook?view=picks (shared/hosted/keeperBoards.ts picksKeeper).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Segmented, SmallButton } from "./AppShell";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "./Sheet";
import { franchiseColors, franchiseAbbr, franchiseSoftColors } from "@shared/hosted/franchiseColors";
import { boardRounds, boardsWithPicks, noPicksNote, orderNote as orderNoteOf, pickCardOrder, pickIsKept, pickNumber, pickValueTotalLabel, pickValueTotals, shownRounds, type SeasonBoard, type PickCell } from "@shared/hosted/pickBoard";
import { PENDING_CONDITIONS_TITLE, pendingConditionRest } from "@shared/hosted/pickConditions";
import type { PicksKeeperPayload } from "@shared/hosted/keeperBoards";
import { KeeperTag, PickChipGrid } from "@/components/leagues/picks/PickChipGrid";

interface Fr { id: string; name: string; abbrev?: string | null; draftPosition?: number | null; manager?: string | null }

/** A pick as a chip in the holder's color, softened to the
 *  Board's pale wash with same-hue text and a light edge.
 */
function Chip({ color, label, mine = false, wide = false, size = 24, title, keeper = false }: { color: string; label: string; mine?: boolean; wide?: boolean; size?: number; title?: string; /** A pick the team's keepers will use: a ring in the chip's own text color inside it. */ keeper?: boolean }) {
  const sc = franchiseSoftColors(color);
  return (
    <span title={title} className={`inline-flex shrink-0 items-center justify-center rounded-[5px] font-bold leading-none ${mine ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""} ${wide ? "w-11" : "px-1.5"}`}
      style={{ height: size, minWidth: wide ? 44 : 30, fontSize: size >= 28 ? 12 : 11, background: sc.bg, color: sc.fg, boxShadow: `inset 0 0 0 ${keeper ? 2 : 1}px ${keeper ? sc.fg : sc.line}` }} data-keeper={keeper ? "true" : undefined}>{label}</span>
  );
}

/** A team's color key square, in the soft wash the chips use. */
function Swatch({ color }: { color: string }) { const sc = franchiseSoftColors(color); return <span className="inline-block h-3 w-3 shrink-0 rounded-[3px]" style={{ background: sc.bg, boxShadow: `inset 0 0 0 1px ${sc.fg}` }} />; }

/** The commissioner's hand on a pick condition (Trade engine plan 6.2): landed, did not, or clear. */
export function usePickSettle(leagueId: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return async (pickId: string, index: number, outcome: string) => {
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/picks/${pickId}/resolve`, { index, outcome }); toast({ title: outcome === "clear" ? "Condition cleared" : "Condition settled" }); qc.invalidateQueries({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/conditions`] }); qc.invalidateQueries({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`] }); }
    catch (e) { toast({ title: "Could not settle", description: errMsg(e), variant: "destructive" }); }
  };
}

/** The commissioner's three answers to one waiting condition; nothing for a swap right, which has no condition to settle. */
export function PickSettleButtons({ c, settle }: { c: { pickId: string; index: number }; settle: ReturnType<typeof usePickSettle> }) {
  if (!(c.index >= 0)) return null;
  return (
    <span className="flex gap-1">
      <SmallButton size="xs" variant="outline" onClick={() => settle(c.pickId, c.index, "met")}>Landed</SmallButton>
      <SmallButton size="xs" variant="outline" onClick={() => settle(c.pickId, c.index, "unmet")}>Did Not</SmallButton>
      <SmallButton size="xs" variant="ghost" onClick={() => settle(c.pickId, c.index, "clear")}>Clear</SmallButton>
    </span>
  );
}

/** Board or By Team. The Board is what he looks for first; the last choice is remembered per browser and league. */
export function usePicksView(leagueId: string): ["team" | "board", (v: "team" | "board") => void] {
  const viewKey = `fr:picks-view:${leagueId}`;
  const [view, setViewState] = useState<"team" | "board">(() => { try { return localStorage.getItem(viewKey) === "team" ? "team" : "board"; } catch { return "board"; } });
  const setView = (v: "team" | "board") => { setViewState(v); try { localStorage.setItem(viewKey, v); } catch { /* private window */ } };
  return [view, setView];
}

export function PicksBoard({ leagueId, franchises, myFranchiseId, compact = false, isCommissioner = false, roundValues = false }: { leagueId: string; franchises: { id: string; name: string }[]; myFranchiseId: string | null; compact?: boolean; isCommissioner?: boolean; /** A league whose keepers cost a round: Round Value on each pick and the Keeper tags. */ roundValues?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000 });
  const kq = useQuery<PicksKeeperPayload>({ queryKey: [`/api/hosted/leagues/${leagueId}/keeper-outlook?view=picks`], enabled: roundValues, staleTime: 5 * 60_000 });
  const keep = kq.data && kq.data.available ? kq.data : null;
  // Trade engine plan 6.2: every condition and swap right, and the commissioner's hand on them.
  const conds = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/conditions`], staleTime: 60_000 });
  const settle = usePickSettle(leagueId);
  const [view, setView] = usePicksView(leagueId);
  // The Board names the team in full, or the manager instead, on a toggle.
  const nameKey = `fr:picks-names:${leagueId}`;
  const [names, setNamesState] = useState<"team" | "manager">(() => { try { return localStorage.getItem(nameKey) === "manager" ? "manager" : "team"; } catch { return "team"; } });
  const setNames = (v: "team" | "manager") => { setNamesState(v); try { localStorage.setItem(nameKey, v); } catch { /* private window */ } };
  const [seasonPick, setSeasonPick] = useState<number | null>(null);
  // Phone By Team: which teams are open (yours by default).
  const [openTeams, setOpenTeams] = useState<Record<string, boolean>>({});
  const pad = compact ? "px-4" : "px-6";
  if (!data) return null;
  const frs: Fr[] = (data.franchises?.length ? data.franchises : franchises) as Fr[];
  const colors = franchiseColors(frs);
  const color = (id: string) => colors.get(id) ?? "#4B5563";
  const fname = (id: string) => frs.find((f) => f.id === id)?.name ?? "A team";
  const abbr = (id: string) => { const f = frs.find((x) => x.id === id); return f ? franchiseAbbr(f.name, f.abbrev) : "TEAM"; };
  const anyManager = frs.some((f) => f.manager);
  /** The name a Board cell shows: the manager when the toggle says so and the seat has one, else the team. */
  const cellName = (id: string) => { const f = frs.find((x) => x.id === id); return (names === "manager" && f?.manager) || f?.name || "A team"; };
  const picks: any[] = (data.picks ?? []).filter((p: any) => !p.used);
  const boards: SeasonBoard[] = boardsWithPicks(data.boards ?? []);
  // X08: the server says whether this league trades later seasons' picks; one that redrafts every season does not.
  if (picks.length === 0 || boards.length === 0) return <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{noPicksNote(data.futurePicks)}</div>;
  const board = boards.find((b) => b.season === seasonPick) ?? boards[0];
  const teams = board.order.length || frs.length;
  // Surface 9: a pick's Round Value line, and whether a team's keepers will use it (the coming draft's board only).
  const rvOf = (round: number) => keep?.labels[round - 1] ?? null;
  const marks = keep && keep.season === board.season ? keep.marks : [];
  const kept = (c: PickCell) => pickIsKept(marks, c);
  // The rounds the keepers use show too, so a keeper's pick is never folded away.
  const shown = shownRounds(board, marks.map((m) => m.round));
  const rest = board.rounds - shown;
  const totals = pickValueTotals(picks, board.season);
  const cellsOf = (r: number) => board.cells.filter((c) => c.round === r);
  const orderNote = orderNoteOf(board.orderSource, data.basis, board.orderFrom);
  // My team first, then the rest in draft-position order (the order the colors follow).
  const cardOrder = pickCardOrder(frs, myFranchiseId);

  const keyRow = (
    <div className={`flex flex-wrap gap-x-3.5 gap-y-1.5 border-y border-border bg-muted/30 ${pad} py-2`}>
      {cardOrder.map((f) => (
        <span key={f.id} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px]">
          <Swatch color={color(f.id)} /><b>{abbr(f.id)}</b>{!compact && <span className="text-muted-foreground">{f.name}</span>}{f.id === myFranchiseId && <span className="font-bold text-primary">You</span>}
        </span>
      ))}
    </div>
  );

  const teamCard = (f: Fr) => {
    const mine = f.id === myFranchiseId;
    const held = Array.from({ length: shown }, (_, i) => cellsOf(i + 1).filter((c) => c.ownerId === f.id));
    const n = held.reduce((s, l) => s + l.length, 0);
    // Every chip on a card is the card's team's color (it holds them all); the label says where a traded pick came from.
    const chipOf = (c: PickCell) => <Chip key={`${c.round}.${c.slot}`} color={color(f.id)} label={c.originalId === f.id ? "own" : abbr(c.originalId)} wide={compact} size={compact ? 24 : 22} keeper={kept(c)}
      title={[c.traded ? `${board.season} R${c.round} from ${fname(c.originalId)}` : `${board.season} R${c.round}, own pick`, rvOf(c.round), kept(c) ? "a keeper's pick" : null].filter(Boolean).join(" · ")} />;
    return (
      <div key={f.id} className={`overflow-hidden rounded-lg border border-border ${mine ? "ring-2 ring-primary" : ""}`}>
        <div className="flex items-center gap-2 px-3 py-1.5" style={{ background: franchiseSoftColors(color(f.id)).bg, color: franchiseSoftColors(color(f.id)).fg, boxShadow: `inset 0 -1px 0 ${franchiseSoftColors(color(f.id)).line}` }}>
          <b className="min-w-0 flex-1 text-[13px] leading-tight">{f.name}</b>
          {mine && <span className="rounded px-1.5 py-px text-[11px] font-bold" style={{ background: franchiseSoftColors(color(f.id)).fg, color: franchiseSoftColors(color(f.id)).bg }}>You</span>}
          <span className="whitespace-nowrap text-[11px] font-semibold opacity-90">{n} pick{n === 1 ? "" : "s"}, R1 to R{shown}{totals.has(f.id) ? ` · ${pickValueTotalLabel(totals.get(f.id)!)}` : ""}</span>
        </div>
        <div className={`grid gap-1 px-3 py-2 ${compact ? "" : "gap-x-1.5 gap-y-2"}`} style={{ gridTemplateColumns: `repeat(${shown}, minmax(0, 1fr))` }}>
          {held.map((list, i) => (
            <div key={i} className={`flex min-w-0 flex-col gap-1 ${compact ? "items-center" : ""}`}>
              <div className="text-[10px] font-bold text-muted-foreground">R{i + 1}</div>
              {list.length ? (compact ? list.map(chipOf) : <div className="flex flex-wrap gap-1">{list.map(chipOf)}</div>) : <span className="block h-6 w-11 rounded-[5px] border border-dashed border-border" aria-label="no pick" />}
            </div>
          ))}
        </div>
      </div>
    );
  };
  /** The conditions on traded picks still waiting on a result, and the commissioner's say on one. */
  const pending: any[] = (conds.data?.items ?? []).filter((c: any) => !c.resolved);
  const settleButtons = (c: any) => isCommissioner && <PickSettleButtons c={c} settle={settle} />;

  // Phone: no sideways grid and no color key to decode. By Round lists each round's picks with the holder and
  // where a traded pick came from, written out; By Team opens your team and folds the others to one line each.
  if (compact) {
    const chipCls = (on: boolean) => `shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] font-semibold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground"}`;
    const myCount = board.cells.filter((c) => c.ownerId === myFranchiseId && c.round <= board.rounds).length;
    const pickRow = (c: PickCell, no: number, i: number, showRound = false) => {
      const mine = c.ownerId === myFranchiseId;
      return (
        <div key={`${c.round}.${c.slot}`} className={`flex items-center gap-3 border-b border-border/60 px-4 py-2 ${mine ? "bg-primary/[0.07]" : i % 2 === 1 ? "bg-secondary/[0.03]" : ""}`}>
          <span className="w-9 shrink-0 font-display text-[20px] leading-none tabular-nums text-secondary">{showRound ? `R${c.round}` : no}</span>
          <span aria-hidden><Swatch color={color(c.ownerId)} /></span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className={`text-[14px] font-semibold ${c.used ? "line-through" : ""}`}>{showRound ? `Pick ${no}` : cellName(c.ownerId)}{mine && !showRound && <span className="ml-1.5 text-[11px] font-bold text-primary">You</span>}</div>
            <div className="text-[12px] text-muted-foreground">{c.traded ? `from ${cellName(c.originalId)}` : "own pick"}{c.used ? " · used" : ""}{rvOf(c.round) ? ` · ${rvOf(c.round)}` : ""}</div>
          </div>
          {kept(c) && !c.used && <span className="shrink-0 text-muted-foreground"><KeeperTag /></span>}
        </div>
      );
    };
    const noOf = (c: PickCell) => pickNumber(c, teams);
    return (
      <div>
        <div className="flex items-center gap-2 px-4 pt-3">
          <Segmented className="flex-1" items={[{ key: "board", label: "By Round" }, { key: "team", label: "By Team" }]} value={view} onChange={setView} />
          {boards.length > 1 && <select value={board.season} onChange={(e) => setSeasonPick(Number(e.target.value))} aria-label="Season" className="h-9 rounded-md border border-border bg-background px-2 text-[13px] font-semibold">{boards.map((b) => <option key={b.season} value={b.season}>{b.season}</option>)}</select>}
        </div>
        <div className="flex items-center justify-between gap-2 px-4 pt-2 text-[12px] text-muted-foreground">
          <span><b className="font-semibold text-foreground">{board.season}</b> · {myFranchiseId ? <>you hold <b className="font-semibold text-foreground">{myCount}</b> pick{myCount === 1 ? "" : "s"}</> : `${board.rounds} rounds`}</span>
          {view === "board" && anyManager && (
            <span className="flex gap-1.5">
              <button type="button" data-no-touch-target="" aria-pressed={names === "team"} onClick={() => setNames("team")} className={chipCls(names === "team")}>Teams</button>
              <button type="button" data-no-touch-target="" aria-pressed={names === "manager"} onClick={() => setNames("manager")} className={chipCls(names === "manager")}>Managers</button>
            </span>
          )}
        </div>
        <div className="px-4 pb-1 pt-1 text-[11.5px] text-muted-foreground">{orderNote}</div>
        {keep && <div className="px-4 pb-1 text-[11.5px] text-muted-foreground" data-testid="picks-keeper-note">{keep.note}</div>}
        {pending.length > 0 && (
          <div className="mx-4 mt-2 rounded-lg border border-border px-3 py-2">
            <div className="font-display text-[18px] leading-none">{PENDING_CONDITIONS_TITLE}</div>
            {pending.map((c, i) => (
              <div key={`${c.pickId}:${c.index}:${i}`} className="grid gap-1 border-b border-border/60 py-2 text-[12.5px] last:border-b-0">
                <span><span className="font-semibold">{c.pick}</span>{pendingConditionRest(c, fname)}</span>
                {settleButtons(c)}
              </div>
            ))}
          </div>
        )}
        {view === "board" ? (
          Array.from({ length: shown }, (_, i) => i + 1).map((r) => {
            const cells = [...cellsOf(r)].sort((a, b) => a.slot - b.slot);
            const traded = cells.filter((c) => c.traded).length;
            return (
              <div key={r}>
                <div className="flex items-baseline gap-2 px-4 pb-1.5 pt-4"><span className="font-display text-[20px] leading-none">Round {r}</span><span className="text-[12px] text-muted-foreground">{traded ? `${traded} traded` : "every team holds its own"}</span></div>
                <div className="border-t border-border/60">{cells.map((c, i) => pickRow(c, noOf(c), i))}</div>
              </div>
            );
          })
        ) : (
          <div className="grid gap-2 px-4 py-3">
            {cardOrder.map((f) => {
              const held = board.cells.filter((c) => c.ownerId === f.id && c.round <= shown).sort((a, b) => a.round - b.round || a.slot - b.slot);
              const own = held.filter((c) => !c.traded).length;
              const mine = f.id === myFranchiseId;
              const open = openTeams[f.id] ?? mine;
              return (
                <div key={f.id} className={`overflow-hidden rounded-lg border ${mine ? "border-primary" : "border-border"}`}>
                  <button type="button" aria-expanded={open} onClick={() => setOpenTeams((s) => ({ ...s, [f.id]: !open }))} className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left" style={{ boxShadow: `inset 4px 0 0 ${color(f.id)}` }}>
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="text-[14px] font-semibold">{f.name}{mine && <span className="ml-1.5 text-[11px] font-bold text-primary">You</span>}</div>
                      <div className="text-[12px] text-muted-foreground">{held.length} pick{held.length === 1 ? "" : "s"} in rounds 1 to {shown}{held.length - own > 0 ? ` · ${held.length - own} acquired` : ""}{shown - (new Set(held.filter((c) => !c.traded).map((c) => c.round))).size > 0 ? ` · ${shown - (new Set(held.filter((c) => !c.traded).map((c) => c.round))).size} own traded away` : ""}</div>
                    </div>
                    <span className="text-[13px] text-muted-foreground" aria-hidden>{open ? "▴" : "▾"}</span>
                  </button>
                  {open && <div className="border-t border-border/60">{held.length ? held.map((c, i) => pickRow(c, noOf(c), i, true)) : <div className="px-4 py-2.5 text-[12.5px] text-muted-foreground">No picks in rounds 1 to {shown}.</div>}</div>}
                </div>
              );
            })}
          </div>
        )}
        {rest > 0 && <div className="mt-2 border-t border-border bg-muted/30 px-4 py-2 text-[12px] text-muted-foreground"><b className="text-foreground">Rounds {shown + 1} to {board.rounds}</b>: every team holds its own pick.</div>}
        <div className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">{data.source === "draft_position" ? "No standings yet, so team slots stand in for the order. " : ""}The commissioner can flip the order under Settings &gt; Offseason &gt; Projected Draft Order.</div>
      </div>
    );
  }

  // Desktop. The Board draws at least eight rounds (boardRounds); By Team keeps the rounds a trade or keeper reaches.
  const deskShown = view === "board" ? boardRounds(board, marks.map((m) => m.round)) : shown;
  const deskRest = board.rounds - deskShown;
  // The chip key follows the colors' own order: draft position, then name.
  const keyOrder = [...frs].sort((a, b) => (a.draftPosition ?? 1e9) - (b.draftPosition ?? 1e9) || a.name.localeCompare(b.name));

  return (
    <div>
      <div className={`flex flex-wrap items-center gap-3 ${pad} pt-3`}>
        <Segmented className="flex-1" items={[{ key: "team", label: "By Team" }, { key: "board", label: "Board" }]} value={view} onChange={setView} />
        {view === "board" && anyManager && <Segmented className={compact ? "basis-full" : "w-[220px]"} items={[{ key: "team", label: "Team Names" }, { key: "manager", label: "Managers" }]} value={names} onChange={setNames} />}
        {boards.length > 1 && <select value={board.season} onChange={(e) => setSeasonPick(Number(e.target.value))} aria-label="Season" className="h-9 rounded-md border border-border bg-background px-2 text-[13px] font-semibold">{boards.map((b) => <option key={b.season} value={b.season}>{b.season}</option>)}</select>}
      </div>
      {/* The Board carries no caption above or note below the grid: the chips and the key under them say it. */}
      {(view === "team" || keep) && (
        <div className={`${pad} pb-2 pt-2 text-[11px] text-muted-foreground`}>
          {view === "team" && <>Your team first. A chip is a pick the team holds; a traded one names the team it came from. {orderNote} Value follows the projected slot.</>}
          {keep && <span className={view === "team" ? "mt-1 block" : "block"} data-testid="picks-keeper-note">{keep.note}{view === "team" ? " A keeper's pick wears a ring inside its chip." : ""}</span>}
        </div>
      )}
      {view === "team" && keyRow}
      {pending.length > 0 && (
        <div className={`${pad} pb-2 pt-2`}>
          <div className="text-[11px] font-bold text-muted-foreground">{PENDING_CONDITIONS_TITLE}</div>
          {pending.map((c, i) => (
            <div key={`${c.pickId}:${c.index}:${i}`} className="flex flex-wrap items-center justify-between gap-2 py-1 text-[12px]">
              <span><span className="font-semibold">{c.pick}</span>{pendingConditionRest(c, fname)}</span>
              {settleButtons(c)}
            </div>
          ))}
        </div>
      )}
      {view === "team" ? (
        <div className={`grid gap-2.5 ${pad} py-3 ${compact ? "" : "xl:grid-cols-2"}`}>{cardOrder.map(teamCard)}</div>
      ) : (
        <div className={`${pad} pb-3 pt-2`}>
          {/* Compact chips in soft team colors: the chip is the team holding the
              pick, a tag names where a traded pick came from, a green ring marks yours. Eight rounds at a glance.
              */}
          <PickChipGrid board={board} rounds={deskShown} teams={teams} myId={myFranchiseId} color={color} abbr={abbr} cellName={cellName}
            keyTeams={keyOrder} roundValue={rvOf} kept={kept} />
        </div>
      )}
      {deskRest > 0 && <div className={`${pad} border-t border-border bg-muted/30 py-2 text-[12px] text-muted-foreground`}><b className="text-foreground">Rounds {deskShown + 1} to {board.rounds}</b>: every team holds its own pick.</div>}
      {view === "team" && <div className={`${pad} border-t border-border py-2 text-[11px] text-muted-foreground`}>A dashed slot means no pick in that round.{data.source === "draft_position" ? " No standings yet, so team slots stand in for the order." : ""} The commissioner can flip the order under Settings &gt; Offseason &gt; Projected Draft Order.</div>}
    </div>
  );
}

/**
 * My Team rail. The League card's By
 * Team view for one team, inverted: a row per round and a column per season. Each pick the team holds is a chip in
 * its ORIGINAL team's color, labeled Own or with that team's abbreviation; a pick it traded away is a dashed chip
 * in the color of the team that holds it now. Rounds past the last one with a move collapse to a line. No prices
 *. The card leaves the rail when the league has no future picks.
 */
export function TeamPicksCard({ leagueId, franchises, franchiseId, onMore }: { leagueId: string; franchises: { id: string; name: string }[]; franchiseId: string; onMore?: () => void }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000 });
  const conds = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/conditions`], staleTime: 60_000 });
  const boards: SeasonBoard[] = boardsWithPicks((data?.boards ?? []) as SeasonBoard[]).slice(0, 3);
  if (boards.length === 0) return null;
  const frs: Fr[] = (data.franchises?.length ? data.franchises : franchises) as Fr[];
  const colors = franchiseColors(frs);
  const color = (id: string) => colors.get(id) ?? "#4B5563";
  const fname = (id: string) => frs.find((f) => f.id === id)?.name ?? "A team";
  const abbr = (id: string) => { const f = frs.find((x) => x.id === id); return f ? franchiseAbbr(f.name, f.abbrev) : "TEAM"; };
  const cellsFor = (b: SeasonBoard, r: number) => b.cells.filter((c) => c.round === r && (c.ownerId === franchiseId || c.originalId === franchiseId));
  const moved = (c: PickCell) => c.traded && (c.ownerId === franchiseId || c.originalId === franchiseId);
  const rounds = Math.max(...boards.map((b) => b.rounds));
  const lastMove = boards.reduce((m, b) => b.cells.reduce((x, c) => (moved(c) ? Math.max(x, c.round) : x), m), 0);
  const shown = Math.min(rounds, Math.max(4, lastMove));
  const all = boards.flatMap((b) => b.cells);
  const held = all.filter((c) => c.ownerId === franchiseId && !c.used);
  const acquired = held.filter((c) => c.originalId !== franchiseId);
  const gone = all.filter((c) => c.originalId === franchiseId && c.ownerId !== franchiseId && !c.used);
  // The teams whose colors appear on the card, the team itself first.
  const keyIds = Array.from(new Set([franchiseId, ...acquired.map((c) => c.originalId), ...gone.map((c) => c.ownerId)]));
  const strings = ((conds.data?.items ?? []) as any[]).filter((c) => !c.resolved && (c.holderFranchiseId === franchiseId || c.originalFranchiseId === franchiseId)).length;
  const chip = (b: SeasonBoard, c: PickCell) => {
    const title = `${b.season} round ${c.round}`;
    if (c.ownerId !== franchiseId) {
      const col = color(c.ownerId);
      return <span key={`${c.round}.${c.slot}`} title={`${title}, traded to ${fname(c.ownerId)}`} className="inline-flex h-[22px] min-w-[38px] items-center justify-center rounded-[5px] border-2 border-dashed px-1 text-[10.5px] font-bold leading-none text-muted-foreground" style={{ borderColor: col }}>to {abbr(c.ownerId)}</span>;
    }
    const own = c.originalId === franchiseId;
    return <Chip key={`${c.round}.${c.slot}`} color={color(c.originalId)} label={own ? "Own" : abbr(c.originalId)} size={22} title={own ? `${title}, own pick` : `${title}, from ${fname(c.originalId)}`} />;
  };
  return (
    <div className="mb-4 overflow-hidden rounded-[9px] border border-border bg-background">
      <div className="flex min-h-12 items-center justify-between gap-4 border-b border-border px-4">
        <span className="py-3 font-display text-[22px] leading-none">Draft Picks</span>
        {onMore && <button type="button" onClick={onMore} className="text-[12px] font-semibold text-primary hover:underline">Picks Board <span aria-hidden>›</span></button>}
      </div>
      <div className="px-3 pb-1 pt-2">
        <div className="grid gap-x-1.5" style={{ gridTemplateColumns: `30px repeat(${boards.length}, minmax(0, 1fr))` }}>
          <span />
          {boards.map((b) => <span key={b.season} className="pb-1 text-center text-[11px] font-bold tabular-nums text-muted-foreground">{b.season}</span>)}
          {Array.from({ length: shown }, (_, i) => i + 1).map((r) => (
            <div key={r} className="contents">
              <span className="flex items-center border-t border-border/70 py-1.5 font-display text-[18px] leading-none text-secondary">R{r}</span>
              {boards.map((b) => {
                const list = r <= b.rounds ? cellsFor(b, r) : [];
                return (
                  <span key={b.season} className="flex flex-wrap content-center items-center justify-center gap-1 border-t border-border/70 py-1.5">
                    {list.length ? list.map((c) => chip(b, c)) : <span className="block h-[22px] w-[38px] rounded-[5px] border border-dashed border-border" aria-label="no pick" />}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {shown < rounds && <div className="border-t border-border bg-muted/30 px-4 py-1.5 text-[11.5px] text-muted-foreground"><b className="text-foreground">Rounds {shown + 1} to {rounds}</b>: own picks.</div>}
      <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border px-4 py-2">
        {keyIds.map((id) => <span key={id} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px]"><Swatch color={color(id)} /><b>{abbr(id)}</b><span className="text-muted-foreground">{id === franchiseId ? "Own" : fname(id)}</span></span>)}
      </div>
      <div className="border-t border-border px-4 py-2 text-[11.5px] text-muted-foreground">
        {held.length} pick{held.length === 1 ? "" : "s"} held{acquired.length ? `, ${acquired.length} acquired` : ""}{gone.length ? `, ${gone.length} traded away` : ""}.{strings > 0 && ` ${strings} carr${strings === 1 ? "ies" : "y"} a condition or swap right.`}
      </div>
    </div>
  );
}
