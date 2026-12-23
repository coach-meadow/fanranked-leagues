import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Ask answers. Pure: the instructions and the settings list the model reads, the context
 * lines for each place the box sits, the shape the model must answer in, and the check on what comes back.
 *
 * The model answers a question about setting up or running a hosted league from the settings list only, and names
 * the settings it relied on by key. The keys are a closed list in the answer's schema, so an answer can never point
 * at a setting that does not exist. Where each setting lives is the app's to say (setupIndex.ts during setup,
 * settingsCatalog.ts in a league), never the model's.
 */
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, HELP_ELSEWHERE, ASSISTANT_HANDOFF, type SettingsSectionKey } from "./settingsCatalog";
import { LEAGUE_TYPES, SCORING_LABEL } from "./setup";
import { leagueTypeLabelOf } from "./leagueType";
import { TREASURY_PARTNER_NAME } from "./duesCollection";

/** Haiku 5.5: about $2 per 1,000 questions. Drafting a settings change stays on the assistant's model. */
export const ASK_MODEL = "claude-haiku-5-5";
export const ASK_QUESTION_MAX = 500;
/** Questions per person per hour, and for the whole site per day (about $5 a day at Haiku 5.5 prices). */
export const ASK_PER_HOUR = 20;
export const ASK_PER_DAY_SITE = 3000;
export const ASK_LIMIT_MESSAGE = `You have asked ${ASK_PER_HOUR} questions this hour. The settings list still works as you type.`;

const HELP_KEYS = Object.keys(SETTINGS_HELP) as SettingsHelpKey[];
/** Sections with no help entry of their own (tools such as Invites): an answer names one by its section key. */
const BARE_SECTIONS = (Object.keys(SETTINGS_SECTIONS) as SettingsSectionKey[]).filter((k) => !("help" in SETTINGS_SECTIONS[k]));

/** A question handed to the Commissioner Assistant (ASSISTANT_HANDOFF first), answered the same every time: the button under it does the work. */
export const ASSISTANT_HANDOFF_ANSWER = "The Commissioner Assistant writes league notes, board posts and constitution edits, and answers from your league's constitution. Nothing changes until you apply what it drafts.";

/** What the model answers with, checked. */
export interface AskModelAnswer {
  answer: string;
  /** Settings it relied on, most useful first, by help key. */
  settings: SettingsHelpKey[];
  /** League Settings tools with no help entry (Invites, Open Join), by section key. */
  sections: SettingsSectionKey[];
  /** False when FanRanked has no setting for what was asked. */
  supported: boolean;
  /** False when the question is not about setting up or running a league. */
  onTopic: boolean;
  /** True when the commissioner asked to change a value, not just where or how. */
  wantsChange: boolean;
  /** The league's current value of each setting the answer names, as League Settings shows it (league answers only). */
  values?: Partial<Record<SettingsHelpKey, string>>;
}

/** The answer's JSON schema: the keys are enums, so only real settings can come back. */
export const ASK_ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "settings", "sections", "supported", "onTopic", "wantsChange"],
  properties: {
    answer: { type: "string" },
    settings: { type: "array", items: { type: "string", enum: HELP_KEYS } },
    sections: { type: "array", items: { type: "string", enum: BARE_SECTIONS } },
    supported: { type: "boolean" },
    onTopic: { type: "boolean" },
    wantsChange: { type: "boolean" },
  },
};

let RULES = `You answer questions from people setting up or running a fantasy baseball league hosted on ${siteName()}. You answer only from the facts and the settings list below. The list is every setting ${siteName()} has, with what each one does.

Rules:
- Answer in at most three short, plain sentences, under 60 words. Lead with the direct answer. No headers, no lists, no em dashes.
- Name a setting by its label, as the list writes it.
- Never say where a setting is: not the page, the tab, the section, the step, Customize or Advanced, and not whether the setup wizard asks it. The app shows the right place under your answer.
- Say only what the facts and the list state. Add no caveats, guesses or effects they do not state, such as what a change does mid-season or after a draft. If the question needs a fact they do not have, say once that you are not sure.
- Mention the league's type or state only when it changes the answer. When the context lists a current value the answer depends on, give it.
- Never talk about yourself, this chat, or what you will or will not do. Never tell the person to go check something or where to look.
- Give a current value only when the context lists it. When it does not, leave the current value out entirely: never write that it is not listed, not stated, not shown or unknown, or that you are not sure what it is set to.
- Settings marked "on a synced league" do not exist in leagues hosted on ${siteName()}; never offer them.
- In "settings", give the keys of the settings your answer relies on, most useful first, at most three. In "sections", give the key of a tool marked [section: key] only when the answer is that tool.
- Before saying ${siteName()} has no setting for something, check the whole list: if a setting does what was asked, even under another name, answer with it. If none does, say so plainly in one sentence and set "supported" to false. Name the closest real setting in "settings" only if it truly helps.
- Writing for the league is on topic and belongs to the Commissioner Assistant: asking you to write or draft the words of a league note, a board post or an announcement, asking for a new rule or any change to the constitution, and asking what the league's constitution says about something. For these, put "commissionerAssistant" first in "settings", set "wantsChange" to false, and answer in one sentence that the Commissioner Assistant handles it. Asking how to send, pin or email a message, without asking for the words, is the pinned note and league email tool instead.
- If the question is not about setting up or running a league (player advice, rankings, which trade to make, anything else), set "onTopic" to false and reply with one sentence saying you only help with league settings and rules, nothing more, with "settings" empty.
- Set "wantsChange" to true only when the person asks you to change a value for them ("make the bench 6", "turn on FAAB"). Then say in one or two sentences what the setting does and, when the context lists it, its current value. Never mention making the change: do not say whether it can be made, do not offer to make it ("I can set it"), and do not tell them to change it themselves. Just explain the setting.
- Never invent a setting, a number, a default or a feature the list does not state. If the list does not say, say you are not sure.
- When the context below gives the league's type, a current value or a lock that matters, use it.

Facts about leagues on ${siteName()}:
- A league starts from Start a League: set up fresh in the setup wizard, imported from Yahoo, Fantrax or another host, or copied from a league you already run.
- A league's type (${LEAGUE_TYPES.map((t) => t.label).join(", ")}) is set when it is created and never changes.
- ${siteName()} never holds league money: a league that charges dues collects them itself or on ${TREASURY_PARTNER_NAME}.
- The commissioner schedules, moves, starts or cancels each draft (startup, rookie, supplemental) with the league's draft tools, which carry the Draft Type, Draft Style, Pick Clock and auction settings.
- A league imported from Yahoo, Fantrax or ESPN can sync rosters, spots, salaries and picks from that host (Sync With the Host); any league can load rosters from a spreadsheet (Import Rosters) and bring in past seasons (Import Past Seasons).`; onNameChange(() => { RULES = `You answer questions from people setting up or running a fantasy baseball league hosted on ${siteName()}. You answer only from the facts and the settings list below. The list is every setting ${siteName()} has, with what each one does.

Rules:
- Answer in at most three short, plain sentences, under 60 words. Lead with the direct answer. No headers, no lists, no em dashes.
- Name a setting by its label, as the list writes it.
- Never say where a setting is: not the page, the tab, the section, the step, Customize or Advanced, and not whether the setup wizard asks it. The app shows the right place under your answer.
- Say only what the facts and the list state. Add no caveats, guesses or effects they do not state, such as what a change does mid-season or after a draft. If the question needs a fact they do not have, say once that you are not sure.
- Mention the league's type or state only when it changes the answer. When the context lists a current value the answer depends on, give it.
- Never talk about yourself, this chat, or what you will or will not do. Never tell the person to go check something or where to look.
- Give a current value only when the context lists it. When it does not, leave the current value out entirely: never write that it is not listed, not stated, not shown or unknown, or that you are not sure what it is set to.
- Settings marked "on a synced league" do not exist in leagues hosted on ${siteName()}; never offer them.
- In "settings", give the keys of the settings your answer relies on, most useful first, at most three. In "sections", give the key of a tool marked [section: key] only when the answer is that tool.
- Before saying ${siteName()} has no setting for something, check the whole list: if a setting does what was asked, even under another name, answer with it. If none does, say so plainly in one sentence and set "supported" to false. Name the closest real setting in "settings" only if it truly helps.
- Writing for the league is on topic and belongs to the Commissioner Assistant: asking you to write or draft the words of a league note, a board post or an announcement, asking for a new rule or any change to the constitution, and asking what the league's constitution says about something. For these, put "commissionerAssistant" first in "settings", set "wantsChange" to false, and answer in one sentence that the Commissioner Assistant handles it. Asking how to send, pin or email a message, without asking for the words, is the pinned note and league email tool instead.
- If the question is not about setting up or running a league (player advice, rankings, which trade to make, anything else), set "onTopic" to false and reply with one sentence saying you only help with league settings and rules, nothing more, with "settings" empty.
- Set "wantsChange" to true only when the person asks you to change a value for them ("make the bench 6", "turn on FAAB"). Then say in one or two sentences what the setting does and, when the context lists it, its current value. Never mention making the change: do not say whether it can be made, do not offer to make it ("I can set it"), and do not tell them to change it themselves. Just explain the setting.
- Never invent a setting, a number, a default or a feature the list does not state. If the list does not say, say you are not sure.
- When the context below gives the league's type, a current value or a lock that matters, use it.

Facts about leagues on ${siteName()}:
- A league starts from Start a League: set up fresh in the setup wizard, imported from Yahoo, Fantrax or another host, or copied from a league you already run.
- A league's type (${LEAGUE_TYPES.map((t) => t.label).join(", ")}) is set when it is created and never changes.
- ${siteName()} never holds league money: a league that charges dues collects them itself or on ${TREASURY_PARTNER_NAME}.
- The commissioner schedules, moves, starts or cancels each draft (startup, rookie, supplemental) with the league's draft tools, which carry the Draft Type, Draft Style, Pick Clock and auction settings.
- A league imported from Yahoo, Fantrax or ESPN can sync rosters, spots, salaries and picks from that host (Sync With the Host); any league can load rosters from a spreadsheet (Import Rosters) and bring in past seasons (Import Past Seasons).`; });

let system: string | null = null;
/** The instructions and the settings list, built once: the same text on every call, so the API can cache it. */
export function askSystem(): string {
  system ??= `${RULES}\n\nSettings list:\n${settingsListText()}`;
  return system;
}

/** The settings list the model reads: League Settings by group and section, then the settings that live elsewhere. */
export function settingsListText(): string {
  const lines: string[] = [];
  const seen = new Set<SettingsHelpKey>();
  const line = (k: SettingsHelpKey, where = "") => {
    const h: { label: string; help: string; example?: string } = SETTINGS_HELP[k];
    lines.push(`- ${k} | ${h.label}${where}: ${h.help}${h.example ? ` Example: ${h.example}` : ""}`);
  };
  for (const [g, group] of Object.entries(SETTINGS_GROUPS)) {
    lines.push(`# ${group.label}`);
    for (const [key, s] of Object.entries(SETTINGS_SECTIONS) as [SettingsSectionKey, (typeof SETTINGS_SECTIONS)[SettingsSectionKey]][]) {
      if (s.group !== g) continue;
      const help: readonly SettingsHelpKey[] = "help" in s ? s.help : [];
      lines.push(`## ${s.label}${help.length ? "" : ` [section: ${key}]`}${"terms" in s && !help.length ? ` (${s.terms})` : ""}`);
      for (const k of help) if (!seen.has(k)) { seen.add(k); line(k); }
    }
  }
  lines.push("# Outside League Settings");
  for (const [k, e] of Object.entries(HELP_ELSEWHERE) as [SettingsHelpKey, { where: string }][]) line(k, ` (${e.where})`);
  return lines.join("\n");
}

/** Context for a question asked in the setup wizard. Only known values pass: what someone typed never reaches here. */
export function setupContextLines(c: { leagueType?: unknown; scoringFormat?: unknown; teamCount?: unknown } | null | undefined): string[] {
  const type = LEAGUE_TYPES.find((t) => t.key === c?.leagueType);
  const format = typeof c?.scoringFormat === "string" && c.scoringFormat in SCORING_LABEL ? SCORING_LABEL[c.scoringFormat as keyof typeof SCORING_LABEL] : null;
  const teams = typeof c?.teamCount === "number" && Number.isInteger(c.teamCount) && c.teamCount >= 2 && c.teamCount <= 64 ? c.teamCount : null;
  return [
    "Where: the setup wizard. The league does not exist yet.",
    type ? `League type: ${type.label}. ${type.desc}` : "",
    format ? `Scoring: ${format}.` : "",
    teams ? `Teams: ${teams}.` : "",
  ].filter(Boolean);
}

/**
 * Context for a question asked in a league's League Settings: what the league is and the settings that shape answers.
 * A full-season league (kind "dynasty", which every league type is saved under) is named by its league type
 *. Before,
 * the kind was read as the type, so every one of them was called Dynasty here.
 */
export function leagueContextLines(league: { kind?: string | null; leagueType?: string | null; settings?: unknown; state?: string | null; seasonYear?: number | null }, teams: number, summary: readonly string[], values: readonly string[] = []): string[] {
  const name = league.kind === "dynasty" ? leagueTypeLabelOf(league) : league.kind ?? "Dynasty";
  const drafted = league.state != null && league.state !== "setup" && league.state !== "predraft";
  return [
    "Where: League Settings of a league that already exists. The person asking is its commissioner.",
    `League: ${name}, ${teams} teams, season ${league.seasonYear ?? ""}, state ${league.state ?? "setup"}.`,
    drafted ? "The league has had a draft." : "The league has not drafted yet.",
    summary.length ? `Current settings: ${summary.join("; ")}.` : "",
    values.length ? `Current values: ${values.join("; ")}.` : "",
  ].filter(Boolean);
}

/**
 * Two things the rules forbid that the model still slips into now and then, dropped from the answer before anyone sees
 * it. Talk of a current value the context did not give ("its value isn't listed here, so I am not sure what it is set
 * to"): the clause when the rest of the sentence stands, else the sentence. Each pattern needs a value word, so "bids
 * are not shown to other managers" stays. And talk about itself ("a change I can't make for you", "I can set it"),
 * which contradicts the Draft Change box under a change request: the sentence.
 */
const VALUE_GAP = String.raw`(?:\b(?:values?|settings?|it|those)\b[^,.!?]{0,40}\b(?:is not|isn't|isn’t|are not|aren't|aren’t|not) (?:listed|stated|shown|given)\b|\bno [\w' ]{0,30}value (?:is )?listed\b|\bnot (?:listed|stated) (?:as set|here|for your league)\b|\bnot sure (?:of|what|how much|how many)[^,.!?]{0,60}\b(?:value|set to|currently)\b)`;
const GAP_CLAUSE = new RegExp(`,\\s*(?:and|so|but|which)\\s+[^,.!?]*?${VALUE_GAP}[^.!?]*`, "gi");
const GAP = new RegExp(VALUE_GAP, "i");
const SELF_TALK = /\bI (?:can|cannot|can't|can’t|will|won't|won’t|am not able|am unable)\b|\bfor you\b|\ba request to change\b/i;
export function dropValueGaps(answer: string): string {
  const sentences = answer.split(/(?<=[.!?])\s+/).map((s) => s.replace(GAP_CLAUSE, "").replace(/\s*([.!?])?$/, (_m, p) => p ?? ".")).filter((s) => !GAP.test(s) && !SELF_TALK.test(s));
  return sentences.length ? sentences.join(" ") : answer;
}

/** The model's JSON, checked: unknown keys dropped, at most three settings, the answer trimmed. Null when unusable. */
export function parseAskAnswer(text: string): AskModelAnswer | null {
  let j: any;
  try { j = JSON.parse(String(text ?? "").trim()); } catch { return null; }
  if (!j || typeof j.answer !== "string" || !j.answer.trim()) return null;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const settings = list(j.settings).filter((k): k is SettingsHelpKey => typeof k === "string" && k in SETTINGS_HELP);
  const sections = list(j.sections).filter((k): k is SettingsSectionKey => typeof k === "string" && (BARE_SECTIONS as string[]).includes(k));
  const handoff = settings[0] === ASSISTANT_HANDOFF;
  return {
    answer: handoff ? ASSISTANT_HANDOFF_ANSWER : dropValueGaps(j.answer.trim().replace(/\s*—\s*/g, ", ")),
    settings: [...new Set(settings)].slice(0, 3),
    sections: [...new Set(sections)].slice(0, 2),
    supported: j.supported !== false,
    onTopic: j.onTopic !== false,
    // Writing for the league is the Commissioner Assistant's: never a settings draft, whatever the model says.
    wantsChange: j.wantsChange === true && !handoff,
  };
}

export function validateAskQuestion(v: unknown): string | null {
  const q = typeof v === "string" ? v.trim() : "";
  if (!q) return "Ask something.";
  if (q.length > ASK_QUESTION_MAX) return `Questions run up to ${ASK_QUESTION_MAX} characters.`;
  return null;
}
