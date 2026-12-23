/**
 * The words trade notices use (storyboard T8): the offer's headline, what a counter changed, a manager's note, who
 * vetoed, and what a trade under review waits on. Pure strings; the email, push, inbox and Discord renderers and the
 * league chat line read them, so each phrase has one home. The trade rules themselves live in ./trades.
 */
import { ET_ZONE, etDate, etWeekday, fmtWhenEt, hoursText } from "./etTime";
import { TRADE_DAY_NOTE } from "./transactions";
import { dayBoundaryRunAt } from "./waivers";
import { andList, possessive, capFirst } from "../words";

/** Each team in a deal and the labels of what it sends ("Juan Soto", "2028 R2 pick", "$5 FAAB"). */
export interface TradeSideLabels { id: string; team: string; sends: string[] }

/** A headline names at most this many things per side; the rest read as "2 more". */
const HEADLINE_ITEMS = 3;
const TEAM_COUNT = ["", "", "two", "three", "four"];

function shortList(items: readonly string[]): string {
  if (!items.length) return "nothing";
  if (items.length <= HEADLINE_ITEMS) return andList(items);
  return andList([...items.slice(0, HEADLINE_ITEMS - 1), `${items.length - HEADLINE_ITEMS + 1} more`]);
}

/**
 * The deal in one line from the proposing team's side: "Cheese and Crackers offers Vladimir Guerrero Jr., Evan Carter
 * and 2028 R2 pick for Jackson Merrill". A deal with three or four teams names the partners instead of what comes back.
 */
export function tradeHeadline(sides: readonly TradeSideLabels[], proposerId: string, verb = "offers"): string {
  const me = sides.find((s) => s.id === proposerId) ?? sides[0];
  if (!me) return "";
  const others = sides.filter((s) => s !== me);
  if (others.length <= 1) return `${me.team} ${verb} ${shortList(me.sends)} for ${shortList(others[0]?.sends ?? [])}`;
  return `${me.team} ${verb} ${shortList(me.sends)} in a ${TEAM_COUNT[others.length + 1] ?? others.length + 1}-team deal with ${andList(others.map((o) => o.team))}`;
}

/** A trade asset with its display label, for comparing an offer with its counter. */
export interface LabelledTradeAsset { kind: string; from: string; to: string; label: string; playerId?: string; pickId?: string; otherPickId?: string; amount?: number; season?: number }
const assetKey = (a: LabelledTradeAsset) => [a.kind, a.playerId ?? a.pickId ?? "", a.otherPickId ?? "", a.amount ?? "", a.season ?? "", a.from, a.to].join("|");

/**
 * What a counter changed, from the countering team's side: "Adds Bobby Witt Jr., asks for 2028 R1 pick and takes
 * out Evan Carter". Null when the terms are the same (a counter that only carries a note).
 */
export function counterChanges(before: readonly LabelledTradeAsset[], after: readonly LabelledTradeAsset[], counterId: string): string | null {
  const had = new Set(before.map(assetKey));
  const has = new Set(after.map(assetKey));
  const added = after.filter((a) => !had.has(assetKey(a)));
  const adds = added.filter((a) => a.from === counterId).map((a) => a.label);
  const asks = added.filter((a) => a.from !== counterId).map((a) => a.label);
  const out = before.filter((a) => !has.has(assetKey(a))).map((a) => a.label);
  const parts = [adds.length ? `adds ${andList(adds)}` : "", asks.length ? `asks for ${andList(asks)}` : "", out.length ? `takes out ${andList(out)}` : ""].filter(Boolean);
  if (!parts.length) return null;
  const line = andList(parts);
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** A manager's note quoted at the end of a notice: ` Their note: "Take it or leave it."`, or "" with none. */
export function quotedNote(note: unknown): string {
  const t = String(note ?? "").trim();
  return t ? ` Their note: "${t}"` : "";
}

const sentence = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

/** True when the league's vote killed the trade; false for a commissioner veto. Older notices only carry the reason. */
export function vetoedByLeague(p: { by?: unknown; reason?: unknown } | null | undefined): boolean {
  if (p?.by === "league") return true;
  if (p?.by === "commissioner") return false;
  return /league vote/i.test(String(p?.reason ?? ""));
}

/**
 * Who vetoed a trade, in one sentence (notices and the league chat): "The league voted down the trade between A and
 * B (3 vetoes)." or "The commissioner vetoed the trade between A and B: lopsided."
 */
export function vetoLine(byLeague: boolean, o: { teams?: string | null; vetoes?: number | null; reason?: string | null } = {}): string {
  const what = o.teams ? `the trade between ${o.teams}` : "the trade";
  if (byLeague) return `The league voted down ${what}${o.vetoes ? ` (${o.vetoes} veto${o.vetoes === 1 ? "" : "es"})` : ""}.`;
  const why = String(o.reason ?? "").trim();
  return why ? sentence(`The commissioner vetoed ${what}: ${why}`) : `The commissioner vetoed ${what}.`;
}

/** The league chat line for a commissioner's reversal (TRADE-5): who, and why. */
export function reverseLine(o: { teams?: string | null; reason?: string | null } = {}): string {
  const what = o.teams ? `the trade between ${o.teams}` : "the trade";
  const why = String(o.reason ?? "").trim();
  return why ? sentence(`The commissioner reversed ${what}: ${why}`) : `The commissioner reversed ${what}.`;
}

/** When a review window closes, in Eastern: "Wed, Oct 14, 3:00 PM ET". Empty for a missing time. */
export const closesAtText = (iso: unknown): string =>
  typeof iso === "string" && Number.isFinite(Date.parse(iso)) ? fmtWhenEt(iso, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** What a trade accepted into review waits on, for the teams in it. `mode` is the league's review policy. */
export function reviewWaitLine(mode: unknown, closesAt: unknown, votesToVeto?: number | null): string {
  const when = closesAtText(closesAt);
  if (mode === "vote") {
    const n = Number(votesToVeto) || 0;
    return `Every team accepted, so the league votes on it${when ? ` until ${when}` : ""}. It goes through unless ${n ? `${n} team${n === 1 ? "" : "s"} veto` : "enough teams veto"} it. ${TRADE_DAY_NOTE}`;
  }
  if (mode === "commissioner") return `Every team accepted, so it waits on the commissioner${when ? ` until ${when}` : ""}. With no decision by then it goes through. ${TRADE_DAY_NOTE}`;
  return `Every team accepted. It goes through when the review window closes${when ? ` ${when}` : ""} unless the commissioner vetoes it. ${TRADE_DAY_NOTE}`;
}

/** How a trade under review ended, for the vote and review notices sent before it did. */
export type ReviewResolution = "executed" | "vetoed" | "expired" | "closed";
export const REVIEW_RESOLVED_LINE: Record<ReviewResolution, string> = {
  executed: "The trade took effect. Nothing left to decide.",
  vetoed: "The trade was vetoed. Nothing left to decide.",
  expired: "The trade expired because it could not go through. Nothing left to decide.",
  closed: "The trade closed because a player or pick in it moved. Nothing left to decide.",
};
/** The notice types that ask someone to weigh in on (or wait on) a trade under review; they stand down once it is decided. */
export const REVIEW_NOTICE_TYPES = ["trade_vote_open", "trade_review_closing", "trade_review_needed", "trade_in_review"] as const;

/**
 * An offer to a team nobody manages yet. The trade builder tags such a team and says what
 * happens before Send; the commissioner is told an offer is waiting (the notice below).
 */
export const NO_MANAGER_TAG = "No Manager Yet";
/** The teams in a deal that have no manager, by the league's team list. */
export function teamsWithNoManager(teams: readonly string[], owners: readonly { id: string; userId?: string | null }[] | null | undefined): string[] {
  const open = new Set((owners ?? []).filter((o) => !o.userId).map((o) => o.id));
  return teams.filter((t) => open.has(t));
}
/** The trade builder's line for each team in the offer that has no manager. */
export function noManagerOfferLine(team: string): string {
  return `${team} has no manager yet. Nobody can answer this offer until someone claims the team, and it expires if nobody does. The commissioner is told it is waiting.`;
}

// ── Every trade notice (trade flow respec, Dec 14 2026: the Emails and Notices board) ─────────────────────────────

/** One thing a team gets in a deal, as a notice shows it: facts only, never a dollar value, a rank or a verdict. */
export interface TradeDealItem {
  kind: string;
  name: string;
  /** The team that sends it. */
  from?: string;
  /** MLB club code ("PIT"), position ("OF"), this season's salary as printed ("$1"), contract years ("Final Year"). */
  club?: string | null;
  pos?: string | null;
  salary?: string | null;
  years?: string | null;
}
/** One team's side of a deal: what it gets. `you` marks the team the notice goes to. */
export interface TradeDealSide { id: string; team: string; you?: boolean; gets: TradeDealItem[] }
/** What approved a trade under review: the commissioner, the league's vote, a review window nobody stopped, or a commissioner review that ran out. */
export type TradeApprovedBy = "commissioner" | "league" | "window" | "no_decision";
/** A run of an email sentence; `bold` for the parts the board sets in bold. */
export interface TradeRun { text: string; bold?: boolean }

/** Everything a trade notice says: one source for the email, push, the inbox and Discord DMs. */
export interface TradeNotice {
  subject: string;
  /** The email's inbox preview line. */
  preheader: string;
  /** Push and inbox: Title Case title, one plain line. */
  title: string;
  line: string;
  /** The email's lead, then any paragraphs after it. */
  lead: TradeRun[];
  more: string[];
  /** A manager's or the commissioner's words, quoted under the deal. */
  note: { label: string; text: string } | null;
  /** The deal as the two-sided table, as the navy Done card, or not shown. */
  deal: "table" | "card" | null;
  /** The one green button: the trade page, or My Team for a trade that moved players. */
  button: { label: string; to: "trade" | "team" };
  /** The short grey line under the button. */
  foot: string | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const msOf = (at: unknown): number | null => {
  const t = typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) : at instanceof Date ? at.getTime() : NaN;
  return Number.isFinite(t) ? t : null;
};
/** "Tue, Dec 15" in Eastern. */
const etDayText = (t: number) => new Date(t).toLocaleDateString("en-US", { timeZone: ET_ZONE, weekday: "short", month: "short", day: "numeric" });
/** "8:02 PM ET". */
const etClockText = (t: number) => `${new Date(t).toLocaleTimeString("en-US", { timeZone: ET_ZONE, hour: "numeric", minute: "2-digit" })} ET`;
/** A short time names its weekday alone this many days out; past that the weekday would be ambiguous, so the date goes in. */
const WEEKDAY_ONLY_MS = 6 * 86_400_000;

/** A notice's short time, "Tue at 8:02 PM ET"; more than six days after `from`, "Tue, Dec 22 at 8:02 PM ET". Empty without one. */
export function tradeWhenShort(at: unknown, from?: unknown): string {
  const t = msOf(at);
  if (t == null) return "";
  const f = msOf(from);
  return `${f != null && t - f > WEEKDAY_ONLY_MS ? etDayText(t) : etWeekday(t)} at ${etClockText(t)}`;
}

/** An email's time, always with its date: "Tue, Dec 15 at 8:02 PM ET". Empty without one. */
export function tradeWhenLong(at: unknown): string {
  const t = msOf(at);
  return t == null ? "" : `${etDayText(t)} at ${etClockText(t)}`;
}

/**
 * When a trade that waits for the day boundary goes through, said from the moment the notice was made: tonight's
 * 12:05 AM ET (the trade sweep's run, dayBoundaryRunAt), a later night's (a weekly league's next week), or the next few
 * minutes (a review that closed just before midnight, seen just after). `short` is push's, `bold` the email's, `rosters`
 * the preview line's, `subject` the subject's last word.
 */
export function tradeGoesThrough(effectiveOn: unknown, noticeAt: unknown): { short: string; pre: string; bold: string; rosters: string; subject: string } {
  const d = typeof effectiveOn === "string" && ISO_DAY.test(effectiveOn) ? effectiveOn : null;
  if (!d) return { short: "after midnight Eastern", pre: "", bold: "after midnight Eastern", rosters: "after midnight Eastern", subject: "after midnight" };
  const now = msOf(noticeAt);
  const at = dayBoundaryRunAt(d);
  const clock = etClockText(at);
  const day = etDayText(at);
  if (now != null && d <= etDate(now)) return { short: "in the next few minutes", pre: "", bold: "in the next few minutes", rosters: "in the next few minutes", subject: "now" };
  if (now != null && d === etDate(now, 1)) return { short: `at ${clock} tonight`, pre: "at ", bold: `${clock} tonight (${day})`, rosters: `at ${clock}`, subject: "tonight" };
  return { short: `at ${clock} on ${day}`, pre: "at ", bold: `${clock} on ${day}`, rosters: `at ${clock} on ${day}`, subject: `on ${day}` };
}

/** The deal's sides as the notice carries them (tradeNoticeFacts), the reader's own first. */
export const tradeDealSides = (p: any): TradeDealSide[] => (Array.isArray(p?.deal) ? p.deal : []);

/** The first thing in a list and how many more: "Bryan Reynolds", "Bryan Reynolds +2 more", "nothing". */
const firstPlus = (items: readonly { name: string }[]) => (items.length ? `${items[0].name}${items.length > 1 ? ` +${items.length - 1} more` : ""}` : "nothing");

/** What the reader's team sends: every item another side gets from it. */
function sentBy(sides: readonly TradeDealSide[], mine: TradeDealSide): TradeDealItem[] {
  return sides.filter((s) => !s.you).flatMap((s) => s.gets.filter((g) => !g.from || g.from === mine.id));
}

/**
 * The deal in a few words from the reader's side, what they get for what they send: "Bryan Reynolds for Nolan
 * Arenado", "Bryan Reynolds +1 more for Nolan Arenado". A reader outside the deal reads each team's take. Empty with no deal.
 */
export function tradeDealPhrase(p: any): string {
  const sides = tradeDealSides(p);
  const mine = sides.find((s) => s.you);
  if (mine) return `${firstPlus(mine.gets)} for ${firstPlus(sentBy(sides, mine))}`;
  return sides.map((s) => `${s.team} get ${firstPlus(s.gets)}`).join(", ");
}

/** The Done card's headline: "1 for 1" between two teams, "3 teams" for more. The trade share card says it the same way. */
export function dealCountHeadline(counts: readonly number[]): string {
  return counts.length === 2 ? `${counts[0]} for ${counts[1]}` : `${counts.length} teams`;
}

const quoted = (t: string) => `“${t}”`;
/** A comment's first 80 characters, for push and the inbox. */
const first80 = (t: string) => (t.length > 80 ? `${t.slice(0, 80).trimEnd()}…` : t);
/** A review's length in days when it is whole days ("2 days"), else hours. */
const spanText = (hours: number) => (hours >= 24 && hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : hoursText(hours));
const text = (t: string): TradeRun => ({ text: t });
const bold = (t: string): TradeRun => ({ text: t, bold: true });
const SEE: TradeNotice["button"] = { label: "See the Trade", to: "trade" };
const ANSWER: TradeNotice["button"] = { label: "Review and Answer", to: "trade" };
const NEW_OFFER = "You can send a new offer any time.";
const STATS_STAY = "Today's stats stay with the team that has the player now.";

/** What happens once the reader accepts, from the league's review: the offer email's grey line. */
function afterAccept(review: unknown): string {
  const r = review as { mode?: string; hours?: number } | null | undefined;
  const span = Number(r?.hours) > 0 ? spanText(Number(r!.hours)) : null;
  if (r?.mode === "commissioner") return ` If you accept, the commissioner has ${span ? `up to ${span}` : "time"} to review it.`;
  if (r?.mode === "vote") return ` If you accept, the league votes on it${span ? ` for up to ${span}` : ""}.`;
  if (r?.mode === "window") return ` If you accept, it waits${span ? ` ${span}` : ""} for review before it goes through.`;
  if (r?.mode === "none") return " If you accept, it goes through at 12:05 AM ET that night.";
  return "";
}

/** A blocked trade's problem as a sentence. */
const problemSentence = (reason: unknown) => {
  const t = String(reason ?? "").trim();
  return t ? sentence(t.charAt(0).toUpperCase() + t.slice(1)) : "Something in the deal no longer fits.";
};

/**
 * Every trade notice, from its payload (the engine's fields plus tradeNoticeFacts: the league, the reader's team, the
 * deal by side, the expiry, when it goes through). Null for a type that is not a trade notice. A payload from before
 * the facts were added reads with what it has (the headline, the team names), never an error.
 */
export function tradeNotice(type: string, p: any): TradeNotice | null {
  if (!type.startsWith("trade_")) return null;
  const blank = { preheader: "", more: [] as string[], note: null, deal: "table" as const, button: SEE, foot: null };
  const done = resolvedReviewNotice(type, p);
  if (done) return { ...blank, subject: type === "trade_vote_open" ? "Trade vote closed" : "Trade review closed", title: done.title, line: done.line, preheader: done.line, lead: [text(done.line)], deal: null };
  const sides = tradeDealSides(p);
  const mine = sides.find((s) => s.you) ?? null;
  const deal = tradeDealPhrase(p) || String(p?.headline ?? "");
  const dealTail = deal ? `: ${deal}` : "";
  const noteText = String(p?.note ?? "").trim();
  const theirNote = noteText ? { label: "Their note:", text: quoted(noteText) } : null;
  const other: string = p?.otherTeam || (mine ? andList(sides.filter((s) => !s.you).map((s) => s.team)) : "") || p?.fromTeam || p?.byTeam || "";
  const withOther = other ? `your trade with ${other}` : "your trade";
  const teams: string = p?.teams || andList(sides.map((s) => s.team)) || "Two teams";
  const at = p?.noticeAt;
  const expiresShort = tradeWhenShort(p?.expiresAt, at);
  const expiresLong = tradeWhenLong(p?.expiresAt);

  // The commissioner's copy of an offer to a team with no manager: it says who it waits on, and offers nothing to press.
  if ((type === "trade_offered" || type === "trade_countered") && p?.forCommissioner && p?.openTeam) {
    const line = `${p.fromTeam ?? "A team"} sent ${p.openTeam} a trade offer${p.headline ? `: ${sentence(p.headline)}` : "."}${quotedNote(p.note)} ${p.openTeam} has no manager yet, so nobody can answer until someone claims the team.`;
    return { ...blank, subject: `A trade offer is waiting on ${p.openTeam}, which has no manager`, title: "Offer to a Team With No Manager", line, preheader: `${p.openTeam} has no manager yet.`, lead: [text(line)], deal: "table" };
  }

  switch (type) {
    case "trade_offered": {
      const from = p?.byCommissioner ? "The commissioner" : p?.fromTeam || "Another team";
      const lineDeal = sides.length ? sentence(deal) : p?.headline ? sentence(String(p.headline)) : "";
      return {
        ...blank,
        subject: p?.byCommissioner ? `The commissioner set up a trade for you${dealTail}` : `${from} sent you a trade${dealTail}`,
        preheader: `${expiresLong ? `Expires ${expiresLong}. ` : ""}Answer on the trade page.`,
        title: p?.byCommissioner ? "Trade Offer From the Commissioner" : p?.fromTeam ? `Trade Offer From ${from}` : "New Trade Offer",
        line: [lineDeal, expiresShort ? `Expires ${expiresShort}.` : ""].filter(Boolean).join(" ") || "Accept, counter or decline on the trade page.",
        lead: [bold(p?.byCommissioner ? "The commissioner set up a trade for you." : `${from} sent you a trade.`), ...(expiresLong ? [text(" It expires "), bold(expiresLong), text(".")] : [])],
        note: theirNote, button: ANSWER,
        foot: `Accept, counter or decline on the trade page.${afterAccept(p?.review)}`,
      };
    }
    case "trade_countered": {
      const who = p?.fromTeam || "The other team";
      const changed = p?.changes ? sentence(String(p.changes)) : "Same terms.";
      return {
        ...blank,
        subject: `${who} countered${dealTail}`,
        preheader: `${changed}${expiresLong ? ` Expires ${expiresLong}.` : ""}`,
        title: p?.fromTeam ? `${who} Countered` : "Trade Countered",
        line: [changed, sides.length ? `New deal: ${sentence(deal)}` : p?.headline ? `New deal: ${sentence(String(p.headline))}` : "", expiresShort ? `Expires ${expiresShort}.` : ""].filter(Boolean).join(" "),
        lead: [bold(`${who} countered the offer.`), text(` ${changed}`), ...(expiresLong ? [text(" It expires "), bold(expiresLong), text(".")] : [])],
        note: theirNote, button: ANSWER,
        foot: `Accept, counter or decline on the trade page.${afterAccept(p?.review)}`,
      };
    }
    case "trade_accepted": {
      const by = p?.byTeam || "A team";
      if (p?.final) {
        const g = tradeGoesThrough(p?.effectiveOn, at);
        return {
          ...blank,
          subject: `${by} accepted: your trade goes through ${g.subject}`,
          preheader: `Rosters update ${g.rosters}.`,
          title: p?.byTeam ? `${by} Accepted` : "Trade Accepted",
          line: `Your trade goes through ${g.short}.`,
          lead: [bold(`${by} accepted your trade.`), text(` It goes through ${g.pre}`), bold(g.bold), text(`. ${STATS_STAY}`)],
          foot: `Questions? Message ${by} on the trade page.`,
        };
      }
      const waiting: string[] = Array.isArray(p?.waitingOnTeams) ? p.waitingOnTeams : [];
      const who = waiting.length ? andList(waiting) : "every team";
      const line = `Waiting on ${who} to accept.`;
      return { ...blank, subject: `${by} accepted your trade`, preheader: line, title: p?.byTeam ? `${by} Accepted` : "Trade Accepted", line, lead: [bold(`${by} accepted.`), text(` Nothing happens until ${who} accept${waiting.length === 1 ? "s" : ""} too.`)] };
    }
    case "trade_in_review": {
      const by = p?.byTeam || "";
      const shortWhen = tradeWhenShort(p?.closesAt, at);
      const longWhen = tradeWhenLong(p?.closesAt);
      if (!by || !shortWhen) {
        const waits = p?.mode === "vote" ? "Up for a League Vote" : p?.mode === "commissioner" ? "Waiting on the Commissioner" : "in Review";
        const line = reviewWaitLine(p?.mode, p?.closesAt, p?.votesToVeto);
        return { ...blank, subject: `Your trade is ${waits.toLowerCase()}`, title: `Trade ${waits}`, line, preheader: line, lead: [text(line)] };
      }
      const n = Number(p?.votesToVeto) || 0;
      const vetoes = n ? ` ${n} veto${n === 1 ? "" : "es"} stop${n === 1 ? "s" : ""} it.` : "";
      const words = p?.mode === "vote"
        ? { line: `The league votes until ${shortWhen}.${vetoes}`, lead: [text(" The league votes on it until "), bold(longWhen), text(`.${vetoes}`)], next: "the league votes on it" }
        : p?.mode === "commissioner"
          ? { line: `The commissioner has until ${shortWhen} to review it.`, lead: [text(" The commissioner has until "), bold(longWhen), text(" to review it. With no decision by then, it goes through.")], next: "the commissioner reviews it" }
          : { line: `It goes through after review closes ${shortWhen}, unless the commissioner vetoes it.`, lead: [text(" It goes through after review closes "), bold(longWhen), text(", unless the commissioner vetoes it.")], next: "it goes through after review" };
      return {
        ...blank,
        subject: `${by} accepted: ${words.next} next`,
        preheader: words.line,
        title: p?.byTeam ? `${by} Accepted` : "Trade Accepted",
        line: words.line,
        lead: [bold(`${by} accepted your trade.`), ...words.lead],
        foot: `Questions? Message ${by} on the trade page.`,
      };
    }
    case "trade_approved": {
      const g = tradeGoesThrough(p?.effectiveOn, at);
      const by = p?.approvedBy as TradeApprovedBy | undefined;
      const why = by === "league" ? "The league vote approved it." : by === "window" ? "The review window closed with no veto." : by === "no_decision" ? "The commissioner's review window ended with no decision." : "The commissioner approved it.";
      const head = by === "league" ? `The league approved ${withOther}.` : by === "window" ? `${capFirst(withOther)} cleared review.` : by === "no_decision" ? `${capFirst(withOther)} is approved.` : `The commissioner approved ${withOther}.`;
      return {
        ...blank,
        subject: `Approved: ${withOther} goes through ${g.subject}`,
        preheader: `${why} Rosters update ${g.rosters}.`,
        title: "Trade Approved",
        line: `${capFirst(withOther)} goes through ${g.short}.`,
        lead: [bold(head), text(`${by === "no_decision" ? ` ${why}` : ""} It goes through ${g.pre}`), bold(g.bold), text(`. ${STATS_STAY}`)],
        foot: other ? `Questions? Message ${other} on the trade page.` : null,
      };
    }
    case "trade_executed": {
      const got = mine?.gets ?? [];
      const players = got.filter((g) => g.kind === "player");
      const rest = got.filter((g) => g.kind !== "player");
      const gotLine = [
        players.length ? `${capFirst(shortList(players.map((g) => g.name)))} ${players.length === 1 ? "is" : "are"} on your roster.` : "",
        rest.length ? `${capFirst(shortList(rest.map((g) => g.name)))} came to you.` : "",
      ].filter(Boolean).join(" ");
      const sentLine = mine
        ? sides.filter((s) => !s.you).map((s) => ({ team: s.team, items: s.gets.filter((g) => !g.from || g.from === mine.id) })).filter((s) => s.items.length)
          .map((s) => `${capFirst(shortList(s.items.map((g) => g.name)))} went to ${s.team}.`).join(" ")
        : "";
      const keeper = p?.keeperNote ? String(p.keeperNote) : "";
      const doneAt = msOf(at);
      const team = p?.forTeam || "your team";
      const first = players[0] ?? got[0];
      const subject = first
        ? `Trade done: ${firstPlus(players.length ? players : got)} ${players.length ? `${players.length === 1 ? "is" : "are"} on` : "went to"} ${team}`
        : "Trade done";
      const lineup = players.length ? ` Check your lineup before ${players.length === 1 ? "his next game" : "their next games"}.` : " Check your lineup.";
      return {
        ...blank,
        subject,
        preheader: `${sentLine ? `${sentLine} ` : ""}Rosters are updated.`,
        title: "Trade Done",
        line: [gotLine, sentLine, keeper].filter(Boolean).join(" ") || `Your trade took effect. Rosters are updated.${keeper ? ` ${keeper}` : ""}`,
        lead: [bold(`${capFirst(withOther)} went through`), text(`${doneAt != null ? ` at ${etClockText(doneAt)} on ${etDayText(doneAt)}` : ""}.${gotLine ? ` ${gotLine}` : ""}${lineup}`)],
        more: keeper ? [keeper] : [],
        deal: "card",
        button: { label: "Set My Lineup", to: "team" },
      };
    }
    case "trade_declined": {
      const by = p?.byTeam || "The other team";
      const offer = p?.proposerIsMe === false ? "the offer" : "your offer";
      return {
        ...blank,
        subject: `${by} declined ${offer}${dealTail}`,
        preheader: `Nothing moved.${noteText ? ` Their message: ${quoted(noteText)}` : ""}`,
        title: p?.byTeam ? `${by} Declined` : "Trade Declined",
        line: `Nothing moved.${noteText ? ` Their message: ${quoted(noteText)}` : ""}`,
        lead: [bold(`${by} declined ${offer}.`), text(" Nothing moved.")],
        note: theirNote, foot: NEW_OFFER,
      };
    }
    case "trade_withdrawn": {
      const by = p?.byCommissioner ? "The commissioner" : p?.byTeam || "The other team";
      return {
        ...blank,
        subject: `${by} withdrew the trade offer${dealTail}`,
        preheader: "Nothing moved.",
        title: "Offer Withdrawn",
        line: `${by} pulled the offer back. Nothing moved.${noteText ? ` Their note: ${quoted(noteText)}` : ""}`,
        lead: [bold(`${by} withdrew the trade offer.`), text(" Nothing moved.")],
        note: theirNote,
      };
    }
    case "trade_taken": {
      const line = "Another team accepted this package first, so your copy of the offer closed. Nothing moved.";
      return { ...blank, subject: `Trade offer taken${dealTail}`, preheader: line, title: "Offer Taken", line, lead: [bold("Another team accepted this package first."), text(" Your copy of the offer closed. Nothing moved.")], foot: NEW_OFFER };
    }
    case "trade_edited": {
      return {
        ...blank,
        subject: `The commissioner changed a trade offer${dealTail}`,
        preheader: "Every acceptance reset. Look it over and accept again if it still works.",
        title: "Offer Edited",
        line: `The commissioner changed the deal${deal ? ` to ${deal}` : ""}. Accept again if it still works.`,
        lead: [bold("The commissioner changed a trade offer you are in."), text(" Every acceptance reset, so look it over and accept again if it still works.")],
        button: ANSWER,
      };
    }
    case "trade_closed": {
      const why = p?.reason ? sentence(String(p.reason)) : `${p?.label ? `${p.label} is` : "A player or pick in the deal is"} no longer where the offer expected.`;
      return { ...blank, subject: `Trade offer closed${dealTail}`, preheader: `${why} Nothing moved.`, title: "Offer Closed", line: `${why} The offer closed. Nothing moved.`, lead: [bold("This trade offer closed."), text(` ${why} Nothing moved.`)], foot: NEW_OFFER };
    }
    case "trade_expired": {
      if (p?.reason === "deadline") {
        const d = typeof p?.tradeDeadline === "string" && ISO_DAY.test(p.tradeDeadline) ? etDayText(Date.parse(`${p.tradeDeadline}T16:00:00Z`)) : msOf(at) != null ? etDayText(msOf(at)!) : "";
        const line = `Trades closed${d ? ` ${d}` : ""}, so this offer closed. Nothing moved.`;
        return { ...blank, subject: `Offer closed at the trade deadline${dealTail}`, preheader: line, title: "Offer Closed at the Deadline", line, lead: [bold("This offer closed at the trade deadline."), text(` Trades closed${d ? ` ${d}` : ""}. Nothing moved.`)] };
      }
      if (p?.reason === "trades_closed") {
        const line = "Trades are closed right now, so this offer closed. Nothing moved.";
        return { ...blank, subject: `Offer closed: trades are closed${dealTail}`, preheader: line, title: "Offer Closed", line, lead: [bold("This offer closed because trades are closed."), text(" Nothing moved.")] };
      }
      if (p?.reason === "blocked") {
        const problem = problemSentence(p?.blockedReason);
        const line = `It couldn't go through for three days. ${problem} Nothing moved.`;
        return { ...blank, subject: `${capFirst(withOther)} closed: it couldn't go through`, preheader: line, title: "Trade Closed", line, lead: [bold(`${capFirst(withOther)} closed.`), text(` It couldn't go through for three days. ${problem} Nothing moved.`)], foot: NEW_OFFER };
      }
      const waiting: string[] = Array.isArray(p?.waitingOnTeams) ? p.waitingOnTeams : [];
      const by = expiresShort ? ` by ${expiresShort}` : " in time";
      const line = p?.youDidNotAnswer
        ? `You didn't answer${by}, so the offer${p?.fromTeam ? ` from ${p.fromTeam}` : ""} closed. Nothing moved.`
        : waiting.length
          ? `${andList(waiting)} didn't answer${by}, so it closed. Nothing moved.`
          : "The offer ran out of time before every team answered. Nothing moved.";
      return { ...blank, subject: `Trade offer expired${dealTail}`, preheader: line, title: "Offer Expired", line, lead: [bold("This trade offer expired."), text(` ${line}`)], foot: NEW_OFFER };
    }
    case "trade_expiring": {
      if (p?.proposer) {
        const waiting: string[] = Array.isArray(p?.waitingOnTeams) && p.waitingOnTeams.length ? p.waitingOnTeams : [other || "The other team"];
        const who = andList(waiting);
        const hasnt = waiting.length === 1 ? "hasn't" : "haven't";
        return {
          ...blank,
          subject: `Your offer to ${who} expires ${expiresShort || "soon"}`,
          preheader: `${who} ${hasnt} answered yet.`,
          title: "Your Offer Expires Soon",
          line: `${who} ${hasnt} answered. It closes ${expiresShort || "in about twelve hours"}.`,
          lead: [bold(`${who} ${hasnt} answered your offer.`), ...(expiresLong ? [text(" It closes "), bold(expiresLong), text(".")] : [text(" It closes in about twelve hours.")])],
          foot: "You can edit or withdraw it on the trade page.",
        };
      }
      const from = p?.fromTeam || "";
      return {
        ...blank,
        subject: `${from ? `${possessive(from)} offer` : "A trade offer"} expires ${expiresShort || "soon"}${dealTail}`,
        preheader: `It closes ${expiresLong || "in about twelve hours"}. Answer on the trade page.`,
        title: from ? `Offer From ${from} Expires Soon` : "Offer Expires Soon",
        line: [sides.length ? sentence(deal) : "", `It closes ${expiresShort || "in about twelve hours"}.`].filter(Boolean).join(" "),
        lead: [bold(`${from ? `${possessive(from)} offer` : "A trade offer"} closes soon.`), ...(expiresLong ? [text(" It expires "), bold(expiresLong), text(".")] : [])],
        button: ANSWER, foot: "Accept, counter or decline on the trade page.",
      };
    }
    case "trade_blocked": {
      const problem = problemSentence(p?.reason);
      const untilAt = msOf(p?.retryUntil);
      const until = untilAt != null ? ` It tries again each night until ${etWeekday(untilAt)}.` : "";
      if (p?.forCommissioner) {
        const line = `${teams}: ${problem} Fix it and press Retry on the trade, or veto it.${until}`;
        return { ...blank, subject: `A trade couldn't go through: ${teams}`, preheader: problem, title: "Trade Couldn't Go Through", line, lead: [bold(`The trade between ${teams} couldn't go through.`), text(` ${problem}`), ...(untilAt != null ? [text(" It tries again each night until "), bold(etDayText(untilAt)), text(", then it closes.")] : [])], foot: "Fix the problem and press Retry on the trade, or veto it." };
      }
      return {
        ...blank,
        subject: `${capFirst(withOther)} couldn't go through`,
        preheader: problem,
        title: "Trade Couldn't Go Through",
        line: `${problem}${until}`,
        lead: [bold(`${capFirst(withOther)} couldn't go through.`), text(` ${problem}`), ...(untilAt != null ? [text(" It tries again each night until "), bold(etDayText(untilAt)), text(", then it closes.")] : [])],
        foot: "The commissioner can retry it once the problem is fixed.",
      };
    }
    case "trade_comment": {
      const by = p?.byTeam || "";
      const said = String(p?.comment ?? "").trim();
      return {
        ...blank,
        subject: by ? `${by} commented on your trade` : "New comment on your trade",
        preheader: said ? first80(said) : "Read it on the trade page.",
        title: by ? `${by} on Your Trade` : "New Comment on Your Trade",
        line: said ? quoted(first80(said)) : "Someone in the trade left a note. Read it on the trade.",
        lead: [bold(by ? `${by} left a note on your trade.` : "Someone in your trade left a note.")],
        note: said ? { label: "Their note:", text: quoted(said) } : null,
        foot: "Reply on the trade page.",
      };
    }
    case "trade_vetoed": {
      const byLeague = vetoedByLeague(p);
      const n = Number(p?.vetoes) || 0;
      const why = byLeague ? "" : String(p?.reason ?? "").trim();
      const head = byLeague ? `The league voted down ${withOther}` : `The commissioner vetoed ${withOther}`;
      return {
        ...blank,
        subject: head,
        preheader: "Nothing moved.",
        title: byLeague ? "Trade Voted Down" : "Trade Vetoed",
        line: `${byLeague ? `${head}${n ? ` (${n} veto${n === 1 ? "" : "es"})` : ""}.` : why ? sentence(`${head}: ${why}`) : `${head}.`} Nothing moved.`,
        lead: [bold(`${head}${byLeague && n ? ` (${n} veto${n === 1 ? "" : "es"})` : ""}.`), text(" Nothing moved.")],
        note: why ? { label: "The commissioner's reason:", text: quoted(why) } : null,
      };
    }
    case "trade_reversed": {
      const why = String(p?.reason ?? "").trim();
      const head = `The commissioner reversed ${withOther}`;
      return {
        ...blank,
        subject: head,
        preheader: "Every player and pick went back.",
        title: "Trade Reversed",
        line: `${why ? sentence(`${head}: ${why}`) : `${head}.`} Everything went back.`,
        lead: [bold(`${head}.`), text(" Every player and pick went back to the team that had it.")],
        // The table would read as what you get now; after a reversal it is the deal that was undone, so it is named instead.
        more: sides.length && deal ? [`The trade was ${deal}.`] : [],
        deal: null,
        note: why ? { label: "The commissioner's reason:", text: quoted(why) } : null,
        button: { label: "Set My Lineup", to: "team" },
      };
    }
    case "trade_vote_open": {
      const shortWhen = tradeWhenShort(p?.closesAt, at);
      const longWhen = tradeWhenLong(p?.closesAt);
      return {
        ...blank,
        subject: `A trade is up for a league vote: ${teams}`,
        preheader: `Vote by ${longWhen || "the time the window closes"}.`,
        title: "Trade Vote Open",
        line: `${teams} agreed to a trade. Vote to approve or veto it ${shortWhen ? `by ${shortWhen}` : "before the window closes"}.`,
        lead: [bold(`${teams} agreed to a trade.`), ...(longWhen ? [text(" Vote to approve or veto it by "), bold(longWhen), text(".")] : [text(" Vote to approve or veto it before the window closes.")])],
        button: { label: "Vote on the Trade", to: "trade" }, foot: "It goes through unless enough teams veto it.",
      };
    }
    case "trade_review_closing": {
      const shortWhen = tradeWhenShort(p?.closesAt, at);
      const longWhen = tradeWhenLong(p?.closesAt);
      const line = p?.forCommissioner
        ? `Your review of the trade between ${teams} closes ${shortWhen || "soon"}. With no decision, it goes through.`
        : `The vote on the trade between ${teams} closes ${shortWhen || "soon"}. Have your say before it goes through.`;
      return { ...blank, subject: `Trade review closes ${shortWhen || "soon"}: ${teams}`, preheader: line, title: "Trade Review Closes Soon", line, lead: [bold(`The ${p?.forCommissioner ? "review" : "vote"} on the trade between ${teams} closes soon.`), ...(longWhen ? [text(" It closes "), bold(longWhen), text(".")] : [])], button: p?.forCommissioner ? { label: "Review the Trade", to: "trade" } : { label: "Vote on the Trade", to: "trade" } };
    }
    case "trade_review_needed": {
      const shortWhen = tradeWhenShort(p?.closesAt, at);
      const longWhen = tradeWhenLong(p?.closesAt);
      return {
        ...blank,
        subject: `Trade to review: ${teams}${p?.leagueName ? ` in ${p.leagueName}` : ""}`,
        preheader: `Approve or veto it by ${longWhen || "the end of the review window"}.`,
        title: "Trade to Review",
        line: `${teams} agreed to a trade. Approve or veto it ${shortWhen ? `by ${shortWhen}` : "before the review window ends"}; with no decision by then it goes through.`,
        lead: [bold(`${teams} agreed to a trade, and it waits on you.`), ...(longWhen ? [text(" Approve or veto it by "), bold(longWhen), text("; with no decision by then it goes through.")] : [text(" Approve or veto it before the review window ends; with no decision by then it goes through.")])],
        button: { label: "Review the Trade", to: "trade" },
      };
    }
    case "trade_flagged": {
      const by = p?.byName || "A manager";
      const line = `${by} flagged a trade under review${p?.reason ? `: ${p.reason}` : ""}.${Number(p?.count) >= 3 ? ` That is flag number ${p.count}${p?.extended ? ", so the review window gained a day" : ""}.` : ""}`;
      return { ...blank, subject: `${by} flagged a trade`, preheader: line, title: "Trade Flagged", line, lead: [text(line)] };
    }
    default: {
      const line = "Something changed on a trade you are part of.";
      return { ...blank, subject: "Trade update", preheader: line, title: "Trade Update", line, lead: [text(line)] };
    }
  }
}

/** The subject, title and line of a trade notice (tradeNotice), or null for a type that is not one. */
export function tradeNoticeCopy(type: string, p: any): { subject: string; title: string; line: string } | null {
  const n = tradeNotice(type, p);
  return n ? { subject: n.subject, title: n.title, line: n.line } : null;
}

/** A review notice whose trade is already decided reads as closed: its title and line, or null while it is still open. */
export function resolvedReviewNotice(type: string, payload: { resolved?: unknown } | null | undefined): { title: string; line: string } | null {
  if (!(REVIEW_NOTICE_TYPES as readonly string[]).includes(type)) return null;
  const r = payload?.resolved as ReviewResolution | undefined;
  if (!r || !REVIEW_RESOLVED_LINE[r]) return null;
  return { title: type === "trade_vote_open" ? "Trade Vote Closed" : "Trade Review Closed", line: REVIEW_RESOLVED_LINE[r] };
}
