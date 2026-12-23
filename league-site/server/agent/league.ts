/**
 * Starting a league for the owner. An agent answers the same few questions Describe Your League reads out of a
 * description, and they go through the league setup form's own steps to its own create request, so a league an agent
 * starts is one the form could have made.
 */
import { z } from "zod";
import { etToday } from "../../../shared/hosted/etTime";
import { defaultSeasonYear } from "../../../shared/hosted/calendar";
import { ALL_CATEGORIES, DRAFT_PLANS, LEAGUE_TYPES, ROSTER_PRESETS, SCORING_PRESETS, SLOT_ORDER, TRADE_PRESETS, WAIVER_PRESETS } from "../../../shared/hosted/setup";
import { parseDescribedSetup } from "../../../shared/hosted/setupDescribe";
import { applyDescribedSetup } from "../../../client/src/pages/hosted/fun/setup/describeApply";
import { constitutionBody, createBody, initialState, wizardProblems, WIZARD_CONSTITUTION_DEFAULT } from "../../../client/src/pages/hosted/fun/setup/wizardState";
import { db } from "../../../server/db";
import { createHostedLeague } from "../../../server/hosted/leagueCreate";
import { wizardConstitution } from "../../../server/routes/hostedConstitution.routes";
import { AccountError } from "../accounts/accounts";
import { playerLoad } from "../setup/actions";
import { siteUrl } from "../setup/notices";
import { siteOwner } from "./owner";

const oneOf = (values: readonly string[]) => z.enum(values as [string, ...string[]]);
const keys = (list: readonly { key: string }[]) => oneOf(list.map((x) => x.key));
const whole = z.number().int().optional();

/** Everything but the name may be left out: the league type's standard answer stands. */
export const LEAGUE_ANSWERS = {
  name: z.string().trim().min(2).max(40).describe("The league's name"),
  teamName: z.string().trim().max(40).optional().describe("The person's own team"),
  leagueType: keys(LEAGUE_TYPES).optional(),
  teamCount: whole,
  scoringFormat: keys(SCORING_PRESETS).optional(),
  categories: z.array(oneOf(ALL_CATEGORIES)).optional().describe("For a category league only: every category, hitting and pitching"),
  h2hMode: oneOf(["each_category", "most_categories"]).optional(),
  rosterPreset: keys(ROSTER_PRESETS).optional(),
  slots: z.array(z.object({ slot: oneOf(SLOT_ORDER), count: z.number().int().min(0) })).optional().describe("Roster spots the person counted"),
  rosterComplete: z.boolean().optional().describe("True when slots is the whole roster, so spots it leaves out are removed"),
  waiverMode: keys(WAIVER_PRESETS).optional(),
  faabBudget: whole.describe("Whole dollars"),
  tradeReview: keys(TRADE_PRESETS).optional(),
  draftPlan: keys(DRAFT_PLANS).optional(),
  keepersPerTeam: whole.describe("Keeper leagues only"),
  playoffTeams: whole,
  weeksPerRound: whole,
  duesPerTeam: whole.describe("Whole dollars"),
};
export type LeagueAnswers = z.infer<z.ZodObject<typeof LEAGUE_ANSWERS>>;

export interface LeaguePlan { request: Record<string, unknown>; filled: { label: string; value: string }[]; skipped: string[] }

/** Pure: the create request, what was filled in, and what the league could not take. Throws what must change first. */
export function planLeague({ teamName, ...answers }: LeagueAnswers, today = etToday()): LeaguePlan {
  const described = parseDescribedSetup(JSON.stringify(answers))!;
  const outOfRange = Object.entries(answers).filter(([k, v]) => typeof v === "number" && described[k as keyof typeof described] === null).map(([k, v]) => `${k} ${v}: out of range`);
  const { state, filled, skipped } = applyDescribedSetup(initialState(defaultSeasonYear(today), today), described, today);
  const s = { ...state, teamName: teamName ?? "" };
  const problems = wizardProblems(s, { today });
  if (problems.length) throw new AccountError(`Change this first: ${problems.map((p) => p.message).join(" ")}`);
  return { request: { ...createBody(s, today), ...constitutionBody(WIZARD_CONSTITUTION_DEFAULT) }, filled: filled.map(({ label, value }) => ({ label, value })), skipped: [...outOfRange, ...skipped] };
}

export async function startLeague(answers: LeagueAnswers) {
  const load = await playerLoad();
  // A league's draft is made with its players: a half-loaded list would leave some out of it.
  if (!load.players || load.status === "running") throw new AccountError("The players are still loading, and a league's draft needs them. Wait until player_progress says done, then call this again.", 409);
  const { request, filled, skipped } = planLeague(answers), owner = await siteOwner();
  const { league } = await createHostedLeague(db, owner, request);
  await wizardConstitution(league.id, owner.id, request.constitution);
  return { league: league.name, page: `${siteUrl()}/leagues/fun/${league.number ?? league.id}`, inviteLink: `${siteUrl()}/leagues/join/${league.inviteCode}`, filled, skipped };
}
