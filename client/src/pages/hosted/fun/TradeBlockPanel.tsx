/**
 * Trade block in the fun format.
 * One list of every player another team has put on the block, best current-season value first, with the
 * team and what it wants back. "What I could offer" opens a panel only the viewer sees: their own players
 * within $4 of that player's season dollars, closest first, tagged when the position fills the team's wants,
 * with the viewer's thinnest position group held back. Offer opens the trade table with that one-for-one. current-season rank and dollars everywhere here, no Dynasty Value for now.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { TeamBadge } from "@/components/ui/team-badge";
import { offerMatches, type PosGroup } from "@shared/hosted/tradeBlockMatch";
import { Avatar, SmallButton, Loading, LoadError, BigButton, HIT, posList, ordinal } from "./AppShell";
import { Sheet, inputCls } from "./Sheet";
import { PhonePlayerRow } from "./phoneRow";
import { PlayerName } from "./PlayerCard";
import { Card, CardHead, DeskTable, type DeskSort } from "./DesktopShell";
import { Segmented, useFramePad, useLeagueFrame } from "./leagueFrame";
import { TeamRow } from "./teamRows";
import { teamInitials } from "./teamInitials";
import { nextBlockSort, sortBlockRows } from "./tradeBlockSort";
import { useOptimisticAction } from "./useOptimisticAction";
import { exactKey, setTradeBlock } from "./optimistic";
import { setPending } from "./pending";
import type { TradeInit } from "./TradeTable";
import { TradeTable } from "./lazyParts";
import { tableInit } from "./tradeInit";
import { useTradeEntryBlock } from "./tradeEntry";
import type { PanelCtx } from "./TradesPanel";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { money, rankText, HIT_COLS, PIT_COLS, MINORS_COLS, lineCells, slotText, CheckBox } from "./tradeRows";

const BAND = 4;
const moneyDiff = (d: number) => (d > 0 ? `+$${d.toFixed(1)}` : d < 0 ? `−$${Math.abs(d).toFixed(1)}` : "$0.0");
const posLine = (p: any) => [(p?.positions ?? []).join("/"), p?.team].filter(Boolean).join(", ");

type TradeBlockProps = { leagueId: string; myFranchiseId: string | null; franchises: { id: string; name: string }[]; compact?: boolean; seasonYear?: number; isCommissioner?: boolean; settings?: any; /** When given, Offer opens the trade table right here; otherwise it hands off to the trades panel. */ ctx?: PanelCtx; /** The League tab: a team's name opens that team. */ onTeam?: (id: string) => void; /** The phone's Trade Block screen: a row a player, sorted by team or by value. */ phone?: boolean };

/** A best ball league never trades (TRADE-1): one closed line in place of the block. Its own component so the body's hooks keep their order. */
export function TradeBlockPanel(props: TradeBlockProps) {
  const pad = useFramePad(props.compact ? "px-4" : "px-6");
  if (bestBallLeagueOn(props.ctx?.settings ?? props.settings)) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{BEST_BALL_MOVES_CLOSED}</div>;
  return <TradeBlockBody {...props} />;
}

function TradeBlockBody({ leagueId, myFranchiseId, franchises, compact = false, ctx, settings, onTeam, phone = false }: TradeBlockProps) {
  // The League tab draws the block in its column's frame: a table to sort, or the rail's rows, for all teams or one.
  const framed = useLeagueFrame() !== null;
  const { toast } = useToast();
  // TRADE-1, TRADE-10: a closed window or a locked team says why instead of opening the trade table.
  const entryBlock = useTradeEntryBlock(leagueId, ctx?.settings ?? settings, myFranchiseId);
  const key = `/api/hosted/leagues/${leagueId}/trade-block`;
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [key] });
  const mine = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/roster?franchiseId=${myFranchiseId}`], enabled: !!myFranchiseId });
  const picks = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000, enabled: !!ctx });
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [propose, setPropose] = useState<TradeInit | null>(null);
  const fname = (id: string) => franchises.find((f) => f.id === id)?.name ?? "A team";
  const pad = useFramePad(compact ? "px-4" : "px-6");
  const [team, setTeam] = useState("all");
  const [sort, setSort] = useState<DeskSort>(phone ? { key: "team", dir: "asc" } : { key: "dollars", dir: "desc" });
  const season: number | null = data?.season ?? null;
  const dollarsHead = season ? `${season} $` : "$";
  const byId: Record<string, any> = data?.playersById ?? {};
  const blocks: Record<string, any> = data?.blocks ?? {};
  const myBlock = myFranchiseId ? blocks[myFranchiseId] : null;
  const myPlayers: string[] = myBlock?.players ?? [];
  const everyone = Object.entries(blocks)
    .filter(([fid]) => fid !== myFranchiseId)
    .flatMap(([fid, b]: [string, any]) => ((b.players ?? []) as string[]).map((id) => ({ id, fid, wants: String(b.wants ?? ""), note: String(b.note ?? ""), p: byId[id] })))
    .sort((a, b) => Number(b.p?.dollars ?? -1e9) - Number(a.p?.dollars ?? -1e9) || Number(a.p?.rank ?? 1e9) - Number(b.p?.rank ?? 1e9));
  const rows = framed ? sortBlockRows(team === "all" ? everyone : everyone.filter((r) => r.fid === team), sort, fname) : everyone;
  const myRoster: any[] = mine.data?.roster ?? [];
  const myValues: Record<string, any> = mine.data?.values ?? {};
  const weakest = data?.myWeakest as { group: PosGroup; rank: number; teams: number } | null | undefined;
  const offer = (partner: string, give: string, get: string) => {
    if (entryBlock) { toast({ title: "No trades right now", description: entryBlock }); return; }
    if (ctx) { setPropose(tableInit({ me: myFranchiseId, partner, give: [give], get: [get] })); return; }
    setPending({ kind: "trade", partner, playerId: get, give: [give] });
    globalThis.dispatchEvent(new CustomEvent("fr:open-trades"));
  };
  const buildOwn = (partner: string, get: string) => {
    if (entryBlock) { toast({ title: "No trades right now", description: entryBlock }); return; }
    if (ctx) { setPropose(tableInit({ me: myFranchiseId, partner, get: [get] })); return; }
    setPending({ kind: "trade", partner, playerId: get });
    globalThis.dispatchEvent(new CustomEvent("fr:open-trades"));
  };
  // What the viewer could offer for one player: their own players near his season dollars, and the way to build their own.
  const matchPanel = (r: (typeof everyone)[number]) => {
    const res = offerMatches({ value: r.p?.dollars ?? null }, myRoster.map((p) => ({ playerId: p.playerId, positions: p.positions ?? [], value: myValues[p.playerId]?.dollars ?? null })), { band: BAND, skip: weakest?.group ?? null, wants: r.wants });
    const nameOf = (id: string) => myRoster.find((p) => p.playerId === id);
    return (
      <div className={`${framed ? (compact ? "" : "mx-5 mt-2") : compact ? "mx-4" : "mx-6"} mb-3 overflow-hidden rounded-lg border border-border bg-card`}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/[0.05] px-3.5 py-2 text-[12.5px]">
          <span className={framed ? "font-semibold text-secondary dark:text-foreground" : "rounded bg-secondary/10 px-1.5 py-0.5 text-[11px] font-bold text-secondary"}>Only You See This</span>
          <span>Your players within ${BAND} of <b className="font-semibold">{r.p?.name ?? "him"} ({money(r.p?.dollars)})</b></span>
        </div>
        {mine.isLoading && <div className="px-3.5 py-3 text-[13px] text-muted-foreground">Loading your roster.</div>}
        {!mine.isLoading && r.p?.dollars == null && <div className="px-3.5 py-3 text-[13px] text-muted-foreground">This player has no {season ?? "season"} value yet, so there is nothing to match.</div>}
        {!mine.isLoading && r.p?.dollars != null && res.matches.length === 0 && <div className="px-3.5 py-3 text-[13px] text-muted-foreground">Nobody on your roster is within ${BAND} of him. Build your own offer instead.</div>}
        {res.matches.map((m) => {
          const p = nameOf(m.playerId);
          const rk = myValues[m.playerId]?.rank ?? null;
          return (
            <div key={m.playerId} className={compact ? "grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 border-b border-border/60 px-3 py-2 text-[13px] last:border-b-0" : "grid grid-cols-[minmax(0,1.35fr)_56px_72px_64px_minmax(0,1fr)_84px] items-center gap-3 border-b border-border/60 px-3.5 py-2 text-[13px] last:border-b-0"}>
              <div className="min-w-0"><div className="font-semibold">{p?.name ?? m.playerId}</div>{!compact && <div className="text-[12px] text-muted-foreground">{posLine(p)}</div>}</div>
              {compact ? (
                <>
                  <SmallButton className="row-span-2" onClick={() => offer(r.fid, m.playerId, r.id)}>Offer</SmallButton>
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground"><span>{posLine(p)}</span><span className="tabular-nums">{rankText(rk)} · {money(m.value)} ({moneyDiff(m.diff)})</span>{m.fills && m.group && <span className={framed ? "font-semibold text-primary" : "rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary"}>Fills {m.group}</span>}</div>
                </>
              ) : (
                <>
                  <div className="text-right tabular-nums text-muted-foreground">{rankText(rk)}</div>
                  <div className="text-right font-semibold tabular-nums">{money(m.value)}</div>
                  <div className="text-right text-[12px] font-semibold tabular-nums text-muted-foreground">{moneyDiff(m.diff)}</div>
                  <div>{m.fills && m.group && <span className={framed ? "text-[12px] font-semibold text-primary" : "whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary"}>Fills Their Need: {m.group}</span>}</div>
                  <div className="justify-self-end"><SmallButton size="xs" onClick={() => offer(r.fid, m.playerId, r.id)}>Offer</SmallButton></div>
                </>
              )}
            </div>
          );
        })}
        {(res.skipped.length > 0 || !compact) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3.5 py-2 text-[12px] text-muted-foreground">
            <span>{res.skipped.length > 0 && weakest ? `Left out: ${res.skipped.map((m) => `${nameOf(m.playerId)?.name ?? m.playerId} (${money(m.value)})`).join(", ")}. You rank ${ordinal(weakest.rank)} of ${weakest.teams} at ${weakest.group}.` : ""}</span>
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => buildOwn(r.fid, r.id)}>Build a Different Offer <span aria-hidden>›</span></button>
          </div>
        )}
      </div>
    );
  };
  const offerKey = (r: { fid: string; id: string }) => `${r.fid}:${r.id}`;
  const grid = "grid-cols-[minmax(0,1.35fr)_56px_72px_minmax(0,1.25fr)_150px]";

  return (
    <div>
      {myFranchiseId && (
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-secondary/[0.04] ${phone ? "px-2" : pad} py-2.5`}>
          <span className={`font-semibold ${phone ? "text-[13px]" : "text-sm"}`}>Your Block</span>
          {/* Oct 5 2026: on the phone and in the rail the line takes its own row under the label and button; squeezed between them it ran to four lines. */}
          <span className={`min-w-0 text-[13px] text-muted-foreground ${phone && !myPlayers.length ? "" : compact ? "order-3 basis-full" : "flex-1"}`}>
            {myPlayers.length ? myPlayers.map((id) => byId[id]?.name ?? id).join(", ") : phone ? "Nobody yet" : "Nobody from your team is on the block."}
            {myBlock?.wants ? <span> Wants: {myBlock.wants}</span> : null}
          </span>
          <SmallButton className={compact ? "ml-auto" : ""} variant={framed || myPlayers.length ? "outline" : "primary"} onClick={() => setEditing(true)}>{myPlayers.length ? "Edit My Block" : "Put Players on the Block"}</SmallButton>
        </div>
      )}
      {framed && (
        <label className={`flex items-center gap-2 border-b border-border ${pad} py-2 text-[12px]`}>
          <span className="font-semibold text-muted-foreground">Team</span>
          <select value={team} onChange={(e) => { setTeam(e.target.value); setOpen(null); }} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-[13px] font-semibold">
            <option value="all">All Teams</option>
            {franchises.filter((f) => f.id !== myFranchiseId).sort((a, b) => a.name.localeCompare(b.name)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          {phone && <span className="ml-auto"><Segmented label="Sort by" items={[{ key: "team", label: "Team" }, { key: "dollars", label: "Value" }]} active={sort.key} onChange={(key) => setSort({ key, dir: key === "team" ? "asc" : "desc" })} /></span>}
        </label>
      )}
      {isLoading && <Loading pad={pad} />}
      {error && <LoadError pad={pad} error={error} retry={() => refetch()} />}
      {!isLoading && !error && rows.length === 0 && <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{framed && team !== "all" ? `${fname(team)} has nobody on the block.` : "No players on the block yet."}</div>}
      {framed && !compact && rows.length > 0 && (
        <DeskTable sort={sort} onSort={(key) => setSort((s) => nextBlockSort(s, key))}
          cols={[{ key: "player", label: "Player" }, { key: "team", label: "Team" }, { key: "wants", label: "Wants" }, { key: "dollars", label: dollarsHead, align: "r" }, ...(myFranchiseId ? [{ key: "act", label: "", align: "r" as const, noSort: true }] : [])]}
          rows={rows.map((r) => {
            const isOpen = open === offerKey(r);
            return {
              key: offerKey(r), after: isOpen ? matchPanel(r) : undefined,
              cells: {
                player: <span className="inline-flex items-center gap-1.5"><span className="font-semibold text-primary"><PlayerName id={r.id} name={r.p?.name ?? r.id} /></span><span className="text-[12px] text-muted-foreground">{posList(r.p?.positions).join(", ")}</span>{r.p?.team && <TeamBadge team={r.p.team} />}</span>,
                team: onTeam ? <button type="button" onClick={() => onTeam(r.fid)} className="text-left hover:underline">{fname(r.fid)}</button> : fname(r.fid),
                wants: <span className="block min-w-[110px] whitespace-normal">{r.wants || r.note}{r.wants && r.note ? <span className="block text-[12px] text-muted-foreground">{r.note}</span> : null}</span>,
                dollars: <b className="font-bold">{money(r.p?.dollars)}</b>,
                act: <SmallButton size="xs" variant={isOpen ? "navy" : "outline"} onClick={() => setOpen(isOpen ? null : offerKey(r))}>{isOpen ? "Close" : "Make Offer"}</SmallButton>,
              },
            };
          })} />
      )}
      {!framed && !compact && rows.length > 0 && (
        <div className={`grid ${grid} gap-3.5 border-b border-border ${pad} py-2 text-[11.5px] font-semibold text-muted-foreground`}>
          <span>Player</span><span className="text-right">Rank</span><span className="text-right">{dollarsHead}</span><span>Shopped By</span><span />
        </div>
      )}
      {phone && rows.map((r) => {
        const isOpen = open === offerKey(r);
        const about = [fname(r.fid), r.wants ? `wants ${r.wants}` : r.note].filter(Boolean).join(", ");
        return (
          <div key={offerKey(r)} data-testid="phone-block-row">
            <TeamRow>
              <Avatar text={teamInitials(fname(r.fid))} src={ctx?.franchises.find((f) => f.id === r.fid)?.logoUrl} size={32} title={fname(r.fid)} teamId={r.fid} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-1.5"><span className="font-semibold text-primary"><PlayerName id={r.id} name={r.p?.name ?? r.id} noTouchTarget /></span><span className="text-[12px] text-muted-foreground">{posList(r.p?.positions).join(", ")}</span>{r.p?.team && <TeamBadge team={r.p.team} />}</span>
                <span className="mt-0.5 block text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{about}</span>
              </span>
              <b className="shrink-0 font-bold tabular-nums">{money(r.p?.dollars)}</b>
              {myFranchiseId && <SmallButton size="xs" variant={isOpen ? "navy" : "outline"} onClick={() => setOpen(isOpen ? null : offerKey(r))}>{isOpen ? "Close" : "Offer"}</SmallButton>}
            </TeamRow>
            {isOpen && matchPanel(r)}
          </div>
        );
      })}
      {(!framed || compact) && !phone && rows.map((r) => {
        const isOpen = open === `${r.fid}:${r.id}`;
        const toggle = myFranchiseId ? <SmallButton size={compact ? "sm" : "xs"} variant={isOpen ? "navy" : "outline"} className={compact ? "w-full" : ""} onClick={() => setOpen(isOpen ? null : `${r.fid}:${r.id}`)}>{isOpen ? "Hide Offers" : "What I Could Offer"}</SmallButton> : null;
        return (
          <div key={`${r.fid}:${r.id}`} className={`border-b border-border/70 ${isOpen ? "bg-muted/30" : ""}`}>
            {compact ? (
              <div className={`grid gap-1.5 ${pad} py-3`}>
                <div className="flex items-baseline gap-2"><span className="font-semibold text-primary">{framed ? <PlayerName id={r.id} name={r.p?.name ?? r.id} /> : r.p?.name ?? r.id}</span><span className="text-[12px] text-muted-foreground">{posLine(r.p)}</span><span className="ml-auto text-right tabular-nums"><span className="text-[12px] text-muted-foreground">{rankText(r.p?.rank)} </span><b className="font-bold">{money(r.p?.dollars)}</b></span></div>
                <div className="text-[12px] text-muted-foreground"><span className="font-semibold text-foreground">{fname(r.fid)}</span>{r.wants ? `. Wants ${r.wants}` : ""}</div>
                {toggle}
              </div>
            ) : (
              <div className={`grid ${grid} items-center gap-3.5 ${pad} py-3`}>
                <div className="min-w-0"><div className="font-semibold text-primary">{r.p?.name ?? r.id}</div><div className="text-[12px] text-muted-foreground">{posLine(r.p)}</div></div>
                <div className="text-right tabular-nums text-muted-foreground">{rankText(r.p?.rank)}</div>
                <div className="text-right font-semibold tabular-nums">{money(r.p?.dollars)}</div>
                <div className="min-w-0 text-[13px]"><div className="font-semibold">{fname(r.fid)}</div>{(r.wants || r.note) && <div className="text-[12px] text-muted-foreground">{r.wants ? `Wants: ${r.wants}` : r.note}</div>}</div>
                <div className="justify-self-end">{toggle}</div>
              </div>
            )}
            {isOpen && matchPanel(r)}
          </div>
        );
      })}
      {editing && <BlockSheet leagueId={leagueId} myFranchiseId={myFranchiseId!} block={myBlock} queryKey={key} compact={compact} onClose={() => setEditing(false)} />}
      {propose && ctx && <TradeTable ctx={ctx} init={propose} picks={picks.data?.picks ?? []} onClose={() => setPropose(null)} />}
    </div>
  );
}

// ── My trade block picker ──

type Tab = "all" | "H" | "P" | "M";
const WANT_CHIPS = ["SP", "RP", "C", "IF", "OF", "Prospects", "Draft Picks"];
/** Split a saved wants line back into chips and the free-text note it was written from. */
function splitWants(wants: string): { chips: Set<string>; rest: string } {
  const parts = String(wants ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const chips = new Set(parts.filter((x) => WANT_CHIPS.includes(x)));
  return { chips, rest: parts.filter((x) => !WANT_CHIPS.includes(x)).join(", ") };
}

function BlockSheet({ leagueId, myFranchiseId, block, queryKey, compact, onClose }: { leagueId: string; myFranchiseId: string; block: any; queryKey: string; compact: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/trade-block/mine`] });
  const [players, setPlayers] = useState<Set<string>>(new Set(block?.players ?? []));
  const init = splitWants(block?.wants ?? "");
  const [chips, setChips] = useState<Set<string>>(init.chips);
  const [wantsText, setWantsText] = useState(init.rest);
  const [note, setNote] = useState(block?.note ?? "");
  const [tab, setTab] = useState<Tab>("all");
  // Speed pass: the block shows as saved and the sheet closes on the tap; a refusal puts the old
  // block back and says why; the block refetches either way.
  const put = useOptimisticAction<{ players: string[]; wants: string; note: string; names: Record<string, string> }>({
    run: (v) => apiRequest("PUT", queryKey, { players: v.players, wants: v.wants, note: v.note }),
    patches: (v) => [{ match: exactKey(queryKey), patch: (old) => setTradeBlock(old, myFranchiseId, { players: v.players, wants: v.wants, note: v.note }, v.names) }],
    settle: (c) => c.invalidateQueries({ queryKey: [queryKey] }),
    errorTitle: "Not saved",
    onSuccess: () => toast({ title: "Trade block updated" }),
    exclusive: true,
  });
  const all: any[] = q.data?.players ?? [];
  const season: number | null = q.data?.season ?? null;
  const dollarsHead = season ? `${season} $` : "$";
  const byValue = (a: any, b: any) => Number(b.dollars ?? -1e9) - Number(a.dollars ?? -1e9) || Number(a.rank ?? 1e9) - Number(b.rank ?? 1e9) || String(a.name).localeCompare(String(b.name));
  const groups: { key: Exclude<Tab, "all">; title: string; cols: string[]; rows: any[] }[] = [
    { key: "H", title: "Hitters", cols: HIT_COLS, rows: all.filter((p) => !p.minors && !p.pitcher).sort(byValue) },
    { key: "P", title: "Pitchers", cols: PIT_COLS, rows: all.filter((p) => !p.minors && p.pitcher).sort(byValue) },
    { key: "M", title: "Minors", cols: MINORS_COLS, rows: all.filter((p) => p.minors).sort(byValue) },
  ];
  const shown = groups.filter((g) => (tab === "all" || tab === g.key) && g.rows.length > 0);
  const toggle = (id: string) => setPlayers((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const pickedNames = all.filter((p) => players.has(p.playerId)).map((p) => p.name);
  const save = () => {
    const names: Record<string, string> = Object.fromEntries(all.map((p) => [p.playerId, p.name]));
    const wants = [...WANT_CHIPS.filter((c) => chips.has(c)), wantsText.trim()].filter(Boolean).join(", ");
    if (put.fire({ players: Array.from(players), wants, note: note.trim(), names })) onClose();
  };
  const tabs = (
    <div className={`flex gap-4 border-b border-border ${compact ? "-mx-5 px-5" : ""}`}>
      {([["all", "All", all.length], ["H", "Hitters", groups[0].rows.length], ["P", "Pitchers", groups[1].rows.length], ["M", "Minors", groups[2].rows.length]] as [Tab, string, number][]).map(([k, label, n]) => (
        <button key={k} type="button" onClick={() => setTab(k)} className={`${HIT} border-b-2 pb-2 pt-1 text-[13px] font-semibold ${tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}>{label} <span className="font-normal text-muted-foreground/70">{n}</span></button>
      ))}
    </div>
  );
  const check = (on: boolean) => <CheckBox on={on} />;
  const onBlockTag = <span className="ml-1.5 rounded bg-primary px-1 align-[1px] text-[10px] font-bold text-primary-foreground">On Block</span>;

  return (
    <Sheet title="My Trade Block" onClose={onClose} wide="xl">
      <div className="grid gap-3">
        <p className="text-[13px] text-muted-foreground">Tap a player to put him on the block. Only the players you pick show to the league.</p>
        {tabs}
        {q.isLoading && <Loading pad="px-0" />}
        {q.error && <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} />}
        {shown.map((g) => (
          <div key={g.key}>
            <div className="flex items-baseline justify-between pb-1.5 pt-1"><span className="font-display text-[20px] leading-none">{g.title}</span><span className="text-[12px] text-muted-foreground">{g.key === "M" ? "Age and ETA" : season ? `${season} season` : "Season"}</span></div>
            {compact ? (
              <div className="-mx-5 border-t border-border/60">
                {g.rows.map((p, i) => {
                  const on = players.has(p.playerId);
                  return (
                    <div key={p.playerId} role="checkbox" aria-checked={on} tabIndex={0} onClick={() => toggle(p.playerId)} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(p.playerId); } }} className="cursor-pointer">
                      <PhonePlayerRow zebra={i % 2 === 1} highlight={on}
                        star={check(on)} action={null}
                        name={<>{p.name}{on && onBlockTag}</>}
                        meta={<>{p.team && <TeamBadge team={p.team} />}<span className="whitespace-nowrap">{posList(p.positions).join(", ")}</span><span className="text-muted-foreground/60">· {p.slot === "minors" ? "MiLB" : String(p.slot ?? "").toUpperCase()}</span></>}
                        right={<span className="shrink-0 text-right leading-[1.15] tabular-nums"><span className="block text-[12px] text-muted-foreground">{rankText(p.rank)}</span><span className="block text-[15px] font-bold text-foreground">{money(p.dollars)}</span></span>}
                        cells={lineCells(p)} cellLabels={g.cols} />
                    </div>
                  );
                })}
              </div>
            ) : (
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-[11px] font-semibold text-muted-foreground">
                    <th className="w-8 py-1.5 pl-2" /><th className="w-12 py-1.5 text-left">Slot</th><th className="py-1.5 text-left">Player</th>
                    {g.key !== "M" && <><th className="py-1.5 pr-2 text-right text-secondary">Rank</th><th className="py-1.5 pr-2 text-right text-secondary">{dollarsHead}</th></>}
                    {g.cols.map((c) => <th key={c} className="py-1.5 pr-2 text-right">{c}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((p) => {
                    const on = players.has(p.playerId);
                    return (
                      <tr key={p.playerId} onClick={() => toggle(p.playerId)} aria-selected={on} className={`cursor-pointer border-b border-border/50 ${on ? "bg-primary/10 hover:bg-primary/15" : "even:bg-secondary/[0.03] hover:bg-primary/5"}`}>
                        <td className="py-1.5 pl-2"><button type="button" role="checkbox" aria-checked={on} aria-label={`${on ? "Take" : "Put"} ${p.name} ${on ? "off" : "on"} the block`} onClick={(e) => { e.stopPropagation(); toggle(p.playerId); }} className="flex items-center">{check(on)}</button></td>
                        <td className={`py-1.5 text-[12px] font-bold ${["bench", "BN", "minors", "il", "IL"].includes(String(p.slot)) ? "text-muted-foreground/60" : "text-primary"}`}>{slotText(p.slot)}</td>
                        <td className="py-1.5">
                          <div className="font-semibold text-primary"><span onClick={(e) => e.stopPropagation()}><PlayerName id={p.playerId} name={p.name} /></span>{on && onBlockTag}</div>
                          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}<span>{posList(p.positions).join(", ")}</span>{String(p.slot).toLowerCase() === "il" && <span className="rounded bg-destructive px-1 text-[10px] font-bold leading-4 text-white">IL</span>}</div>
                        </td>
                        {g.key !== "M" && <><td className="py-1.5 pr-2 text-right tabular-nums text-muted-foreground">{rankText(p.rank)}</td><td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{money(p.dollars)}</td></>}
                        {lineCells(p).map((v, j) => <td key={j} className={`py-1.5 pr-2 text-right tabular-nums ${v === "-" ? "text-muted-foreground/60" : ""}`}>{v}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ))}
        {!q.isLoading && <p className="text-[12px] text-muted-foreground"><b className="font-semibold text-foreground">Rank</b> and <b className="font-semibold text-foreground">{dollarsHead}</b>: where the player finished {season ?? "this season"} and the dollars he earned in this league's categories.</p>}
        <div className={`grid gap-2.5 rounded-lg bg-secondary/[0.05] p-3 ${compact ? "" : "sm:grid-cols-[150px_1fr] sm:items-center"}`}>
          <span className="text-[12px] font-semibold text-muted-foreground">What You Want Back</span>
          <div className="flex flex-wrap gap-1.5">
            {WANT_CHIPS.map((c) => { const on = chips.has(c); return <button key={c} type="button" aria-pressed={on} onClick={() => setChips((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); return n; })} className={`${HIT} rounded-full border px-3 py-1.5 text-[12px] font-semibold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background"}`}>{c}</button>; })}
          </div>
          <span className="text-[12px] font-semibold text-muted-foreground">Anything Else</span>
          <input value={wantsText} onChange={(e) => setWantsText(e.target.value)} placeholder="A controllable starter, a 2027 first" maxLength={240} className={inputCls} aria-label="Anything else you want back" />
          <span className="text-[12px] font-semibold text-muted-foreground">Note</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Open to anything that helps this year" maxLength={500} className={inputCls} aria-label="Note" />
        </div>
        {/* One footer line on desktop (count and names left, the two buttons right); the phone keeps one full-width
            Post block under the count, and the sheet's close button is the way out. */}
        {compact ? (
          <div className="sticky -bottom-5 -mx-5 -mb-5 grid gap-2 border-t border-border bg-background px-5 py-3">
            <span className="text-[13px]"><b className="font-bold">{players.size}</b> on the block{pickedNames.length ? <span className="text-muted-foreground">: {pickedNames.join(", ")}</span> : null}</span>
            <BigButton onClick={save} disabled={put.pending}>{put.pending ? "Saving" : "Post Block"}</BigButton>
          </div>
        ) : (
          <div className="sticky -bottom-5 -mx-5 -mb-5 flex items-center gap-3 border-t border-border bg-background px-5 py-3">
            <span className="shrink-0 text-[13px]"><b className="font-bold">{players.size}</b> on the block</span>
            <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">{pickedNames.join(", ")}</span>
            <SmallButton variant="outline" onClick={onClose}>Cancel</SmallButton>
            <SmallButton onClick={save} disabled={put.pending}>{put.pending ? "Saving" : "Post Block"}</SmallButton>
          </div>
        )}
      </div>
    </Sheet>
  );
}

const agoText = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t <= 0) return null;
  const days = Math.floor((Date.now() - t) / 86_400_000);
  return days <= 0 ? "Updated Today" : days === 1 ? "Updated Yesterday" : `Updated ${days} Days Ago`;
};

/**
 * My Team rail: one team's trade block, the same /trade-block read as the League page card. On a
 * rival's team each player carries his current-season rank and dollars (league dollars only, no verdict) and an
 * Offer button that opens the trade table asking for him; on your own team it lists what you are shopping. The
 * League card's "What I could offer" matching stays there. The card leaves the rail when the block is empty.
 */
export function TeamBlockCard({ leagueId, franchiseId, mine, onOffer, tradesOpen = true }: { leagueId: string; franchiseId: string; mine: boolean; onOffer?: (partner: string, playerId: string) => void; tradesOpen?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/trade-block`] });
  const block = data?.blocks?.[franchiseId];
  const ids: string[] = block?.players ?? [];
  if (ids.length === 0) return null;
  const byId: Record<string, any> = data?.playersById ?? {};
  const season: number | null = data?.season ?? null;
  const ago = agoText(block?.updatedAt);
  return (
    <Card>
      <CardHead title={mine ? "Your Trade Block" : "Their Trade Block"} pad="px-4" right={ago ? <span className="text-[11px] text-muted-foreground">{ago}</span> : undefined} />
      {ids.map((id, i) => {
        const p = byId[id];
        return (
          <div key={id} className={`flex items-center gap-3 border-b border-border/70 px-4 py-2 ${i % 2 ? "bg-card" : ""}`}>
            <span className="min-w-0 flex-1">
              <span className="block whitespace-nowrap text-[13px] font-semibold text-primary"><PlayerName id={id} name={p?.name ?? id} /></span>
              <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">{p?.team && <TeamBadge team={p.team} />}<span>{posList(p?.positions).join(", ")}</span><span className="tabular-nums">· {rankText(p?.rank)} · {money(p?.dollars)}{season ? ` ${season}` : ""}</span></span>
            </span>
            {!mine && onOffer && <SmallButton size="xs" variant="navy" disabled={!tradesOpen} onClick={() => onOffer(franchiseId, id)}>Offer</SmallButton>}
          </div>
        );
      })}
      {(block?.wants || block?.note) && <div className="px-4 py-2 text-[12px]"><span className="font-semibold">{mine ? "You want" : "They want"}:</span> <span className="text-muted-foreground">{block.wants || block.note}</span></div>}
    </Card>
  );
}
