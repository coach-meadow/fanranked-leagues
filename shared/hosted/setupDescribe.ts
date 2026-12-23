import { siteName } from "../../league-site/identity";
/**
 * Describe Your League: a commissioner types or pastes how their league works ("12-team dynasty,
 * head-to-head points, $100 FAAB, 6-team playoffs") and Haiku 5.5 fills in the setup wizard's answers, which they then
 * check on Review. Nothing is created from a description. Pure: the instructions, the answer's schema (every value a
 * closed list or a number the server checks), and the check on what comes back.
 */
import { LEAGUE_TYPES, SCORING_PRESETS, ALL_CATEGORIES, ROSTER_PRESETS, WAIVER_PRESETS, TRADE_PRESETS, DRAFT_PLANS, SLOT_ORDER, slotName, type LeagueTypeChoice, type RosterPresetKey, type DraftPlanKey, type ScoringFormat } from "./setup";

export const DESCRIBE_TEXT_MAX = 4000;

type WaiverKey = (typeof WAIVER_PRESETS)[number]["key"];
type TradeKey = (typeof TRADE_PRESETS)[number]["key"];

/** The setup answers a description can set. Null (or an empty list) means the description did not say. */
export interface DescribedSetup {
  name: string | null;
  leagueType: LeagueTypeChoice | null;
  teamCount: number | null;
  scoringFormat: ScoringFormat | null;
  /** The categories, for a rotisserie or head-to-head categories league. */
  categories: string[];
  h2hMode: "each_category" | "most_categories" | null;
  rosterPreset: RosterPresetKey | null;
  /** Spot counts the description gives, by slot key. */
  slots: { slot: string; count: number }[];
  /** The description lists the whole lineup, so spots it leaves out come off the roster. */
  rosterComplete: boolean;
  waiverMode: WaiverKey | null;
  faabBudget: number | null;
  tradeReview: TradeKey | null;
  draftPlan: DraftPlanKey | null;
  keepersPerTeam: number | null;
  playoffTeams: number | null;
  weeksPerRound: number | null;
  duesPerTeam: number | null;
  /** Things the description asks for that FanRanked has no setting for, in a few words each. */
  notDone: string[];
}

const nullable = (s: object) => ({ anyOf: [s, { type: "null" }] });
const STR = { type: "string" } as const;
const INT = { type: "integer" } as const;
const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });

export const DESCRIBE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "leagueType", "teamCount", "scoringFormat", "categories", "h2hMode", "rosterPreset", "slots", "rosterComplete", "waiverMode", "faabBudget", "tradeReview", "draftPlan", "keepersPerTeam", "playoffTeams", "weeksPerRound", "duesPerTeam", "notDone"],
  properties: {
    name: nullable(STR),
    leagueType: nullable(oneOf(LEAGUE_TYPES.map((t) => t.key))),
    teamCount: nullable(INT),
    scoringFormat: nullable(oneOf(SCORING_PRESETS.map((p) => p.key))),
    categories: { type: "array", items: oneOf(ALL_CATEGORIES) },
    h2hMode: nullable(oneOf(["each_category", "most_categories"])),
    rosterPreset: nullable(oneOf(ROSTER_PRESETS.map((p) => p.key))),
    rosterComplete: { type: "boolean" },
    slots: { type: "array", items: { type: "object", additionalProperties: false, required: ["slot", "count"], properties: { slot: oneOf(SLOT_ORDER), count: INT } } },
    waiverMode: nullable(oneOf(WAIVER_PRESETS.map((p) => p.key))),
    faabBudget: nullable(INT),
    tradeReview: nullable(oneOf(TRADE_PRESETS.map((p) => p.key))),
    draftPlan: nullable(oneOf(DRAFT_PLANS.map((p) => p.key))),
    keepersPerTeam: nullable(INT),
    playoffTeams: nullable(INT),
    weeksPerRound: nullable(INT),
    duesPerTeam: nullable(INT),
    notDone: { type: "array", items: STR },
  },
};

const CATEGORY_WORDS: Record<string, string> = {
  R: "runs", HR: "home runs", RBI: "runs batted in", SB: "stolen bases", NSB: "net stolen bases (steals minus caught stealing)", AVG: "batting average", OBP: "on-base percentage", SLG: "slugging", OPS: "on-base plus slugging", H: "hits", BB: "walks",
  W: "wins", SV: "saves", HLD: "holds", SVHD: "saves plus holds", K_P: "pitcher strikeouts", ERA: "earned run average", WHIP: "walks plus hits per inning", K9: "strikeouts per nine innings", QS: "quality starts", IP: "innings pitched",
};

/** Every option a setup can take, in words, for whoever turns a description into answers. */
export const describeOptions = (): string[] => [
  `League types: ${LEAGUE_TYPES.map((t) => `${t.key} (${t.label}: ${t.desc})`).join("; ")}`,
  `Scoring formats: ${SCORING_PRESETS.map((p) => `${p.key} (${p.label}: ${p.desc})`).join("; ")}`,
  `Categories: ${ALL_CATEGORIES.map((c) => `${c} (${CATEGORY_WORDS[c] ?? c})`).join("; ")}`,
  "h2hMode: each_category (each category is its own win or loss) or most_categories (the team that wins more categories gets one win).",
  `Roster presets: ${ROSTER_PRESETS.map((p) => `${p.key} (${p.label}: ${p.desc})`).join("; ")}`,
  `Roster spots: ${SLOT_ORDER.map((k) => `${k} (${slotName(k)})`).join("; ")}`,
  `Waiver modes: ${WAIVER_PRESETS.map((p) => `${p.key} (${p.label})`).join("; ")}`,
  `Trade review: ${TRADE_PRESETS.map((p) => `${p.key} (${p.label})`).join("; ")}`,
  `Draft plans: ${DRAFT_PLANS.map((p) => `${p.key} (${p.label}: ${p.desc})`).join("; ")}`,
];

let system: string | null = null;
/** The instructions with every option, built once: the same text on every call, so the API can cache it. */
export function describeSystem(): string {
  system ??= [
    `A commissioner is setting up a fantasy baseball league on ${siteName()}. They describe their league in their own words, or paste its rules or settings from another site. Turn that into the setup answers below.`,
    "",
    "Rules:",
    "- Fill a field only when the description states it or plainly implies it (\"auction\" is the Live Auction draft plan; \"12-team\" is 12 teams). Leave every other field null, or the list empty. A field left alone keeps the standard answer, so never guess.",
    "- Use only the options listed. Map the words other sites use onto them: \"H2H points\" is Head-to-Head Points, \"roto\" is Rotisserie, \"5x5\" names the standard ten categories, \"Ks\" for a pitcher is K_P, \"saves plus holds\" is SVHD.",
    "- categories: only for a Rotisserie or Head-to-Head Categories league, and only when the description names the categories or says 5x5 (R, HR, RBI, SB, AVG, W, SV, K_P, ERA, WHIP). List hitting and pitching together.",
    "- slots: one entry per spot the description counts (\"2 catchers\" is C 2; \"7 bench\" is BN 7). Starting spots and reserve spots alike.",
    "- rosterComplete: true only when the description lists the whole lineup, every starting spot, so any spot it leaves out should come off the roster. False when it mentions only some spots (\"two catchers\", \"7 bench spots\").",
    "- keepersPerTeam: the number of players each team keeps from one season to the next, for a Keeper league. A Dynasty league keeps everyone, so leave it null there.",
    "- duesPerTeam: what each team pays to play, whatever it is called (dues, buy-in, entry fee), in whole dollars. faabBudget: whole dollars. playoffTeams: how many teams make the playoffs. weeksPerRound: weeks in each playoff round.",
    `- notDone: only features ${siteName()} does not have at all, a few plain words each (\"a fee for every pickup\", \"a hockey league\"). Many settings exist that these answers do not fill and the commissioner sets on the steps: payout splits, prizes, divisions, the pick clock, the auction budget, the trade deadline, tie-breakers, innings limits, the median game, the player pool (AL or NL only), lineup lock times and weekly or daily lineups. Leave those out of notDone and out of every field.`,
    "",
    "Options:",
    ...describeOptions(),
  ].join("\n");
  return system;
}

const int = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
const pick = <T extends string>(v: unknown, allowed: readonly T[]): T | null => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null);

/**
 * The model's JSON, checked against the real options and sane ranges. A value out of range is dropped (the standard
 * answer stays), never clamped into something the commissioner did not say. Null when unusable.
 */
export function parseDescribedSetup(text: string): DescribedSetup | null {
  let j: any;
  try { j = JSON.parse(String(text ?? "").trim()); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const slots = new Map<string, number>();
  for (const e of list(j.slots)) {
    const slot = pick((e as any)?.slot, SLOT_ORDER);
    const count = int((e as any)?.count, 0, 30);
    if (slot && count != null) slots.set(slot, count);
  }
  const name = typeof j.name === "string" && j.name.trim().length >= 2 ? j.name.trim().slice(0, 40) : null;
  return {
    name,
    leagueType: pick(j.leagueType, LEAGUE_TYPES.map((t) => t.key)),
    teamCount: int(j.teamCount, 4, 64),
    scoringFormat: pick(j.scoringFormat, SCORING_PRESETS.map((p) => p.key)),
    categories: [...new Set(list(j.categories).filter((c): c is string => typeof c === "string" && ALL_CATEGORIES.includes(c)))],
    h2hMode: pick(j.h2hMode, ["each_category", "most_categories"] as const),
    rosterPreset: pick(j.rosterPreset, ROSTER_PRESETS.map((p) => p.key)),
    slots: [...slots].map(([slot, count]) => ({ slot, count })),
    rosterComplete: j.rosterComplete === true && slots.size > 0,
    waiverMode: pick(j.waiverMode, WAIVER_PRESETS.map((p) => p.key)),
    faabBudget: int(j.faabBudget, 0, 100000),
    tradeReview: pick(j.tradeReview, TRADE_PRESETS.map((p) => p.key)),
    draftPlan: pick(j.draftPlan, DRAFT_PLANS.map((p) => p.key)),
    keepersPerTeam: int(j.keepersPerTeam, 0, 60),
    playoffTeams: int(j.playoffTeams, 0, 32),
    weeksPerRound: int(j.weeksPerRound, 1, 4),
    duesPerTeam: int(j.duesPerTeam, 0, 100000),
    notDone: list(j.notDone).filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.trim().slice(0, 120)).slice(0, 6),
  };
}

export function validateDescription(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  if (t.length < 8) return "Describe your league in a few words first.";
  if (t.length > DESCRIBE_TEXT_MAX) return `Descriptions run up to ${DESCRIBE_TEXT_MAX} characters.`;
  return null;
}
