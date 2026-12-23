/**
 * Slice H4's words (spec blocks activity, smallscreens, history, chat, rules, settings): how a phone row words what the
 * league reads already hold. Formatting only, pure, so it is unit tested; every rule a figure obeys stays on the server
 * or in shared/hosted.
 */
import { teamAbbrev } from "@shared/constants/mlbTeamNames";
import { ordinal } from "@shared/hosted/ordinal";
import { DUES_STATUS_WORD, duesOwed } from "@shared/hosted/duesCollection";
import { usd } from "../primitives/money";
import { daysAwayText } from "@shared/hosted/calendar";
import { CO_MANAGER_COPY } from "@shared/hosted/coManagers";

/* ---------- Moves (spec block `activity`) ---------- */

/** The Moves screen's type control (All, Adds, Trades, Claims): Drops fold into Adds (the spec's Changes). */
export type PhoneMoveFilter = "all" | "adds" | "trades" | "claims";
export const PHONE_MOVE_FILTERS: { id: PhoneMoveFilter; label: string }[] = [
  { id: "all", label: "All" }, { id: "adds", label: "Adds" }, { id: "trades", label: "Trades" }, { id: "claims", label: "Claims" },
];

/** A move's kind as the ledger names it (MoveCard's MoveKind). */
export type LedgerKind = "add" | "drop" | "add_drop" | "claim" | "trade" | "commish" | "other";

export function phoneMoveShown(kind: LedgerKind, f: PhoneMoveFilter): boolean {
  if (f === "all") return true;
  if (f === "trades") return kind === "trade";
  if (f === "claims") return kind === "claim";
  return kind !== "trade" && kind !== "claim";
}

export type TagTone = "" | "g" | "w" | "r" | "n";

/** The small line over a move's players: who, what they did, and its tag. `teams` are the team names to bold. */
export interface MoveHead { teams: string[]; verb: string; tag: { label: string; tone: TagTone } }

/**
 * A ledger move's head line. `status`: null when the move went through, else the ledger's status words and whether the
 * move died (rejected, expired, reversed); `reason`: the review's reason ("outbid" on a lost claim).
 */
export function moveHead(m: { kind: LedgerKind; teamName?: string | null; sides?: { teamName: string }[] | null; added: unknown[]; dropped: unknown[] }, status: { text: string; dead?: boolean } | null, reason?: string | null): MoveHead {
  const team = m.teamName ?? "A team";
  if (m.kind === "trade") {
    const teams = (m.sides ?? []).map((s) => s.teamName);
    const verb = status ? (status.dead ? `traded, ${status.text.toLowerCase()}` : `trade, ${status.text.toLowerCase()}`) : "traded";
    return { teams: teams.length ? teams : [team], verb, tag: status?.dead ? { label: headlineCase(status.text), tone: "r" } : status ? { label: headlineCase(status.text), tone: "w" } : { label: "Trade", tone: "n" } };
  }
  if (m.kind === "claim") {
    if (!status) return { teams: [team], verb: "won a waiver claim", tag: { label: "Claim", tone: "" } };
    if (status.dead) return { teams: [team], verb: reason === "outbid" ? "were outbid on a claim" : "lost a waiver claim", tag: { label: "Lost", tone: "r" } };
    return { teams: [team], verb: "put in a waiver claim", tag: { label: headlineCase(status.text), tone: "w" } };
  }
  const tag = status ? { label: headlineCase(status.text), tone: (status.dead ? "r" : "w") as TagTone } : null;
  if (m.kind === "commish") return { teams: [team], verb: "had a commissioner edit", tag: tag ?? { label: "Commissioner", tone: "" } };
  if (m.kind === "drop" || (m.added.length === 0 && m.dropped.length > 0)) return { teams: [team], verb: "dropped a player", tag: tag ?? { label: "Drop", tone: "r" } };
  if (m.kind === "add_drop" || (m.added.length > 0 && m.dropped.length > 0)) return { teams: [team], verb: "added and dropped", tag: tag ?? { label: "Add", tone: "g" } };
  return { teams: [team], verb: "added a player", tag: tag ?? { label: "Add", tone: "g" } };
}

/** What happened to one player in a move, on his row's right: "Added", "Dropped", "To Rally Boys", and on a move that
 *  died, "Not Added", "Not Dropped". */
export function assetFate(side: "added" | "dropped" | { to: string }, dead: boolean): string {
  if (typeof side === "object") return dead ? `Not to ${side.to}` : `To ${side.to}`;
  if (side === "added") return dead ? "Not Added" : "Added";
  return dead ? "Not Dropped" : "Dropped";
}

/** The line under the type control: how many moves, and the league's trade review. */
export function movesCountLine(n: number, review: string | null): string {
  // The read is the newest 300 ledger rows of every season, pending and dead moves included: say "moves", not "this season".
  const moves = `${n} move${n === 1 ? "" : "s"}`;
  return review ? `${moves} · trade review: ${review}` : moves;
}

/* ---------- News (spec block `smallscreens`) ---------- */

const SMALL = new Set(["a", "an", "the", "and", "or", "of", "on", "to", "in", "at", "for", "by", "as"]);

/** Title Case for a headline: every word capitalized but the small joining words (never the first). "10-day" reads
 *  "10-Day". */
export function headlineCase(s: string): string {
  return s.trim().split(/\s+/).map((w, i) => {
    const lower = w.toLowerCase();
    if (i > 0 && SMALL.has(lower)) return lower;
    return w.split("-").map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : p)).join("-");
  }).join(" ");
}

const POS_RE = /^(C|1B|2B|3B|SS|LF|CF|RF|OF|DH|SP|RP|P|RHP|LHP|IF|UT|UTIL|INF)$/;

/** A news item, as the league's news read gives it. */
export interface NewsItemLike { kind: string; text: string; playerName?: string | null; team?: string | null; club?: string | null; positions?: string[] | null }

/** The news item's position as the feed words it ("3B", "RHP"), from the word before the player's name. */
export function newsFeedPos(n: NewsItemLike): string | null {
  const name = n.playerName ?? "";
  const at = name ? n.text.indexOf(name) : -1;
  if (at <= 0) return null;
  const last = n.text.slice(0, at).trim().split(/\s+/).pop() ?? "";
  return POS_RE.test(last) ? last : null;
}

/** The row's positions: the league's own for the player (the read's `positions`), else the feed's word. */
export function newsPositions(n: NewsItemLike): string | null {
  if (n.positions?.length) return n.positions.join(", ");
  return newsFeedPos(n);
}

/** The row's club chip: the player's club from the read, else the feed's team name shortened ("Athletics" to ATH). */
export function newsClub(n: NewsItemLike): string | null {
  return n.club || teamAbbrev(n.team ?? null) || null;
}

/**
 * The detail line under a news row, in Title Case: "10-Day IL: Right Knee Laceration", "Activated From the 10-Day IL",
 * "Recalled From Reno Aces". `tone`: "bad" for the injured list, "ok" for a return, null otherwise.
 */
export function newsHeadline(n: NewsItemLike): { text: string; tone: "bad" | "ok" | null } {
  const tone = n.kind === "il" || n.kind === "injury" ? "bad" : n.kind === "activated" ? "ok" : null;
  const name = n.playerName ?? "";
  const at = name ? n.text.indexOf(name) : -1;
  const rest = at >= 0 ? n.text.slice(at + name.length).trim() : n.text.trim();
  const il = /(?:on|to) the (\d+)-day injured list[^.]*(?:\.\s*(.+))?$/i.exec(rest);
  if ((n.kind === "il" || n.kind === "injury") && il) {
    const reason = (il[2] ?? "").replace(/\.$/, "").trim();
    return { text: `${il[1]}-Day IL${reason ? `: ${headlineCase(reason)}` : ""}`, tone };
  }
  const back = /from the (\d+)-day injured list/i.exec(rest);
  if (n.kind === "activated" && back) return { text: `Activated From the ${back[1]}-Day IL`, tone };
  // The verb is the word before the position and the name ("Toronto Blue Jays sent RHP Max Scherzer ..."): the club
  // that made the move goes, as the chip names it.
  const words = (at > 0 ? n.text.slice(0, at) : "").trim().split(/\s+/).filter(Boolean);
  if (words.length && POS_RE.test(words[words.length - 1])) words.pop();
  const verb = words.length ? words[words.length - 1] : "";
  const sentence = [verb, rest].join(" ").replace(/\.$/, "").replace(/(\d+)-day injured list/gi, "$1-day IL").trim();
  return { text: sentence ? headlineCase(sentence) : n.text, tone };
}

/* ---------- Chat (spec block `chat`) ---------- */

/** The channel list's preview, ending on a whole word: the read cuts the line at 80 characters of what was said, so a
 *  line that long drops its last, cut word. */
export function previewOnWord(line: string | null | undefined, cut = 80): string {
  if (!line) return "";
  const colon = line.indexOf(": ");
  const said = colon >= 0 && colon < 40 ? line.slice(colon + 2) : line;
  if (said.length < cut) return line;
  const space = line.lastIndexOf(" ");
  return space > 0 ? line.slice(0, space) : line;
}

/* ---------- History (spec block `history`) ---------- */

/** An All-Time Standings row's second line: "11 seasons · 1 title · best 2nd" (titles and best finish when they say
 *  something: a title is the best finish, so a champion's best is left out). */
export function managerLine(t: { seasons: number; titles: number; best: number | null }): string {
  const parts = [`${t.seasons} season${t.seasons === 1 ? "" : "s"}`];
  if (t.titles > 0) parts.push(`${t.titles} title${t.titles === 1 ? "" : "s"}`);
  else if (t.best != null && t.best > 1) parts.push(`best ${ordinal(t.best)}`);
  return parts.join(" · ");
}

/** A record as the row's Bebas figure: "1760-1602-224" (ties only when there are any). */
export function wltLine(r: { w: number; l: number; t?: number | null } | null | undefined): string {
  if (!r) return "-";
  return r.t ? `${r.w}-${r.l}-${r.t}` : `${r.w}-${r.l}`;
}

/** A season row's line under the champion: "Elena · 226-135-17 · You finished 3rd". */
export function seasonLine(o: { manager?: string | null; line?: string | null; myFinish?: number | null }): string {
  const head = [o.manager, o.line].filter(Boolean).join(" · ");
  const mine = o.myFinish != null ? `You finished ${ordinal(o.myFinish)}` : "";
  return [head, mine].filter(Boolean).join(" · ");
}

/** A season's source as its gray tag: "Yahoo" for "From Yahoo"; "Pasted Standings" stays. */
export const sourceTag = (label: string) => label.replace(/^From /, "");

/* ---------- Rules (spec block `rules`) ---------- */

/** How far off a key date is, as the row's second line: "In 36 days", "Today", "3 days ago" (Key Dates' own words,
 *  shared/hosted/calendar.ts daysAwayText, starting the line). */
export const keyDateWhen = (daysAway: number): string => { const t = daysAwayText(daysAway); return t.charAt(0).toUpperCase() + t.slice(1); };

/* ---------- Dues (spec block `smallscreens`) ---------- */

const titleWord = (w: string) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w);

/** The three Dues tiles: collected of the pot, teams paid, and the viewer's own (Paid, $50 Due, Waived). */
export function duesTiles(d: { collected: unknown; expected?: unknown; paid: number; total: number }, mine: { status: string; amount: unknown; paidAmount?: unknown } | null): { value: string; label: string; tone?: "g" | "r" }[] {
  const tiles: { value: string; label: string; tone?: "g" | "r" }[] = [
    { value: usd(Number(d.collected) || 0), label: `Collected of ${usd(Number(d.expected ?? d.collected) || 0)}` },
    { value: `${d.paid} of ${d.total}`, label: "Teams Paid" },
  ];
  if (mine) {
    const yours = `Your ${usd(Number(mine.amount) || 0)}`;
    tiles.push(mine.status === "paid" ? { value: "Paid", label: yours }
      : mine.status === "pending" ? { value: `${usd(duesOwed(mine))} Due`, label: yours, tone: "r" }
      : { value: titleWord(DUES_STATUS_WORD[mine.status] ?? mine.status), label: yours });
  }
  return tiles;
}

/** A team's tag on the Dues list: Paid in green, Due (or what is in of a part payment) in amber, Waived and Refunded gray. */
export function duesTag(r: { status: string; paidAmount?: unknown }): { label: string; tone: TagTone } {
  if (r.status === "paid") return { label: "Paid", tone: "g" };
  if (r.status === "pending") return Number(r.paidAmount) > 0 ? { label: `${usd(Number(r.paidAmount))} In`, tone: "w" } : { label: "Due", tone: "w" };
  return { label: titleWord(DUES_STATUS_WORD[r.status] ?? r.status), tone: "" };
}


/** The Teams head's meta: "$50 a Team" when every team owes the same. */
export function duesEachLine(rows: { amount: unknown }[]): string | null {
  const amounts = new Set(rows.map((r) => Number(r.amount)));
  return amounts.size === 1 ? `${usd([...amounts][0])} a Team` : null;
}

/** The Payouts head's meta: "Pot $400 of $500" (of what is expected while dues are still out). */
export const payoutsMeta = (p: { pot: number; expected: number }) => `Pot ${usd(p.pot)}${p.expected > p.pot ? ` of ${usd(p.expected)}` : ""}`;

/** "60% of the pot". */
export const potShare = (pct: number) => `${pct}% of the pot`;

/** A news day's head: "Friday, Jul 10". */
export const newsDay = (iso: string) => new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });

/**
 * The Managers card's rows: you as "You" with your role, everyone else by name. A public sample never shows a real
 * person's name (the managers read returns it): yours reads "your name hidden on a public sample", others their role.
 */
export function managerRows(m: { managers: { userId: string; name: string; role: string; you: boolean }[] }, sample: boolean): { key: string; name: string; line: string }[] {
  return m.managers.map((x) => {
    const role = x.role === "owner" ? CO_MANAGER_COPY.ownerRole : CO_MANAGER_COPY.coManagerRole;
    if (x.you) return { key: x.userId, name: "You", line: sample ? `${role} · your name hidden on a public sample` : `${role} · ${x.name}` };
    return { key: x.userId, name: sample ? role : x.name, line: sample ? "Name hidden on a public sample" : role };
  });
}
