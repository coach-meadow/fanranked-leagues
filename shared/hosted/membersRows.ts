/**
 * Rows for the Members table: the website's desktop table and phone cards, and the
 * app's commissioner Members screen (GET /api/app/v1/leagues/:id/commish/members). Pure, so the order, the role chips,
 * open seats, initials and the actions on a seat are tested without a page.
 *
 * Order: draft order once a draft is scheduled (meta.draft.draftOrder). Without one, a draft league sorts by seat
 * order (the meta's draft_position order): its seat rows are made by the commissioner up front, so their created_at is
 * not when a manager joined, and no claim time is stored. A pick pool (One and Done, October Box) makes the row when a
 * member joins, so its created_at is the join date; open seats go last there. Teams missing from the draft order
 * follow it in the fallback order.
 */

export interface MemberFranchise { id: string; name: string; userId: string | null; manager?: string | null; joinedAt?: string | null; logoUrl?: string | null; /** Co-managers by name. */ coManagers?: string[] | null }

export type MemberRole = "Commissioner" | "Co-Commissioner" | null;

export interface MemberRow {
  id: string;
  /** Draft slot when a draft exists, else the position in seat or join order. */
  n: number;
  team: string;
  /** The manager's name; null on an open seat. */
  manager: string | null;
  /** The team's co-managers by name; empty when none or on an open seat. */
  coManagers: string[];
  userId: string | null;
  open: boolean;
  role: MemberRole;
  you: boolean;
  /** "Pick 3", or null when there is no draft (or this team is not in it). */
  pick: string | null;
  initials: string;
  logoUrl: string | null;
}

/** Two letters from the team name, e.g. "Big Poppi Only Pulls" -> "BP", "Mrnak" -> "M". Empty for an open seat. */
export function teamInitials(name: string): string {
  return name.split(/\s+/).map((w) => Array.from(w.replace(/[^\p{L}\p{N}]/gu, ""))[0] ?? "").filter(Boolean).slice(0, 2).join("").toUpperCase();
}

export type SortFallback = "seat" | "join";

/** The table's footer, true to whichever rule sorts the rows. */
export function sortNote(draftKind: boolean): string {
  return draftKind ? "Rows sort by draft order once the draft is scheduled, else by seat order." : "Rows sort by join date.";
}

/** Distinct managers: one person running two teams counts once (matches the league email's dedupe). */
export function distinctManagers(franchises: { userId: string | null }[]): number {
  return new Set(franchises.map((f) => f.userId).filter(Boolean)).size;
}

const joinMs = (f: MemberFranchise) => { const t = f.joinedAt ? Date.parse(f.joinedAt) : NaN; return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY; };

export function buildMemberRows(opts: {
  franchises: MemberFranchise[];
  draftOrder?: string[] | null;
  commissionerUserId?: string | null;
  coCommissioners?: string[] | null;
  /** The viewer's teams (more than one when a manager runs several). */
  myFranchiseIds?: (string | null | undefined)[];
  /** Without a draft: "seat" keeps the meta's seat order (draft leagues), "join" sorts by created_at (pick pools). */
  fallback?: SortFallback;
}): MemberRow[] {
  const { franchises, commissionerUserId } = opts;
  const co = new Set(opts.coCommissioners ?? []);
  const mine = new Set((opts.myFranchiseIds ?? []).filter(Boolean) as string[]);
  const byId = new Map(franchises.map((f) => [f.id, f] as [string, MemberFranchise]));
  const order = (opts.draftOrder ?? []).filter((id) => byId.has(id));
  const hasDraft = order.length > 0;
  const byJoin = (opts.fallback ?? "seat") === "join";
  // Seat order is the meta's own order (draft_position). Join order: created_at, seat order for ties or a missing date, open seats last.
  const joined = !byJoin ? franchises.slice() : franchises.map((f, i) => ({ f, i })).sort((a, b) => {
    if (!!a.f.userId !== !!b.f.userId) return a.f.userId ? -1 : 1;
    return joinMs(a.f) - joinMs(b.f) || a.i - b.i;
  }).map((x) => x.f);
  const seen = new Set(order);
  const sorted = hasDraft ? [...order.map((id) => byId.get(id) as MemberFranchise), ...joined.filter((f) => !seen.has(f.id))] : joined;
  return sorted.map((f, i) => {
    const open = !f.userId;
    const slot = hasDraft ? order.indexOf(f.id) + 1 : 0;
    const role: MemberRole = open ? null : f.userId === commissionerUserId ? "Commissioner" : co.has(f.userId as string) ? "Co-Commissioner" : null;
    return {
      id: f.id,
      n: slot > 0 ? slot : i + 1,
      team: open ? "Open team" : f.name,
      manager: open ? null : (f.manager ?? null),
      coManagers: open ? [] : [...(f.coManagers ?? [])],
      userId: f.userId,
      open,
      role,
      you: mine.has(f.id),
      pick: slot > 0 ? `Pick ${slot}` : null,
      initials: open ? "" : teamInitials(f.name),
      logoUrl: open ? null : (f.logoUrl ?? null),
    };
  });
}

/** "8 of 9 seats claimed". */
export function seatsLine(franchises: { userId: string | null }[]): string {
  const claimed = franchises.filter((f) => f.userId).length;
  return `${claimed} of ${franchises.length} ${franchises.length === 1 ? "team" : "teams"} claimed`;
}

/** The same count as a card's head prints it: "8 of 9 Teams Claimed". */
export const seatsTitle = (franchises: { userId: string | null }[]): string => seatsLine(franchises).replace(/teams?/, (w) => w[0].toUpperCase() + w.slice(1)).replace("claimed", "Claimed");

/**
 * How recently a manager was on FanRanked: "week" inside 7 days, "month" inside 30,
 * "older" past that, "never" with no sign-in on record.
 */
export type Activity = "week" | "month" | "older" | "never";
const DAY_MS = 86_400_000;
export function activityOf(lastActiveAt: string | null | undefined, now: number = Date.now()): Activity {
  const t = lastActiveAt ? Date.parse(lastActiveAt) : NaN;
  if (!Number.isFinite(t)) return "never";
  const age = now - t;
  return age <= 7 * DAY_MS ? "week" : age <= 30 * DAY_MS ? "month" : "older";
}

export interface MemberHealth {
  total: number;
  claimed: number;
  /** Claimed seats whose manager was on in the last 7 days. */
  active: number;
  /** Claimed seats whose manager was not. */
  quiet: number;
  open: number;
  /** Keeper leagues: claimed teams with at least one keeper declared; null when the league keeps nobody. */
  keepersSet: number | null;
}

/** The League Health bar's counts, one pass over the seats. */
export function memberHealth(franchises: { userId: string | null; lastActiveAt?: string | null; keepersKept?: number }[], keepersOn: boolean, now: number = Date.now()): MemberHealth {
  const claimed = franchises.filter((f) => f.userId);
  const active = claimed.filter((f) => activityOf(f.lastActiveAt, now) === "week").length;
  return {
    total: franchises.length,
    claimed: claimed.length,
    active,
    quiet: claimed.length - active,
    open: franchises.length - claimed.length,
    keepersSet: keepersOn ? claimed.filter((f) => (f.keepersKept ?? 0) > 0).length : null,
  };
}

/** A team's keepers are in: a player is marked, or its list was saved this season (an empty list saved on purpose, KE10). */
export const keepersSetFor = (f: { keepersKept?: number; keepersSaved?: boolean }): boolean => (f.keepersKept ?? 0) > 0 || f.keepersSaved === true;

/**
 * The Members screen's keeper line (KE1, Dec 4 2026): keeper lists across every team that holds players, open teams
 * included. A team with no manager still loses its players at the lock unless a commissioner saves for it, so "2 of 2
 * teams set" over claimed teams alone hid ten teams about to be emptied. A team the server sent no roster fact for counts.
 */
export function keepersSetOf(franchises: { keepersKept?: number; keepersSaved?: boolean; holdsPlayers?: boolean }[]): { set: number; of: number } {
  const teams = franchises.filter((f) => f.holdsPlayers !== false);
  return { set: teams.filter(keepersSetFor).length, of: teams.length };
}

/**
 * The keeper chip on one team's row: "Keepers Set (3)", "Keeps Nobody" for a list saved empty, else "No Keepers Yet".
 * `phrase` is the same in a sentence (the phone's one-line row).
 */
export function keeperChipOf(f: { keepersKept?: number; keepersSaved?: boolean }): { set: boolean; label: string; phrase: string } {
  const n = f.keepersKept ?? 0;
  if (n > 0) return { set: true, label: `Keepers Set (${n})`, phrase: `Keepers set (${n})` };
  return f.keepersSaved ? { set: true, label: "Keeps Nobody", phrase: "Keeps nobody" } : { set: false, label: "No Keepers Yet", phrase: "No keepers yet" };
}

/** What a commissioner can do to a seat from the Members screen. It can grow. */
export type SeatActionKey = "makeCommissioner" | "coCommissioner" | "stepDown" | "openTeam" | "remove";
export interface SeatAction { key: SeatActionKey; label: string; danger?: boolean; rule?: boolean; confirm?: boolean }

/**
 * The actions on one claimed seat, in menu order (the website's SeatMenu): the league owner hands the league over and
 * names or drops co-commissioners; a co-commissioner on their own row steps down; every commissioner opens the team or
 * removes the manager. Permissions come from ids, never the chip labels. Nothing on an open seat or the owner's own.
 * `rule`: a divider above the item. `danger`: drawn red (only Remove). `confirm`: the website asks before running it
 * (MembersPanel.tsx's prompts: hand the league over, step down, open the team, remove), so the app asks too.
 */
export function seatActions(x: { seatUserId: string | null; viewerUserId: string | null; commissionerUserId: string | null; coCommissioners: string[]; isOwner: boolean }): SeatAction[] {
  if (!x.seatUserId || x.seatUserId === x.commissionerUserId) return [];
  const isCo = x.coCommissioners.includes(x.seatUserId);
  const items: SeatAction[] = [];
  if (x.isOwner) {
    items.push({ key: "makeCommissioner", label: "Make Commissioner", confirm: true });
    items.push({ key: "coCommissioner", label: isCo ? "Remove Co-Commissioner" : "Make Co-Commissioner" });
  } else if (isCo && x.seatUserId === x.viewerUserId) {
    items.push({ key: "stepDown", label: "Step Down", confirm: true });
  }
  items.push(items.length > 0 ? { key: "openTeam", label: "Open the Team", rule: true, confirm: true } : { key: "openTeam", label: "Open the Team", confirm: true });
  items.push({ key: "remove", label: "Remove From the League", danger: true, confirm: true });
  return items;
}
