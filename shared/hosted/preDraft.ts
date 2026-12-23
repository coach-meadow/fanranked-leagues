/**
 * My Team before the draft.
 * Until a draft fills the team in view, the team page shows the roster that draft will fill and, on the manager's own
 * team, what to do first: the team's name and logo, a queue for each draft, auto-draft and the draft time.
 *
 * Pure; server/hosted/preDraft.ts reads the roster count and the manager's queues, the My Team tab draws it.
 */
import { DRAFTABLE_SLOTS, RESERVE_SLOTS, isCustomSlotKey, isPitcherSlot, leagueRosterSlotsOf, normalizeCustomSlots, slotCode, slotCount, type CustomSlot } from "./rosterSlots";
import { reserveCapacity } from "./reserveSpots";
import { BOARD_MODE_LABEL, playerCount, type BoardMode } from "../boards/userBoards";
import { fmtIsoDay } from "./etTime";
import { keeperRules } from "./keeperRules";
import { contractModeOn } from "./keeperSalaryCap";

/** A draft is coming or under way: the league has not drafted yet, or a draft has not finished. */
export function draftPending(state: string | null | undefined, drafts: readonly { status: string }[] | null | undefined): boolean {
  return state === "setup" || state === "predraft" || (drafts ?? []).some((d) => d.status !== "complete");
}

/** The team page is the pre-draft page while a draft is pending and the team in view holds nobody. */
export function preDraftTeam(pending: boolean, rosterCount: number | null | undefined): boolean {
  return pending && rosterCount === 0;
}

/** A team still wearing the name the league gave its seat ("Team 7"). */
export const placeholderTeamName = (name: string | null | undefined): boolean => /^Team \d+$/.test(String(name ?? "").trim());

/** One pending draft as the checklist reads it: its name, the manager's queue, its start. */
export interface PreDraftQueue {
  draftId: string;
  /** "MLB Draft", "MiLB Draft", "Startup Draft", "Offseason Draft" (draftName). */
  name: string;
  queued: number;
  scheduledAt: string | null;
}

export type PreDraftStepKey = "team" | "queue" | "time";
export interface PreDraftStep {
  key: PreDraftStepKey;
  /** The draft a queue step belongs to. */
  draftId?: string;
  label: string;
  value: string;
  done: boolean;
}

/**
 * The checklist, in order: the team's name and logo, one queue per pending draft, the draft time. A step is done when
 * nothing is left to do there: a chosen name and a logo, a queue with a player in it, every draft scheduled. `when`
 * prints a start. There is no auto-draft step: a missed clock always
 * takes the queue first, so there is no switch left to turn on.
 */
export function preDraftSteps(i: { teamName: string; hasLogo: boolean; queues: readonly PreDraftQueue[]; when: (iso: string) => string }): PreDraftStep[] {
  const placeholder = placeholderTeamName(i.teamName);
  const steps: PreDraftStep[] = [{
    key: "team",
    label: "Team Name and Logo",
    value: placeholder ? "Not named yet" : i.hasLogo ? i.teamName : `${i.teamName} · no logo yet`,
    done: !placeholder && i.hasLogo,
  }];
  for (const q of i.queues) steps.push({ key: "queue", draftId: q.draftId, label: `${q.name} Queue`, value: `${q.queued} ranked`, done: q.queued > 0 });
  if (i.queues.length) {
    const set = i.queues.filter((q) => q.scheduledAt).sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
    const open = i.queues.length - set.length;
    const value2 = set.length === 0 ? "Not scheduled" : `${i.when(set[0].scheduledAt as string)}${open ? ` · ${open} not set` : ""}`;
    steps.push({ key: "time", label: "Draft Time", value: value2, done: open === 0 });
  }
  return steps;
}

/** One group of the roster the draft fills: its spots in roster order, as their short codes. */
export interface FillGroup { label: "Hitters" | "Pitchers" | "Bench"; slots: string[] }
export interface RosterToFill { groups: FillGroup[]; /** Reserve spots the draft does not fill: "IL 3", "MiLB 15". */ reserve: { code: string; count: number }[]; draftable: number }

/**
 * The roster the draft fills, from the league's settings: hitters, pitchers and the bench from its slots and custom
 * slots, then the reserve spots, counted the way reserveCapacity counts them (an IL kept as IL or IR).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- league settings are untyped jsonb
export function rosterToFill(settings: any): RosterToFill {
  const slots = leagueRosterSlotsOf(settings);
  // DS11: custom spots are saved under roster.customSlots (League Settings, the wizard); an older league kept them on top.
  const custom: readonly CustomSlot[] = normalizeCustomSlots(settings?.roster?.customSlots ?? settings?.customSlots);
  const hitters: string[] = [];
  const pitchers: string[] = [];
  const bench: string[] = [];
  for (const k of DRAFTABLE_SLOTS) {
    const into = k === "BN" ? bench : isPitcherSlot(k) ? pitchers : hitters;
    for (let n = slotCount(slots, k); n > 0; n--) into.push(slotCode(k));
  }
  for (const c of custom) {
    if (!isCustomSlotKey(c.key)) continue;
    const into = c.eligible.length > 0 && c.eligible.every((e) => isPitcherSlot(e)) ? pitchers : hitters;
    for (let n = Math.max(0, Math.floor(Number(c.count) || 0)); n > 0; n--) into.push(c.label);
  }
  const groups: FillGroup[] = [
    { label: "Hitters" as const, slots: hitters },
    { label: "Pitchers" as const, slots: pitchers },
    { label: "Bench" as const, slots: bench },
  ].filter((g) => g.slots.length > 0);
  const reserve = RESERVE_SLOTS.map((k) => ({ code: slotCode(k), count: reserveCapacity(settings, k) })).filter((r) => r.count > 0);
  return { groups, reserve, draftable: hitters.length + pitchers.length + bench.length };
}

/** The consensus boards a draft's pool can be ordered by. */
export type PoolBoard = "dynasty" | "season_long";
/** The board a draft's pool is ordered by: the season-long consensus for a room or a redraft league, the dynasty consensus otherwise. */
export const poolBoardOf = (filter: { board?: unknown } | null | undefined): PoolBoard => (filter?.board === "season_long" ? "season_long" : "dynasty");

/**
 * The most keepers per team a keeper league keeps and still drafts off the season-long board unless its commissioner
 * picks Dynasty: such a league drafts most of its roster
 * again every spring, as a redraft league does.
 */
export const SEASON_LONG_MAX_KEEPERS = 5;

/**
 * The kind of board that suits a draft: a MiLB draft takes prospects, a
 * redraft league's draft the season-long board, and so does a keeper league that keeps SEASON_LONG_MAX_KEEPERS or
 * fewer per team; every other draft (a dynasty league, a keeper league keeping more, a keeper league on
 * Contract Mode) the dynasty board. This reads the league's type, not its kind: every full-season league's kind is
 * "dynasty", and Redraft, Guillotine and Best Ball all store type "redraft". `settings` are the league's, for its
 * keeper count (settings.keepers.count).
 */
export function boardModeForDraft(draftType: string | null | undefined, leagueType: string | null | undefined, settings: unknown): "dynasty" | "season_long" | "prospects" {
  if (draftType === "reserve") return "prospects";
  if (leagueType === "redraft") return "season_long";
  if (leagueType === "keeper" && !contractModeOn(settings) && keeperRules(settings).count <= SEASON_LONG_MAX_KEEPERS) return "season_long";
  return "dynasty";
}

/** A member's board as the draft's board list reads it (BoardQueueSheet, the app's GET /drafts/:id/boards). */
export interface DraftBoardChoice { mode: string | null; entryCount: number; isDefault: boolean }

/** The member's boards for a draft's queue: the ones made for this draft first, each mode's default ahead of the rest, then as listed (newest edit first). */
export function boardsForDraft<T extends DraftBoardChoice>(boards: readonly T[], fits: string): T[] {
  return [...boards].sort((a, b) => Number(b.mode === fits) - Number(a.mode === fits) || Number(b.isDefault) - Number(a.isDefault));
}

/** The line under a board's name: "Dynasty · 250 players · Default". */
export function boardChoiceLine(b: DraftBoardChoice): string {
  return [b.mode ? BOARD_MODE_LABEL[b.mode as BoardMode] : null, playerCount(b.entryCount), b.isDefault ? "Default" : null].filter(Boolean).join(" · ");
}

/** What the board list says first, for a draft by its name ("MLB Draft"). */
export const boardQueueIntro = (draftName: string): string =>
  `Pick one of your boards and its order becomes your queue for the ${draftName}. Players this draft can't take are skipped. Change the board later and use it again to refresh the queue.`;

/** What a used board did: "212 players from My Dynasty Rankings, in your board's order." */
export const boardQueuedLine = (queued: number, boardName: string): string => `${playerCount(queued)} from ${boardName}, in your board's order.`;

// ── A keeper league's board before its keeper cut ────────────────────────────

/**
 * What a keeper league's startup draft says about its board until keepers lock (DR6, Dec 4 2026). The draft's pool
 * leaves out every player on a roster, kept or not, and the players who are not kept only join it at the keeper cut:
 * the night after the keeper deadline, or as the draft starts when that comes first. Until then a manager who opens the
 * room to build a queue sees a board without most of the players who will be drafted, and nothing said why.
 * `deadline`: the league calendar's keeper deadline (an ISO day), or none. Pure; server/hosted/preDraft.ts
 * preCutBoardNote decides when it applies.
 */
export function preCutBoardLine(deadline: string | null | undefined): string {
  const day = deadline && /^\d{4}-\d{2}-\d{2}/.test(deadline) ? `, ${fmtIsoDay(deadline)}` : "";
  return `Players on a roster today are not on this board yet. Everyone who is not kept joins it when keepers lock: the night after the keeper deadline${day}, or when the draft starts if that comes first.`;
}

// ── The League tab before the draft ──────────────────────────────────────────

/**
 * The League tab before the draft. Two facts, decided on the server (server/hosted/preDraft.ts leaguePreDraftRead)
 * and sent with the league read as `preDraft`.
 */
export interface LeaguePreDraft {
  /** A draft is pending and no team in the league holds a player. */
  emptyRosters: boolean;
  /** No team holds a player and the coming draft's order is not set: a random order still waits for its draw, or the
   *  league has no draft to order yet. */
  orderOpen: boolean;
}

/**
 * `drafts`: the league's drafts, each with whether its order still waits for a random draw (draftMath orderDrawWaits).
 * `anyRostered`: some team holds a player. A keeper league whose rosters carried over, or a league that brought its
 * rosters in, is not empty; a draft set to keep the seat order (Randomize off) has its order. The order is only open
 * in a league with empty rosters: an established league whose rookie draft waits on its draw keeps its pick board,
 * which also says who owns each later season's picks, traded ones included.
 */
export function leaguePreDraft(i: { state: string | null | undefined; drafts: readonly { status: string; orderWaits: boolean }[]; anyRostered: boolean }): LeaguePreDraft {
  const emptyRosters = draftPending(i.state, i.drafts) && !i.anyRostered;
  const open = i.drafts.filter((d) => d.status !== "complete");
  return { emptyRosters, orderOpen: emptyRosters && (open.length === 0 || open.some((d) => d.orderWaits)) };
}

/** League page modules (shared/hosted/leaguePage.ts ids) that add up rosters or games played, so they have nothing to
 *  show while no team holds a player. */
export const EMPTY_ROSTER_MODULES: readonly string[] = ["power", "keeperMarket", "dynastyPower", "scheduleCompare", "news", "teamWindow", "prospects"];

/** The module that lays the draft out pick by pick, so it waits for the order. */
export const DRAFT_ORDER_MODULE = "picks";

/** The League page modules a league leaves out before its first players arrive: the roster ones while no team holds a
 *  player, and Draft Picks until the draft order is set. */
export function preDraftHiddenModules(p: LeaguePreDraft | null | undefined): string[] {
  return [...(p?.emptyRosters ? EMPTY_ROSTER_MODULES : []), ...(p?.orderOpen ? [DRAFT_ORDER_MODULE] : [])];
}

/** What one of those modules says in place of its body when a link opens it anyway; null when it has something to show. */
export function preDraftModuleLine(p: LeaguePreDraft | null | undefined, moduleId: string): string | null {
  if (p?.orderOpen && moduleId === DRAFT_ORDER_MODULE) return "The draft order is not set yet. Draft picks show here once it is.";
  if (p?.emptyRosters && EMPTY_ROSTER_MODULES.includes(moduleId)) return "No team has a player yet, so there is nothing here until the draft.";
  return null;
}
