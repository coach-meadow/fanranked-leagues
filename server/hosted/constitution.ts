/**
 * League constitution with version history (dynasty build plan 7.2). The current version, its read marks and its
 * signatures live at settings.constitution; earlier versions live in hosted_constitution_versions (migration 0144,
 * applied Dec 4 2026), one row each. Every save is audited and announced in league chat.
 */
import { desc, eq, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedConstitutionVersions, hostedLeagueAudit, hostedLeagues } from "../../shared/models/hostedLeagues";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { assertChatClean } from "./chatSafetyError";
import { postSystemMessage } from "./fun/onboarding";
import { resolveConstitution, validateConstitution, nextConstitution, diffLines, currentSignatures, validateSignature, CONSTITUTION_MAX, SUMMARY_MAX, type Constitution, type ConstitutionVersion } from "@shared/hosted/constitution";
import { buildTemplate, mergeArticles, publishedArticles, renderBody, staleCheck, templateLeagueOf, templateOffered, templateSnapshot, validateSource, sameSource, resolveAnswers, type ConstitutionSource } from "@shared/hosted/constitutionTemplate";
import { ruleBook, type RuleBookInput } from "@shared/hosted/rulesBook";
import { requireLeague, requireLockedLeague } from "./rows";

async function load(db: HostedDb, leagueId: string) {
  const league: any = await requireLeague(db, leagueId);
  return league;
}

/**
 * Every write holds the league row's lock while it reads and writes, and writes settings.constitution alone (Claude
 * Review on #4359): managers signing at the same moment all keep their signatures, and a write here never puts back
 * League Settings that a settings save changed in between. League chat is told after the write commits.
 */
function locked<T>(db: HostedDb, leagueId: string, fn: (tx: any, league: any) => Promise<T>): Promise<T> {
  return (db as any).transaction(async (tx: any) => {
    const league = await requireLockedLeague(tx, leagueId);
    return fn(tx, league);
  });
}
/**
 * Writes settings.constitution with no history: every version in it moves to hosted_constitution_versions first. That
 * takes the version a new one just replaced, and the history a league kept in its settings before the table, the first
 * time anything writes its constitution (a read mark included). A version already in the table stays as it is.
 */
async function writeConstitution(tx: any, leagueId: string, next: Constitution, nowMs: number) {
  if (next.history.length) {
    await tx.insert(hostedConstitutionVersions).values(next.history.map((v) => versionRow(leagueId, v, nowMs))).onConflictDoNothing();
  }
  const kept: Constitution = { ...next, history: [] };
  await tx.update(hostedLeagues).set({ settings: sql`jsonb_set(coalesce(${hostedLeagues.settings}, '{}'::jsonb), '{constitution}', ${JSON.stringify(kept)}::jsonb)`, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, leagueId));
}

const versionRow = (leagueId: string, v: ConstitutionVersion, nowMs: number) => {
  const at = Date.parse(v.at);
  return {
    leagueId, version: v.version, body: v.body, summary: v.summary ?? null, articles: v.articles ?? null,
    byUserId: v.by || null, byName: v.byName ?? null, publishedAt: new Date(Number.isFinite(at) ? at : nowMs),
  };
};
const rowVersion = (r: any): ConstitutionVersion => ({
  version: r.version, body: r.body, summary: r.summary ?? null, at: new Date(r.publishedAt).toISOString(), by: r.byUserId ?? "", byName: r.byName ?? null,
  ...(r.articles ? { articles: r.articles } : {}),
});

/** Every earlier version, newest first: the table's, and any a league's settings still hold from before it. */
async function pastVersions(db: HostedDb, leagueId: string, c: Constitution): Promise<ConstitutionVersion[]> {
  const rows = await (db as any).select().from(hostedConstitutionVersions).where(eq(hostedConstitutionVersions.leagueId, leagueId)).orderBy(desc(hostedConstitutionVersions.version));
  const stored = rows.map(rowVersion);
  const have = new Set(stored.map((v: ConstitutionVersion) => v.version));
  return [...stored, ...c.history.filter((v) => !have.has(v.version))].sort((a, b) => b.version - a.version);
}

/** What the template is built from: the league's rule book as any member reads it, and its managers. */
export interface TemplateRead { input: RuleBookInput; managers: number }

/** The rule book's input as the constitution reads it: the same for every member, so no commissioner-only column. */
export const constitutionBookInput = (input: RuleBookInput): RuleBookInput => ({ ...input, isCommissioner: false });

/** How many managers run a team: each person once, however many teams they run. */
export const managerCount = (franchises: readonly { userId?: string | null }[]): number => new Set(franchises.map((f) => f.userId).filter(Boolean)).size;

/** A stored source read back through the same checks a new one passes. */
const resolveStored = (v: unknown): ConstitutionSource => { const r = validateSource(v); return "source" in r ? r.source : { answers: resolveAnswers(null), edits: {}, removed: [], added: [] }; };

/** The template as the league's settings write it today, with the current version's answers (the AI reads it). */
export const leagueTemplate = (league: any, read: TemplateRead) => templateOf(league, read, resolveConstitution(league.settings).current?.source ?? null);

function templateOf(league: any, read: TemplateRead, source: ConstitutionSource | null | undefined) {
  const input = constitutionBookInput(read.input);
  return buildTemplate(ruleBook(input), templateLeagueOf(league, (input.franchises ?? []).length), source?.answers ?? null);
}

/**
 * The current text, the history without bodies, and read marks and signatures. With `read` (the commissioner's call),
 * also the commissioner's changes and which articles no longer match League Settings.
 */
export async function getConstitution(db: HostedDb, leagueId: string, userId: string | null, read: TemplateRead | null = null, managers: number | null = null) {
  const league = await load(db, leagueId);
  const c = resolveConstitution(league.settings);
  const past = await pastVersions(db, leagueId, c);
  const acks = Object.values(c.acks).filter((v) => c.current && v === c.current.version).length;
  const signed = currentSignatures(c);
  const cur = c.current;
  const current = cur ? { version: cur.version, body: cur.body, summary: cur.summary, at: cur.at, by: cur.by, byName: cur.byName } : null;
  const commish = read && templateOffered(league.kind) ? {
    offered: true,
    source: cur?.source ?? null,
    stale: cur?.source && cur.snapshot ? staleCheck(templateOf(league, read, cur.source), cur.source, cur.snapshot, cur.articles ?? []) : [],
  } : null;
  return {
    current, history: past.map((h) => ({ version: h.version, summary: h.summary, at: h.at, by: h.by, byName: h.byName, chars: h.body.length })),
    acked: !!(userId && cur && c.acks[userId] === cur.version), acks, readers: Object.keys(c.acks).length,
    // Written from League Settings: its numbered articles, and the signatures.
    articles: cur?.articles ?? null, fromSettings: !!cur?.source,
    requireSign: c.requireSign, signed: Object.keys(signed).length, managers: managers ?? read?.managers ?? null,
    mySignature: userId && signed[userId] ? { first: signed[userId].first, last: signed[userId].last, at: signed[userId].at } : null,
    commish,
  };
}

/**
 * Saves a new version. Every member reads the text and league chat carries the summary, so the league chat's word filter
 * refuses either first, before anything is read (422 chat_refused, App Review Guideline 1.2). Swearing still goes through.
 */
export async function saveConstitution(db: HostedDb, leagueId: string, actor: { userId: string; name: string | null }, input: any, nowMs = clockNow()) {
  const problem = validateConstitution(input);
  if (problem) throw err("bad_constitution", problem);
  assertChatClean(String(input.body));
  assertChatClean(String(input.summary ?? ""));
  const { next, d } = await locked(db, leagueId, async (tx, league) => {
    const c = resolveConstitution(league.settings);
    if (c.current && c.current.body === String(input.body).replace(/\r\n/g, "\n").trim()) throw err("unchanged", "nothing changed");
    const next: Constitution = nextConstitution(c, String(input.body), input.summary ?? null, actor.userId, actor.name, new Date(nowMs).toISOString());
    await writeConstitution(tx, leagueId, next, nowMs);
    const d = c.current ? diffLines(c.current.body, next.current!.body) : null;
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId: actor.userId, action: "constitution_saved", payload: { version: next.current!.version, summary: next.current!.summary, added: d?.added ?? null, removed: d?.removed ?? null } });
    return { next, d };
  });
  await postSystemMessage(db, leagueId, `The constitution is now version ${next.current!.version}${next.current!.summary ? `: ${next.current!.summary}` : ""}. Read it on the Rules tab.`).catch(() => {});
  return { version: next.current!.version, added: d?.added ?? null, removed: d?.removed ?? null };
}

/**
 * Publishes a version written from League Settings: the server builds the template from the league's own settings, puts
 * the commissioner's changes on it (edits, removals, added articles, answers) and saves the articles, the text they make
 * and what each template article said, so a later settings change can be shown. The first one asks every manager to sign.
 */
export async function publishFromSettings(db: HostedDb, leagueId: string, actor: { userId: string; name: string | null }, input: any, read: TemplateRead, nowMs = clockNow()) {
  const checked = validateSource(input?.source);
  if ("problem" in checked) throw err("bad_constitution", checked.problem);
  const summary = input?.summary == null ? null : String(input.summary);
  if (summary != null && summary.length > SUMMARY_MAX) throw err("bad_constitution", `the change summary runs up to ${SUMMARY_MAX} characters`);
  const { next, d } = await locked(db, leagueId, async (tx, league) => {
    if (!templateOffered(league.kind)) throw err("bad_state", "this league keeps a written constitution");
    const template = templateOf(league, read, checked.source);
    // Only articles the template has are kept edited or removed (Claude Review on #4359): an id it lacks never prints,
    // so it is not stored either.
    const ids = new Set(template.map((a) => a.id));
    const source: ConstitutionSource = { ...checked.source, edits: Object.fromEntries(Object.entries(checked.source.edits).filter(([id]) => ids.has(id))), removed: checked.source.removed.filter((id) => ids.has(id)) };
    const merged = mergeArticles(template, source);
    const body = renderBody(merged);
    if (!body.trim()) throw err("bad_constitution", "the constitution cannot be empty");
    if (body.length > CONSTITUTION_MAX) throw err("bad_constitution", `the constitution runs up to ${CONSTITUTION_MAX} characters`);
    assertChatClean(body);
    assertChatClean(summary ?? "");
    const c = resolveConstitution(league.settings);
    if (c.current?.source && c.current.body === body && sameSource(resolveStored(c.current.source), source)) throw err("unchanged", "nothing changed");
    const first = !c.current?.source;
    const next: Constitution = nextConstitution(c, body, summary, actor.userId, actor.name, new Date(nowMs).toISOString(), {
      articles: publishedArticles(merged), source, snapshot: templateSnapshot(template),
    });
    // Signatures are on from the first version written from settings; the commissioner can turn them off.
    if (first) next.requireSign = typeof input?.requireSign === "boolean" ? input.requireSign : true;
    await writeConstitution(tx, leagueId, next, nowMs);
    const d = c.current ? diffLines(c.current.body, next.current!.body) : null;
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId: actor.userId, action: "constitution_saved", payload: { version: next.current!.version, summary: next.current!.summary, added: d?.added ?? null, removed: d?.removed ?? null, fromSettings: true } });
    return { next, d };
  });
  const ask = next.requireSign ? "Read and sign it on the Rules tab." : "Read it on the Rules tab.";
  await postSystemMessage(db, leagueId, `The constitution is now version ${next.current!.version}${next.current!.summary ? `: ${next.current!.summary}` : ""}. ${ask}`).catch(() => {});
  return { version: next.current!.version, added: d?.added ?? null, removed: d?.removed ?? null, articles: next.current!.articles!.length };
}

/** The commissioner turns signatures on or off. Signatures already made stay. */
export async function setConstitutionSigning(db: HostedDb, leagueId: string, actor: { userId: string }, input: any, nowMs = clockNow()) {
  if (typeof input?.requireSign !== "boolean") throw err("bad_constitution", "send requireSign as true or false");
  return locked(db, leagueId, async (tx, league) => {
    const c = resolveConstitution(league.settings);
    if (c.requireSign === input.requireSign) return { requireSign: c.requireSign };
    await writeConstitution(tx, leagueId, { ...c, requireSign: input.requireSign }, nowMs);
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId: actor.userId, action: "constitution_signing", payload: { requireSign: input.requireSign } });
    return { requireSign: input.requireSign as boolean };
  });
}

/** A manager signs the current version with a first and last name. Signing counts as reading it. */
export async function signConstitution(db: HostedDb, leagueId: string, userId: string, input: any, nowMs = clockNow()) {
  const name = validateSignature(input);
  if ("problem" in name) throw err("bad_signature", name.problem);
  assertChatClean(`${name.first} ${name.last}`);
  return locked(db, leagueId, async (tx, league) => {
    const c = resolveConstitution(league.settings);
    if (!c.current) throw err("bad_state", "nothing to sign yet");
    const version = c.current.version;
    const signature = { version, first: name.first, last: name.last, at: new Date(nowMs).toISOString() };
    const signatures = { ...currentSignatures(c), [userId]: signature };
    const acks = { ...c.acks, [userId]: version };
    await writeConstitution(tx, leagueId, { ...c, acks, signatures }, nowMs);
    return { version, signed: Object.keys(signatures).length, signature: { first: signature.first, last: signature.last, at: signature.at } };
  });
}

/** One prior version with its text and how it differed from the version before it. */
export async function constitutionVersion(db: HostedDb, leagueId: string, version: number) {
  const league = await load(db, leagueId);
  const c = resolveConstitution(league.settings);
  const past = await pastVersions(db, leagueId, c);
  const all = c.current ? [c.current, ...past] : past;
  const v = all.find((x) => x.version === version);
  if (!v) throw err("not_found", "no such version");
  const prev = all.find((x) => x.version === version - 1) ?? null;
  const cur = c.current;
  const { source: _source, snapshot: _snapshot, ...shown } = v;
  return { ...shown, diff: prev ? diffLines(prev.body, v.body) : null, diffToCurrent: cur && cur.version !== version ? diffLines(v.body, cur.body) : null };
}

export async function ackConstitution(db: HostedDb, leagueId: string, userId: string, nowMs = clockNow()) {
  return locked(db, leagueId, async (tx, league) => {
    const c = resolveConstitution(league.settings);
    if (!c.current) throw err("bad_state", "nothing to read yet");
    const acks = { ...c.acks, [userId]: c.current.version };
    await writeConstitution(tx, leagueId, { ...c, acks }, nowMs);
    return { version: c.current.version, acks: Object.values(acks).filter((v) => v === c.current!.version).length };
  });
}
