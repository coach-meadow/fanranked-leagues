/**
 * Commissioner assistant (dynasty build plan 6.7) on the existing agent
 * stack: The client applies note, board and
 * constitution drafts through the normal routes. A settings draft goes
 * through previewAssistantSettings (the before and after list the
 * commissioner confirms) and applyAssistantSettings, which deep-merges the
 * partial draft onto today's settings and writes it through the normal
 * updateLeagueSettings path.
 */
import Anthropic from "@anthropic-ai/sdk";
import { clockNow } from "../lib/clock";
import { and, desc, eq } from "drizzle-orm";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { type HostedDb } from "./core/db";
import { DraftEngineError, err } from "./core/errors";
import { etDate } from "./scoring/statSync";
import { rankedFranchiseIds } from "./draftOrder";
import { listThreads } from "./board";
import { sweepLeague } from "./legality";
import { resolveConstitution } from "@shared/hosted/constitution";
import { resolveCalendar, keyDates, calendarOptsOf } from "@shared/hosted/calendar";
import { keyDateUses } from "@shared/hosted/leagueType";
import { keyDraftsRead } from "./draftSetup";
import { hasPlayedASeason } from "./leagueLifecycle";
import { planAssistantSettings, ASSISTANT_SECTIONS, type SettingChange } from "@shared/hosted/assistantApply";
import { assistantMayWrite, unwritableReason } from "@shared/hosted/settingsDraft";
import { updateLeagueSettings, validateSettingsSections } from "./leagueSettings";
import { contextBlock, leagueSettingsSummary, parseAnswer, validateQuestion, SYSTEM_PROMPT, HISTORY_MAX, type AssistantContext, type AssistantTurn, type AssistantAnswer } from "@shared/hosted/assistant";
import { CAP_UNDER_KEEPERS } from "@shared/hosted/keeperSalaryCap";
import { leagueById, leagueSettingsOf, teamNamesOf } from "./rows";
import { settlingClaims } from "./waiverEngine";
import { settlingClaimsNote } from "@shared/hosted/waivers";

export const ASSISTANT_MODEL = process.env.ASSISTANT_MODEL || "claude-sonnet-5-5";

/** What the model reads. */
export async function assistantContext(db: HostedDb, league: any, today = etDate(clockNow())): Promise<AssistantContext> {
  const s: any = league.settings ?? {};
  const franchises = await teamNamesOf(db, league.id);
  const name = new Map<string, string>(franchises.map((f: any) => [String(f.id), String(f.name)] as [string, string]));
  const parts = [
    ...leagueSettingsSummary(s, league.kind ?? "dynasty"),
    `sections you may draft: scoring, roster, cap, waivers, trades, keepers, dues, rules, calendar, divisions, tiebreakers, playoffs, schedule (divisionWeeks only)`,
  ];
  const uses = keyDateUses({ ...league, hasPlayedASeason: await hasPlayedASeason(db, league).catch(() => false), keyDrafts: await keyDraftsRead(db, league) });
  const cal = resolveCalendar(s.calendar, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(uses));
  const dates = keyDates(cal, today, uses).map((k) => `${k.label} ${k.date}${k.past ? " (past)" : ""}`);
  let standings: string[] = [];
  try { const { ranked, source } = await rankedFranchiseIds(db, league.id); if (source === "standings") standings = ranked.slice(0, 6).map((id, i) => `${i + 1} ${name.get(id) ?? "team"}`); } catch { standings = []; }
  const audit = await (db as any).select({ action: hostedLeagueAudit.action, createdAt: hostedLeagueAudit.createdAt, payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id)).orderBy(desc(hostedLeagueAudit.createdAt)).limit(15);
  const recentAudit = audit.map((a: any) => `${String(a.createdAt).slice(0, 10)} ${a.action}${a.payload?.summary ? ` (${a.payload.summary})` : ""}`);
  const pending = await (db as any).select({ id: hostedTrades.id }).from(hostedTrades).where(and(eq(hostedTrades.leagueId, league.id), eq(hostedTrades.status, "offered")));
  let legality: string[] = [];
  try { const issues: any[] = await sweepLeague(db, league, clockNow()); legality = issues.slice(0, 8).map((f: any) => `${name.get(f.franchiseId) ?? "team"}: ${f.text ?? f.message ?? f.kind}`); } catch { legality = []; }
  let boardThreads: string[] = [];
  try { boardThreads = (await listThreads(db, league.id, null)).threads.slice(0, 6).map((t) => `${t.title ?? "thread"} (${t.replies} replies${t.poll ? ", poll" : ""})`); } catch { boardThreads = []; }
  const c = resolveConstitution(s);
  return {
    leagueName: league.name, kind: league.kind ?? "dynasty", seasonYear: Number(league.seasonYear), state: league.state, teams: franchises.length,
    settingsSummary: parts.join("; "), constitution: c.current ? c.current.body.slice(0, 8000) : null, constitutionVersion: c.current?.version ?? null,
    keyDates: dates.slice(0, 8), standings, recentAudit, pendingTrades: pending.length, legality, boardThreads,
  };
}

export type Ask = (system: string, messages: { role: "user" | "assistant"; content: string }[]) => Promise<string>;

/** The default caller: the site's Anthropic client. */
export function anthropicAsk(apiKey: string): Ask {
  const client = new Anthropic({ apiKey });
  return async (system, messages) => {
    const m = await client.messages.create({ model: ASSISTANT_MODEL, max_tokens: 4000, output_config: { effort: "low" }, system, messages });
    return m.content.map((b: any) => (b.type === "text" ? b.text : "")).join("");
  };
}

export async function askAssistant(db: HostedDb, league: any, input: { question: string; history?: AssistantTurn[] }, ask?: Ask): Promise<AssistantAnswer & { model: string }> {
  const problem = validateQuestion(input);
  if (problem) throw err("bad_question", problem);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const caller = ask ?? (apiKey ? anthropicAsk(apiKey) : null);
  if (!caller) throw err("unavailable", "the assistant is not set up on this server");
  const ctx = await assistantContext(db, league);
  const system = `${SYSTEM_PROMPT}\n\n${contextBlock(ctx)}`;
  const history = (input.history ?? []).slice(-HISTORY_MAX).map((h) => ({ role: h.role, content: String(h.text).slice(0, 2000) }));
  const messages = [...history, { role: "user" as const, content: input.question.trim() }];
  const text = await caller(system, messages);
  const parsed = parseAnswer(text);
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "assistant", action: "assistant_asked", payload: { question: input.question.slice(0, 200), suggestion: parsed.suggestion?.kind ?? null } });
  return { ...parsed, model: ASSISTANT_MODEL };
}

export const CAP_WIZARD_MESSAGE = CAP_UNDER_KEEPERS;

export interface AssistantSettingsPreview { changes: SettingChange[]; capWizard: boolean; problem: string | null }

function planFor(settings: any, draft: any) {
  if (draft == null || typeof draft !== "object" || Array.isArray(draft) || Object.keys(draft).length === 0) throw err("bad_draft", "That draft has no settings in it.");
  const plan = planAssistantSettings(settings ?? {}, draft);
  if (plan.unknownSections.length) throw err("bad_draft", `The assistant cannot change ${plan.unknownSections.join(", ")} here. It can change ${ASSISTANT_SECTIONS.join(", ")}.`);
  // A key no settings field writes is refused, never stored where nothing reads it.
  const unknown = plan.changes.filter((c) => !assistantMayWrite(c.path));
  if (unknown.length) throw err("bad_draft", unwritableReason(unknown));
  return plan;
}

/** What a settings draft would change, for the commissioner to confirm. Nothing is written. */
export async function previewAssistantSettings(db: HostedDb, leagueId: string, draft: any): Promise<AssistantSettingsPreview> {
  const league: any = await leagueById(db, leagueId);
  if (!league) throw err("not_found", "league not found");
  const plan = planFor(league.settings, draft);
  let problem: string | null = null;
  if (plan.capWizard) problem = CAP_WIZARD_MESSAGE;
  else if (plan.changes.length === 0) problem = "The league already has these settings.";
  else { try { validateSettingsSections(plan.patch); } catch (e: any) { problem = e instanceof DraftEngineError ? e.message : "That draft is not a valid setting."; } }
  // A switch to first come, first served says how many waiting claims it settles, on the line the commissioner confirms.
  const settling = settlingClaimsNote(problem ? null : await settlingClaims(db, league, { ...league.settings, ...plan.after }));
  const changes = settling ? plan.changes.map((c) => (c.path === "waivers.mode" ? { ...c, after: `${c.after}. ${settling}` } : c)) : plan.changes;
  return { changes, capWizard: plan.capWizard, problem };
}

/** Apply a settings draft: merged onto today's settings, then the normal validated write. */
export async function applyAssistantSettings(db: HostedDb, leagueId: string, draft: any, actorUserId: string): Promise<{ ok: true; changes: SettingChange[]; sections: string[] }> {
  const league: any = await leagueSettingsOf(db, leagueId);
  if (!league) throw err("not_found", "league not found");
  const plan = planFor(league.settings, draft);
  if (plan.capWizard) throw err("cap_wizard", CAP_WIZARD_MESSAGE);
  if (plan.changes.length === 0) throw err("no_change", "The league already has these settings.");
  await updateLeagueSettings(db, leagueId, plan.patch as any, actorUserId);
  return { ok: true, changes: plan.changes, sections: Object.keys(plan.patch) };
}

export { hostedLeagues };
