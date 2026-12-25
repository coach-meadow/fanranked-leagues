/**
 * Dynasty Management tab. Three views over one payload (/dynasty):
 *  - My Keepers: the keeper desk: pick your keepers beside the league's keeper table. In a contract
 *    league it is My Contracts instead (the caller's `contracts`, the Cap Sheet): contracts decide who stays.
 *  - Team Rosters: every team as a column, ranked by Player Values, keepers checked (Option 1 without the pick grid).
 *  - Draft Picks: the League tab's Draft Picks card (team colors, By Team and Board views), one component for both places.
 */
import { fmtAge } from "@shared/baseball/playerAge";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { TeamBadge } from "@/components/ui/team-badge";
import { SalaryBox } from "@/components/ui/salary-box";
import { useToast } from "@/hooks/use-toast";
import { clientNow } from "@/lib/sampleMode";
import { daysAwayText } from "@shared/hosted/calendar";
import { daysBetween, etDate, fmtIsoDate } from "@shared/hosted/etTime";
import { apiRequest } from "@/lib/queryClient";
import { fmtDollarTenths } from "./numbers";
import { Loading, LoadError, SmallButton, BigButton, Segmented, HIT } from "./AppShell";
import { PhonePlayerRow } from "./phoneRow";
import { PlayerName } from "./PlayerCard";
import { toneText } from "./keeperTone";

/** A name that opens the player card without the tap reaching the row (which keeps or drops him).
 *  A player FanRanked could not match reads plain.
 */
function Name({ p, className = "" }: { p: { playerId: string; name: string; linked?: boolean }; className?: string }) {
  if (p.linked === false) return <span className={className}>{p.name}</span>;
  return <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><PlayerName id={p.playerId} name={p.name} className={`text-left hover:underline ${className}`} noTouchTarget /></span>;
}
import { Card, CardHead, ViewTabs } from "./DesktopShell";
import { errMsg } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";
import { PicksBoard } from "./PicksBoard";
import { keepersDeclared, keeperStatusOf, KEEPER_STATUS_LABEL, type KeeperCost, type KeeperCostSettings, type KeeperRaiseParts, type KeeperStatus, type PlayerFinish } from "@shared/hosted/keeperCost";
import { suggestKeepers, keeperDeskTiles, keeperDeskMap, bestKeepsOrder, sortDesk, nextDeskSort, seatMovedLine, keeperDeskCount, DESK_NO_KEEPERS_LINE, DESK_CONTRACTS_LINE, DESK_NO_TEAM_LINE, keeperDeskOverLine, deskSeats, deskRaiseSteps, type DeskSort, type DeskSortKey, type NextSeasonValue, type KeptHeadItem, type KeeperDeskRules, type DeskTile } from "@shared/hosted/keeperOutlook";
import { KeeperDeskMap } from "./KeeperDeskMap";
import { CostDetail, CostHover, CostPop } from "./KeeperCostDetail";
import { SortArrow } from "@/components/leagues/look/kit";
import { useLeagueFrame } from "./leagueFrame";
import { ContractDynasty } from "./contractDesk/DynastyDesk";
import { PicksDesk } from "./contractDesk/PicksDesk";

type View = "keepers" | "rosters" | "picks";
/** The desk's views: My Keepers (My Contracts in a contract league), Team Rosters, Draft Picks. */
export type DynastyDeskView = View;

/**
 * What another look draws inside the desk's tab row: Team Rosters'
 * content (undefined keeps today's), a line over Draft Picks, and the open view when the caller holds it (Open Ledger
 * moves a team to My Contracts). With none the desk is today's.
 */
export interface DynastyDeskSlots {
  rosters?: (phone: boolean) => ReactNode | undefined;
  picksTop?: ReactNode;
  view?: View;
  onView?: (v: View) => void;
}

/** The rounds the selected keepers fill, seated the way the draft seats them (keeperOutlook.deskSeats). */
const seatsFor = (d: { keepers: { rounds?: number; seatCost?: KeeperCostSettings } }, team: { players: P[]; heldRounds?: Record<string, number> | null }, sel: Set<string>) => deskSeats(d.keepers, team, sel);
/** `linked` false: a player FanRanked could not match (a synced league's); his name opens nothing. */
interface P { playerId: string; salary?: number | null; name: string; mlb: string | null; positions: string[]; age: number | null; slot: string | null; minors: boolean; il: boolean; keeper: boolean; value: number | null; rank: number | null; prospect: boolean; costLabel?: string; nextCostLabel?: string; price?: number | null; nextPrice?: number | null; priceLine?: string | null; linked?: boolean; /** Team Rosters' cost cell under keepers.costHead ("$52", "Rd 14"). */ costCell?: string | null; /** What keeping him costs (keeperCost.keeperCostFor), for the desk's seats. */ cost?: KeeperCost;
  /** Keeper and Dynasty Values, Phase 2: next season's cost, Proj $ and the surplus (keeperOutlook.nextSeasonValue). */ next?: NextSeasonValue | null
  /** The parts of his keeper price and his finish, for the salary breakdown (keeperCost.raiseSteps). */ raise?: { parts: KeeperRaiseParts; finish: PlayerFinish | null } | null; basis?: { kept: number } }
interface Team { id: string; name: string; manager?: string | null; mine: boolean; rosterSize: number;
  /** The kept figures; null for another team while the league hides keepers until the deadline (the server masks them). */
  kept: number | null; keptVeterans: number | null; keptProspects: number | null; keptValue: number | null; keptRounds?: number[] | null;
  /** The team's keeper status from its real count, which the server sends so a masked team still shows it; absent in a synced league's book. */
  status?: KeeperStatus | null;
  /** Picks held per round this season, null without pick rows. */ heldRounds?: Record<string, number> | null;
  /** The team's cap next season (salary leagues with a cap) and the Team Rosters header's kept figures (Phase 2). */ capNext?: number | null; keptHead?: KeptHeadItem[] | null; players: P[] }
interface Cell { round: number; slot: number; label: string; ownerId: string; originalId: string; traded: boolean; used: boolean }
interface Board { season: number; rounds: number; order: string[]; orderSource: "set" | "standings" | "draft_position"; cells: Cell[]; counts: Record<string, number[]> }
interface MetricOption { key: string; label: string; short: string; kind: "rank" | "dollars"; note?: string }
interface Metrics { options: MetricOption[]; byPlayer: Record<string, Record<string, number>>; boardsUrl: string }
interface Payload { keepers: { count: number; minorsFree: boolean; prospectSpots: number; veteranLimit: number; deadline: string; open: boolean; costModel?: string; rule?: string; hidden?: boolean; min?: number; showPrice?: boolean; priceBasis?: string; /** The draft's rounds and the pick cost rules the desk seats keepers with. */ rounds?: number; seatCost?: KeeperCostSettings; /** The Team Rosters cost column's head ("Salary", "Keeper Cost"), null when the league shows no cost. */ costHead?: string | null;
  /** Keeper and Dynasty Values, Phase 2: what the desk prices a set with (keeperOutlook.keeperDeskRules); absent in a synced league's book. */ desk?: KeeperDeskRules | null }; teams: Team[]; seasons: number[]; boards: Board[]; metrics?: Metrics }
/** The desk's payload (GET /dynasty), and the team and player rows in it. */
export type DynastyPayload = Payload;
export type DynastyTeam = Team;
export type DynastyPlayer = P;
/** How the desk saves one team's keepers and then reads them again: the hosted league's PUT /keepers, or a synced
 *  league's Keepers & Cap write.
 */
export interface KeeperApi { save: (team: Team, playerIds: string[]) => Promise<void>; refresh: () => Promise<void> }
/** The Rank By choice: what the number on each row is, and the order the rows sit in. */
export interface Ranker { opt: MetricOption; score: (p: P) => number | null; show: (p: P) => string; sort: (list: P[]) => P[] }

const RANK_KEY = "fr.dynasty.rankBy";
function makeRanker(d: Payload, key: string): Ranker {
  const opts = d.metrics?.options ?? [];
  const opt = opts.find((o) => o.key === key) ?? opts[0] ?? { key: "value", label: "$ Value", short: "$ Value", kind: "dollars" as const };
  const score = (p: P): number | null => {
    const v = d.metrics?.byPlayer[p.playerId]?.[opt.key];
    return v != null ? v : opt.key === "value" ? p.value : opt.key === "valueRank" ? p.rank : null;
  };
  const show = (p: P) => { const v = score(p); return v == null ? "-" : opt.kind === "dollars" ? money(v) : `#${v}`; };
  // Ranks low to high, dollars high to low, players with no number last.
  const sort = (list: P[]) => [...list].sort((a, b) => {
    const x = score(a), y = score(b);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    return opt.kind === "rank" ? x - y : y - x;
  });
  return { opt, score, show, sort };
}

/** Club pill, positions, age, IL: the second line of every player row. */
function Details({ p, extra }: { p: P; extra?: (string | null)[] }) {
  const bits = [p.positions.join(", "), p.age != null ? fmtAge(p.age) : null, p.il ? "IL" : null, ...(extra ?? [])].filter(Boolean);
  return <span className="inline-flex items-center gap-1.5">{p.mlb && <TeamBadge team={p.mlb} />}<span>{bits.join(" · ")}</span></span>;
}

function RankBy({ d, rk, onChange, compact }: { d: Payload; rk: Ranker; onChange: (k: string) => void; compact?: boolean }) {
  const opts = d.metrics?.options ?? [];
  if (!opts.length) return null;
  const boards = opts.filter((o) => o.key.startsWith("board:"));
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] ${compact ? "px-4 pb-2" : "px-6 pb-3"}`}>
      <label className={`flex items-center gap-2 font-semibold text-muted-foreground ${compact ? "w-full" : ""}`}>Rank By
        <select value={rk.opt.key} onChange={(e) => onChange(e.target.value)} className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground">
          {opts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </label>
      <span className="text-muted-foreground">{rk.opt.note ?? (rk.opt.kind === "rank" ? "Lower is better. Players with no rank sit at the bottom." : "")}</span>
      <Link href={d.metrics!.boardsUrl} className="font-semibold text-secondary underline-offset-2 hover:underline">{boards.length ? "Edit My Boards" : "Make Your Own Board"}</Link>
    </div>
  );
}

const money = (v: number | null) => (v == null ? "-" : fmtDollarTenths(v));
const daysTo = (d: string) => daysBetween(etDate(clientNow()), d);
/** What a masked team's kept figures show (the league hides keepers until the deadline; the server sends them null). */
const KEPT_HIDDEN = "Hidden until the deadline";
/** A team's keeper status: from its count, or for a masked team (no count) the status the server worked out from the real one. */
// A list saved empty on purpose reads Declared from the server (KE10); the count alone cannot say so.
const statusOf = (t: Team, k: { count: number; min?: number }): KeeperStatus | null => (t.kept == null || (t.kept === 0 && t.status === "declared") ? t.status ?? null : keeperStatusOf(t.kept, k));
const status = (t: Team, k: { count: number; min?: number }) => { const s = statusOf(t, k); return s ? KEEPER_STATUS_LABEL[s] : ""; };
/** Counted in Teams Declared. */
const declaredOf = (t: Team, k: { count: number; min?: number }) => (t.kept == null || t.kept === 0 ? t.status === "declared" : keepersDeclared(t.kept, k));
/** A salary league's breakdown for one player (keeperCost.raiseSteps), null without a salary. */
const stepsFor = (p: P, r: KeeperDeskRules | null | undefined) => deskRaiseSteps(p, r);
const statusCls = (s: string) => (s === "Declared" ? "text-success" : s === "In Progress" ? "text-orange-700" : "text-destructive");

function KeepBox({ on, free, onClick, disabled, label }: { on: boolean; free?: boolean; onClick?: () => void; disabled?: boolean; label: string }) {
  const box = <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border ${on ? "border-secondary bg-secondary text-white" : "border-muted-foreground/50 bg-background"}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>;
  if (!onClick) return <span aria-label={on ? `${label} kept` : `${label} not kept`} className="flex items-center gap-1">{box}{free && <span className="text-[10px] font-semibold text-muted-foreground">Free</span>}</span>;
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={on} aria-label={on ? `Remove ${label} from keepers` : `Keep ${label}`} className="flex min-h-9 items-center gap-1 disabled:opacity-50">
      {box}{free && <span className="text-[10px] font-semibold text-muted-foreground">Free</span>}
    </button>
  );
}

export function DynastyTab({ leagueId, myFranchiseId, isCommissioner, compact = false, contracts, slots }: {
  leagueId: string; myFranchiseId: string | null; isCommissioner: boolean; compact?: boolean;
  /** A contract league's My Contracts view (the Cap Sheet); the keeper desk otherwise. */
  contracts?: (phone: boolean) => ReactNode;
  slots?: DynastyDeskSlots;
}) {
  const key = `/api/hosted/leagues/${leagueId}/dynasty`;
  const q = useQuery<Payload>({ queryKey: [key] });
  const qc = useQueryClient();
  const framed = useLeagueFrame() != null;
  const pad = compact ? "px-4" : "px-6";
  if (q.isLoading) return <Loading pad={pad} />;
  if (q.error || !q.data) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const api: KeeperApi = {
    save: async (team, playerIds) => { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/keepers`, { playerIds, ...(team.mine ? {} : { franchiseId: team.id }) }); },
    refresh: async () => { await qc.invalidateQueries({ queryKey: [key] }); invalidateLeague(qc, leagueId); },
  };
  return <DynastyDesk d={q.data} api={api} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} compact={compact} contracts={contracts} slots={slots}
    picks={(teams, phone) => framed && contracts && !phone ? <PicksDesk leagueId={leagueId} franchises={teams} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} /> : <PicksBoard leagueId={leagueId} franchises={teams} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} compact={phone} roundValues={q.data?.keepers?.desk?.kind === "pick"} />} />;
}

/**
 * The Dynasty Management desk over a payload the caller read: My Keepers, Team Rosters, and Draft Picks when the
 * caller draws a picks board (`picks`). The hosted tab reads GET /dynasty;
 */
export function DynastyDesk({ d, api, myFranchiseId, isCommissioner, compact = false, picks, contracts, slots = {} }: {
  d: Payload; api: KeeperApi; myFranchiseId: string | null; isCommissioner: boolean; compact?: boolean;
  /** A contract league: the first view is My Contracts, drawn by the caller, in place of the keeper desk. */
  contracts?: (phone: boolean) => ReactNode;
  /** The Draft Picks view's board; no view without it. */
  picks?: (teams: Team[], phone: boolean) => ReactNode;
  slots?: DynastyDeskSlots;
}) {
  const framed = useLeagueFrame() != null;
  const [ownView, setOwnView] = useState<View>("keepers");
  const view = slots.view ?? ownView;
  const setView = slots.onView ?? setOwnView;
  const [rankKey, setRankKey] = useState<string>(() => { try { return localStorage.getItem(RANK_KEY) ?? "consensus"; } catch { return "consensus"; } });
  const pickRank = (k: string) => { setRankKey(k); try { localStorage.setItem(RANK_KEY, k); } catch { /* private window */ } };
  const rk = makeRanker(d, rankKey);
  const rankBy = view !== "picks" && <RankBy d={d} rk={rk} onChange={pickRank} compact={compact} />;
  const views: { key: View; label: string }[] = [{ key: "keepers", label: contracts ? "My Contracts" : "My Keepers" }, { key: "rosters", label: "Team Rosters" }, ...(picks ? [{ key: "picks" as const, label: "Draft Picks" }] : [])];
  const k = d.keepers;
  const declaredTeams = d.teams.filter((t) => declaredOf(t, k)).length;
  const strip = (
    <div className={`flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] ${compact ? "px-4 py-2" : "px-6 py-3"}`}>
      {contracts ? <span className="text-muted-foreground">{DESK_CONTRACTS_LINE}</span> : k.count > 0 ? <>
        {k.deadline && <span><b>Keeper Deadline</b> <span className="font-mono">{fmtIsoDate(k.deadline)}</span>{daysTo(k.deadline) >= 0 && <span className="text-muted-foreground"> · {daysAwayText(daysTo(k.deadline))}</span>}</span>}
        <span><b>Keepers per Team</b> <span className="font-mono">{k.count}</span>{k.prospectSpots > 0 && <span className="text-muted-foreground"> · {k.prospectSpots} spots only prospects or rookies fill, so {k.veteranLimit} veterans at most</span>}</span>
        {k.minorsFree && <span className="text-muted-foreground">Players in a Minors slot keep free.</span>}
        <span><b>Declared</b> <span className="font-mono">{declaredTeams} of {d.teams.length} teams</span></span>
      </> : <span className="text-muted-foreground">{DESK_NO_KEEPERS_LINE}</span>}
    </div>
  );
  if (compact) {
    return (
      <div>
        <Segmented className="mx-4 mb-1 mt-2" items={views} value={view} onChange={setView} />
        {view === "keepers" && contracts?.(true)}
        {view === "keepers" && !contracts && <PhoneKeepers d={d} rk={rk} onRank={pickRank} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} api={api} />}
        {view === "rosters" && (slots.rosters?.(true) ?? <PhoneRosters d={d} rk={rk} onRank={pickRank} myFranchiseId={myFranchiseId} />)}
        {view === "picks" && slots.picksTop}
        {view === "picks" && picks?.(d.teams, true)}
      </div>
    );
  }
  if (framed && contracts) return <ContractDynasty d={d} rk={rk} onRank={pickRank} views={views} view={view} onView={setView} contracts={contracts(false)} picks={picks?.(d.teams, false)} />;
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHead title="Dynasty Management" right={<ViewTabs items={views} active={view} onChange={setView} />} />
        {strip}
        {rankBy}
      </Card>
      {view === "keepers" && contracts && <Card>{contracts(false)}</Card>}
      {view === "keepers" && !contracts && (k.desk && k.count > 0
        ? <>
            <KeeperDesk d={d} rk={rk} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} api={api} />
            <Card><CardHead title="League Keepers and Picks" /><LeagueKeepers d={d} /></Card>
          </>
        : (
          <div className="grid items-start gap-4 lg:grid-cols-[520px_minmax(0,1fr)]">
            <Card><MyKeepers d={d} rk={rk} myFranchiseId={myFranchiseId} isCommissioner={isCommissioner} api={api} /></Card>
            <Card><CardHead title="League Keepers and Picks" /><LeagueKeepers d={d} /></Card>
          </div>
        ))}
      {view === "rosters" && (slots.rosters?.(false) ?? <DeskRosters d={d} rk={rk} />)}
      {view === "picks" && slots.picksTop}
      {view === "picks" && picks && <Card><CardHead title="Draft Picks" />{picks(d.teams, false)}</Card>}
    </div>
  );
}

/** The keeper desk: my roster by Player Values with a box per player, the count against the limit, Save. */
function MyKeepers({ d, rk, myFranchiseId, isCommissioner, api, compact = false }: { d: Payload; rk: Ranker; myFranchiseId: string | null; isCommissioner: boolean; api: KeeperApi; compact?: boolean }) {
  const { team, setFid, sel, busy, count, counted, vets, pros, vetsOver, value, canEdit, over, toggle, fill, clear, save } = useKeeperDesk(d, rk, myFranchiseId, isCommissioner, api);
  const k = d.keepers;
  const pad = compact ? "px-4" : "px-6";
  if (!team) return <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{DESK_NO_TEAM_LINE}</div>;
  const main = rk.sort(team.players.filter((p) => !p.minors));
  const minors = rk.sort(team.players.filter((p) => p.minors));
  const pct = k.count > 0 ? Math.min(100, Math.round((counted / k.count) * 100)) : 0;
  // Keeper customization: a Cost column whenever the league charges picks.
  const showCost = !!k.costModel && k.costModel !== "none";
  // Keeper price (contract salary or last price, plus the raise): a Price column and the total the kept players take from the auction budget.
  const showPrice = !!k.showPrice;
  const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
  const selPrice = Math.round(team.players.filter((p) => sel.has(p.playerId) && p.price != null).reduce((s, p) => s + Number(p.price), 0) * 100) / 100;
  const seats = seatsFor(d, team, sel);
  const row = (p: P) => (
    <tr key={p.playerId} className={`border-t border-border ${sel.has(p.playerId) ? "bg-success/10" : ""}`}>
      <td className={`${compact ? "pl-4" : "pl-6"} pr-2 align-middle`}><KeepBox on={sel.has(p.playerId)} free={k.minorsFree && p.minors} onClick={canEdit ? () => toggle(p) : undefined} label={p.name} /></td>
      <td className="py-1.5 pr-2"><div className="text-[13px] font-semibold leading-tight"><Name p={p} />{k.prospectSpots > 0 && p.prospect && <span className="ml-1.5 rounded-[4px] border border-orange-500/60 px-1 text-[10px] font-bold text-orange-700">Prospect</span>}</div><div className="text-[11.5px] text-muted-foreground"><Details p={p} /></div></td>
      {showCost && <td className="whitespace-nowrap pr-2 text-right text-[12px] tabular-nums" title={p.nextCostLabel ? `Kept again next year: ${p.nextCostLabel}` : undefined}><span className={p.costLabel === "Not keepable" ? "font-semibold text-destructive" : "font-semibold"}>{p.costLabel || ""}</span></td>}
      {showPrice && <td className="whitespace-nowrap pr-2 text-right text-[12px] font-semibold tabular-nums" title={p.nextPrice != null ? `Kept again next year: ${money(p.nextPrice)}` : undefined}>{p.price != null ? money(p.price) : ""}{p.priceLine && <span className="block whitespace-normal text-[10.5px] font-normal text-muted-foreground">{p.priceLine}</span>}</td>}
      <td className={`${compact ? "pr-4" : "pr-6"} whitespace-nowrap text-right font-mono text-[12.5px] font-semibold`}>{rk.show(p)}</td>
    </tr>
  );
  return (
    <div>
      <div className={`flex flex-col gap-2 ${pad} py-3`}>
        {isCommissioner && (
          <label className={`flex gap-2 text-[12px] font-semibold text-muted-foreground ${compact ? "flex-col" : "items-center"}`}>Declaring For
            <select value={team.id} onChange={(e) => setFid(e.target.value)} className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground">
              {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.mine ? " (you)" : ""}</option>)}
            </select>
          </label>
        )}
        <div className="flex items-baseline gap-3">
          <span className="font-display text-[24px] leading-none text-secondary">{team.mine ? "My Keepers" : team.name}</span>
          {k.count > 0 && <span className={`ml-auto font-display text-[34px] leading-none ${over ? "text-destructive" : "text-secondary"}`}>{counted} of {k.count}</span>}
        </div>
        {k.count > 0 && <div className="h-2 overflow-hidden rounded-[3px] bg-muted"><div className={`h-2 ${over ? "bg-destructive" : "bg-success"}`} style={{ width: `${pct}%` }} /></div>}
        {k.rule && <div className="text-[12.5px] text-muted-foreground">{k.rule}</div>}
        {showCost && seats && seats.rounds.length > 0 && <div className="text-[12.5px]">Rounds used: <b>{seats.rounds.join(", ")}</b>{seats.moved > 0 && <span className="text-muted-foreground"> · {seatMovedLine(seats.moved)}</span>}</div>}
        {showPrice && selPrice > 0 && <div className="text-[12.5px]">Keeper prices: <b className="tabular-nums">{money(selPrice)}</b>{k.priceBasis === "last_price" ? " from next year's auction budget" : ""}</div>}
        {k.prospectSpots > 0 && <div className="font-mono text-[12.5px]"><span className={vetsOver ? "font-bold text-destructive" : ""}>Veterans {vets} of {k.veteranLimit}</span> <span className="text-muted-foreground">·</span> Prospects and Rookies {pros} <span className="text-muted-foreground">({k.prospectSpots} spots are theirs)</span></div>}
        <div className="text-[12.5px]">Kept {d.metrics?.options.find((o) => o.key === "value")?.label ?? "Value"} <b className="font-mono">{money(Math.round(value * 10) / 10)}</b>
          <span className="text-muted-foreground"> · {k.count === 0 ? "keepers are off" : !k.open ? (k.deadline ? `the deadline (${fmtIsoDate(k.deadline)}) has passed` : "keepers are locked") : keeperDeskOverLine(k, count) ?? `${k.count - counted} spots open${k.deadline ? ` · locks ${fmtIsoDate(k.deadline)}` : ""}`}</span></div>
        {canEdit && (
          <div className="flex flex-wrap gap-2 pt-1">
            {compact ? <BigButton onClick={save} disabled={busy || over}>Save Keepers</BigButton> : <SmallButton onClick={save} disabled={busy || over}>Save Keepers</SmallButton>}
            <SmallButton variant="outline" onClick={fill} disabled={busy}>Fill by {rk.opt.short}</SmallButton>
            <SmallButton variant="ghost" onClick={clear} disabled={busy}>Clear</SmallButton>
          </div>
        )}
      </div>
      <table className="w-full">
        <thead><tr className="text-left text-[11px] font-semibold text-muted-foreground"><th className={`${compact ? "pl-4" : "pl-6"} pb-1 font-semibold`}>Keep</th><th className="pb-1 font-semibold">Player</th>{showCost && <th className="pb-1 pr-2 text-right font-semibold">Cost</th>}{showPrice && <th className="pb-1 pr-2 text-right font-semibold">Price</th>}<th className={`${compact ? "pr-4" : "pr-6"} pb-1 text-right font-semibold`}>{rk.opt.short}</th></tr></thead>
        <tbody>{main.map(row)}</tbody>
      </table>
      {minors.length > 0 && <>
        <div className={`${pad} pb-1 pt-3 font-display text-[18px] text-secondary`}>Minors{k.minorsFree ? " · Keep Free" : ""}</div>
        <table className="w-full"><tbody>{minors.map(row)}</tbody></table>
      </>}
    </div>
  );
}

/** One of the desk's tiles. */
function DeskTileCard({ t, phone = false }: { t: DeskTile; phone?: boolean }) {
  return (
    <div className={`rounded-[10px] border border-border bg-card ${phone ? "px-2.5 py-2" : "px-3 py-2.5"}`}>
      <div className="text-[11.5px] font-semibold text-muted-foreground">{t.label}</div>
      <div className={`mt-1 font-display leading-none ${phone ? "text-[24px]" : "text-[28px]"} ${toneText(t.tone)}`}>{t.value}</div>
      {t.sub && <div className={`mt-0.5 text-[11px] ${t.tone === "neg" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{t.sub}</div>}
    </div>
  );
}

type DeskOrder = "best" | "rank";

/**
 * The Keepers desk, desktop: the team's keepers against
 * the rule with next season's cost, Proj $ and the surplus on every row (GET /dynasty, keeperOutlook), the four
 * tiles, the Cost vs Value Map beside the table with the clicked player's salary breakdown under it,
 * headers that sort, a Best Keeps order and Suggested Keepers, which fills the boxes and says
 * why; the manager still saves. A synced league's book has no desk values and keeps MyKeepers.
 */
function KeeperDesk({ d, rk, myFranchiseId, isCommissioner, api }: { d: Payload; rk: Ranker; myFranchiseId: string | null; isCommissioner: boolean; api: KeeperApi }) {
  const desk = useKeeperDesk(d, rk, myFranchiseId, isCommissioner, api);
  // Null is the Best Keeps order. Every header sorts; Order is the two sorts people reach for most.
  const [sort, setSort] = useState<DeskSort | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const { team } = desk;
  const k = d.keepers;
  const r = desk.rules!;
  if (!team) return <Card><div className="px-6 py-4 text-[13px] text-muted-foreground">{DESK_NO_TEAM_LINE}</div></Card>;
  const priced = r.kind !== "values";
  const showRank = !!d.metrics?.options.length;
  const salaried = r.kind === "salary";
  const best: DeskSort = { key: priced ? "surplus" : "value", dir: "desc" };
  const active = sort ?? best;
  const sortList = (list: P[]) => {
    const ranked = new Map(rk.sort(list).map((p, i) => [p.playerId, i]));
    const read: Record<DeskSortKey, (p: P) => number | string | null | undefined> = {
      keep: (p) => (desk.sel.has(p.playerId) ? 1 : 0), player: (p) => p.name, salary: (p) => p.salary, cost: (p) => p.next?.cost,
      value: (p) => p.next?.value, surplus: (p) => p.next?.surplus, rank: (p) => (rk.score(p) == null ? null : ranked.get(p.playerId)),
    };
    return sortDesk(list, active, read[active.key]);
  };
  const main = sortList(team.players.filter((p) => !p.minors));
  const minors = sortList(team.players.filter((p) => p.minors));
  const stepsOf = (p: P) => stepsFor(p, r);
  // The player whose salary the table under the map works out: the one clicked, else the top of the list.
  const picked = salaried ? team.players.find((p) => p.playerId === pickedId) ?? main[0] ?? null : null;
  const declared = d.teams.filter((t) => declaredOf(t, k)).length;
  const sub = [k.count > 0 ? `Keep up to ${k.count}` : "Keepers are off", k.deadline ? (k.open ? `Locks ${fmtIsoDate(k.deadline)}` : `The deadline (${fmtIsoDate(k.deadline)}) has passed`) : null, `${declared} of ${d.teams.length} teams declared`].filter(Boolean).join(" · ");
  const th = "pb-1.5 pt-2.5 text-[11px] font-semibold text-muted-foreground";
  const row = (p: P) => {
    const n = p.next;
    const steps = stepsOf(p);
    const isPicked = picked?.playerId === p.playerId;
    return (
      <tr key={p.playerId} onClickCapture={salaried ? () => setPickedId(p.playerId) : undefined} className={`border-t border-border ${desk.sel.has(p.playerId) ? "bg-success/10" : ""} ${salaried ? "cursor-pointer hover:bg-muted/40" : ""}`}>
        <td className={`pl-4 pr-2 align-middle ${isPicked ? "shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}><KeepBox on={desk.sel.has(p.playerId)} free={k.minorsFree && p.minors} onClick={desk.canEdit ? () => desk.toggle(p) : undefined} label={p.name} /></td>
        <td className="py-1.5 pr-3"><div className="whitespace-nowrap text-[13px] font-semibold leading-tight"><Name p={p} />{k.prospectSpots > 0 && p.prospect && <span className="ml-1.5 rounded-[4px] border border-orange-500/60 px-1 text-[10px] font-bold text-orange-700">Prospect</span>}</div><div className="text-[11.5px] text-muted-foreground"><Details p={p} /></div></td>
        {salaried && <td className="whitespace-nowrap px-2 text-right text-[12.5px] tabular-nums text-muted-foreground">{p.costCell ?? "-"}</td>}
        {salaried && <td className="whitespace-nowrap px-2 text-right text-[12.5px] tabular-nums">{steps && n?.costLabel && n.costLabel !== "Not Keepable" ? <CostHover label={n.costLabel} steps={steps} onPick={() => setPickedId(p.playerId)} /> : <span className={n?.costLabel === "Not Keepable" ? "font-semibold text-destructive" : "font-semibold"}>{n?.costLabel ?? "-"}</span>}</td>}
        {priced && !salaried && <td className="whitespace-nowrap px-2 text-right text-[12.5px] tabular-nums"><span className={n?.costLabel === "Not Keepable" ? "font-semibold text-destructive" : "font-semibold"}>{n?.costLabel ?? "-"}</span>{n?.costSub && <span className="block whitespace-normal text-[10.5px] font-normal text-muted-foreground">{n?.costSub}</span>}</td>}
        <td className="whitespace-nowrap px-2 text-right text-[12.5px] tabular-nums">{n?.valueLabel ?? "-"}</td>
        {priced && <td className={`whitespace-nowrap px-2 text-right text-[12.5px] font-bold tabular-nums ${toneText(n?.tone)}`}>{n?.surplusLabel ?? "-"}</td>}
        {showRank && <td className="whitespace-nowrap pl-2 pr-4 text-right font-mono text-[12.5px] font-semibold">{rk.show(p)}</td>}
      </tr>
    );
  };
  const sortTh = (key: DeskSortKey, label: string, cls: string) => {
    const on = active.key === key ? active.dir : null;
    return (
      <th scope="col" aria-sort={on ? (on === "asc" ? "ascending" : "descending") : undefined} className={`${cls} ${th}`}>
        <button type="button" onClick={() => setSort(nextDeskSort(active, key))} className={`inline-flex items-center whitespace-nowrap hover:text-foreground ${on ? "text-foreground" : ""}`}>{label}<SortArrow dir={on} /></button>
      </th>
    );
  };
  const head = (
    <tr className="text-left">
      {sortTh("keep", "Keep", "pl-4 pr-2")}{sortTh("player", "Player", "pr-3")}
      {salaried && sortTh("salary", `${r.season - 1} Cost`, "px-2 text-right")}
      {priced && sortTh("cost", `${r.season} Cost`, "px-2 text-right")}
      {sortTh("value", `${r.season} Proj $`, "px-2 text-right")}
      {priced && sortTh("surplus", "Surplus", "px-2 text-right")}
      {showRank && sortTh("rank", rk.opt.short, "pl-2 pr-4 text-right")}
    </tr>
  );
  const orderOn: DeskOrder | "" = active.key === best.key && active.dir === best.dir ? "best" : active.key === "rank" && active.dir === "asc" ? "rank" : "";
  const status = keeperDeskOverLine(k, desk.count);
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-col gap-3 px-6 py-4">
          {isCommissioner && (
            <label className="flex items-center gap-2 text-[12px] font-semibold text-muted-foreground">Declaring For
              <select value={team.id} onChange={(e) => desk.setFid(e.target.value)} className="h-9 min-w-0 max-w-[320px] flex-1 rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground">
                {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.mine ? " (you)" : ""}</option>)}
              </select>
            </label>
          )}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="font-display text-[34px] leading-none text-secondary">{team.mine ? "My Keepers" : team.name}</div>
              <div className="mt-1 text-[13px] text-muted-foreground">{sub}</div>
            </div>
            {desk.canEdit && (
              <div className="flex gap-2">
                <SmallButton onClick={desk.suggest} disabled={desk.busy}>Suggested Keepers</SmallButton>
                <SmallButton variant="outline" onClick={desk.clear} disabled={desk.busy}>Clear</SmallButton>
              </div>
            )}
          </div>
          {desk.tiles && <div className={`grid gap-3 ${desk.tiles.length > 2 ? "grid-cols-2 md:grid-cols-4" : "grid-cols-2"}`}>{desk.tiles.map((t) => <DeskTileCard key={t.key} t={t} />)}</div>}
          {k.rule && <div className="text-[12.5px] text-muted-foreground">{k.rule}</div>}
          {k.prospectSpots > 0 && <div className="font-mono text-[12.5px]"><span className={desk.vetsOver ? "font-bold text-destructive" : ""}>Veterans {desk.vets} of {k.veteranLimit}</span> <span className="text-muted-foreground">·</span> Prospects and Rookies {desk.pros} <span className="text-muted-foreground">({k.prospectSpots} spots are theirs)</span></div>}
        </div>
      </Card>
      <div className={`grid items-start gap-4 ${desk.map || picked ? "xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]" : ""}`}>
        {(desk.map || picked) && (
          <div className="flex min-w-0 flex-col gap-4 self-stretch">
            {desk.map && <Card><div className="px-4 py-3.5"><KeeperDeskMap map={desk.map} unit={r.unit} /></div></Card>}
            {/* The breakdown stays beside the long table as it scrolls, below the site header. */}
            {picked && <div className="xl:sticky xl:top-20"><Card><CostDetail name={picked.name} season={r.season} steps={stepsOf(picked)} value={{ head: `${r.season} Proj $`, label: picked.next?.valueLabel ?? "-" }} surplus={picked.next?.surplusLabel ?? null} surplusCls={toneText(picked.next?.tone)} /></Card></div>}
          </div>
        )}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
            <span className="text-[12px] font-semibold text-muted-foreground">Order</span>
            <Segmented className="min-w-[220px]" aria-label="Order" items={[{ key: "best" as DeskOrder, label: "Best Keeps" }, { key: "rank" as DeskOrder, label: rk.opt.short }]} value={orderOn as DeskOrder} onChange={(o) => setSort(o === "best" ? null : { key: "rank", dir: "asc" })} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>{head}</thead>
              <tbody>{main.map(row)}</tbody>
              {minors.length > 0 && <tbody><tr><td colSpan={7} className="px-4 pb-1 pt-3 font-display text-[18px] text-secondary">Minors{k.minorsFree ? " · Keep Free" : ""}</td></tr>{minors.map(row)}</tbody>}
            </table>
          </div>
          {(desk.reason || status) && (
            <div className="border-t border-border px-4 py-3 text-[12.5px] leading-relaxed text-muted-foreground">
              {status && <div className="font-semibold text-destructive">{status}</div>}
              {desk.reason && <div>{desk.reason}</div>}
            </div>
          )}
          {desk.canEdit && (
            <div className="flex justify-end gap-2 px-4 pb-4 pt-1">
              {desk.dirty && <SmallButton variant="outline" onClick={desk.undo} disabled={desk.busy}>Undo</SmallButton>}
              <SmallButton onClick={desk.save} disabled={desk.busy || desk.over}>{desk.busy ? "Saving" : "Save Keepers"}</SmallButton>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// Re-seed the boxes when the saved keepers change (after a save or a refetch).
const keeperKey = (t: Team | null) => (t ? t.players.filter((p) => p.keeper).map((p) => p.playerId).join(",") : "");

/**
 * One team's keepers and picks, above the League Keepers table. Its kept players with what each costs and is worth, the kept totals, and every pick it holds by season. A league
 * that hides keepers until the deadline shows another team's status, never its count or names.
 */
export function TeamKeeperPanel({ t, d, compact = false, onClose }: { t: Team; d: Payload; compact?: boolean; onClose: () => void }) {
  const k = d.keepers;
  const r = k.desk ?? null;
  const priced = !!r && r.kind !== "values";
  const salaried = r?.kind === "salary";
  const kept = bestKeepsOrder(t.players.filter((p) => p.keeper));
  const st = status(t, k);
  const sub = [t.manager, k.count > 0 ? (t.kept == null ? KEPT_HIDDEN : `${t.kept} of ${k.count} kept`) : null].filter(Boolean).join(" · ");
  const seasons = d.boards.map((b) => ({ season: b.season, picks: b.cells.filter((c) => c.ownerId === t.id).sort((x, y) => x.round - y.round || x.slot - y.slot) })).filter((s) => s.picks.length > 0);
  const nameOf = (id: string) => d.teams.find((x) => x.id === id)?.name ?? "another team";
  const th = "pb-1 text-[11px] font-semibold text-muted-foreground";
  const td = "whitespace-nowrap py-1.5 pl-3 text-right text-[12.5px] tabular-nums";
  const pad = compact ? "px-4" : "px-6";
  const cost = (p: P) => {
    const n = p.next;
    const steps = stepsFor(p, r);
    if (steps && n?.costLabel && n.costLabel !== "Not Keepable") return compact ? <CostPop label={n.costLabel} steps={steps} /> : <CostHover label={n.costLabel} steps={steps} />;
    return <span className={n?.costLabel === "Not Keepable" ? "font-semibold text-destructive" : "font-semibold"}>{n?.costLabel ?? p.costCell ?? "-"}</span>;
  };
  return (
    <div className={`${pad} py-3`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-display text-[22px] leading-none text-secondary">{t.name}</div>
          <div className="mt-1 text-[12.5px] text-muted-foreground">{sub}{st && <>{sub ? " · " : ""}<span className={`font-semibold ${statusCls(st)}`}>{st}</span></>}</div>
        </div>
        <SmallButton variant="outline" onClick={onClose}>Close</SmallButton>
      </div>
      {t.keptHead && <div className="mt-2 flex flex-wrap gap-x-5 gap-y-0.5 text-[12.5px]">{t.keptHead.map((h) => <span key={h.label} className="whitespace-nowrap"><span className="text-muted-foreground">{h.label}</span> <b className={`tabular-nums ${toneText(h.tone)}`}>{h.value}</b></span>)}</div>}
      <div className={`mt-3 grid gap-4 ${compact ? "" : "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"}`}>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">Keepers</div>
          {kept.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="mt-1 w-full border-collapse">
                <thead>
                  <tr className="text-left">
                    <th scope="col" className={th}>Player</th>
                    {salaried && !compact && <th scope="col" className={`${th} pl-3 text-right`}>{r!.season - 1} Cost</th>}
                    {priced && <th scope="col" className={`${th} pl-3 text-right`}>{r!.season} Cost</th>}
                    {r && !compact && <th scope="col" className={`${th} pl-3 text-right`}>{r.season} Proj $</th>}
                    {priced && <th scope="col" className={`${th} pl-3 text-right`}>Surplus</th>}
                  </tr>
                </thead>
                <tbody>
                  {kept.map((p) => (
                    <tr key={p.playerId} className="border-t border-border">
                      <td className="py-1.5 pr-2"><div className="whitespace-nowrap text-[13px] font-semibold leading-tight"><Name p={p} /></div><div className="mt-0.5 text-[11px] text-muted-foreground"><Details p={p} /></div></td>
                      {salaried && !compact && <td className={`${td} text-muted-foreground`}>{p.costCell ?? "-"}</td>}
                      {priced && <td className={td}>{cost(p)}</td>}
                      {r && !compact && <td className={td}>{p.next?.valueLabel ?? "-"}</td>}
                      {priced && <td className={`${td} font-bold ${toneText(p.next?.tone)}`}>{p.next?.surplusLabel ?? "-"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="mt-1 text-[12.5px] text-muted-foreground">{t.kept == null ? "The keepers stay hidden until the deadline." : t.kept > 0 ? `${t.kept} declared. The names stay hidden until the deadline.` : "No keepers declared yet."}</div>}
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">Picks</div>
          {seasons.length > 0 ? (
            <div className="mt-1 flex flex-col gap-2">
              {seasons.map((s) => (
                <div key={s.season}>
                  <div className="text-[11px] font-semibold text-muted-foreground">{s.season}</div>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {s.picks.map((c) => (
                      <span key={`${c.round}-${c.slot}-${c.originalId}`} className={`inline-flex h-6 items-center gap-1 rounded-[4px] border border-border bg-background px-1.5 font-mono text-[12px] ${c.used ? "text-muted-foreground line-through" : ""}`}>
                        {c.label}{c.traded && <span className="font-sans text-[10.5px] text-muted-foreground">from {nameOf(c.originalId)}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : <div className="mt-1 text-[12.5px] text-muted-foreground">No picks on the board.</div>}
        </div>
      </div>
    </div>
  );
}

/** Every team's keeper status and next season's picks by round; a row opens that team's keepers and picks above the table. */
function LeagueKeepers({ d, compact = false }: { d: Payload; compact?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  // The table runs long, so a team near the bottom would open its panel off screen.
  useEffect(() => { if (open) panel.current?.scrollIntoView({ block: compact ? "start" : "nearest", behavior: "smooth" }); }, [open, compact]);
  const picked = d.teams.find((t) => t.id === open) ?? null;
  const k = d.keepers;
  const next = d.boards[0];
  const rounds = compact ? 0 : Math.min(5, next?.rounds ?? 0);
  const prospects = !compact && k.prospectSpots > 0;
  // Even column spacing, the same gutter on both sides of the card, no footnote.
  const first = compact ? "pl-4 pr-2" : "pl-6 pr-3";
  const last = compact ? "pl-2 pr-4" : "pl-2 pr-6";
  const mid = "px-3";
  // A Manager column beside the team on desktop; the phone puts the manager under the team name.
  const managers = d.teams.some((t) => t.manager);
  const cols = 3 + (prospects ? 1 : 0) + (compact ? 0 : 1) + (managers && !compact ? 1 : 0) + rounds;
  const th = "pb-2 text-[11px] font-semibold text-muted-foreground";
  return (
    <div>
      {picked && <div ref={panel} className="scroll-mt-20 border-y border-border bg-muted/30"><TeamKeeperPanel t={picked} d={d} compact={compact} onClose={() => setOpen(null)} /></div>}
      <div className={compact ? "" : "overflow-x-auto"}>
      <table className="w-full border-collapse">
        <thead>
          {rounds > 0 && (
            <tr>
              <th colSpan={cols - rounds} />
              <th colSpan={rounds} className={`${last} pb-1 text-center text-[11px] font-semibold text-muted-foreground`}>{next.season} Picks by Round</th>
            </tr>
          )}
          <tr className="text-left">
            <th className={`${first} ${th}`}>Team</th>
            {managers && !compact && <th className={`${mid} ${th}`}>Manager</th>}
            <th className={`${mid} ${th} text-right`}>Keepers</th>
            {prospects && <th className={`${mid} ${th} text-right`}>Prospects</th>}
            {!compact && <th className={`${mid} ${th}`}>Status</th>}
            <th className={`${rounds > 0 ? mid : last} ${th} text-right`}>Kept $</th>
            {Array.from({ length: rounds }, (_, i) => <th key={i} className={`${i === rounds - 1 ? last : "px-1"} ${th} text-center`}>R{i + 1}</th>)}
          </tr>
        </thead>
        <tbody>
          {d.teams.map((t) => {
            const st = status(t, k);
            const counts = next?.counts[t.id] ?? [];
            return (
              <tr key={t.id} onClick={() => setOpen(open === t.id ? null : t.id)} className={`cursor-pointer border-t border-border hover:bg-muted/40 ${open === t.id ? "bg-primary/[0.08]" : t.mine ? "bg-secondary/5" : ""}`}>
                <td className={`${first} py-2 text-[13px] font-semibold leading-tight ${open === t.id ? "shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}><button type="button" aria-pressed={open === t.id} className="text-left font-semibold hover:underline">{t.name}</button>{compact && t.manager && <div className="text-[11px] font-normal text-muted-foreground">{t.manager}</div>}{compact && st && <div className={`text-[11px] font-semibold ${statusCls(st)}`}>{st}</div>}</td>
                {managers && !compact && <td className={`${mid} text-[13px] text-muted-foreground`}>{t.manager ?? "-"}</td>}
                {t.kept == null
                  ? <td colSpan={prospects ? 2 : 1} className={`${mid} text-right text-[12px] text-muted-foreground`}>{KEPT_HIDDEN}</td>
                  : <>
                      <td className={`${mid} whitespace-nowrap text-right font-mono text-[13px]`}><b>{t.kept}</b>{k.count > 0 && <span className="text-muted-foreground">/{k.count}</span>}</td>
                      {prospects && <td className={`${mid} text-right font-mono text-[13px]`}>{t.keptProspects}</td>}
                    </>}
                {!compact && <td className={`${mid} whitespace-nowrap text-[12px] font-semibold ${statusCls(st)}`}>{st}</td>}
                <td className={`${rounds > 0 ? mid : last} whitespace-nowrap text-right font-mono text-[12.5px]`}>{money(t.keptValue)}</td>
                {Array.from({ length: rounds }, (_, i) => { const n = counts[i] ?? 0; return <td key={i} className={`${i === rounds - 1 ? last : "px-1"} py-1.5`}><span className={`mx-auto flex h-7 w-8 items-center justify-center rounded-[4px] border font-mono text-[12px] ${n === 0 ? "border-border text-muted-foreground/60" : n > 1 ? "border-secondary bg-secondary font-bold text-white" : "border-border"}`}>{n}</span></td>; })}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <div className="h-2" />
    </div>
  );
}

/** Team Rosters' cost and rank columns: fixed widths so each team's values line up down the column. */
const COST_COL = "w-[4.5rem] shrink-0 pl-2 text-right";
const SURPLUS_COL = "w-[4.75rem] shrink-0 pl-2 text-right";
const RANK_COL = "min-w-[3.25rem] shrink-0 pl-2 text-right";

/** The Team Rosters header's kept figures (Keeper and Dynasty Values, Phase 2; keeperOutlook.keptHead), label left and value right. */
function KeptHeadLines({ items }: { items: KeptHeadItem[] }) {
  return (
    <div className="mt-1 grid gap-y-px text-[11px]">
      {items.map((h) => <div key={h.label} className="flex justify-between gap-3 whitespace-nowrap"><span className="text-muted-foreground">{h.label}</span><b className={`font-mono font-semibold ${toneText(h.tone)}`}>{h.value}</b></div>)}
    </div>
  );
}

/** Every team as a column, best Player Values first, keepers checked (Option 1 without the pick grid). */
function DeskRosters({ d, rk }: { d: Payload; rk: Ranker }) {
  const k = d.keepers;
  // Columns wide enough for a full name on one line, the player's details on the second,
  // the row scrolls sideways with arrows that step one team at a time, and a team bar jumps to any roster.
  const scroller = useRef<HTMLDivElement | null>(null);
  const cols = useRef<Record<string, HTMLDivElement | null>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const PAD = 24; // the row's px-6, so a column lands at the card's inner edge
  const [edge, setEdge] = useState<{ left: boolean; right: boolean }>({ left: false, right: true });
  const readEdge = () => { const el = scroller.current; if (!el) return; setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 }); };
  useEffect(() => { readEdge(); const on = () => readEdge(); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);
  const goTo = (id: string) => {
    const el = scroller.current; const col = cols.current[id];
    if (!el || !col) return;
    el.scrollTo({ left: Math.max(0, col.offsetLeft - PAD), behavior: "smooth" });
    setPicked(id);
  };
  const step = (dir: 1 | -1) => {
    const el = scroller.current; if (!el) return;
    const lefts = d.teams.map((t) => ({ id: t.id, x: Math.max(0, (cols.current[t.id]?.offsetLeft ?? 0) - PAD) }));
    const at = el.scrollLeft;
    const next = dir === 1 ? lefts.find((c) => c.x > at + 4) : [...lefts].reverse().find((c) => c.x < at - 4);
    if (next) { el.scrollTo({ left: next.x, behavior: "smooth" }); setPicked(null); }
  };
  const arrow = "flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-foreground disabled:opacity-40";
  // A Surplus column beside the cost column where keepers carry a cost (Phase 2).
  const surplus = !!k.costHead && !!k.desk && k.desk.kind !== "values";
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 px-6 py-3">
        <span className="mr-1 text-[12px] font-semibold text-muted-foreground">Jump to</span>
        {d.teams.map((t) => (
          <button key={t.id} type="button" onClick={() => goTo(t.id)}
            className={`rounded-md border px-2.5 py-1.5 text-[12.5px] font-semibold ${picked === t.id ? "border-secondary bg-secondary text-white" : t.mine ? "border-secondary text-secondary" : "border-border text-foreground hover:bg-muted/50"}`}>
            {t.name}
          </button>
        ))}
        <span className="ml-auto flex gap-1.5">
          <button type="button" aria-label="Previous team" onClick={() => step(-1)} disabled={!edge.left} className={arrow}><ChevronLeft className="h-4 w-4" /></button>
          <button type="button" aria-label="Next team" onClick={() => step(1)} disabled={!edge.right} className={arrow}><ChevronRight className="h-4 w-4" /></button>
        </span>
      </div>
      <div ref={scroller} onScroll={readEdge} className="relative flex gap-2 overflow-x-auto px-6 pb-4" style={{ scrollSnapType: "x proximity" }}>
        {d.teams.map((t) => {
          const main = rk.sort(t.players.filter((p) => !p.minors));
          const minors = rk.sort(t.players.filter((p) => p.minors));
          const hot = picked === t.id;
          return (
            <div key={t.id} ref={(el) => { cols.current[t.id] = el; }} style={{ scrollSnapAlign: "start" }}
              className={`w-max min-w-[216px] shrink-0 overflow-hidden rounded-md border bg-card ${hot ? "border-secondary ring-2 ring-secondary" : t.mine ? "border-secondary ring-1 ring-secondary" : "border-border"}`}>
              <div className={`border-b border-border px-2.5 py-2 ${t.mine || hot ? "bg-secondary/5" : ""}`}>
                <div className="whitespace-nowrap text-[13px] font-bold leading-tight">{t.name}</div>
                <div className="mt-1 whitespace-nowrap font-mono text-[11px]">{t.kept == null ? <span className="text-muted-foreground">Keepers hidden until the deadline · {t.rosterSize} on roster</span> : <><b>{t.kept}</b>{k.count > 0 ? ` of ${k.count}` : ""} <span className="text-muted-foreground">kept · {t.rosterSize} on roster</span></>}</div>
                {t.keptHead && <KeptHeadLines items={t.keptHead} />}
                <div className="mt-0.5 flex whitespace-nowrap text-[10.5px] font-semibold text-muted-foreground"><span>Player</span>{k.costHead && <span className={`ml-auto ${COST_COL}`}>{k.costHead}</span>}{surplus && <span className={SURPLUS_COL}>Surplus</span>}<span className={k.costHead ? RANK_COL : "ml-auto pl-3"}>{rk.opt.short}</span></div>
              </div>
              {[...main, ...minors].map((p, i) => (
                <div key={p.playerId}>
                  {i === main.length && minors.length > 0 && <div className="border-b border-border bg-muted/40 px-2.5 py-1 font-display text-[15px] text-secondary">Minors{k.minorsFree ? " · Keep Free" : ""}</div>}
                  <div className={`flex items-center gap-2 border-b border-border px-2.5 py-1.5 ${p.keeper ? "bg-success/10" : ""}`}>
                    <KeepBox on={p.keeper} label={p.name} />
                    <div className="min-w-0 flex-1">
                      <div className="whitespace-nowrap text-[12.5px] font-semibold leading-tight"><Name p={p} /></div>
                      <div className="flex items-baseline gap-2 whitespace-nowrap text-[11px] text-muted-foreground">
                        <Details p={p} />
                        {p.prospect && k.prospectSpots > 0 && <span className="font-bold text-orange-700">Prospect</span>}
                        {k.costHead && <span className={`ml-auto font-mono ${COST_COL}`}>{p.costCell ?? "-"}</span>}
                        {surplus && <span className={`font-mono font-semibold ${SURPLUS_COL} ${toneText(p.next?.tone)}`}>{p.next?.surplusLabel ?? "-"}</span>}
                        <span className={`${k.costHead ? RANK_COL : "ml-auto pl-2"} font-mono font-semibold text-foreground`}>{rk.show(p)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function PhoneRosters({ d, rk, onRank, myFranchiseId }: { d: Payload; rk: Ranker; onRank: (k: string) => void; myFranchiseId: string | null }) {
  // The keeper screen's style (tiles, chips, grouped rows) for every team's roster, read only.
  const [fid, setFid] = useState<string>(myFranchiseId ?? d.teams[0]?.id ?? "");
  // Every player shows by default; the Not kept group can fold.
  const [openRest, setOpenRest] = useState(true);
  const t = d.teams.find((x) => x.id === fid) ?? d.teams[0];
  if (!t) return null;
  const k = d.keepers;
  const rule = k.count > 0 && k.prospectSpots > 0;
  const order = [...d.teams].sort((a, b) => (a.mine ? -1 : b.mine ? 1 : 0));
  const st = status(t, k);
  const chipCls = (on: boolean) => `shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] font-semibold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground"}`;
  const tile = (label: string, big: string, of: string, sub: string, ok: boolean) => (
    <div className="rounded-[10px] border border-border px-2.5 py-2">
      <div className="text-[11px] font-semibold text-muted-foreground">{label}</div>
      <div className={`mt-0.5 font-display text-[26px] leading-none ${ok ? "text-primary" : "text-secondary"}`}>{big}<span className="text-[15px] text-muted-foreground">{of}</span></div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{sub}</div>
    </div>
  );
  const kept = rk.sort(t.players.filter((p) => p.keeper));
  const rest = rk.sort(t.players.filter((p) => !p.keeper));
  const shownRest = openRest ? rest : rest.slice(0, 4);
  const row = (p: P, i: number) => (
    <PhonePlayerRow key={p.playerId} zebra={i % 2 === 1} highlight={p.keeper} star={null} action={null} name={<Name p={p} />}
      meta={<>
        {p.mlb && <TeamBadge team={p.mlb} />}
        <span className="whitespace-nowrap">{[p.positions.join(", "), p.age != null ? fmtAge(p.age) : null].filter(Boolean).join(" · ")}</span>
        {rule && p.prospect && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-orange-500 text-[10px] font-bold leading-none text-white" aria-label="Prospect or rookie">P</span>}
        {p.il && <span className="inline-flex h-4 shrink-0 items-center justify-center rounded bg-destructive px-1 text-[10px] font-bold leading-none text-white" aria-label="On the injured list">IL</span>}
        {p.minors && <span className="text-[11px] font-semibold text-muted-foreground">Minors</span>}
        {k.costHead && p.costCell && (p.salary != null ? <SalaryBox amount={p.costCell} /> : <span className="whitespace-nowrap">· {k.costHead} {p.costCell}</span>)}
        {k.costHead && k.desk && k.desk.kind !== "values" && p.next?.surplusLabel && <span className="whitespace-nowrap">· Surplus <b className={`font-semibold ${toneText(p.next.tone)}`}>{p.next.surplusLabel}</b></span>}
      </>}
      right={<span className="shrink-0 text-right text-[15px] font-bold leading-[1.15] tabular-nums">{rk.score(p) != null ? rk.show(p) : "-"}</span>}
      cells={null} />
  );
  return (
    <div>
      <div className="flex touch-pan-x gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 pb-1 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {order.map((x) => <button key={x.id} type="button" data-no-touch-target="" aria-pressed={x.id === t.id} onClick={() => setFid(x.id)} className={chipCls(x.id === t.id)}>{x.mine ? "You" : x.name}</button>)}
      </div>
      <div className="flex items-baseline justify-between gap-2 px-4 pt-3">
        <span className="min-w-0 font-display text-[22px] leading-none">{t.name}</span>
        {st && <span className={`shrink-0 text-[12px] font-semibold ${statusCls(st)}`}>{st}</span>}
      </div>
      {t.manager && <div className="px-4 text-[12px] text-muted-foreground">{t.manager}</div>}
      <div className={`mx-4 mt-2.5 grid gap-2 ${rule && t.kept != null ? "grid-cols-3" : "grid-cols-2"}`}>
        {t.kept == null || t.keptVeterans == null || t.keptProspects == null
          ? <>
              {tile("Kept", "Hidden", "", "Until the deadline", false)}
              {tile("On Roster", String(t.rosterSize), "", "players", false)}
            </>
          : <>
              {k.count > 0
                ? tile("Kept", String(t.kept), `/${k.count}`, `${money(t.keptValue)} kept`, t.kept >= k.count)
                : tile("Roster", String(t.rosterSize), "", "players", false)}
              {rule
                ? <>
                    {tile("Veterans", String(t.keptVeterans), `/${k.veteranLimit}`, t.keptVeterans > k.veteranLimit ? `${t.keptVeterans - k.veteranLimit} over` : `${k.veteranLimit - t.keptVeterans} open`, t.keptVeterans <= k.veteranLimit && t.kept > 0)}
                    {tile("Prospects", String(t.keptProspects), `/${k.prospectSpots}`, t.keptProspects >= k.prospectSpots ? "Spots filled" : `${k.prospectSpots - t.keptProspects} open`, t.keptProspects >= k.prospectSpots)}
                  </>
                : tile("On Roster", String(t.rosterSize), "", k.count > 0 ? `${Math.max(0, t.rosterSize - t.kept)} not kept` : "", false)}
            </>}
      </div>
      {t.keptHead && <div className="mx-4 mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px]">{t.keptHead.map((h) => <span key={h.label} className="whitespace-nowrap"><span className="text-muted-foreground">{h.label}</span> <b className={`font-semibold tabular-nums ${toneText(h.tone)}`}>{h.value}</b></span>)}</div>}
      <RankChips d={d} rk={rk} onChange={onRank} />
      <div className="px-4 pb-1 text-[11.5px] text-muted-foreground">{rk.opt.note ?? `Ranked by ${rk.opt.label}`}</div>
      {k.count > 0 ? <>
        <div className="flex items-baseline gap-2 px-4 pb-2 pt-4"><span className="font-display text-[20px] leading-none">Kept</span><span className="text-[12px] text-muted-foreground">{t.kept == null ? KEPT_HIDDEN : `${t.kept} of ${k.count}`}</span></div>
        <div className="border-t border-border/60">{kept.length ? kept.map(row) : <div className="px-4 py-3 text-[13px] text-muted-foreground">{t.kept == null ? "The keepers stay hidden until the deadline." : "No keepers declared yet."}</div>}</div>
        {rest.length > 0 && <>
          <div className="border-y border-border/60 bg-muted/40 px-4 py-1.5 text-[11.5px] font-semibold text-muted-foreground">Not kept · {rest.length}</div>
          {shownRest.map(row)}
          {rest.length > 4 && <button type="button" onClick={() => setOpenRest((v) => !v)} className="block w-full border-b border-border/60 py-2.5 text-center text-[12.5px] font-semibold text-primary">{openRest ? "Show Fewer" : `Show ${rest.length - 4} more`}</button>}
        </>}
      </> : <div className="mt-3 border-t border-border/60">{rk.sort(t.players).map(row)}</div>}
    </div>
  );
}

/**
 * The keeper desk's state, shared by the desktop card and the phone screen: whose keepers, the boxes ticked,
 * the counts against the rule, fill, clear, undo and save.
 */
function useKeeperDesk(d: Payload, rk: Ranker, myFranchiseId: string | null, isCommissioner: boolean, api: KeeperApi) {
  const { toast } = useToast();
  const [fid, setFid] = useState<string | null>(myFranchiseId ?? (isCommissioner ? d.teams[0]?.id ?? null : null));
  const team = d.teams.find((t) => t.id === fid) ?? null;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Suggested Keepers' line under the table; it goes once the manager changes the set by hand.
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => { setSel(new Set(team?.players.filter((p) => p.keeper).map((p) => p.playerId) ?? [])); setReason(null); }, [team?.id, keeperKey(team)]);
  const k = d.keepers;
  const rules = k.desk ?? null;
  const players = team?.players ?? [];
  // The selection against the rule (keeperOutlook.keeperDeskCount, the app's desk reads the same).
  const count = keeperDeskCount(k, players, sel);
  const { counted, veterans: vets, prospects: pros, veteransOver: vetsOver, over } = count;
  const value = players.filter((p) => sel.has(p.playerId)).reduce((s, p) => s + (p.value ?? 0), 0);
  const canEdit = !!team && k.count > 0 && k.open && (team.mine || isCommissioner);
  const savedIds = players.filter((p) => p.keeper).map((p) => p.playerId);
  const dirty = savedIds.length !== sel.size || savedIds.some((id) => !sel.has(id));
  const toggle = (p: P) => { setReason(null); setSel((cur) => { const n = new Set(cur); if (n.has(p.playerId)) n.delete(p.playerId); else n.add(p.playerId); return n; }); };
  // Suggested Keepers (keeperOutlook.suggestKeepers): fills the boxes and says why; the manager still saves.
  const suggest = () => { if (!rules || !team) return; const s = suggestKeepers(rules, team); setSel(new Set(s.ids)); setReason(s.line); };
  const tiles: DeskTile[] | null = rules && team ? keeperDeskTiles(rules, team, sel) : null;
  const map = rules && team ? keeperDeskMap(rules, team, sel) : null;
  const fill = () => {
    const keepMinors = players.filter((p) => k.minorsFree && p.minors && sel.has(p.playerId)).map((p) => p.playerId);
    // Best first by the Rank By choice; veterans up to their limit, then prospects fill the rest (the prospect spots cap veterans).
    const pool = rk.sort(players.filter((p) => !(k.minorsFree && p.minors) && rk.score(p) != null));
    const vetPicks = pool.filter((p) => !p.prospect).slice(0, k.prospectSpots > 0 ? k.veteranLimit : k.count);
    const proPicks = pool.filter((p) => p.prospect).slice(0, Math.max(0, k.count - vetPicks.length));
    setSel(new Set([...keepMinors, ...vetPicks.map((p) => p.playerId), ...proPicks.map((p) => p.playerId)]));
  };
  const clear = () => { setSel(new Set()); setReason(null); };
  const undo = () => { setSel(new Set(savedIds)); setReason(null); };
  const save = async () => {
    if (!team) return;
    setBusy(true);
    try {
      await api.save(team, Array.from(sel));
      toast({ title: team.mine ? "Keepers saved" : `Keepers saved for ${team.name}` });
      await api.refresh();
    } catch (e) { toast({ title: "Keepers not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { team, setFid, sel, busy, count, counted, vets, pros, vetsOver, value, canEdit, over, dirty, toggle, fill, clear, undo, save, rules, suggest, reason, tiles, map };
}

/** Rank By as one row of chips (phone): every list choice, your boards folded into one chip. */
function RankChips({ d, rk, onChange }: { d: Payload; rk: Ranker; onChange: (k: string) => void }) {
  const opts = d.metrics?.options ?? [];
  if (!opts.length) return null;
  const plain = opts.filter((o) => !o.key.startsWith("board:"));
  const boards = opts.filter((o) => o.key.startsWith("board:"));
  const chip = (on: boolean) => `shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] font-semibold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground"}`;
  const onBoard = rk.opt.key.startsWith("board:");
  // The row scrolls sideways only; the chips keep their own height so nothing spills to drag up or down.
  return (
    <div className="flex touch-pan-x gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 pb-1.5 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {plain.map((o) => <button key={o.key} type="button" data-no-touch-target="" aria-pressed={rk.opt.key === o.key} onClick={() => onChange(o.key)} className={chip(rk.opt.key === o.key)}>{o.short}</button>)}
      {boards.length === 1 && <button type="button" data-no-touch-target="" aria-pressed={onBoard} onClick={() => onChange(boards[0].key)} className={chip(onBoard)}>My Board</button>}
      {boards.length > 1 && (
        // Safari sized the select to its longest board name; the pill shows only "My Board"
        // and the select sits invisibly on top of it.
        <span className={`relative ${chip(onBoard)}`}>
          My Board <span aria-hidden>▾</span>
          <select aria-label="My Board" value={onBoard ? rk.opt.key : ""} onChange={(e) => e.target.value && onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
            <option value="" disabled>My Board</option>
            {boards.map((bd) => <option key={bd.key} value={bd.key}>{bd.label.replace(/^My Board: /, "")}</option>)}
          </select>
        </span>
      )}
      <Link href={d.metrics!.boardsUrl} className="flex shrink-0 items-center whitespace-nowrap px-1 text-[12px] font-semibold text-primary">{boards.length ? "Edit Boards" : "Make a Board"}</Link>
    </div>
  );
}

/**
 * My Keepers on the phone: three
 * tiles for the rule (Kept, Veterans, Prospects), one line for the deadline and the league, Rank By as chips,
 * the roster grouped the way the rule is (Veterans; Prospects and Rookies) with each group's keepers first and
 * the rest folded under Not Kept, and Save pinned above the bottom bar only while something changed.
 */
function PhoneKeepers({ d, rk, onRank, myFranchiseId, isCommissioner, api }: { d: Payload; rk: Ranker; onRank: (k: string) => void; myFranchiseId: string | null; isCommissioner: boolean; api: KeeperApi }) {
  const desk = useKeeperDesk(d, rk, myFranchiseId, isCommissioner, api);
  const [league, setLeague] = useState(false);
  const [openAll, setOpenAll] = useState<Record<string, boolean>>({});
  // Keeper and Dynasty Values, Phase 2: the Best Keeps order and the Cost vs Value Map, folded.
  const [order, setOrder] = useState<DeskOrder>("best");
  const [mapOpen, setMapOpen] = useState(false);
  const k = d.keepers;
  const team = desk.team;
  if (k.count <= 0) return <div className="px-4 py-4 text-[13px] text-muted-foreground">{DESK_NO_KEEPERS_LINE}</div>;
  if (!team) return <div className="px-4 py-4 text-[13px] text-muted-foreground">{DESK_NO_TEAM_LINE}</div>;
  const declared = d.teams.filter((t) => declaredOf(t, k)).length;
  const days = daysTo(k.deadline);
  const rule = k.prospectSpots > 0;
  const showCost = !!k.costModel && k.costModel !== "none";
  const phoneSeats = seatsFor(d, team, desk.sel);
  const showPrice = !!k.showPrice;
  const price = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
  const values = desk.rules;
  const priced = !!values && values.kind !== "values";
  const sortList = (list: P[]) => (values && order === "best" ? bestKeepsOrder(list) : rk.sort(list));
  const tile = (label: string, big: string, of: string, sub: string, state: "ok" | "bad" | "") => (
    <div className="rounded-[10px] border border-border px-2.5 py-2">
      <div className="text-[11px] font-semibold text-muted-foreground">{label}</div>
      <div className={`mt-0.5 font-display text-[26px] leading-none ${state === "bad" ? "text-destructive" : state === "ok" ? "text-primary" : "text-secondary"}`}>{big}<span className="text-[15px] text-muted-foreground">{of}</span></div>
      <div className={`mt-0.5 text-[11px] ${state === "bad" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{sub}</div>
    </div>
  );
  const keptMoney = `${fmtDollarTenths(desk.value)} kept`;
  const groups: { key: string; title: string; count: string; pct: number; players: P[] }[] = rule
    ? [
        { key: "vets", title: "Veterans", count: `${desk.vets} of ${k.veteranLimit}`, pct: (desk.vets / Math.max(1, k.veteranLimit)) * 100, players: team.players.filter((p) => !p.prospect) },
        { key: "pros", title: "Prospects and Rookies", count: `${desk.pros} · ${k.prospectSpots} spot${k.prospectSpots === 1 ? "" : "s"}`, pct: (desk.pros / Math.max(1, k.prospectSpots)) * 100, players: team.players.filter((p) => p.prospect) },
      ]
    : [
        { key: "all", title: "Players", count: `${desk.counted} of ${k.count}`, pct: (desk.counted / k.count) * 100, players: team.players.filter((p) => !p.minors) },
        { key: "minors", title: k.minorsFree ? "Minors · Keep Free" : "Minors", count: "", pct: 0, players: team.players.filter((p) => p.minors) },
      ];
  const row = (p: P, i: number) => {
    const on = desk.sel.has(p.playerId);
    const free = k.minorsFree && p.minors;
    const tap = desk.canEdit ? () => desk.toggle(p) : undefined;
    const rightTop = rk.score(p) != null ? rk.show(p) : p.minors ? "Minors" : "-";
    const n = p.next;
    const steps = stepsFor(p, values);
    return (
      <div key={p.playerId} role={tap ? "checkbox" : undefined} aria-checked={tap ? on : undefined} aria-label={tap ? `${on ? "Remove" : "Keep"} ${p.name}` : undefined} tabIndex={tap ? 0 : undefined}
        onClick={tap} onKeyDown={tap ? (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); tap(); } } : undefined} className={tap ? "cursor-pointer" : ""}>
        <PhonePlayerRow zebra={i % 2 === 1} highlight={on}
          star={<KeepBox on={on} free={free} label={p.name} />} action={null}
          name={<Name p={p} />}
          meta={<>
            {p.mlb && <TeamBadge team={p.mlb} />}
            <span className="whitespace-nowrap">{[p.positions.join(", "), p.age != null ? fmtAge(p.age) : null].filter(Boolean).join(" · ")}</span>
            {rule && p.prospect && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-orange-500 text-[10px] font-bold leading-none text-white" title="Prospect or rookie" aria-label="Prospect or rookie">P</span>}
            {p.il && <span className="inline-flex h-4 shrink-0 items-center justify-center rounded bg-destructive px-1 text-[10px] font-bold leading-none text-white" aria-label="On the injured list">IL</span>}
            {values && <span className="whitespace-nowrap">· {rk.opt.short} {rightTop}</span>}
          </>}
          right={values ? (
            // Next season on the right: the surplus, then the cost and Proj $; a values-only league shows the value.
            <span className="shrink-0 text-right leading-[1.15] tabular-nums">
              <span className={`block text-[15px] font-bold ${priced ? toneText(n?.tone) : "text-foreground"}`}>{priced ? n?.surplusLabel ?? "-" : n?.valueLabel ?? "-"}</span>
              {priced && <span className={`block whitespace-nowrap text-[11.5px] ${n?.costLabel === "Not Keepable" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{steps && n?.costLabel && n.costLabel !== "Not Keepable" ? <CostPop label={n.costLabel} steps={steps} /> : n?.costLabel ?? "-"} · {n?.valueLabel ?? "-"}</span>}
            </span>
          ) : <span className="shrink-0 text-right leading-[1.15] tabular-nums">
            <span className="block text-[15px] font-bold text-foreground">{rightTop}</span>
            {showCost && p.costLabel && <span className={`block text-[11.5px] ${p.costLabel === "Not keepable" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{p.costLabel}</span>}
            {showPrice && p.price != null && <span className="block text-[11.5px] text-muted-foreground">{price(p.price)}</span>}
          </span>}
          cells={null} />
      </div>
    );
  };
  return (
    <div>
      {isCommissioner && (
        <label className="mx-4 mt-3 flex items-center gap-2 text-[12px] font-semibold text-muted-foreground">Declaring For
          <select value={team.id} onChange={(e) => desk.setFid(e.target.value)} className="h-11 min-w-0 flex-1 rounded-full border border-border bg-background px-3 text-[12.5px] font-semibold text-foreground">
            {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.mine ? " (you)" : ""}</option>)}
          </select>
        </label>
      )}
      {desk.tiles && <div className="mx-4 mt-3 grid grid-cols-2 gap-2">{desk.tiles.map((t) => <DeskTileCard key={t.key} t={t} phone />)}</div>}
      {desk.tiles ? (rule && (
        <div className="mx-4 mt-2 grid grid-cols-2 gap-2">
          {tile("Veterans", String(desk.vets), `/${k.veteranLimit}`, desk.vetsOver ? `${desk.vets - k.veteranLimit} over` : `${k.veteranLimit - desk.vets} open`, desk.vetsOver ? "bad" : "ok")}
          {tile("Prospects", String(desk.pros), `/${k.prospectSpots}`, desk.pros >= k.prospectSpots ? "Spots filled" : `${k.prospectSpots - desk.pros} open`, desk.pros >= k.prospectSpots ? "ok" : "")}
        </div>
      )) : <div className={`mx-4 mt-3 grid gap-2 ${rule ? "grid-cols-3" : "grid-cols-2"}`}>
        {tile("Kept", String(desk.counted), `/${k.count}`, keptMoney, desk.counted > k.count ? "bad" : desk.counted === k.count ? "ok" : "")}
        {rule
          ? <>
              {tile("Veterans", String(desk.vets), `/${k.veteranLimit}`, desk.vetsOver ? `${desk.vets - k.veteranLimit} over` : `${k.veteranLimit - desk.vets} open`, desk.vetsOver ? "bad" : "ok")}
              {tile("Prospects", String(desk.pros), `/${k.prospectSpots}`, desk.pros >= k.prospectSpots ? "Spots filled" : `${k.prospectSpots - desk.pros} open`, desk.pros >= k.prospectSpots ? "ok" : "")}
            </>
          : tile("Spots Open", String(Math.max(0, k.count - desk.counted)), "", k.minorsFree ? "Minors keep free" : "", "")}
      </div>}
      <div className="mx-4 mt-2 flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
        <span>{!k.deadline ? (k.open ? null : "Keepers are locked") : k.open ? <>Locks <b className="font-semibold text-foreground">{fmtIsoDate(k.deadline)}</b>{days >= 0 ? ` · ${daysAwayText(days)}` : ""}</> : <>The deadline <b className="font-semibold text-foreground">{fmtIsoDate(k.deadline)}</b> has passed</>}</span>
        <button type="button" onClick={() => setLeague((v) => !v)} aria-expanded={league} className={`${HIT} whitespace-nowrap`}><b className="font-semibold text-foreground">{declared} of {d.teams.length}</b> Teams Declared <span aria-hidden>{league ? "‹" : "›"}</span></button>
      </div>
      {showCost && !desk.tiles && <div className="mx-4 mt-1 text-[12px] text-muted-foreground">Rounds used: <b className="text-foreground">{phoneSeats?.rounds.join(", ") || "none"}</b>{phoneSeats && phoneSeats.moved > 0 ? ` · ${seatMovedLine(phoneSeats.moved)}` : ""}</div>}
      {league && <div className="mt-2 border-y border-border"><div className="px-4 pb-1 pt-3 font-display text-[20px] leading-none">League Keepers</div><LeagueKeepers d={d} compact /></div>}
      {desk.map && (
        <div className="mx-4 mt-2">
          <button type="button" onClick={() => setMapOpen((v) => !v)} aria-expanded={mapOpen} className={`${HIT} text-[12.5px] font-semibold text-primary`}>{mapOpen ? "Hide the Cost vs Value Map" : "Show the Cost vs Value Map"}</button>
          {mapOpen && <div className="mt-1 rounded-[10px] border border-border bg-card px-3 py-3"><KeeperDeskMap map={desk.map} unit={values?.unit} phone /></div>}
        </div>
      )}
      {values && <Segmented className="mx-4 mt-2" aria-label="Order" items={[{ key: "best" as DeskOrder, label: "Best Keeps" }, { key: "rank" as DeskOrder, label: rk.opt.short }]} value={order} onChange={setOrder} />}
      <RankChips d={d} rk={rk} onChange={onRank} />
      <div className="flex items-center justify-between gap-2 px-4 pb-1 text-[11.5px] text-muted-foreground">
        <span className="min-w-0">{values && order === "best" ? (priced ? "Best Keeps: the most surplus first" : `Best Keeps: the most ${desk.rules?.season} Proj $ first`) : rk.opt.note ?? `Ranked by ${rk.opt.label}`}</span>
        {desk.canEdit && <span className="flex shrink-0 gap-3"><button type="button" onClick={values ? desk.suggest : desk.fill} disabled={desk.busy} className={`${HIT} font-semibold text-primary`}>{values ? "Suggested Keepers" : "Auto-Fill"}</button><button type="button" onClick={desk.clear} disabled={desk.busy} className={`${HIT} font-semibold text-muted-foreground`}>Clear</button></span>}
      </div>
      {desk.reason && <div className="mx-4 mb-1 rounded-md bg-muted/50 px-3 py-2 text-[12px] leading-snug text-muted-foreground">{desk.reason}</div>}
      {groups.filter((g) => g.players.length > 0).map((g) => {
        const kept = sortList(g.players.filter((p) => desk.sel.has(p.playerId)));
        const rest = sortList(g.players.filter((p) => !desk.sel.has(p.playerId)));
        const all = !!openAll[g.key];
        const shown = all ? rest : rest.slice(0, 4);
        return (
          <div key={g.key}>
            <div className="flex items-center gap-2.5 px-4 pb-2 pt-4">
              <span className="font-display text-[20px] leading-none">{g.title}</span>
              {g.count && <span className="text-[12px] text-muted-foreground">{g.count}</span>}
              {g.count && <span className="ml-auto h-[5px] w-[110px] overflow-hidden rounded-full bg-muted"><span className={`block h-full ${g.key === "vets" && desk.vetsOver ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.min(100, g.pct)}%` }} /></span>}
            </div>
            <div className="border-t border-border/60">{kept.map(row)}</div>
            {rest.length > 0 && <>
              <div className="border-y border-border/60 bg-muted/40 px-4 py-1.5 text-[11.5px] font-semibold text-muted-foreground">Not kept · {rest.length}</div>
              {shown.map(row)}
              {rest.length > 4 && <button type="button" onClick={() => setOpenAll((s) => ({ ...s, [g.key]: !all }))} className="block w-full border-b border-border/60 py-2.5 text-center text-[12.5px] font-semibold text-primary">{all ? "Show Fewer" : `Show ${rest.length - 4} more`}</button>}
            </>}
          </div>
        );
      })}
      {desk.canEdit && (desk.dirty || desk.over) && (
        <div className="sticky z-10 mt-3 flex items-center gap-2 border-t border-border bg-background px-4 py-2.5" style={{ bottom: "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px))" }}>
          <div className="min-w-0 flex-1 text-[12.5px] leading-tight">
            <b className={desk.over ? "text-destructive" : ""}>{desk.counted} of {k.count}</b> kept
            <span className={desk.over ? "font-semibold text-destructive" : "font-semibold text-orange-700"}> · {desk.vetsOver ? `${desk.vets - k.veteranLimit} veterans over` : desk.counted > k.count ? `${desk.counted - k.count} over` : "Unsaved changes"}</span>
          </div>
          <SmallButton variant="outline" onClick={desk.undo} disabled={desk.busy}>Undo</SmallButton>
          <SmallButton onClick={desk.save} disabled={desk.busy || desk.over}>{desk.busy ? "Saving" : "Save Keepers"}</SmallButton>
        </div>
      )}
    </div>
  );
}
