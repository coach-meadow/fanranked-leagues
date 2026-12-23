/**
 * Keeper templates: "come up with a couple of standard templates so people don't have to select all
 * of this by hand." Each template is a whole settings.keepers, built from the keeper owners' own defaults
 * (keeperCost.keepersWithCostType + salaryKeeperDefaults, keeperSalaryCap.salaryCapDefaults, setup.STANDARD_KEEPER_PICK_COST),
 * so a template never carries a second copy of a default. The setup wizard's Keepers step and League Settings > Keepers
 * show them as the first row; picking one fills every keeper rule, and editing any rule after that makes the league
 * Custom (keepers.template is dropped).
 *
 * Keeper and Dynasty leagues share the step: the one question is whether keeping a player costs
 * anything. A dynasty league keeps every player (count 0 here: rolloverRosterRule reads a count as a keeper cut), so
 * it has no draft pick template; a pick cost needs a full draft every season and a dynasty league drafts only rookies.
 */
import { keepersWithCostType } from "./keeperCost";
import { fieldAt, isObj } from "./jsonRead";
import { keeperDraftProblem, keepersWithContractMode, KEPT_NEW_LEAGUE } from "./keeperSalaryCap";
import { STANDARD_KEEPER_PICK_COST, standardKeeperCount, type DraftKind } from "./setup";

export type KeeperTemplateKey = "salary" | "pick" | "none";
/** The league types the Keepers step serves. */
export type KeepingLeagueType = "keeper" | "dynasty";

export interface KeeperTemplate {
  key: KeeperTemplateKey;
  title: string;
  /** The draft format the template needs, set with it on the setup wizard's Draft step; null = either. */
  draft: DraftKind | null;
}

export const KEEPER_TEMPLATES: readonly KeeperTemplate[] = [
  { key: "salary", title: "Salary Standard", draft: "auction" },
  { key: "pick", title: "Draft Pick Standard", draft: "snake" },
  { key: "none", title: "No Cost", draft: null },
];

const isTemplateKey = (v: unknown): v is KeeperTemplateKey => v === "salary" || v === "pick" || v === "none";

/**
 * The Keepers step's league type for a saved league type: only "dynasty" reads as a dynasty league, as
 * keeperCost.keeperLeagueTypeProblem reads it on the server; every other type keeps by count like a keeper league.
 */
export const keepingTypeOf = (leagueType: string | null | undefined): KeepingLeagueType => (leagueType === "dynasty" ? "dynasty" : "keeper");

/**
 * What "A Cost" starts on when it is picked over No Cost: a salary in a dynasty league (it has no
 * pick cost) or beside an auction, a draft pick beside a snake draft or no draft yet.
 */
export function defaultKeeperCost(leagueType: KeepingLeagueType, draft: DraftKind | null): "pick" | "salary" {
  return leagueType === "dynasty" || draft === "auction" ? "salary" : "pick";
}

/** The templates a league type offers: a dynasty league has no draft pick template. */
export function keeperTemplatesFor(leagueType: KeepingLeagueType): KeeperTemplate[] {
  return KEEPER_TEMPLATES.filter((t) => leagueType === "keeper" || t.key !== "pick");
}

/** The template a league type starts on: a keeper league's follows its draft (the Oct 26 2026 standard), a dynasty league's is No Cost. */
export function standardKeeperTemplate(leagueType: KeepingLeagueType, draft: DraftKind | null): KeeperTemplateKey {
  if (leagueType === "dynasty") return "none";
  return draft === "auction" ? "none" : "pick";
}

/**
 * The whole settings.keepers a template writes. `budget` sizes the salary template's team cap (the auction budget).
 * Keeper leagues keep STANDARD_KEEPER_COUNT; a dynasty league keeps everyone (count 0).
 */
export function keeperTemplateSettings(key: KeeperTemplateKey, ctx: { leagueType: KeepingLeagueType; budget: number }): Record<string, any> {
  const base = { count: standardKeeperCount(ctx.leagueType), prospectSpots: 0 };
  const pick = key === "pick" && ctx.leagueType === "keeper";
  const k = pick
    ? { ...keepersWithCostType(base, "pick", ctx.budget), cost: { ...STANDARD_KEEPER_PICK_COST, undrafted: { ...STANDARD_KEEPER_PICK_COST.undrafted } } }
    : keepersWithCostType(base, key === "salary" ? "salary" : "none", ctx.budget);
  return { ...k, template: pick ? "pick" : key === "salary" ? "salary" : "none" };
}

/**
 * The whole settings.keepers a Contract league starts on. It is what the old path wrote, step by step, through the same owners: a dynasty league's No Cost template,
 * its cost changed to a salary (keepersWithCostType: the salary defaults and the team salary cap, sized to the auction
 * `budget`), then Contract Mode turned on (keepersWithContractMode). It carries no template mark, as an edited league
 * carries none, and the contract knobs are the ones that switch writes (resolveContracts with no contracts saved,
 * with Rookie Deals and the Franchise Tag on).
 */
export function contractLeagueKeepers(budget: number): Record<string, any> {
  const dynasty = keeperTemplateSettings("none", { leagueType: "dynasty", budget });
  const k = keepersWithContractMode(withoutTemplate(keepersWithCostType(dynasty, "salary", budget)), budget);
  // A new contract league keeps every player: the kept model, its contract lengths and slots.
  return { ...k, contracts: { ...k.contracts, ...KEPT_NEW_LEAGUE, slotCounts: { ...KEPT_NEW_LEAGUE.slotCounts } } };
}

/**
 * Why a template's keeper cost cannot run beside the league's draft (keeperSalaryCap.keeperDraftProblem), or null.
 * League Settings, where the draft is not changed, shows such a template turned off with this reason.
 */
export function keeperTemplateDraftProblem(key: KeeperTemplateKey, ctx: { leagueType: KeepingLeagueType; budget: number }, draft: DraftKind | null): string | null {
  return keeperDraftProblem({ keepers: keeperTemplateSettings(key, ctx) }, draft);
}

/**
 * The keys the keeper engine writes into settings.keepers for itself: the season and time of the last cut and its
 * backup (Undo Keeper Cut reads it), and the release cut's season and opening.
 * `savedTeams` is each team's Save Keepers mark for the season (keeperCost.keepersSaved): a settings
 * save that dropped it would make every saved team read as never saved, and the automatic lock would wait for them.
 */
export const KEEPER_ENGINE_KEYS: readonly string[] = ["cutSeason", "cutAt", "cutBackupId", "releaseSeason", "releaseOpenedAt", "savedTeams"];
const ENGINE_KEYS = KEEPER_ENGINE_KEYS;

/**
 * settings.keepers as League Settings saves an edit over the league's saved keepers. The page sends only changed keys
 * and the settings write merges the section key by key, so a key the edit dropped (a rule a template does not set, or
 * the template mark after an edit) would stay saved: it is sent as null instead, which clears it. The engine's own
 * keys (ENGINE_KEYS) always stay as saved, so a template never reopens a cut that already ran.
 */
export function keepersOverSaved(saved: unknown, next: Record<string, unknown>): Record<string, any> {
  const was = isObj(saved) ? saved : {};
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(was)) if (!ENGINE_KEYS.includes(k)) out[k] = null;
  for (const [k, v] of Object.entries(next ?? {})) if (v !== undefined && !ENGINE_KEYS.includes(k)) out[k] = v;
  for (const k of ENGINE_KEYS) if (was[k] !== undefined) out[k] = was[k];
  return out;
}

/** The template a saved settings.keepers was made from, or null once any rule was changed after it (Custom). */
export function keeperTemplateOf(keepers: unknown): KeeperTemplateKey | null {
  const t = fieldAt(keepers, "template");
  return isTemplateKey(t) ? t : null;
}

/** settings.keepers after an edit in the editor: no longer the template it came from. */
export function withoutTemplate<T extends object>(keepers: T): T {
  if (!keepers || !("template" in keepers)) return keepers;
  const { template: _t, ...rest } = keepers as T & { template?: unknown };
  return rest as T;
}

/**Values come from the
 * settings the template writes, so a changed default changes these lines too.
 */
export function keeperTemplateLines(key: KeeperTemplateKey, ctx: { leagueType: KeepingLeagueType; budget: number; /** The league runs Contract Mode: a pickup signs at its waiver bid out of cap room (it has no FAAB budget). */ contracts?: boolean }): string[] {
  const k = keeperTemplateSettings(key, ctx);
  const who = ctx.leagueType === "dynasty" ? "Every player stays" : `${k.count} keepers per team`;
  if (key === "none") return [who, "Kept free"];
  if (key === "pick") {
    const c = k.cost ?? {};
    return [who, "A keeper costs the round he was drafted in", `${fieldAt(c, "escalation") ?? 1} round earlier each season he stays`, `Pickups cost a round ${fieldAt(c, "undrafted", "round") ?? 15} pick`, "Snake draft"];
  }
  // As the template wrote them (keeperCost.salaryKeeperDefaults).
  const tiers = (fieldAt(k.escalator, "tiers") ?? []) as { top: number; add: number }[];
  const maxRaise = fieldAt(k.escalator, "maxRaise");
  // A dynasty league's template leaves its draft alone (the wizard sets a draft only for a keeper league): its rookies
  // sign by draft round, and its startup draft prices the rest.
  const dynasty = ctx.leagueType === "dynasty";
  return [
    who,
    `${dynasty ? "Salary starts at the startup draft price, rookies by draft round" : "Salary starts at the auction price"}; ${ctx.contracts ? "pickups at the winning waiver bid" : "pickups at the FAAB bid"}`,
    `+${k.raisePct}% a season he stays${tiers.length ? `, plus ${tiers.map((t) => `${t.add}% for a top ${t.top} finish`).join(", ")}` : ""}`,
    maxRaise != null ? `No raise over ${maxRaise}% in one season` : "",
    fieldAt(k.salaryCap, "enabled") ? `$${fieldAt(k.salaryCap, "amount")} team salary cap, moves over it blocked` : "",
    dynasty ? "" : "Auction draft",
  ].filter(Boolean);
}
