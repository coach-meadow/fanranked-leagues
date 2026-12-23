import { siteName } from "../../league-site/identity";
/**
 * The constitution written from League Settings. Pure, shared.
 *
 * A constitution is a list of numbered articles in three chapters:
 * - The Game (and Salaries and Contracts in a contract league): one article per part of the rule book, each row in the
 *   rule book's own words (rulesBook.ts), so the constitution and the Rules tab never say two different things.
 * - How the League Runs: FanRanked's standard wording for what settings do not cover (the commissioner, collusion,
 *   inactive teams, disputes, changing the rules, conduct), shaped by a few answers the commissioner picks.
 * - Added by the Commissioner: the league's own articles.
 *
 * The commissioner can rewrite any article (an edit), remove one, or add one. A published version keeps what each
 * template article said when it was published, so when settings change later the commissioner is shown which articles
 * no longer match and approves the new words (staleCheck). Nothing is rewritten without the commissioner.
 */
import type { RuleBook, RuleBookRow, RuleBookSection } from "./rulesBook";
import { SETTINGS_HELP } from "./settingsHelp";
import { fmtIsoDay } from "./etTime";
import { bestBallLeagueOn } from "./bestBallLeague";
import { commissionerUserIds } from "./commissioners";
import { isSeasonKind } from "./funRules";
import { guillotineOn } from "./guillotine";
import { contractModeOn } from "./keeperSalaryCap";
import { resolveTradeLimits } from "./transactions";

export type ArticleSrc = "settings" | "answers" | "added";
export type ChapterKey = "game" | "contracts" | "runs" | "added";
export const CHAPTER_TITLES: Record<ChapterKey, string> = {
  game: "The Game",
  contracts: "Salaries and Contracts",
  runs: "How the League Runs",
  added: "Added by the Commissioner",
};

export interface TemplateArticle {
  id: string;
  title: string;
  chapter: ChapterKey;
  src: Exclude<ArticleSrc, "added">;
  /** Where in League Settings the words come from, for the article's tag. Empty for the league-running articles. */
  from: string;
  body: string;
  /** The answers this article reads. */
  qs: AnswerKey[];
  /** An article that comes and goes with the season (the draft): when it drops out of the template the published one stays. */
  sticky?: boolean;
}

// ── The commissioner's answers ───────────────────────────────────────────────────────────────────────────────────────

export interface ConstitutionAnswers {
  /** A trade the commissioner is part of: reviewed by a co-commissioner, or like any other trade. */
  commishTrades: "co" | "same";
  collusionPenalty: "pick" | "warn" | "remove";
  inactiveDays: 7 | 14 | 21;
  appeal: "two_thirds" | "majority" | "none";
  amendWho: "majority" | "two_thirds" | "commish";
  amendWhen: "offseason" | "any";
}
export type AnswerKey = keyof ConstitutionAnswers;

export const DEFAULT_ANSWERS: ConstitutionAnswers = { commishTrades: "same", collusionPenalty: "pick", inactiveDays: 14, appeal: "two_thirds", amendWho: "majority", amendWhen: "offseason" };

export const ANSWER_QUESTIONS: { key: AnswerKey; label: string; options: { value: ConstitutionAnswers[AnswerKey]; label: string }[] }[] = [
  { key: "commishTrades", label: "Commissioner's Own Trades", options: [{ value: "same", label: "Reviewed Like Any Trade" }, { value: "co", label: "Co-Commissioner Reviews" }] },
  { key: "collusionPenalty", label: "Collusion Penalty", options: [{ value: "pick", label: "Lose a First-Round Pick" }, { value: "warn", label: "Warning, Then Removal" }, { value: "remove", label: "Removed" }] },
  { key: "inactiveDays", label: "Inactive After", options: [{ value: 7, label: "7 Days" }, { value: 14, label: "14 Days" }, { value: 21, label: "21 Days" }] },
  { key: "appeal", label: "Appeals", options: [{ value: "two_thirds", label: "Two-Thirds Vote" }, { value: "majority", label: "Majority Vote" }, { value: "none", label: "Commissioner Is Final" }] },
  { key: "amendWho", label: "Who Changes the Rules", options: [{ value: "majority", label: "Majority Vote" }, { value: "two_thirds", label: "Two-Thirds Vote" }, { value: "commish", label: "Commissioner" }] },
  { key: "amendWhen", label: "When Rules Change", options: [{ value: "offseason", label: "Offseason Only" }, { value: "any", label: "Any Time" }] },
];

/** Any stored answers, each checked against its question; anything unknown falls back to the default. */
export function resolveAnswers(v: any): ConstitutionAnswers {
  const out: any = { ...DEFAULT_ANSWERS };
  for (const q of ANSWER_QUESTIONS) {
    const got = v?.[q.key];
    if (q.options.some((o) => o.value === got)) out[q.key] = got;
  }
  return out;
}

// ── The template ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TemplateLeague {
  name: string;
  /** setup.ts LeagueTypeChoice, or the stored league_type. */
  type: string;
  teamCount: number;
  /** Best ball: draft and hold, no trades. */
  bestBall: boolean;
  contract: boolean;
  /** Players carry over from season to season (dynasty, keeper, contract). */
  carryOver: boolean;
  /** League Settings › Trades › Reversal Window, in days (0 = flagged trades only). */
  reversalDays: number;
  /** The league has a co-commissioner to review the commissioner's trades. */
  hasCoCommissioner: boolean;
}

/** A season league can have its constitution written from settings; the one-draft and pick-as-you-go kinds keep free text. */
export const templateOffered = (kind: string | null | undefined): boolean => isSeasonKind(kind);

/** What the template reads off the league row, beside the rule book. */
export function templateLeagueOf(league: { name?: string | null; kind?: string | null; leagueType?: string | null; commissionerUserId?: string | null; settings?: any }, teamCount: number): TemplateLeague {
  const s = league.settings ?? {};
  const contract = contractModeOn(s);
  const bestBall = bestBallLeagueOn(s);
  const stored = String(league.leagueType ?? "dynasty");
  const type = contract ? "contract" : bestBall ? "best_ball" : guillotineOn(s) ? "guillotine" : stored;
  return {
    name: String(league.name ?? "The league").trim() || "The league", type, teamCount, bestBall, contract,
    carryOver: contract || stored === "dynasty" || stored === "keeper",
    reversalDays: resolveTradeLimits(s).reversalDays,
    hasCoCommissioner: commissionerUserIds({ commissionerUserId: league.commissionerUserId ?? null, settings: s }).length > 1,
  };
}

const TYPE_WORD: Record<string, string> = { dynasty: "dynasty", keeper: "keeper", redraft: "redraft", guillotine: "guillotine", best_ball: "best ball", contract: "contract" };

/** Rows the constitution leaves out: they say where the calendar is today, not a rule. */
const SKIP_ROWS = new Set<string>([SETTINGS_HELP.seasonMode.label, "League Visibility"]);
/** The Transactions rows that make up the Trades article; the rest are Waivers and Free Agents. */
const TRADE_ROWS = new Set<string>([
  SETTINGS_HELP.tradeReview.label, SETTINGS_HELP.offerExpiry.label, SETTINGS_HELP.tradesPerSeason.label, SETTINGS_HELP.tradesPerPair.label,
  SETTINGS_HELP.reversalWindow.label, SETTINGS_HELP.pickHorizon.label, SETTINGS_HELP.pickConditions.label, SETTINGS_HELP.offseasonTrades.label, "Trade Deadline",
]);
/** Rows on the Transactions list that are about the league, not moves. */
const LEAGUE_ROWS = new Set<string>([SETTINGS_HELP.multiTeamManagers.label, SETTINGS_HELP.autoRollover.label]);

const endStop = (t: string) => (/[.!?)"”]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);
/** One rule book row as a constitution line: "Label: the rule." Only the trade deadline keeps its tail (when trades reopen). */
export function rowLine(r: RuleBookRow): string {
  const tail = r.label === "Trade Deadline" ? r.tail?.full ?? "" : "";
  const text = `${r.full}${tail}`.replace(/\s+·\s+/g, ", ").trim();
  if (!text) return "";
  // "Also" carries the section's further sentences: they read as a paragraph of their own.
  return r.label === "Also" ? endStop(text) : `${r.label}: ${endStop(text)}`;
}
const linesOf = (rows: RuleBookRow[]) => rows.filter((r) => !SKIP_ROWS.has(r.label)).map(rowLine).filter(Boolean).join("\n");

/** Every template article for this league, in order. */
export function buildTemplate(book: RuleBook, lg: TemplateLeague, answersIn?: Partial<ConstitutionAnswers> | null): TemplateArticle[] {
  const a = resolveAnswers(answersIn);
  const out: TemplateArticle[] = [];
  const add = (x: Omit<TemplateArticle, "qs"> & { qs?: AnswerKey[] }) => { if (x.body.trim()) out.push({ qs: [], ...x }); };
  const section = (id: string, title: string, chapter: ChapterKey, from: string, sec: RuleBookSection | null, lead: string[] = [], extra: string[] = []) => {
    if (!sec) return;
    add({ id, title, chapter, src: "settings", from, body: [...lead.filter(Boolean), linesOf(sec.rows), ...extra.filter(Boolean)].filter(Boolean).join("\n") });
  };

  // The Game
  const typeWord = TYPE_WORD[lg.type] ?? lg.type;
  const leagueRows = book.transactions.rows.filter((r) => LEAGUE_ROWS.has(r.label));
  add({
    id: "league", title: "The League", chapter: "game", src: "settings", from: "League",
    body: [
      `${lg.name} is a ${typeWord} league of ${lg.teamCount} team${lg.teamCount === 1 ? "" : "s"}, run on ${siteName()}.`,
      `League Settings on ${siteName()} are the official rules. If this constitution and League Settings ever disagree, League Settings decide, and the commissioner updates the constitution.`,
      linesOf(leagueRows),
    ].filter(Boolean).join("\n"),
  });
  const sc = book.scoring;
  section("scoring", "Scoring", "game", "Scoring", sc, [], [
    sc.hitting.length ? `Hitting Categories: ${sc.hitting.join(", ")}.` : "",
    sc.pitching.length ? `Pitching Categories: ${sc.pitching.join(", ")}.` : "",
    sc.points ? rowLine(sc.points) : "",
    sc.lowerWins ? endStop(sc.lowerWins) : "",
    sc.customs ? `Custom Categories: ${endStop(sc.customs)}` : "",
  ]);
  const ro = book.rosters;
  const lineup = ro.slots.filter((x) => x.tone === "hit" || x.tone === "pit").map((x) => (x.count > 1 ? `${x.label} x${x.count}` : x.label));
  section("rosters", "Rosters and Lineups", "game", "Rosters", ro, [lineup.length ? `Starting Lineup: ${lineup.join(", ")}.` : ""]);
  if (book.draft) add({ id: "draft", title: "Draft", chapter: "game", src: "settings", from: "Draft", body: linesOf(book.draft.rows), sticky: true });
  const tx = book.transactions.rows.filter((r) => !LEAGUE_ROWS.has(r.label));
  const tradeRows = tx.filter((r) => TRADE_ROWS.has(r.label));
  const waiverRows = tx.filter((r) => !TRADE_ROWS.has(r.label));
  if (waiverRows.length) add({ id: "waivers", title: lg.bestBall ? "Moves" : "Waivers and Free Agents", chapter: "game", src: "settings", from: "Waivers", body: linesOf(waiverRows) });
  if (tradeRows.length && !lg.bestBall) add({ id: "trades", title: "Trades", chapter: "game", src: "settings", from: "Trades", body: linesOf(tradeRows) });
  if (!lg.contract) {
    section("cap", "Salary Cap", "game", "Salary Cap", book.cap);
    section("keepers", "Keepers", "game", "Keepers", book.keepers);
  }
  section("playoffs", "Playoffs", "game", "Playoffs", book.playoffs, [book.playoffs.desc ? endStop(book.playoffs.desc) : ""]);
  section("dues", "Dues and Payouts", "game", "Money", book.dues);
  const dates = book.keyDates.map((k) => `${k.label}: ${fmtIsoDay(k.date, true)}.`).join("\n");
  add({ id: "dates", title: "Key Dates", chapter: "game", src: "settings", from: "Season", body: dates });

  // Salaries and Contracts
  if (lg.contract) {
    section("cap", "Salary Cap", "contracts", "Salary Cap", book.cap);
    section("contracts", "Contracts", "contracts", "Contracts", book.keepers, [book.keepers?.desc ? endStop(book.keepers.desc) : ""]);
  }

  // How the League Runs
  const tradesOn = !lg.bestBall;
  const commishTrades = !tradesOn ? "" : a.commishTrades === "co" && lg.hasCoCommissioner
    ? "A trade the commissioner is part of is reviewed by a co-commissioner instead."
    : a.commishTrades === "co"
      ? "A trade the commissioner is part of is reviewed by a co-commissioner. Until the league has one, it is reviewed like any other trade."
      : "A trade the commissioner is part of is reviewed like any other trade.";
  add({
    id: "commish", title: "The Commissioner", chapter: "runs", src: "answers", from: "", qs: tradesOn ? ["commishTrades"] : [],
    body: [
      `The commissioner runs the league on ${siteName()}: sets up each season, settles disputes, and can correct a roster, a score or a transaction when something went wrong. Every correction is logged on the Rules tab under Commissioner Decisions.${lg.contract ? " In a contract league the commissioner can also set a salary or a contract by hand, and that is logged the same way." : ""}`,
      commishTrades,
    ].filter(Boolean).join("\n\n"),
  });
  if (tradesOn) {
    const reversal = lg.reversalDays > 0
      ? `For ${lg.reversalDays} day${lg.reversalDays === 1 ? "" : "s"} after a trade goes through, the commissioner can reverse it, and any manager can flag it for the commissioner to look at.`
      : "The commissioner can reverse a trade that a manager flagged before it went through.";
    const penalty = { pick: "Both teams in a trade reversed for collusion lose their next first-round pick.", warn: "A first offense is a warning in league chat. A second removes the manager from the league.", remove: "Both managers in a trade reversed for collusion are removed from the league." }[a.collusionPenalty];
    add({
      id: "collusion", title: "Trade Review and Collusion", chapter: "runs", src: "answers", from: "", qs: ["collusionPenalty"],
      body: `Trades are for making your own team better. A trade made to help another team, or one that gives a roster away on the way out of the league, is collusion.\n\n${reversal} ${penalty}`,
    });
  }
  const days = a.inactiveDays;
  add({
    id: "inactive", title: "Inactive Teams", chapter: "runs", src: "answers", from: "", qs: ["inactiveDays"],
    body: `A manager who has not ${lg.bestBall ? "opened the league" : "set a lineup or made a move"} in ${days} days gets a warning in league chat. After ${days} more days the commissioner can ${lg.bestBall ? "remove the manager" : "set that team's lineups"}, and at the end of the season can hand the team to a new manager${lg.carryOver ? `, who takes over the roster${lg.contract ? ", contracts" : ""} and picks as they stand` : ""}.`,
  });
  add({
    id: "disputes", title: "Disputes and Rulings", chapter: "runs", src: "answers", from: "", qs: ["appeal"],
    body: `A manager who disagrees with a result or a ruling raises it with the commissioner within 48 hours. The ruling is posted in league chat and logged under Commissioner Decisions, where it stands for the same case later.\n\n${{ two_thirds: "Two-thirds of the managers can vote to overturn a ruling.", majority: "A majority of the managers can vote to overturn a ruling.", none: "The commissioner's ruling is final." }[a.appeal]}`,
  });
  add({
    id: "amend", title: "Changing the Rules", chapter: "runs", src: "answers", from: "", qs: ["amendWho", "amendWhen"],
    body: `${{ majority: "A rule changes when a majority of the managers vote for it.", two_thirds: "A rule changes when two-thirds of the managers vote for it.", commish: "The commissioner can change a rule." }[a.amendWho]} ${a.amendWhen === "offseason" ? "Changes are made between the end of the season and the next draft." : "A change can be made at any time, but one that changes scoring or rosters waits for next season unless every manager agrees."}\n\nEach change is a new version of this constitution. It is posted in league chat, and every manager is asked to read it.`,
  });
  add({
    id: "conduct", title: "Conduct", chapter: "runs", src: "answers", from: "",
    body: "Keep league chat about baseball and the league. No threats, slurs or harassment. The commissioner can remove a message, and remove a manager who keeps at it.",
  });
  return out;
}

// ── The commissioner's changes, and the published articles ──────────────────────────────────────────────────────────

export const ARTICLE_TITLE_MAX = 80;
export const ARTICLE_BODY_MAX = 4000;
export const ADDED_MAX = 30;

export interface AddedArticle { id: string; title: string; body: string }
export interface ConstitutionSource {
  answers: ConstitutionAnswers;
  /** The commissioner's own words for a template article, by article id. */
  edits: Record<string, string>;
  /** Template or added articles left out, by id. */
  removed: string[];
  added: AddedArticle[];
}
export const emptySource = (): ConstitutionSource => ({ answers: { ...DEFAULT_ANSWERS }, edits: {}, removed: [], added: [] });

/** The questions the setup wizard's Review asks; the rest keep FanRanked's standard answers until the editor. */
export const WIZARD_QUESTIONS: AnswerKey[] = ["amendWho", "inactiveDays", "collusionPenalty"];
/** A best-ball league makes no trades, so it is asked nothing about collusion. */
export const wizardQuestions = (lg: Pick<TemplateLeague, "bestBall">) => ANSWER_QUESTIONS.filter((q) => WIZARD_QUESTIONS.includes(q.key) && !(lg.bestBall && q.key === "collusionPenalty"));
/** The source of version 1 written at create: the wizard's answers, checked, and nothing else changed. */
export const wizardSource = (answers: unknown): ConstitutionSource => ({ ...emptySource(), answers: resolveAnswers(answers) });

/** A source as stored or sent, made safe: unknown keys dropped, text trimmed and capped. Returns a problem in words, or the source. */
export function validateSource(v: any): { source: ConstitutionSource } | { problem: string } {
  if (v == null || typeof v !== "object") return { problem: "send the constitution's articles" };
  const edits: Record<string, string> = {};
  if (v.edits != null && typeof v.edits !== "object") return { problem: "edits must be an object" };
  for (const [id, body] of Object.entries(v.edits ?? {})) {
    if (typeof body !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(id)) return { problem: "an edit is not readable" };
    if (!body.trim()) return { problem: "an article cannot be empty; remove it instead" };
    if (body.length > ARTICLE_BODY_MAX) return { problem: `an article runs up to ${ARTICLE_BODY_MAX} characters` };
    edits[id] = body.replace(/\r\n/g, "\n").trim();
  }
  if (v.removed != null && !Array.isArray(v.removed)) return { problem: "removed must be a list" };
  const removed = Array.from(new Set<string>((v.removed ?? []).map((x: unknown) => String(x)))).filter((id) => /^[a-z0-9_-]{1,40}$/i.test(id));
  if (v.added != null && !Array.isArray(v.added)) return { problem: "added must be a list" };
  if ((v.added ?? []).length > ADDED_MAX) return { problem: `a league can add up to ${ADDED_MAX} articles` };
  const added: AddedArticle[] = [];
  for (const x of v.added ?? []) {
    const id = String(x?.id ?? ""), title = String(x?.title ?? "").trim(), body = String(x?.body ?? "").replace(/\r\n/g, "\n").trim();
    if (!/^add-[a-z0-9-]{1,40}$/i.test(id)) return { problem: "an added article is not readable" };
    if (!title) return { problem: "an added article needs a title" };
    if (title.length > ARTICLE_TITLE_MAX) return { problem: `an article title runs up to ${ARTICLE_TITLE_MAX} characters` };
    if (!body) return { problem: `${title} needs some words` };
    if (body.length > ARTICLE_BODY_MAX) return { problem: `an article runs up to ${ARTICLE_BODY_MAX} characters` };
    if (added.some((y) => y.id === id)) return { problem: "two added articles share an id" };
    added.push({ id, title, body });
  }
  return { source: { answers: resolveAnswers(v.answers), edits, removed, added } };
}

/** Two sources say the same thing, whatever order a stored copy's keys came back in. */
export function sameSource(a: ConstitutionSource, b: ConstitutionSource): boolean {
  const keys = (o: Record<string, unknown>) => Object.keys(o).sort();
  const sameMap = (x: Record<string, unknown>, y: Record<string, unknown>) => keys(x).join("|") === keys(y).join("|") && keys(x).every((k) => x[k] === y[k]);
  return sameMap(a.answers as any, b.answers as any) && sameMap(a.edits, b.edits)
    && [...a.removed].sort().join("|") === [...b.removed].sort().join("|")
    && a.added.length === b.added.length && a.added.every((x, i) => x.id === b.added[i].id && x.title === b.added[i].title && x.body === b.added[i].body);
}

export type ArticleStatus = "settings" | "answers" | "edited" | "added" | "removed";
export interface MergedArticle {
  id: string;
  /** The article's number, or null when removed. */
  n: number | null;
  title: string;
  chapter: ChapterKey;
  src: ArticleSrc;
  from: string;
  qs: AnswerKey[];
  /** What the template says now (empty for an added article). */
  template: string;
  /** What the article says: the template, or the commissioner's words. */
  body: string;
  status: ArticleStatus;
}

export const STATUS_LABELS: Record<ArticleStatus, string> = { settings: "From Settings", answers: "Your Answers", edited: "Edited", added: "Added", removed: "Removed" };

/** The template with the commissioner's changes: removed ones keep their place (for the editor) but take no number. */
export function mergeArticles(template: TemplateArticle[], src: ConstitutionSource): MergedArticle[] {
  const removed = new Set(src.removed);
  const all: MergedArticle[] = template.map((x) => {
    const edit = src.edits[x.id];
    const edited = edit != null && edit !== x.body;
    return { id: x.id, n: null, title: x.title, chapter: x.chapter, src: x.src, from: x.from, qs: x.qs, template: x.body, body: edited ? edit : x.body, status: removed.has(x.id) ? "removed" : edited ? "edited" : x.src };
  });
  for (const x of src.added) all.push({ id: x.id, n: null, title: x.title, chapter: "added", src: "added", from: "", qs: [], template: "", body: x.body, status: removed.has(x.id) ? "removed" : "added" });
  const order: ChapterKey[] = ["game", "contracts", "runs", "added"];
  const sorted = order.flatMap((c) => all.filter((x) => x.chapter === c));
  let n = 0;
  for (const x of sorted) x.n = x.status === "removed" ? null : ++n;
  return sorted;
}

/** The constitution as one plain text, the way the history, the line diff and the apps read it. */
export function renderBody(articles: MergedArticle[]): string {
  const parts: string[] = [];
  let chapter: ChapterKey | null = null;
  for (const x of articles) {
    if (x.n == null) continue;
    if (x.chapter !== chapter) { chapter = x.chapter; parts.push(CHAPTER_TITLES[x.chapter].toUpperCase()); }
    parts.push(`Article ${x.n}. ${x.title}\n${x.body}`);
  }
  return parts.join("\n\n");
}

/** A published article as stored with its version. */
export interface PublishedArticle { id: string; n: number; title: string; chapter: ChapterKey; src: ArticleSrc; from: string; status: ArticleStatus; body: string }
export function publishedArticles(articles: MergedArticle[]): PublishedArticle[] {
  return articles.filter((x) => x.n != null).map((x) => ({ id: x.id, n: x.n!, title: x.title, chapter: x.chapter, src: x.src, from: x.from, status: x.status, body: x.body }));
}

/** What every template article said at publish time, by id: what a later settings change is measured against. */
export function templateSnapshot(template: TemplateArticle[]): Record<string, string> {
  return Object.fromEntries(template.map((x) => [x.id, x.body]));
}

// ── Settings changed since the last version ──────────────────────────────────────────────────────────────────────────

export type StaleKind = "changed" | "conflict" | "new" | "gone";
export interface StaleArticle {
  id: string;
  title: string;
  kind: StaleKind;
  /** changed: the published words, then the template's new words. conflict: what the template said, then says now. */
  before: string;
  after: string;
  /** conflict: the commissioner's own words, which were not changed. */
  mine?: string;
  from: string;
}

/**
 * Which articles no longer match League Settings, measured against the template the current version was published on.
 * - changed: a template article in the template's words; its new words are `after`.
 * - conflict: an article the commissioner rewrote, whose settings changed since; it is not rewritten for them.
 * - new: a template article that did not exist then (dues turned on), not removed by the commissioner.
 * - gone: a published template article the settings no longer have (keepers turned off). Sticky articles (the draft) stay.
 */
export function staleCheck(template: TemplateArticle[], src: ConstitutionSource, snapshot: Record<string, string>, published: { id: string; body: string }[]): StaleArticle[] {
  const removed = new Set(src.removed);
  const pub = new Map(published.map((x) => [x.id, x.body]));
  const now = new Map(template.map((x) => [x.id, x]));
  const out: StaleArticle[] = [];
  for (const x of template) {
    if (removed.has(x.id)) continue;
    const was = snapshot[x.id];
    if (was == null) {
      if (!pub.has(x.id)) out.push({ id: x.id, title: x.title, kind: "new", before: "", after: x.body, from: x.from });
      continue;
    }
    if (was === x.body) continue;
    const edit = src.edits[x.id];
    if (edit != null && edit !== was) out.push({ id: x.id, title: x.title, kind: "conflict", before: was, after: x.body, mine: edit, from: x.from });
    else out.push({ id: x.id, title: x.title, kind: "changed", before: pub.get(x.id) ?? was, after: x.body, from: x.from });
  }
  for (const id of Object.keys(snapshot)) {
    if (now.has(id) || removed.has(id) || !pub.has(id) || id === "draft") continue;
    out.push({ id, title: titleOf(id), kind: "gone", before: pub.get(id) ?? "", after: "", from: "" });
  }
  return out;
}
const TITLES: Record<string, string> = { cap: "Salary Cap", keepers: "Keepers", contracts: "Contracts", dues: "Dues and Payouts", trades: "Trades", waivers: "Waivers and Free Agents", draft: "Draft", collusion: "Trade Review and Collusion" };
const titleOf = (id: string) => TITLES[id] ?? id;

/**
 * How the commissioner settles each stale article (the settings-changed review):
 * - update: the template's new words (a new article goes in).
 * - keep: the words managers have now (a changed article keeps its published words as an edit, a conflict keeps the
 *   commissioner's own words, a new article stays out).
 * - { edit }: the commissioner's own new words.
 * A gone article needs no pick: the settings no longer have it.
 */
export type StaleChoice = "update" | "keep" | { edit: string };

/** What each kind of stale article defaults to before the commissioner picks; a conflict has no default. */
export const staleDefault = (s: StaleArticle): StaleChoice | null => (s.kind === "conflict" ? null : "update");

/** The source after the commissioner's picks. A conflict with no pick keeps the commissioner's words. */
export function applyStaleChoices(src: ConstitutionSource, stale: StaleArticle[], picks: Record<string, StaleChoice | undefined>): ConstitutionSource {
  const edits = { ...src.edits };
  const removed = new Set(src.removed);
  for (const s of stale) {
    if (s.kind === "gone") continue;
    const pick = picks[s.id] ?? staleDefault(s) ?? "keep";
    if (typeof pick === "object") { edits[s.id] = pick.edit.replace(/\r\n/g, "\n").trim(); removed.delete(s.id); continue; }
    if (pick === "update") { delete edits[s.id]; removed.delete(s.id); continue; }
    if (s.kind === "new") removed.add(s.id);
    else if (s.kind === "changed") edits[s.id] = s.before;
  }
  return { ...src, edits, removed: Array.from(removed) };
}

/** Each stale article needs a pick before publishing: a conflict has no default. Returns the titles still open. */
export const staleOpen = (stale: StaleArticle[], picks: Record<string, StaleChoice | undefined>): string[] =>
  stale.filter((s) => s.kind !== "gone" && staleDefault(s) == null && picks[s.id] == null).map((s) => s.title);

// ── What the next version changes ────────────────────────────────────────────────────────────────────────────────────

/**
 * The commissioner's list of what publishing would change, article by article, against the published articles. A first
 * version from settings is one line.
 */
export function articleChanges(published: PublishedArticle[] | null, merged: MergedArticle[]): string[] {
  const live = merged.filter((x) => x.n != null);
  if (!published) return [`Written from League Settings: ${live.length} article${live.length === 1 ? "" : "s"}`];
  const was = new Map(published.map((x) => [x.id, x]));
  const out: string[] = [];
  for (const x of live) {
    const p = was.get(x.id);
    if (!p) out.push(`Article ${x.n}, ${x.title}: added`);
    else if (p.body !== x.body || p.title !== x.title) out.push(`Article ${x.n}, ${x.title}: ${p.title !== x.title && p.body === x.body ? "renamed" : "new words"}`);
  }
  const now = new Set(live.map((x) => x.id));
  for (const p of published) if (!now.has(p.id)) out.push(`${p.title}: removed`);
  return out;
}

// ── A word diff for the before and after columns ─────────────────────────────────────────────────────────────────────

export interface DiffPart { t: string; k: "same" | "del" | "add" }
/** Word-level LCS diff. Whitespace counts as unchanged. Long texts fall back to whole-text replace to stay cheap. */
export function wordDiff(a: string, b: string): { before: DiffPart[]; after: DiffPart[] } {
  const A = a.split(/(\s+)/).filter((x) => x !== ""), B = b.split(/(\s+)/).filter((x) => x !== "");
  if (A.length * B.length > 400_000) return { before: [{ t: a, k: "del" }], after: [{ t: b, k: "add" }] };
  const n = A.length, m = B.length;
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const before: DiffPart[] = [], after: DiffPart[] = [];
  const ws = (t: string) => /^\s+$/.test(t);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { before.push({ t: A[i], k: "same" }); after.push({ t: B[j], k: "same" }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) { before.push({ t: A[i], k: ws(A[i]) ? "same" : "del" }); i++; }
    else { after.push({ t: B[j], k: ws(B[j]) ? "same" : "add" }); j++; }
  }
  for (; i < n; i++) before.push({ t: A[i], k: ws(A[i]) ? "same" : "del" });
  for (; j < m; j++) after.push({ t: B[j], k: ws(B[j]) ? "same" : "add" });
  return { before, after };
}
