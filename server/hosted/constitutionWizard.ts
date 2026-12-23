/**
 * The constitution in the setup wizard: the Review's preview, and version 1 written at
 * create. Its own module so the constitution's owner (constitution.ts), which the app's reads load, never loads the
 * league create.
 */
import { buildTemplate, mergeArticles, templateLeagueOf, templateOffered, wizardQuestions, wizardSource } from "@shared/hosted/constitutionTemplate";
import { ruleBook } from "@shared/hosted/rulesBook";
import type { HostedDb } from "./core/db";
import { publishFromSettings, type TemplateRead } from "./constitution";
import { wizardSettingsOf } from "./leagueCreate";
import { planToday } from "./seasonPlan";

/**
 * The setup wizard's Review: the constitution the league would start with, from the create
 * body exactly as the create would store its settings (wizardSettingsOf) and the wizard's answers. The draft article
 * reads the league's settings only, since no draft room exists yet. Null when the body would make no league. Writes nothing.
 */
export function wizardConstitutionPreview(body: any, today: string = planToday()) {
  const built = wizardSettingsOf(body, today);
  if (!built || !templateOffered("dynasty")) return null;
  const league = { name: String(body?.name ?? "").trim() || "Your League", kind: "dynasty", leagueType: built.fullSeasonType, seasonYear: built.seasonYear, settings: built.settings, calendar: built.settings.calendar ?? null, hasPlayedASeason: false, commissionerUserId: null };
  // The rule book counts teams by their seats; none are named yet.
  const franchises = Array.from({ length: built.teamCount }, (_, i) => ({ id: `seat-${i + 1}`, name: `Team ${i + 1}` }));
  const lg = templateLeagueOf(league, built.teamCount);
  const source = wizardSource(body?.constitution?.answers);
  const merged = mergeArticles(buildTemplate(ruleBook({ league, franchises, isCommissioner: false, today, draft: null }), lg, source.answers), source);
  return {
    questions: wizardQuestions(lg).map((q) => ({ key: q.key, label: q.label, options: q.options, value: source.answers[q.key] })),
    articles: merged.map((a) => ({ n: a.n, title: a.title, chapter: a.chapter, src: a.src, from: a.from, body: a.body })),
  };
}

/** Version 1, written at create from the wizard's answers (the Review's switch on). Signing is on, as for any first version. */
export function publishFromWizard(db: HostedDb, leagueId: string, actor: { userId: string; name: string | null }, answers: unknown, read: TemplateRead) {
  return publishFromSettings(db, leagueId, actor, { source: wizardSource(answers), summary: "Written from League Settings", requireSign: true }, read);
}
