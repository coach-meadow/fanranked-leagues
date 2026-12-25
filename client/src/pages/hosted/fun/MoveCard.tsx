/**
 * Recent Moves as In and Out cards: every
 * move is a card with two columns. An add or drop reads Added on the left and Dropped on the
 * right; a trade reads "Team gets" per side with the swap mark between. On the phone the
 * columns stack and the swap mark sits on the line between the sides. The hosted ledger
 * (TransactionLedger) and the Yahoo seasons (PastMovesPage) both map their rows onto MoveModel,
 * so the two look the same. The fantasy team reads plain with its logo; the player's MLB club
 * is a pill in that club's colors. MovesPage is the full list: 25 a page,
 * by type and by team.
 */
import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeftRight, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { franchiseAbbr, type ColoredFranchise } from "@shared/hosted/franchiseColors";
import { MLB_TEAM_COLORS, FALLBACK_TEAM_COLOR } from "@shared/constants/teamColors";
import { Link } from "wouter";
import { MOVE_FILTERS, movesPage, type MoveFilter, type MoveKind } from "@shared/hosted/historyMoves";
import type { PageSlice } from "@shared/pageSlice";
import { localDateText } from "@shared/textFormat";
import { usePlayerCard } from "./PlayerCard";
import { TeamLine, useTeamMarks } from "@/components/leagues/look/kit";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";

// The move rules live in shared/hosted/historyMoves (League History parts, Oct 14 2026); these names stay importable here.
export { posText, matchesFilter, teamIdsOf, type MoveKind, type MoveFilter } from "@shared/hosted/historyMoves";

export interface MoveAsset {
  key: string;
  kind: "player" | "pick" | "money";
  name: string;
  /** The FanRanked player id: the name opens his profile, as a name on a team page does. */
  playerId?: string | null;
  /** A player's positions, "SS, 2B". */
  pos?: string | null;
  /** A player's MLB club abbreviation, drawn as a pill in the club's colors. */
  mlb?: string | null;
  /** The line under the name: "From Free Agents", "To Waivers", "Originally Team X" (League History adds a Fix link). */
  note?: ReactNode;
  /** The same in a few words after "Added" or "Dropped", for the League tab's slim cards: "waivers $11", "free agents". */
  how?: string | null;
  /** A waiver claim's bid, "$11". */
  bid?: string | null;
  /** A pick's round, for the chip. */
  round?: number | null;
  /** Right-aligned beside the name: what the asset earned (League History's trade cards). */
  value?: ReactNode;
  /** A small mark before the name: the trade report's chart color for the asset. */
  lead?: ReactNode;
}

export interface MoveSide {
  teamId: string;
  teamName: string;
  assets: MoveAsset[];
  /** Right of "gets": the side's total (League History). */
  extra?: ReactNode;
}

export interface MoveModel {
  key: string;
  at: string | null;
  kind: MoveKind;
  teamId?: string | null;
  teamName?: string | null;
  added: MoveAsset[];
  dropped: MoveAsset[];
  /** A trade's sides, each with what that team gets. */
  sides?: MoveSide[];
  /** The viewer may approve or veto it now (the server's canResolve and canVeto): Review Trades lists only these. */
  waiting?: boolean;
  /** Shown beside the chip when the move is not simply done: "Under review", "Reversed". */
  status?: { text: string; dead?: boolean } | null;
  /** Why a waiver claim that was turned down lost, in a few words: "Outbid", "Over the cap". */
  lost?: string | null;
  /** A small tag beside the chip (League History: Exact or Estimated). */
  tag?: ReactNode;
  /** A line under the card: the vote count, the review window, a commissioner's reason. */
  footnote?: string | null;
  actions?: ReactNode;
  mine?: boolean;
  /** Replaces the time of day in the header (League History shows the trade's date). */
  when?: string | null;
  /** Leaves out the Trade chip where every card is a trade (League History). */
  hideKind?: boolean;
  /** A panel under the card's rows (the league look's value-over-time chart); absent in the hosted league. */
  detail?: ReactNode;
}

const KIND_LABEL: Record<MoveKind, string> = { add: "Add", drop: "Drop", add_drop: "Add and Drop", claim: "Waiver Claim", trade: "Trade", commish: "Commissioner Edit", other: "Move" };
/** The ledger's verb colors: Add green, Claim orange, Trade blue, Drop red. */
const KIND_CLS: Record<MoveKind, string> = {
  add: "bg-success/10 text-success", add_drop: "bg-success/10 text-success", claim: "bg-warning/15 text-warning",
  trade: "bg-[#2F6BBF]/10 text-[#2F6BBF] dark:bg-[#7FA8E6]/15 dark:text-[#7FA8E6]", drop: "bg-destructive/10 text-destructive",
  commish: "bg-muted text-muted-foreground", other: "bg-muted text-muted-foreground",
};

const timeText = localDateText("en-US", { hour: "numeric", minute: "2-digit" });
const dayText = localDateText("en-US", { weekday: "long", month: "short", day: "numeric" });
const dayShortText = localDateText("en-US", { month: "short", day: "numeric" });
export const moveTime = (iso: string | null | undefined) => (iso ? timeText(new Date(iso)) : "");
export const moveDay = (iso: string | null | undefined) => (iso ? dayText(new Date(iso)) : "Undated");
export const moveDayShort = (iso: string | null | undefined) => (iso ? dayShortText(new Date(iso)) : "Undated");
const dayKey = (iso: string | null | undefined) => (iso ? new Date(iso).toDateString() : "");

/** The MLB club as a small pill in its colors. */
function MlbPill({ team }: { team: string }) {
  const t = team.trim().toUpperCase();
  const c = MLB_TEAM_COLORS[t] ?? FALLBACK_TEAM_COLOR;
  return <span className="ml-1.5 inline-flex h-4 items-center rounded px-1 align-[1px] text-[10px] font-bold leading-none" style={{ background: c.bg, color: c.text }}>{t}</span>;
}

export interface TeamLook { abbr: string; logo: string | null }
export type LookFn = (id: string | null | undefined, name?: string | null) => TeamLook;
export type MoveFranchise = ColoredFranchise & { logoUrl?: string | null };
/** Franchise id -> short name and logo. */
export function teamLooks(franchises: MoveFranchise[]): LookFn {
  return (id, name) => {
    const f = id ? franchises.find((x) => x.id === id) : undefined;
    return { abbr: franchiseAbbr(f?.name ?? name ?? "", f?.abbrev).slice(0, 3), logo: f?.logoUrl ?? null };
  };
}

/** The fantasy team: its logo (or initials) and name, no color. Under the synced league look's "none"
 *  marks: no logo, the name with its manager under it.
 */
function TeamTag({ teamId, look, name, after }: { teamId?: string | null; look: TeamLook; name: string; /** words that run on after the name, wrapping with it ("gets") */ after?: string }) {
  const { marks, managerOf } = useTeamMarks();
  if (marks === "none") {
    return <TeamLine name={<>{name}{after && <span className="font-medium text-muted-foreground"> {after}</span>}</>} manager={teamId ? managerOf(teamId) : null} />;
  }
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-[13px] font-semibold leading-tight">
      <span aria-hidden className="inline-flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-[8px] font-bold text-secondary-foreground">
        {look.logo ? <img src={look.logo} alt="" className="h-full w-full object-cover" /> : look.abbr}
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{name}{after && <span className="font-medium text-muted-foreground"> {after}</span>}</span>
    </span>
  );
}

function Asset({ a }: { a: MoveAsset }) {
  const openCard = usePlayerCard();
  const nameCls = "text-[13px] font-semibold";
  const linkCls = `${nameCls} text-left hover:text-primary hover:underline`;
  // Tap a player to see his profile, the same pop-up a team page opens; the public page outside a league.
  const name = !a.playerId ? <span className={nameCls}>{a.name}</span>
    : openCard ? <button type="button" data-no-touch-target="" onClick={() => openCard(a.playerId!, a.name)} className={linkCls}>{a.name}</button>
    : HAS_PLAYER_PAGES ? <Link href={`/player/${a.playerId}`} className={linkCls}>{a.name}</Link>
    : <span className={nameCls}>{a.name}</span>;
  const body = (
    <div className="min-w-0 leading-snug [overflow-wrap:anywhere]">
      {a.lead != null && <span className="mr-1.5 inline-flex align-[1px]">{a.lead}</span>}
      {a.kind === "pick" && a.round != null && <span className="mr-1.5 inline-flex h-4 items-center rounded bg-foreground px-1 align-[1px] text-[10px] font-bold text-background">R{a.round}</span>}
      {name}
      {a.pos && <span className="ml-1.5 text-[11px] font-medium text-muted-foreground">{a.pos}</span>}
      {a.mlb && <MlbPill team={a.mlb} />}
      {a.note && <div className="text-[11px] text-muted-foreground">{a.note}</div>}
    </div>
  );
  if (a.value == null) return body;
  return <div className="flex items-baseline justify-between gap-3">{body}<span className="shrink-0 text-[13px] font-semibold tabular-nums">{a.value}</span></div>;
}

function Column({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1.5 px-3 py-2">{children}</div>;
}

function InOut({ m, compact }: { m: MoveModel; compact: boolean }) {
  const inCol = m.added.length > 0 && (
    <Column>
      <div className="text-[11px] font-bold text-success">Added</div>
      {m.added.map((a) => <Asset key={a.key} a={a} />)}
    </Column>
  );
  const outCol = m.dropped.length > 0 && (
    <Column>
      <div className="text-[11px] font-bold text-destructive">Dropped</div>
      {m.dropped.map((a) => <Asset key={a.key} a={a} />)}
    </Column>
  );
  if (!inCol || !outCol) return <>{inCol || outCol || <Column><div className="text-[12px] text-muted-foreground">Roster Edit</div></Column>}</>;
  if (compact) return <>{inCol}<div className="mx-3 border-t border-border/70" />{outCol}</>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_36px_minmax(0,1fr)]">
      {inCol}
      <div className="flex items-center justify-center border-x border-border/70 text-muted-foreground"><ChevronRight className="h-4 w-4" aria-hidden /></div>
      {outCol}
    </div>
  );
}

function SwapMark({ vertical = false }: { vertical?: boolean }) {
  const Icon = vertical ? ArrowUpDown : ArrowLeftRight;
  return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#2F6BBF]/10 text-[#2F6BBF] dark:bg-[#7FA8E6]/15 dark:text-[#7FA8E6]"><Icon className="h-3.5 w-3.5" aria-hidden /></span>;
}

function Sides({ sides, compact, look }: { sides: MoveSide[]; compact: boolean; look: LookFn }) {
  // The side's total sits top right while the team name keeps at least 9rem beside it, and drops under the name in a
  // column too narrow for both, so a name never breaks inside its words.
  const col = (s: MoveSide) => (
    <Column key={s.teamId}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-0.5 text-[12px] font-semibold">
        <span className="min-w-[9rem] flex-1"><TeamTag teamId={s.teamId} look={look(s.teamId, s.teamName)} name={s.teamName} after="gets" /></span>
        {s.extra != null && <span className="shrink-0 pt-px">{s.extra}</span>}
      </div>
      {s.assets.length ? s.assets.map((a) => <Asset key={a.key} a={a} />) : <div className="text-[12px] text-muted-foreground">Nothing</div>}
    </Column>
  );
  // Three teams on the desktop: a column each, so every team's name, assets and total sit together.
  if (!compact && sides.length === 3) return <div className="grid grid-cols-3 divide-x divide-border/70">{sides.map(col)}</div>;
  if (compact || sides.length !== 2) {
    return (
      <>
        {sides.map((s, i) => (
          <div key={s.teamId}>
            {i > 0 && (sides.length === 2
              ? <div className="flex items-center gap-2.5 px-3"><div className="h-px flex-1 bg-border/70" /><SwapMark vertical /><div className="h-px flex-1 bg-border/70" /></div>
              : <div className="mx-3 border-t border-border/70" />)}
            {col(s)}
          </div>
        ))}
      </>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_36px_minmax(0,1fr)]">
      {col(sides[0])}
      <div className="flex items-center justify-center border-x border-border/70"><SwapMark /></div>
      {col(sides[1])}
    </div>
  );
}

export function MoveCard({ m, compact = false, look }: { m: MoveModel; compact?: boolean; look: LookFn }) {
  const trade = m.kind === "trade" && !!m.sides?.length;
  return (
    <div className={`overflow-hidden rounded-lg border bg-background ${m.mine ? "border-primary/50" : "border-border"}`}>
      <div className={`flex items-center gap-2 border-b border-border/70 px-3 py-1.5 text-[13px] ${m.mine ? "bg-primary/[0.06]" : ""}`}>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          {!trade && m.teamName && <TeamTag teamId={m.teamId} look={look(m.teamId, m.teamName)} name={m.teamName} />}
          {/* Added and Dropped already say what an add or drop did, so only a trade or a commissioner edit keeps a chip. */}
          {(trade || m.kind === "commish") && !m.hideKind && <span className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] font-semibold ${KIND_CLS[m.kind]}`}>{KIND_LABEL[m.kind]}</span>}
          {m.status && <span className={`text-[12px] ${m.status.dead ? "text-muted-foreground line-through" : "font-semibold text-amber-700 dark:text-amber-400"}`}>{m.status.text}</span>}
          {m.tag}
        </div>
        <span className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-muted-foreground">{m.when ?? moveTime(m.at)}</span>
        {/* Desktop: the commissioner's buttons ride in the header unless a footnote needs the line below. The phone
            keeps them on their own line so the team name keeps the width. */}
        {m.actions && !m.footnote && !compact && <span className="flex shrink-0 items-center gap-1.5">{m.actions}</span>}
      </div>
      {trade ? <Sides sides={m.sides!} compact={compact} look={look} /> : <InOut m={m} compact={compact} />}
      {(m.footnote || (compact && m.actions)) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3 py-1.5">
          {m.footnote && <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">{m.footnote}</span>}
          {m.actions && <span className="ml-auto flex items-center gap-1.5">{m.actions}</span>}
        </div>
      )}
      {m.detail && <div className="border-t border-border/70 px-3 py-3">{m.detail}</div>}
    </div>
  );
}

/** The cards day by day on a light ground, newest first. */
export function MoveList({ moves, compact = false, look, head, foot, busy = false }: { moves: MoveModel[]; compact?: boolean; look: LookFn; head?: ReactNode; foot?: ReactNode; /** the next page still loading: these cards are the last page's */ busy?: boolean }) {
  return (
    <div aria-busy={busy || undefined} className={`flex flex-col gap-2 bg-muted/40 ${compact ? "px-3 pb-3 pt-1" : "px-4 pb-3 pt-1"}${busy ? " opacity-50" : ""}`}>
      {head}
      {moves.map((m, i) => {
        const newDay = i === 0 || dayKey(moves[i - 1].at) !== dayKey(m.at);
        return (
          <div key={m.key} className="flex flex-col gap-2">
            {newDay && <div className="px-0.5 pt-3 font-display text-[18px] leading-none">{moveDay(m.at)}</div>}
            <MoveCard m={m} compact={compact} look={look} />
          </div>
        );
      })}
      {foot}
    </div>
  );
}

// ── Filters ─────────────────────────────────────────────────────────────────

const MOVE_TAB_LABEL: Record<MoveFilter, string> = { all: "All", add: "Adds", drop: "Drops", trade: "Trades", waiver: "Claims" };
export const MOVE_TABS: { key: MoveFilter; label: string }[] = MOVE_FILTERS.map((key) => ({ key, label: MOVE_TAB_LABEL[key] }));

export function FilterTabs({ value, onChange, pad }: { value: MoveFilter; onChange: (f: MoveFilter) => void; pad: string }) {
  return (
    <div className={`flex items-center gap-5 overflow-x-auto border-b border-border ${pad}`}>
      {MOVE_TABS.map((t) => <button key={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} className={`whitespace-nowrap border-b-2 pb-[7px] pt-[9px] text-[12px] ${value === t.key ? "border-primary font-bold text-foreground" : "border-transparent font-medium text-muted-foreground"}`}>{t.label}</button>)}
    </div>
  );
}

// ── The full list ───────────────────────────────────────────────────────────

/** The page numbers under a list of moves, with the first and last page always there. Nothing for a single page. */
export function PageNav({ page, onPage, dim = false, pad }: { page: PageSlice; onPage: (n: number) => void; /** The page on screen is the last one read. */ dim?: boolean; pad: string }) {
  const cur = page.page;
  const pages = page.pages;
  if (pages <= 1) return null;
  const go = (n: number) => { onPage(n); if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" }); };
  // Page numbers around the current one, with the first and last always there.
  const nums = Array.from(new Set([1, cur - 1, cur, cur + 1, pages])).filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return (
    <nav aria-label="Pages" className={`flex flex-wrap items-center justify-center gap-1.5 border-t border-border ${pad} py-3${dim ? " opacity-50" : ""}`}>
      <button type="button" disabled={cur === 1} onClick={() => go(cur - 1)} className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[12px] font-semibold disabled:opacity-40"><ChevronLeft className="h-4 w-4" aria-hidden />Prev</button>
      {nums.map((n, i) => (
        <span key={n} className="flex items-center gap-1.5">
          {i > 0 && n - nums[i - 1] > 1 && <span className="px-0.5 text-[12px] text-muted-foreground">…</span>}
          <button type="button" aria-current={n === cur ? "page" : undefined} onClick={() => go(n)} className={`h-9 min-w-9 rounded-md px-2 text-[12px] font-bold tabular-nums ${n === cur ? "bg-secondary text-secondary-foreground" : "border border-border bg-background"}`}>{n}</button>
        </span>
      ))}
      <button type="button" disabled={cur >= pages} onClick={() => go(cur + 1)} className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[12px] font-semibold disabled:opacity-40">Next<ChevronRight className="h-4 w-4" aria-hidden /></button>
    </nav>
  );
}

/**
 * One page of a full moves list, by type (the tabs) and by team (the select), with the range and the page numbers.
 * The caller holds the filter, team and 1-based page and hands over that page's cards: the ledger pages its own rows
 * (MovesPage), a past season reads its pages from the server (PastMovesPage). `stored` is every move the list holds,
 * so an empty page reads as no moves at all or as none matching the filters. `busy`: the page asked for is still
 * loading and the page on screen is the last one read, so its range, cards and page numbers dim and read as busy
 * until the new page lands (the tabs and the team select already show the new choice).
 */
export function MovesPager({ items, teams, page, stored, filter, team, onFilter, onTeam, onPage, look, compact = false, head, note, loading = false, busy = false, empty = "No moves yet." }: {
  items: MoveModel[]; teams: { id: string; name: string }[]; page: PageSlice; stored: number; filter: MoveFilter; team: string | null;
  onFilter: (f: MoveFilter) => void; onTeam: (t: string | null) => void; onPage: (n: number) => void; look: LookFn; compact?: boolean; head?: ReactNode; note?: ReactNode; loading?: boolean; busy?: boolean; empty?: string;
}) {
  const pad = compact ? "px-4" : "px-6";
  const dim = busy ? " opacity-50" : "";
  return (
    <>
      <FilterTabs value={filter} onChange={onFilter} pad={pad} />
      <div className={`flex flex-wrap items-center gap-3 border-b border-border ${pad} py-2`}>
        <label className="flex items-center gap-2 text-[12px]">
          <span className="font-semibold text-muted-foreground">Team</span>
          <select value={team ?? "all"} onChange={(e) => onTeam(e.target.value === "all" ? null : e.target.value)} className="h-8 max-w-[240px] rounded-md border border-border bg-background px-2 text-[13px] font-semibold">
            <option value="all">All Teams</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <span className={`ml-auto text-[12px] tabular-nums text-muted-foreground${dim}`}>{page.total ? `${page.start + 1}–${page.start + items.length} of ${page.total}` : "0 moves"}</span>
      </div>
      {loading ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>Loading moves.</div>
        : !page.total ? <div aria-busy={busy || undefined} className={`${pad} py-4 text-[13px] text-muted-foreground${dim}`}>{stored ? "No moves match those filters." : empty}</div>
        : <MoveList moves={items} compact={compact} look={look} head={head} busy={busy} />}
      <PageNav page={page} onPage={onPage} dim={busy} pad={pad} />
      {note && <div className={`${pad} pb-3 text-[11px] text-muted-foreground`}>{note}</div>}
    </>
  );
}

/** Every move, 25 a page, by type (the tabs) and by team (the select). The filter, team list and page
 *  window come from shared/hosted/historyMoves; MovesPager draws the page.
 */
export function MovesPage({ moves, look, compact = false, head, note, loading = false, empty }: { moves: MoveModel[]; look: LookFn; compact?: boolean; head?: ReactNode; note?: ReactNode; loading?: boolean; empty?: string }) {
  const [filter, setFilter] = useState<MoveFilter>("all");
  const [team, setTeam] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const r = useMemo(() => movesPage(moves, { filter, team, page }), [moves, filter, team, page]);
  return (
    <MovesPager items={r.items} teams={r.teams} page={r.page} stored={r.stored} filter={filter} team={team}
      onFilter={(f) => { setFilter(f); setPage(1); }} onTeam={(t) => { setTeam(t); setPage(1); }} onPage={setPage}
      look={look} compact={compact} head={head} note={note} loading={loading} empty={empty} />
  );
}
