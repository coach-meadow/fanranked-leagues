/**
 * The Propose Trade builder's checks: the lines under The Deal.
 * Blocking checks hold Send ("Fix 1 Problem to Send") and say the fix; warnings and OK lines never hold it. The old
 * Review step's checks moved here; its analysis did not.
 *
 * Every line is read off the server's preview of this exact deal (POST /trades/preview: roster counts after, drops
 * still needed, cap room after and the cap rules it breaks), the trades list's window, and the league's team locks.
 * Nothing is priced here. The blockers are the preview's own `blockers` list wherever the server sends one (respec
 * Must Fix 6, the engine slice); until then they are read from the same preview's problems and roster counts.
 */
import { dropsToFit, tradeWindowMessage, FOR_OTHERS_CLOSED_WARNING, type TradeWindowView } from "@shared/hosted/trades";
import { teamLockOf, teamLockMessage, teamMoveOff, teamMoveOffMessage } from "@shared/hosted/leagueGuards";
import { noManagerOfferLine } from "@shared/hosted/tradeNotices";
import { fmtMoney } from "@shared/hosted/money";

export type CheckTone = "block" | "warn" | "ok";
export interface BuilderCheck {
  key: string;
  tone: CheckTone;
  /** The bold first sentence (a blocker's problem, a warning's headline); absent on a plain OK line. */
  title?: string;
  /** The rest: a blocker's fix, a warning's detail, an OK line's fact. */
  text?: string;
  /** The team whose roster holds the fix ("Show Players That Fix It" opens it, sorted by salary). */
  fixTeam?: string;
  /** The viewer must pick drops: the rail draws the drop list under this line. */
  pickDrops?: number;
}

export interface PreviewRoster { franchiseId: string; active: number; max: number; after: number; dropsNeeded?: number; drops?: number }
export interface PreviewCap { franchiseId: string; room: number; used?: number }
/** The server's blocker (TradeBlocker in shared/hosted/trades.ts once the engine slice lands): what stops Send, and its fix. */
export interface PreviewBlocker { kind: string; message: string; fix?: string; franchiseId?: string }
export interface BuilderPreview { rosters?: PreviewRoster[]; after?: PreviewCap[]; problems?: string[]; blockers?: PreviewBlocker[] }

export interface CheckInput {
  preview: BuilderPreview | null;
  /** The teams in the deal, the viewer's first when they are in it. */
  teams: string[];
  /** The viewer's team, or null for the commissioner's For Other Teams (and an edit of a deal they are not in). */
  me: string | null;
  fname: (id: string) => string;
  season: number | string;
  settings: unknown;
  window?: TradeWindowView | null;
  /** The commissioner proposing between other teams: the window and locks are warnings, not blockers (TRADE-2). */
  forOthers: boolean;
  /** An edit of an offer under review: the deal is already sent, so the window and locks do not hold the save. */
  editing: boolean;
  noManager: ReadonlySet<string>;
  hasAssets: boolean;
  receivesNothing: string[];
  givesNothing: string[];
  /** Each team's cap room before the deal, where the league has a cap (the cap sheet), for "before → after". */
  capBefore?: (id: string) => number | null;
}

/** A signed amount as the checks print it: "−$9", "+$13". */
const signed = (n: number) => `${n < 0 ? "−" : "+"}${fmtMoney(Math.abs(n))}`;

/** A cap problem from tradeCapProblems ("Bats would be $31 over the cap"), with the team it names and the amount. */
function capProblem(line: string, teams: string[], fname: (id: string) => string): { team: string; amount: string } | null {
  const m = / would be (\S+) over the cap$/.exec(line);
  if (!m) return null;
  const team = teams.find((t) => line.startsWith(`${fname(t)} would be`));
  return team ? { team, amount: m[1] } : null;
}

export function builderChecks(c: CheckInput): BuilderCheck[] {
  const out: BuilderCheck[] = [];
  const isMe = (t: string) => !!c.me && t === c.me;
  const who = (t: string) => (isMe(t) ? "You" : c.fname(t));

  // ── Blockers ──
  if (Array.isArray(c.preview?.blockers)) out.push(...serverBlockers(c, c.preview!.blockers!));
  else out.push(...derivedBlockers(c));
  if (c.forOthers && !c.editing && c.window && !c.window.open) out.push({ key: "closed", tone: "warn", title: FOR_OTHERS_CLOSED_WARNING });

  // ── Warnings ──
  for (const t of c.teams.filter((x) => c.noManager.has(x) && !isMe(x))) {
    const line = noManagerOfferLine(c.fname(t));
    const cut = line.indexOf(". ") + 1;
    out.push({ key: `nm${t}`, tone: "warn", title: line.slice(0, cut), text: line.slice(cut + 1) });
  }
  if (c.hasAssets) {
    for (const t of c.receivesNothing) out.push({ key: `r${t}`, tone: "warn", title: isMe(t) ? "You get nothing yet." : `${c.fname(t)} gets nothing yet.` });
    for (const t of c.givesNothing.filter((x) => !c.receivesNothing.includes(x))) out.push({ key: `g${t}`, tone: "warn", title: isMe(t) ? "You send nothing yet." : `${c.fname(t)} sends nothing yet.` });
  }

  // ── OK lines: cap room, roster counts, drops ──
  const capped = c.preview?.after ?? [];
  for (const a of capped.filter((x) => (c.me ? isMe(x.franchiseId) : c.teams.includes(x.franchiseId)))) {
    const before = c.capBefore?.(a.franchiseId);
    const label = isMe(a.franchiseId) ? "Your cap room" : `${c.fname(a.franchiseId)} cap room`;
    out.push({ key: `cap-ok${a.franchiseId}`, tone: "ok", text: before != null ? `${label}: ${signed(before)} → ${signed(a.room)}` : `${label} after the trade: ${signed(a.room)}` });
  }
  const rosters = (c.preview?.rosters ?? []).filter((r) => c.teams.includes(r.franchiseId));
  if (rosters.length) {
    const fits = rosters.every((r) => dropsToFit(r) === 0);
    const still = rosters.every((r) => r.after === r.active);
    const noDrops = rosters.every((r) => !r.drops);
    const same = rosters.every((r) => r.after === rosters[0].after && r.max === rosters[0].max);
    if (fits && still && noDrops) {
      const all = rosters.length === 1 ? `${who(rosters[0].franchiseId) === "You" ? "Your roster" : `${c.fname(rosters[0].franchiseId)}'s roster`} stays` : rosters.length === 2 ? "Both rosters stay" : "Every roster stays";
      out.push({ key: "rosters", tone: "ok", text: same ? `${all} at ${rosters[0].after} of ${rosters[0].max}. No drops.` : `${all} the same size. No drops.` });
    } else {
      for (const r of rosters) {
        if (isMe(r.franchiseId) && (r.dropsNeeded ?? dropsToFit(r)) > 0) continue;
        const over = dropsToFit(r);
        const text = isMe(r.franchiseId)
          ? `Your roster goes to ${r.after} of ${r.max}.${r.drops ? ` You drop ${r.drops}.` : ""}`
          : over > 0 ? `${c.fname(r.franchiseId)} goes to ${r.after} of ${r.max} and picks ${over === 1 ? "a drop" : `${over} drops`} on accepting.`
          : `${who(r.franchiseId)} goes to ${r.after} of ${r.max}.${r.drops ? ` Drops ${r.drops}.` : ""}`;
        out.push({ key: `ros${r.franchiseId}`, tone: "ok", text });
      }
    }
  }
  return out;
}

/** The server's blockers as checks: its sentence, its fix, and for a cap rule the team whose roster holds the fix. */
function serverBlockers(c: CheckInput, list: PreviewBlocker[]): BuilderCheck[] {
  const isMe = (t: string | undefined) => !!c.me && t === c.me;
  // An edit of a sent offer is not held by the window or a lock (the engine checks those when it is answered).
  return list.filter((b) => !(c.editing && ["deadline", "locked", "tradesOff"].includes(b.kind))).map((b, n) => {
    const roster = b.kind === "roster" && isMe(b.franchiseId) ? (c.preview?.rosters ?? []).find((r) => r.franchiseId === b.franchiseId) : null;
    const need = roster ? roster.dropsNeeded ?? dropsToFit(roster) : 0;
    const title = (b.kind === "cap" ? b.message.replace(/ over the cap\b/, ` over the ${c.season} cap`) : b.message).replace(/([^.!?])$/, "$1.");
    return { key: `b${n}`, tone: "block" as const, title, text: b.fix, fixTeam: b.kind === "cap" && b.franchiseId && c.teams.includes(b.franchiseId) ? b.franchiseId : undefined, pickDrops: need > 0 ? need : undefined };
  });
}

/** The blockers read off the preview's problems and roster counts, the window and the team locks (before the server lists them). */
function derivedBlockers(c: CheckInput): BuilderCheck[] {
  const out: BuilderCheck[] = [];
  const isMe = (t: string) => !!c.me && t === c.me;
  if (!c.editing) {
    // Trading closed, a locked team, a team whose trades are off (TRADE-1, TRADE-10). The commissioner proposing
    // between other teams is told, not stopped (TRADE-2): the offer goes out and waits.
    if (!c.forOthers) {
      if (c.window && !c.window.open) out.push({ key: "closed", tone: "block", title: tradeWindowMessage(c.window) });
      for (const t of c.teams) {
        const lock = teamLockOf(c.settings, t);
        if (lock) out.push({ key: `lock${t}`, tone: "block", title: teamLockMessage(c.fname(t), lock, isMe(t)) });
        else if (teamMoveOff(c.settings, t, ["trades"])) out.push({ key: `off${t}`, tone: "block", title: teamMoveOffMessage("trades", c.fname(t), isMe(t)) });
      }
    }
  }
  for (const [n, line] of (c.preview?.problems ?? []).entries()) {
    const cap = capProblem(line, c.teams, c.fname);
    if (cap) {
      out.push({
        key: `cap${n}`, tone: "block", fixTeam: cap.team,
        title: `${c.fname(cap.team)} would be ${cap.amount} over the ${c.season} cap.`,
        text: isMe(cap.team) ? `Send ${cap.amount} or more of your salary, or take back less.` : `Take back ${cap.amount} or more of their salary, or send less.`,
      });
    } else out.push({ key: `p${n}`, tone: "block", title: /[.!?]$/.test(line) ? line : `${line}.` });
  }
  for (const r of c.preview?.rosters ?? []) {
    const need = r.dropsNeeded ?? dropsToFit(r);
    if (isMe(r.franchiseId) && need > 0) out.push({ key: `drop${r.franchiseId}`, tone: "block", pickDrops: need, title: `You would have ${r.after} of ${r.max} active.`, text: `Pick ${need} ${need === 1 ? "player" : "players"} to drop.` });
  }

  return out;
}

export const problemCount = (checks: BuilderCheck[]) => checks.filter((x) => x.tone === "block").length;

/** "1 Problem", "2 Problems". */
export const problemsLabel = (n: number) => `${n} ${n === 1 ? "Problem" : "Problems"}`;

/** The send button's words: held while a blocker stands, else the act. */
export function sendButtonLabel(o: { problems: number; busy: boolean; confirm: boolean; counter: boolean; edit: boolean; teamsToAsk: number }): string {
  if (o.busy) return "Sending";
  if (o.problems > 0) return `Fix ${problemsLabel(o.problems)} to Send`;
  if (o.confirm) return "Send Anyway";
  if (o.counter) return "Send Counter";
  if (o.edit) return "Save Changes";
  return o.teamsToAsk > 1 ? `Send to ${o.teamsToAsk} Teams` : "Send Offer";
}

/** A salary cell ("$52", "$1,250") as a number, for the salary sort and a side's salary total; null for a keeper pick. */
export function salaryNumber(cost: { kind?: string; cell?: string } | null | undefined): number | null {
  if (!cost || cost.kind !== "salary" || !cost.cell) return null;
  const n = Number(String(cost.cell).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}
