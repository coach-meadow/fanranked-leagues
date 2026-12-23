/**
 * The live room's player card (draft room overhaul roadmap #13), generalized from the Pro Table's ProProfile: the one
 * card every live room opens when a player's name is tapped, with Queue and Draft wired to the room's own queue toggle
 * and pick confirm (the card makes no draft calls itself). Two forms:
 *
 *  - `profile` (the Playoff Pro Table, unchanged): the league player card in draft mode (DraftPlayerCard, #2328), its
 *    code warmed when the room mounts so the first tap opens on its data.
 *  - `sheet` (season league rooms, Option B): the site's Sheet, from the right on a desktop and from the bottom on a
 *    phone. The name, his team pill, positions and age; where he stands in this draft (his rank and Available, or who
 *    drafted or keeps him) and his dollars; his Pick Impact and his odds at your next pick when the room has them; every
 *    source of the room's stats in one table under the league's columns; his latest news (the player page's own feed, GET
 *    /api/players/:id/news); Full Player Page; and Add to Queue and Draft on the card's foot, gray while you wait.
 *
 * Display only: every value comes worked out (playerCardView.ts, impactView.ts, the stats table's columns).
 * Each part is a module-level component, so a room refetch never remounts the sheet.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { ExternalLink, X } from "lucide-react";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { TeamBadge } from "@/components/ui/team-badge";
import { PanelBody, PanelSub, StatTile, Tag } from "@/components/leagues/look/kit";
import { PlayerNewsBrief } from "@/components/player/PlayerNewsBrief";
import { DraftPlayerCard, preloadDraftPlayerCard } from "@/pages/hosted/fun/DraftPlayerCard";
import { SET_CLS } from "@/pages/hosted/fun/PlayersToolbar";
import { FOCUS } from "@/pages/hosted/fun/AppShell";
import { getPlayerUrl } from "@/lib/player-utils";
import { cn } from "@/lib/utils";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import type { DraftState, PoolPlayer } from "@shared/mockDraft/types";
import type { CardImpact } from "./impactView";
import { cardButtons, cardMeta, cardNumbers, cardStatus, draftButtonText, statusFacts } from "./playerCardView";
import type { LedgerBook, RoomStatColumns } from "@shared/mockDraft/statsTable";

/** What the card can do, through the room's own handlers. `canDraft` is true only on the viewer's clock (or a
 *  commissioner's pick for the team on it) while he is still on the board. */
export interface RoomCardActions {
  queued: boolean;
  canDraft: boolean;
  busy: boolean;
  onQueue: (id: string, on: boolean) => void;
  /** The room closes the card and asks its pick confirm. */
  onDraft: (id: string) => void;
}

/** What a season room hands the sheet besides the player. */
export interface RoomCardSheet {
  phone: boolean;
  /** The room's board (who drafted him, where). */
  state: DraftState;
  /** The room's stats (useRoomStats): its columns, the chosen source's lines and label; null for none. */
  stats: { cols: RoomStatColumns; sources: readonly { label: string; book: LedgerBook; loading: boolean }[] } | null;
  /** His dollars and their header; null with none. */
  dollars?: { label: string; value: string } | null;
  /** His Pick Impact and odds at your next pick (impactView.ts cardImpact); null when the room has neither for him. */
  impact: CardImpact | null;
  /** The viewer has a team in this draft and it is still going (a spectator or a finished draft queues nobody). */
  canQueue: boolean;
  /** A commissioner's pick for the team on the clock: the Draft button names that team. */
  forTeam: string | null;
}

export type RoomPlayerCardProps = {
  /** The last player opened (kept after closing, so the sheet slides away with his card on it). */
  player: PoolPlayer | null;
  open: boolean;
  onClose: () => void;
  actions: RoomCardActions;
} & (
  | { profile: { leagueId: string; myFranchiseId: string | null }; sheet?: undefined }
  | { sheet: RoomCardSheet; profile?: undefined }
);

export function RoomPlayerCard(props: RoomPlayerCardProps) {
  if (props.profile) return <LeagueProfileCard {...props} profile={props.profile} />;
  return <PlayerCardSheet {...props} sheet={props.sheet!} />;
}

/** The Pro Table's form (was ProProfile): the league player card in draft mode, warmed when the room mounts. */
function LeagueProfileCard({ player, open, onClose, actions, profile }: RoomPlayerCardProps & { profile: { leagueId: string; myFranchiseId: string | null } }) {
  // The card's code is heavy; warm it once the room is up so the first tap opens on its data.
  useEffect(() => {
    const idle = (globalThis as any).requestIdleCallback as ((cb: () => void) => number) | undefined;
    const run = () => { void preloadDraftPlayerCard(); };
    if (idle) idle(run); else setTimeout(run, 1500);
  }, []);
  if (!open || !player) return null;
  return (
    <DraftPlayerCard leagueId={profile.leagueId} myFranchiseId={profile.myFranchiseId} playerId={player.id} name={player.name}
      queued={actions.queued} canDraft={actions.canDraft} busy={actions.busy}
      onQueue={(p, on) => actions.onQueue(p.id, on)} onDraft={(p) => actions.onDraft(p.id)} onClose={onClose} />
  );
}

// The sheet: the site's Sheet, its own close button hidden for the card's 44px one (the first stop for focus, as the
// league sheets do), no padding of its own (the card's parts pad themselves).
const HIDE_STOCK_CLOSE = "[&>button:last-child]:hidden";
const DESK_SHEET = `flex w-full flex-col gap-0 p-0 sm:max-w-[440px] ${HIDE_STOCK_CLOSE}`;
const PHONE_SHEET = `flex max-h-[88dvh] flex-col gap-0 rounded-t-2xl p-0 ${HIDE_STOCK_CLOSE}`;

/** Which edge the sheet comes from: the right on a desktop, the bottom on a phone. */
export const cardSheetSide = (phone: boolean): "right" | "bottom" => (phone ? "bottom" : "right");

function PlayerCardSheet({ player, open, onClose, actions, sheet }: RoomPlayerCardProps & { sheet: RoomCardSheet }) {
  // Focus goes back to the name that opened the card (the sheet opens without a trigger of its own).
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Sheet open={open && !!player} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side={cardSheetSide(sheet.phone)} aria-describedby={undefined} className={sheet.phone ? PHONE_SHEET : DESK_SHEET}
        onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
        onCloseAutoFocus={(e) => { e.preventDefault(); opener.current?.focus(); }}
        data-testid="player-card">
        {player && (
          <PlayerCardBody player={player} actions={actions} sheet={sheet}
            title={(name, cls) => <SheetTitle className={cls}>{name}</SheetTitle>}
            close={(
              <SheetClose aria-label="Close" className={CLOSE_CLS} data-testid="card-close">
                <X className="h-5 w-5" aria-hidden />
              </SheetClose>
            )} />
        )}
      </SheetContent>
    </Sheet>
  );
}

const CLOSE_CLS = cn("-mr-2 -mt-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground", FOCUS);

const NAME_CLS = "font-display text-[30px] font-normal leading-none text-secondary dark:text-foreground";
// A long name or a commissioner's team wraps inside the button rather than running out of it.
const BTN = `inline-flex items-center justify-center gap-1.5 rounded-lg border px-4 text-center font-bold leading-tight disabled:opacity-60 ${FOCUS}`;
const PRIMARY = "border-primary bg-primary text-primary-foreground hover:bg-primary/90";
/** A commissioner's pick for another team keeps the room's outlined look, so it never reads as his own. */
const COMMISH = "border-primary bg-background text-primary hover:bg-primary/10";
const OUTLINE = "border-border bg-background text-foreground hover:bg-card";

export interface PlayerCardBodyProps {
  player: PoolPlayer;
  actions: RoomCardActions;
  sheet: RoomCardSheet;
  /** The name as the sheet's title (Radix names the dialog by it); a plain heading without the sheet. */
  title?: (name: string, className: string) => ReactNode;
  close?: ReactNode;
}

/** The card itself, without the sheet around it (so a test can render it). */
export function PlayerCardBody({ player: p, actions, sheet, title, close = null }: PlayerCardBodyProps) {
  const meta = cardMeta(p);
  const status = cardStatus(sheet.state, p);
  const buttons = cardButtons({ available: status.kind === "available", canDraft: actions.canDraft, canQueue: sheet.canQueue });
  const phone = sheet.phone;
  // 48px on a phone (the pick bar's size), 40px on a desktop.
  const size = phone ? "min-h-12 py-2 text-[15px]" : "min-h-10 py-1.5 text-[14px]";
  // Gray while you wait, so the button holds its place: the same rule as the room's rows.
  const waiting = !buttons.draft && buttons.queue;
  const draft = (buttons.draft || waiting) && (
    <button type="button" disabled={actions.busy || waiting} onClick={() => actions.onDraft(p.id)} className={cn(BTN, size, sheet.forTeam ? COMMISH : PRIMARY, "min-w-0 flex-1 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100")} data-testid="card-draft">
      {draftButtonText(p.name, sheet.forTeam)}
    </button>
  );
  const queue = buttons.queue && (
    <button type="button" aria-pressed={actions.queued} disabled={actions.busy} onClick={() => actions.onQueue(p.id, !actions.queued)}
      className={cn(BTN, size, actions.queued ? `${SET_CLS} text-secondary dark:text-foreground` : OUTLINE, "min-w-0 flex-1")} data-testid="card-queue">
      {actions.queued ? "Remove From Queue" : "Add to Queue"}
    </button>
  );
  const fullPage = HAS_PLAYER_PAGES && (
    <a href={getPlayerUrl({ id: p.id, name: p.name, sport: "baseball" })} target="_blank" rel="noopener"
      className={cn(BTN, "w-full", phone ? "min-h-11 py-2 text-[14px]" : "min-h-10 py-1.5 text-[14px]", OUTLINE)} data-testid="card-full-page">
      <ExternalLink className="h-4 w-4" aria-hidden />Full Player Page
    </a>
  );
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", !phone && "h-full")} data-testid="player-card-body">
      {phone && <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" />}
      <header className={cn("shrink-0 border-b border-border px-4 md:px-5", phone ? "pb-3 pt-2.5" : "pb-4 pt-5")}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1" data-testid="card-head">
            {title ? title(p.name, NAME_CLS) : <h2 className={NAME_CLS}>{p.name}</h2>}
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground" data-testid="card-meta">
              {p.team && <TeamBadge team={p.team} club={p.club} sport="baseball" />}
              {meta.positions && <span className="font-semibold text-foreground">{meta.positions}</span>}
              {meta.details && <span>{meta.details}</span>}
              {p.onIl && <Tag tone="il" title="On the injured list" data-testid="card-tag-il">IL</Tag>}
              {p.prospect && <Tag tone="prospect" title="Prospect, not on an active MLB roster" data-testid="card-tag-prospect">Prospect</Tag>}
            </div>
          </div>
          {close}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]" data-testid="card-status">
          {statusFacts(status).map((f) => (
            <span key={f.label} className="text-muted-foreground">{f.label} <b className="font-semibold text-foreground">{f.value}</b></span>
          ))}
          {sheet.dollars && <span className="text-muted-foreground" data-testid="card-dollars">{sheet.dollars.label} <b className="font-semibold text-foreground">{sheet.dollars.value}</b></span>}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
        {status.kind === "available" && sheet.impact && <CardImpactPart impact={sheet.impact} />}
        {sheet.stats && <CardStats p={p} stats={sheet.stats} />}
        <CardNews playerId={p.id} />
        {fullPage && <PanelBody>{fullPage}</PanelBody>}
      </div>
      {(draft || queue) && (
        <div className="flex shrink-0 gap-2 border-t border-border bg-background px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3" data-testid="card-actions">{queue}{draft}</div>
      )}
    </div>
  );
}

/** His numbers (Option B): every source of the room's stats in one table, a table per side for a two-way record. A league
 *  with more columns than fit scrolls inside the table, the source's name holding still. */
function CardStats({ p, stats }: { p: PoolPlayer; stats: NonNullable<RoomCardSheet["stats"]> }) {
  const blocks = cardNumbers(stats.cols, stats.sources, p);
  const loading = stats.sources.some((s) => s.loading);
  return (
    <section aria-label="Numbers" data-testid="card-stats">
      <PanelSub title="Numbers" />
      <PanelBody>
        {blocks.length === 0 ? (
          <p className="text-[13px] text-muted-foreground" data-testid="card-stats-none">{loading ? "Loading his numbers." : "No numbers for him yet."}</p>
        ) : blocks.map((b) => (
          <div key={b.side} className="mt-2.5 first:mt-0" data-testid={`card-stats-${b.side}`}>
            {blocks.length > 1 && <div className="mb-1.5 text-[12px] font-semibold text-muted-foreground">{b.title}</div>}
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-[12.5px] tabular-nums">
                <thead><tr className="bg-secondary text-[11px] font-bold text-secondary-foreground">
                  <th scope="col" className="sticky left-0 bg-secondary px-1.5 py-1.5"><span className="sr-only">Source</span></th>
                  {b.heads.map((h, i) => <th key={b.keys[i] ?? i} scope="col" className="min-w-[44px] px-1.5 py-1.5 text-right font-bold">{h}</th>)}
                </tr></thead>
                <tbody>
                  {b.rows.map((r) => (
                    <tr key={r.label} className="border-t border-border/60">
                      <th scope="row" className="sticky left-0 whitespace-nowrap bg-background px-1.5 py-1.5 text-left font-semibold">{r.label}</th>
                      {r.cells.map((c, i) => <td key={i} className="px-1.5 py-1.5 text-right" data-testid={`card-num-${b.side}-${i}`}>{c}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </PanelBody>
    </section>
  );
}

/** His Pick Impact and his odds at your next pick, as tiles, then the biggest jumps. */
function CardImpactPart({ impact }: { impact: CardImpact }) {
  return (
    <section aria-label="Pick Impact" data-testid="card-impact">
      <PanelSub title="Pick Impact" />
      <PanelBody>
        <div className="grid grid-cols-2 gap-2">
          {impact.gain && <div data-testid="card-impact-gain"><StatTile value={impact.gain.value} label={impact.gain.label} sub={impact.gain.sub} className="h-full" /></div>}
          {impact.back && <div data-testid="card-impact-back"><StatTile value={impact.back.odds} label={impact.back.label} sub="Chance he is still there" className="h-full" /></div>}
        </div>
        {impact.jumps && <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground" data-testid="card-jumps">{impact.jumps}.</p>}
      </PanelBody>
    </section>
  );
}

/** How many news items the card shows; the rest are on his page. */
export const CARD_NEWS = 3;

/** His latest updates (the player page's feed: roster moves, IL news, probable starts and notable game lines). */
function CardNews({ playerId }: { playerId: string }) {
  return (
    <section aria-label="Latest News" data-testid="card-news">
      <PanelSub title="Latest News" />
      <PanelBody><PlayerNewsBrief playerId={playerId} count={CARD_NEWS} /></PanelBody>
    </section>
  );
}
