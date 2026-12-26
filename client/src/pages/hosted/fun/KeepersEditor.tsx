/**
 * The Keepers editor: one scrolling page for
 * Keeper and Dynasty leagues. A row of templates first (keeperTemplates.ts), then Cost to Keep, Who Stays, How Long,
 * Draft Pick Cost or Salary with the Team Salary Cap, and the Deadline. One component for the setup wizard's Keepers
 * step and League Settings > Keepers, so both write the same settings.keepers. Picking a template writes the whole
 * settings.keepers; any other edit makes it Custom (withoutTemplate). The defaults and rules come from keeperCost.ts,
 * keeperSalaryCap.ts and keeperTemplates.ts; this file lays the fields out.
 */
import { useId, useMemo, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { AUCTION_BUDGET_LINES } from "@shared/hosted/draftSettingsSheet";
import { KeeperPreviewPanel } from "./KeeperPreview";
import { leagueDraftKind, leagueAuctionBudget, keepsEveryPlayer } from "@shared/hosted/keeperPreview";
import type { KeeperPreviewRoster } from "@shared/hosted/keeperPreview";
import type { DraftKind } from "@shared/hosted/setup";
import { PickCard, PickCards } from "./PickCard";
import { Field, Select, Toggle, Num, inputCls } from "./Sheet";
import { InfoTipButton, InfoTipText, useInfoTip } from "./InfoTip";
import { KEEPER_COUNT_MAX } from "@shared/hosted/settingsValidation";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { KEEPER_PREVIEW_ID, keepersView, keeperSections, type KeeperSection, type KeeperSectionId } from "@shared/hosted/keeperSections";
import {
  keepersWithCostType, keepersUseDraftPicks, nextFinishTier, raiseUnitMax, MAX_TIERS, COST_MODEL_LABELS, FLOOR_RULES, FLOOR_LABELS, FIRST_KEEP_RULES, FIRST_KEEP_LABELS, LATE_POLICIES, LATE_LABELS,
  FINISH_RANK_BYS, FINISH_RANK_BY_LABELS, FLAT_RAISE_MODES, FLAT_RAISE_MODE_LABELS, type KeeperSettings, type PickCostModel,
} from "@shared/hosted/keeperCost";
import { resolveSalaryCap, resolveSalarySource, resolveContracts, contractModeLockText, OVER_CAP_RULES, OVER_CAP_LABELS, defaultRoundSalary, SALARY_CAP_MAX, CONTRACT_YEARS_MAX, CUT_PENALTY_PCTS, ARBITRATION_MODES, ASSIGN_YEARS_DAYS_MAX, SLOT_COUNT_MAX, keptModel, type KeeperCostType, type ArbitrationMode } from "@shared/hosted/keeperSalaryCap";
import { ARBITRATION_MODE_LABELS, ARBITRATION_MODE_HINTS, LOCKED_NOT_ELIGIBLE } from "@shared/hosted/arbitration";
import {
  contractSlotCounts, workedOutSlotCount, slotLabel, rookieDealsLine, salaryRuleSentences, CONTRACT_MODE_LINES, KEPT_FA_AUCTION_HINT, KEPT_FIXED_LINES,
  KEPT_FLOAT_SHARES, KEPT_STATIC_RAISES, KEPT_ROOKIE_SALARIES, keptFloatShareLabel, keptStaticRaiseLabel, keptFloatExample, keptLockExample, keptCutExample,
} from "@shared/hosted/contractMode";
import { FA_AUCTION_SETTING, resolveBlindAuction } from "@shared/hosted/blindAuction";
import {
  keeperTemplatesFor, keeperTemplateSettings, keeperTemplateOf, keeperTemplateLines, keeperTemplateDraftProblem, withoutTemplate, defaultKeeperCost, keepersOverSaved, keepingTypeOf,
  type KeeperTemplateKey, type KeepingLeagueType,
} from "@shared/hosted/keeperTemplates";
import { leagueTypeLabelOf } from "@shared/hosted/leagueType";
import { AUCTION_BUDGET_MAX } from "@shared/hosted/auction";
import { titleCase } from "@shared/hosted/titleCase";
import { fmtIsoDay } from "@shared/hosted/etTime";

/** Fields side by side from 400px of editor width (one column below it, so a phone stacks them); sized by the editor's own width. */
const FIELDS = "grid gap-4 @[400px]:[grid-template-columns:repeat(auto-fill,minmax(200px,1fr))]";
const NAVY_TEXT = "text-[hsl(215_50%_22%)] dark:text-foreground";
/** A question over a row of cards ("Does keeping a player cost anything?"). */
const QUESTION = "mb-3 text-[17px] font-bold leading-snug";

/**
 * One no-limit rule for every keeper limit: a blank box is no limit and reads only "No limit". In the
 * seasons and raise limits 0 is the same as blank (the keeper engine reads 0 as none); in the three position caps 0 is
 * a real cap that keeps none.
 */
const NO_LIMIT = "No limit";
const BLANK_NO_LIMIT = "Blank = no limit.";
const CAP_HINT = "Blank = no limit. 0 keeps none.";
/** A seasons or raise limit as stored: blank and 0 are both no limit (null). */
const limitOrNone = (n: number | null) => (n != null && n > 0 ? n : null);

/** What the Keeper Cost select's picked model does, under the select. */
const MODEL_HINT: Record<Exclude<PickCostModel, "none">, string> = {
  draft_round: "Round Drafted: he costs the pick in the round he went in.",
  flat_rounds: "First Picks: each keeper costs one of the team's first picks, in order.",
  forfeit_pick: "Named Picks: each keeper gives up a pick named under Rounds Forfeited.",
};

export { KEEPER_PREVIEW_ID, keeperSections, type KeeperSection, type KeeperSectionId };

/**
 * A section: the display-face head over a 2px navy rule, its one muted line, then its fields. `only` is the one section
 * the editor was asked for (KeepersEditorProps.only): the others draw nothing, and that one draws without its head,
 * since the row that opened it names it.
 */
function Section({ id, title, help, line, only, children }: { id: KeeperSectionId; title: string; help?: SettingsHelpKey; line?: string; only?: KeeperSectionId; children: ReactNode }) {
  const tip = useInfoTip();
  const headId = useId();
  if (only && only !== id) return null;
  if (only) return <section id={id} aria-label={title} className="min-w-0">{line ? <p className="mb-3.5 text-[13px] leading-[1.45] text-muted-foreground">{line}</p> : null}{children}</section>;
  return (
    <section id={id} aria-labelledby={headId} className="min-w-0 scroll-mt-20">
      <h3 id={headId} className={`flex items-center border-b-2 border-[hsl(215_50%_22%)] pb-1 font-display text-[26px] font-normal leading-none dark:border-foreground ${NAVY_TEXT}`}>
        {title}{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}
      </h3>
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
      {line ? <p className="mb-3.5 mt-2 text-[13px] leading-[1.45] text-muted-foreground">{line}</p> : <div className="mb-3" />}
      {children}
    </section>
  );
}

/** A small head inside a section ("Where a Salary Starts"), with an InfoTip when it names a setting. */
function Sub({ first = false, help, children }: { first?: boolean; help?: SettingsHelpKey; children: string }) {
  const tip = useInfoTip();
  return (
    <div className={first ? "mb-2.5" : "mb-2.5 mt-[18px]"}>
      <div className={`flex items-center text-[13px] font-bold ${NAVY_TEXT}`}>{children}{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</div>
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
    </div>
  );
}

/** A value the editor shows but does not change here (the deadline, where a salary starts). */
function ReadOnly({ children }: { children: ReactNode }) {
  return <div className="flex min-h-10 items-center rounded-md border border-border bg-muted/60 px-3 py-2 text-sm leading-snug">{children}</div>;
}

/** Where a drafted player's salary comes from, as the keeper engine prices it (keeperPreview.startingSalary). */
function salaryStart(dynasty: boolean, draft: DraftKind | null, capOn: boolean): { line: string; hint: string } {
  if (!capOn) return { line: "The last price paid", hint: "The winning auction bid, or the FAAB bid for a pickup." };
  if (dynasty) return draft === "auction" ? { line: "Startup auction price; rookies by draft round", hint: "Rookie salaries follow Salary by Draft Round." } : { line: "By draft round", hint: "Startup and rookie picks follow Salary by Draft Round." };
  return draft === "auction" ? { line: "Their auction price", hint: "With a snake draft: Salary by Draft Round." } : { line: "By draft round", hint: "Set under Salary by Draft Round." };
}

/** What the Draft Format, Auction Budget and deadline boxes say about where each is set. */
export interface KeepersHints { draft: string; budget: string; deadline: string }

export interface KeepersEditorProps {
  /** settings.keepers as it will be saved. */
  keepers: any;
  onChange: (k: any) => void;
  /** Keeper or Dynasty. */
  leagueType: KeepingLeagueType;
  /** The league's draft; null when none is made (the wizard's rosters by hand, or a draft decided later). */
  draft: DraftKind | null;
  /** The setup wizard sets the draft type here too; League Settings shows it only. */
  onDraft?: (d: DraftKind) => void;
  /** The wizard's (keepersFieldHints) or LEAGUE_KEEPERS_HINTS. */
  hints: KeepersHints;
  /** The auction budget: what a new cap starts at, and what kept salaries come off without a cap. */
  budget: number;
  /** The wizard edits an auction's budget here, beside the cap when it is on; League Settings sends it to the startup auction. */
  onBudget?: (n: number) => void;
  /** Under the Auction Budget box: League Settings' Save Budget button and its result. */
  budgetAction?: ReactNode;
  /** League Settings: each team, for the per-team cap change. */
  teams?: { id: string; name: string }[];
  /** The league's keeper deadline (settings.calendar.keeperDeadline, ISO), shown here and set on the calendar. */
  deadline: string;
  /** A template picked. The wizard also sets the draft it needs; without it the template's settings.keepers is written. */
  onTemplate?: (key: KeeperTemplateKey) => void;
  /** The league's team count, which sizes the contract slots (12 when not given). */
  teamCount?: number;
  /**
   * League Settings: Contract Mode was chosen when the league was created, so it shows as a read-only
   * line. The setup wizard leaves it out: there a contract league is the Contract league type, picked on Basics, and the Contracts section opens straight on the contract settings.
   */
  contractModeLocked?: boolean;
  /**
   * One section alone, without its head or the template row (the setup wizard, Nov 18 2026: each section is a row of
   * the Keepers step and opens there, and the templates are the step's cards). Every section otherwise.
   */
  only?: KeeperSectionId;
}

export function KeepersEditor({ keepers, onChange, leagueType, draft, onDraft, hints, budget, onBudget, budgetAction, teams, deadline, onTemplate, teamCount, contractModeLocked = false, only }: KeepersEditorProps) {
  const k = keepers ?? {};
  const v = keepersView(leagueType, k);
  const rules: KeeperSettings = v.rules;
  const cost = v.cost;
  const dynasty = leagueType === "dynasty";
  const sc = resolveSalaryCap({ keepers: k });
  const src = resolveSalarySource({ keepers: k });
  // Any edit but a template makes the league Custom.
  const set = (patch: Record<string, any>) => onChange(withoutTemplate({ ...k, ...patch }));
  const setCostType = (type: KeeperCostType) => onChange(withoutTemplate(keepersWithCostType(k, type, budget)));
  const setCap = (patch: Record<string, any>) => set({ salaryCap: { ...sc, ...(k.salaryCap ?? {}), ...patch } });
  const setCost = (patch: Record<string, any>) => set({ cost: { ...(k.cost ?? {}), ...patch } });
  const setCount = (n: number) => set({ count: n, ...(rules.prospectSpots > n ? { prospectSpots: Math.max(0, n) } : {}) });
  const pct = rules.escalator.tierUnit === "percent";
  const limitPct = rules.escalator.maxRaiseUnit === "percent";
  // The saved tiers as typed (a tier at 0 stays on screen; the engine skips it).
  const tiers: { top: number; add: number }[] = Array.isArray(k.escalator?.tiers) ? k.escalator.tiers.map((t: any) => ({ top: Number(t?.top) || 0, add: Number(t?.add) || 0 })) : rules.escalator.tiers;
  const setEsc = (patch: Record<string, any>) => set({ escalator: { ...rules.escalator, tiers, ...patch } });
  const lastTop = tiers[tiers.length - 1]?.top ?? 0;
  // Templates: the type's own (no draft pick template in a dynasty league), each described by what it sets.
  const ctx = { leagueType, budget, contracts: v.contracts };
  const templates = keeperTemplatesFor(leagueType);
  const picked = keeperTemplateOf(k);
  const pickTemplate = (key: KeeperTemplateKey) => (onTemplate ? onTemplate(key) : onChange(keeperTemplateSettings(key, ctx)));
  // League Settings, where the draft is not changed: a template whose cost the league's draft cannot run is off.
  const blocked = (key: KeeperTemplateKey) => (onDraft ? null : keeperTemplateDraftProblem(key, ctx, draft));
  const start = salaryStart(dynasty, draft, sc.enabled);
  // Pickup Salary: asked in a cap league, and in a league without a cap while Salary Stays All Season is on, where A Set
  // Salary starts a pickup's price (keeperSalaryCap.noCapPickupSalary).
  const pickupField = <Field label="Pickup Salary" help="pickupSalary" className="min-w-0"><Select value={src.pickup} onChange={(p) => set({ salarySource: { ...src, pickup: p } })}><option value="faab">The FAAB Bid</option><option value="flat">A Set Salary</option></Select></Field>;
  const pickupAmountField = <Field label={SETTINGS_HELP.pickupSalaryAmount.label} help="pickupSalaryAmount" className="min-w-0"><Num value={src.pickupSalary} max={100000} onChange={(n) => set({ salarySource: { ...src, pickupSalary: n } })} /></Field>;
  const draftLabel = dynasty ? "Startup Draft Format" : SETTINGS_HELP.keeperDraftType.label;
  const dynastyKeepsAll = dynasty && rules.count === 0;
  // Keepers Use Draft Picks: asked of a No Cost league that keeps a number of players. Unset is Yes.
  const usePicks = keepersUseDraftPicks({ keepers: k });
  // A dynasty league that keeps every player keeps its salaries on the team cap (keeperLeagueTypeProblem): the switch
  // stays on once it is on. A dynasty league with a keeper count prices its keepers like a keeper league.
  const contractsOn = v.contracts;
  const cs = resolveContracts({ keepers: k });
  // The every-player-kept model: its own knobs and read-backs in place of the classic salary rules.
  const kept = keptModel({ keepers: k });
  const setContracts = (patch: Record<string, any>) => set({ contracts: { ...cs, ...(k.contracts ?? {}), ...patch } });
  // Contract Slots per Team: a box for each deal length from the longest down to 2 years. A blank box is the count
  // worked out from the league's size (the placeholder shows it); the commissioner's own count is saved for that length only.
  const leagueTeams = teamCount ?? teams?.length ?? 12;
  const slots = contractSlotCounts(cs.maxYears, leagueTeams, cs.slotCounts).filter((x) => x.count != null);
  const setSlotCount = (years: number, n: number | null) => {
    const next: Record<number, number> = { ...cs.slotCounts };
    if (n == null) delete next[years]; else next[years] = n;
    setContracts({ slotCounts: next });
  };
  const capLocked = (dynastyKeepsAll && sc.enabled) || contractsOn;
  const capHint = contractsOn ? CONTRACT_MODE_LINES.cap : dynastyKeepsAll ? "A dynasty league that keeps every player keeps its salaries on the team salary cap. Over the Cap: Shown Only sets no limit." : sc.enabled ? "On: every rostered player's salary counts against the cap." : "Off: no team limit on salaries.";
  // With the cap off: beside an auction, kept salaries come off next year's budget; a dynasty league shows its salaries with no limit.
  const capOffNote = sc.enabled ? null : dynasty ? "Salaries rise and show on every roster, with no team limit." : draft === "auction" ? "Kept salaries come off next year's auction budget, and that budget is the only limit." : null;
  return (
    // The editor lays out by its own width, not the window's: beside the preview it can be narrow on a wide screen.
    <div className="@container grid min-w-0 gap-[30px]">
      {!only && <div>
        <p className={QUESTION}>Start From a Template</p>
        <PickCards label="Start From a Template" cols={templates.length >= 3 ? 3 : 2}>
          {templates.map((t) => {
            const why = blocked(t.key);
            return <PickCard key={t.key} on={picked === t.key} title={t.title} desc={`${keeperTemplateLines(t.key, ctx).join(". ")}.`} note={why ?? undefined} disabled={!!why} onClick={() => pickTemplate(t.key)} />;
          })}
        </PickCards>
        {picked == null && <p className="mt-2 text-[13px] text-muted-foreground">Custom. Pick a template to start over.</p>}
      </div>}

      <Section only={only} id="keepers-cost" title="Cost to Keep" help="keeperCostChoice" line="The same choice for Keeper and Dynasty leagues.">
        <p className={QUESTION}>Does keeping a player cost anything?</p>
        <PickCards label="Does keeping a player cost anything?">
          <PickCard on={cost === "none"} title="No Cost" desc={dynastyKeepsAll ? "Every player stays free. The standard dynasty league." : usePicks ? "Keepers stay free. In a snake draft each one takes one of the team's picks, starting from its last." : "Keepers stay free and use no draft picks."} onClick={() => setCostType("none")} />
          <PickCard on={cost !== "none"} title="A Cost" desc="A team pays to keep a player: a draft pick or a salary that rises each season he stays." onClick={() => setCostType(defaultKeeperCost(leagueType, draft))} />
        </PickCards>
        {cost === "none" && rules.count > 0 && (
          <div className="mt-[18px] max-w-[300px]">
            <Field label={SETTINGS_HELP.keepersUseDraftPicks.label} help="keepersUseDraftPicks" hint={usePicks ? "Each keeper takes one of his team's picks, starting from its last." : "Keepers stay on their rosters outside the draft. Every pick is a new player."} className="min-w-0">
              <Select value={usePicks ? "yes" : "no"} onChange={(x) => set({ usePicks: x === "yes" })}><option value="yes">Yes</option><option value="no">No</option></Select>
            </Field>
          </div>
        )}
        {cost !== "none" && <>
          <p className={`${QUESTION} mt-[22px]`}>Paid with</p>
          <PickCards label="Paid With">
            <PickCard on={cost === "pick"} disabled={dynasty} title="A Draft Pick" desc={dynasty ? "Needs a full draft every season. A dynasty league drafts only rookies." : "Set by draft position: he costs the round he went in, moving earlier each season he stays."} onClick={() => setCostType("pick")} />
            <PickCard on={cost === "salary"} title="A Salary" desc="A price that rises each season he stays. Opens the yearly raise and the team salary cap." onClick={() => setCostType("salary")} />
          </PickCards>
        </>}
        <div className="mt-[18px] max-w-[300px]">
          <Field label={draftLabel} help="keeperDraftType" hint={hints.draft} className="min-w-0">
            {/* No draft made: the one value it can be, not a snake it would turn into an auction. */}
            <Select value={draft ?? "none"} disabled={!draft || !onDraft} onChange={(d) => onDraft?.(d as DraftKind)} className="disabled:text-foreground">{draft
              ? <><option value="auction">Auction</option><option value="snake">Snake</option></>
              : <option value="none">No draft</option>}</Select>
          </Field>
        </div>
      </Section>

      {cost === "salary" && (
        <Section only={only} id="keepers-contracts" title="Contracts" line={contractModeLocked ? CONTRACT_MODE_LINES.section : undefined}>
          {/* Contract Mode is never a switch: the setup wizard picks it as the Contract league type on
              Basics (keeperSalaryCap.keepersWithContractMode writes what the switch here wrote), so this says how the
              contracts work, or where a contract league is picked. League Settings shows the league's own line.
              */}
          {contractModeLocked
            ? <Field as="div" label="Contract Mode" help="contractMode" className="min-w-0"><ReadOnly>{contractModeLockText({ keepers: k })}</ReadOnly></Field>
            : <p className="text-[13px] leading-[1.45] text-muted-foreground">{contractsOn ? CONTRACT_MODE_LINES.byType : CONTRACT_MODE_LINES.pickType}</p>}
          {contractsOn && <>
            {draft === "snake" && <div className="mt-2.5 rounded-lg bg-[hsl(42_95%_94%)] px-3 py-2.5 text-[13px] leading-[1.45] dark:bg-amber-950/40">{CONTRACT_MODE_LINES.auctionOnly}</div>}
            <div className={`${FIELDS} mt-3`}>
              <Field label="Longest Contract" hint={CONTRACT_MODE_LINES.longest} className="min-w-0">
                <Select value={String(cs.maxYears)} onChange={(y) => setContracts({ maxYears: Number(y) })}>{Array.from({ length: CONTRACT_YEARS_MAX }, (_, i) => i + 1).map((y) => <option key={y} value={y}>{y === 1 ? "1 Year" : `${y} Years`}</option>)}</Select>
              </Field>
              <Field label={kept ? "Cutting a Locked Player" : "Cut Penalty"} hint={kept ? keptCutExample({ keepers: k }, cs.cutPenaltyPct) : CONTRACT_MODE_LINES.cutPenalty} className="min-w-0">
                <Select value={String(cs.cutPenaltyPct)} onChange={(p) => setContracts({ cutPenaltyPct: Number(p) })}>{CUT_PENALTY_PCTS.map((p) => <option key={p} value={p}>{`${p}% per Season Left`}</option>)}</Select>
              </Field>
              <Field label="Days to Assign Years" hint={CONTRACT_MODE_LINES.assignYears} className="min-w-0">
                <Num value={cs.assignYearsDays} min={1} max={ASSIGN_YEARS_DAYS_MAX} suf="Days" onChange={(n) => setContracts({ assignYearsDays: n })} />
              </Field>
            </div>
            {kept && <div className={`${FIELDS} mt-3`}>
              <Field label="Floating Raise" hint={`At each rollover a floating salary rises by this share of what he out-earned it by, rounded up, and never goes down. ${keptFloatExample({ keepers: k }, cs.floatSharePct)}`} className="min-w-0">
                <Select value={String(cs.floatSharePct)} onChange={(p) => setContracts({ floatSharePct: Number(p) })}>{[...new Set([...KEPT_FLOAT_SHARES, cs.floatSharePct])].map((p) => <option key={p} value={p}>{keptFloatShareLabel(p)}</option>)}</Select>
              </Field>
              <Field label="Yearly Raise" hint={`What a locked salary rises by every season of the contract, whatever he earns. ${keptLockExample({ keepers: k }, cs.staticRaisePct)}`} className="min-w-0">
                <Select value={String(cs.staticRaisePct)} onChange={(p) => setContracts({ staticRaisePct: Number(p) })}>{[...new Set([...KEPT_STATIC_RAISES, cs.staticRaisePct])].map((p) => <option key={p} value={p}>{keptStaticRaiseLabel(p)}</option>)}</Select>
              </Field>
              <Field label="Rookie First Season Up" hint="A drafted prospect's salary his first season out of the Minors." className="min-w-0">
                <Select value={String(cs.rookieSalary)} onChange={(d) => setContracts({ rookieSalary: Number(d) })}>{[...new Set([...KEPT_ROOKIE_SALARIES, cs.rookieSalary])].map((d) => <option key={d} value={d}>{`$${d}`}</option>)}</Select>
              </Field>
            </div>}
            {slots.length > 0 && <>
              <Sub>Contract Slots per Team</Sub>
              <p className="-mt-1 mb-2.5 text-[13px] leading-[1.45] text-muted-foreground">{CONTRACT_MODE_LINES.slots} 1-Year Deals have no limit.</p>
              <div className={FIELDS}>
                {slots.map((x) => (
                  <Field key={x.years} label={slotLabel(x.years)} className="min-w-0">
                    <Num value={cs.slotCounts[x.years] ?? null} nullable placeholder={String(workedOutSlotCount(x.years, leagueTeams))} min={0} max={SLOT_COUNT_MAX} onChange={(n) => setSlotCount(x.years, n)} />
                  </Field>
                ))}
              </div>
            </>}
            {/* The yearly Free-Agent Auction's format (contract rules v2, rule 13): Blind Daily unless the commissioner picks Live. */}
            <div className={`${FIELDS} mt-3`}>
              <Field label={FA_AUCTION_SETTING.label} hint={(kept ? KEPT_FA_AUCTION_HINT : FA_AUCTION_SETTING.hint)[resolveBlindAuction({ keepers: k }).mode]} className="col-span-full min-w-0">
                <Select value={resolveBlindAuction({ keepers: k }).mode} onChange={(mode) => setContracts({ faAuction: mode })}>{FA_AUCTION_SETTING.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
              </Field>
            </div>
            <div className="mt-3"><Toggle variant="plain" label="Projected Values on Contracts" hint={CONTRACT_MODE_LINES.values} checked={cs.showValues} onChange={(on) => setContracts({ showValues: on })} /></div>
            <div className="mt-3"><Toggle variant="plain" label="Franchise Tag" hint={cs.tags ? CONTRACT_MODE_LINES.tagsOn : CONTRACT_MODE_LINES.tagsOff} checked={cs.tags} onChange={(on) => setContracts({ tags: on })} /></div>
            {/* Not a choice: a contract league signs its drafted prospects to rookie deals. */}
            {/* How salaries change and the rookie deals are set when the league is created, in the setup
                wizard's Contracts step; each contract keeps the rules it signed under. Here they are read back.
                */}
            {kept ? <>
              {/* The rules the kept model fixes, read back in the setup wizard's words. */}
              <div className="mt-3"><Field as="div" label="Who Is Kept" className="min-w-0"><ReadOnly>{KEPT_FIXED_LINES.whoKept}</ReadOnly></Field></div>
              <div className="mt-3"><Field as="div" label="Floating Players" className="min-w-0"><ReadOnly>{KEPT_FIXED_LINES.floating}</ReadOnly></Field></div>
              <div className="mt-3"><Field as="div" label="Contract Price" className="min-w-0"><ReadOnly>{KEPT_FIXED_LINES.price}</ReadOnly></Field></div>
              <div className="mt-3"><Field as="div" label="Rookies" className="min-w-0"><ReadOnly>{KEPT_FIXED_LINES.rookies}</ReadOnly></Field></div>
              <div className="mt-3"><Field as="div" label="A Traded Player" className="min-w-0"><ReadOnly>{KEPT_FIXED_LINES.trades}</ReadOnly></Field></div>
            </> : <>
              <div className="mt-3"><Field as="div" label="How Salaries Change" className="min-w-0"><ReadOnly>{salaryRuleSentences({ keepers: k }).join(" ")}</ReadOnly></Field></div>
              <div className="mt-3"><Field as="div" label="Rookie Deals" className="min-w-0"><ReadOnly>{rookieDealsLine({ keepers: k })}</ReadOnly></Field></div>
            </>}
            {/* Step 2b (D13): each off by default, each editable after the league is created. */}
            <div className={`${FIELDS} mt-3`}>
              <Field label="Arbitration" hint={`${CONTRACT_MODE_LINES.arbitration} ${ARBITRATION_MODE_HINTS[cs.arbitration.mode]}`} className="col-span-full min-w-0">
                <Select value={cs.arbitration.mode} onChange={(mode) => setContracts({ arbitration: { ...cs.arbitration, mode: mode as ArbitrationMode } })}>{ARBITRATION_MODES.map((m) => <option key={m} value={m}>{ARBITRATION_MODE_LABELS[m]}</option>)}</Select>
              </Field>
              {cs.arbitration.mode !== "off" && cs.arbitration.mode !== "commissioner" && <>
                <Field label="Arbitration Budget" hint="Dollars each team spreads over other teams' players." className="min-w-0"><Num value={cs.arbitration.budgetPerTeam} min={1} max={1000} pre="$" onChange={(n) => setContracts({ arbitration: { ...cs.arbitration, budgetPerTeam: n } })} /></Field>
                {cs.arbitration.mode === "allocation" && <>
                  <Field label="Least per Team" hint="The least a team must put on each other team's players." className="min-w-0"><Num value={cs.arbitration.minPerTeam} min={0} max={1000} pre="$" onChange={(n) => setContracts({ arbitration: { ...cs.arbitration, minPerTeam: n } })} /></Field>
                  <Field label="Most per Team" hint="The most a team may put on one other team's players. 0 is no limit." className="min-w-0"><Num value={cs.arbitration.maxPerTeam} min={0} max={1000} pre="$" onChange={(n) => setContracts({ arbitration: { ...cs.arbitration, maxPerTeam: n } })} /></Field>
                </>}
                <Field label="Most per Player" hint="The most one team may put on one player. 0 is no limit." className="min-w-0"><Num value={cs.arbitration.maxPerPlayer} min={0} max={1000} pre="$" onChange={(n) => setContracts({ arbitration: { ...cs.arbitration, maxPerPlayer: n } })} /></Field>
              </>}
              {cs.arbitration.mode !== "off" && <>
                <Field label="Raise Limit" hint="The largest raise, as a percent of his salary. 0 is no limit." className="min-w-0"><Num value={cs.arbitration.raiseCapPct} min={0} max={1000} suf="%" onChange={(n) => setContracts({ arbitration: { ...cs.arbitration, raiseCapPct: n } })} /></Field>
                <Field label="Raise Limit in Dollars" hint="The largest raise in dollars. 0 is no limit." className="min-w-0"><Num value={cs.arbitration.raiseCapAmount} min={0} max={SALARY_CAP_MAX} pre="$" onChange={(n) => setContracts({ arbitration: { ...cs.arbitration, raiseCapAmount: n } })} /></Field>
              </>}
            </div>
            {kept && cs.arbitration.mode !== "off" && <div className="mt-3"><Toggle variant="plain" label="Players on Contracts Can Be Raised in Arbitration" hint={cs.arbitration.lockedEligible !== false ? "On: arbitration can go on any other team's player, floating, locked into a contract or on a Franchise Tag." : `Off: ${LOCKED_NOT_ELIGIBLE}`} checked={cs.arbitration.lockedEligible !== false} onChange={(on) => setContracts({ arbitration: { ...cs.arbitration, lockedEligible: on } })} /></div>}
            <div className="mt-3"><Toggle variant="plain" label="Cap Loans" hint={cs.capLoans ? CONTRACT_MODE_LINES.capLoansOn : CONTRACT_MODE_LINES.capLoansOff} checked={cs.capLoans} onChange={(on) => setContracts({ capLoans: on })} /></div>
            <div className="mt-3"><Toggle variant="plain" label="Retained Salary in Trades" hint={cs.retained.enabled ? CONTRACT_MODE_LINES.retainedOn : CONTRACT_MODE_LINES.retainedOff} checked={cs.retained.enabled} onChange={(on) => setContracts({ retained: { ...cs.retained, enabled: on } })} /></div>
            {cs.retained.enabled && <div className={`${FIELDS} mt-3`}>
              <Field label="Most Salary Kept" hint={CONTRACT_MODE_LINES.retainedPct} className="min-w-0"><Num value={cs.retained.maxPct} min={1} max={100} suf="%" onChange={(n) => setContracts({ retained: { ...cs.retained, maxPct: n } })} /></Field>
              <Field label="Seasons Kept" hint={CONTRACT_MODE_LINES.retainedSeasons} className="min-w-0">
                <Select value={String(cs.retained.seasons)} onChange={(n) => setContracts({ retained: { ...cs.retained, seasons: Number(n) } })}>{[0, ...Array.from({ length: CONTRACT_YEARS_MAX }, (_, i) => i + 1)].map((n) => <option key={n} value={n}>{n === 0 ? "The Rest of His Deal" : n === 1 ? "Up to 1 Season" : `Up to ${n} Seasons`}</option>)}</Select>
              </Field>
            </div>}
          </>}
        </Section>
      )}

      {!contractsOn && <Section only={only} id="keepers-who" title="Who Stays" line={dynastyKeepsAll ? "A dynasty league keeps every player unless you set a number." : "How many players each team keeps, and which kinds."}>
        <div className={FIELDS}>
          {/* A dynasty league keeps everyone with no count; a count makes it declare keepers. */}
          <Field label="Keepers per Team" help="keepersPerTeam" hint={dynasty ? "Blank keeps every player. A number makes managers pick their keepers by the deadline." : undefined} className="min-w-0">
            {dynasty
              ? <Num value={rules.count > 0 ? rules.count : null} nullable placeholder="All" min={0} max={KEEPER_COUNT_MAX} onChange={(n) => setCount(n ?? 0)} />
              : <Num value={rules.count} min={0} max={KEEPER_COUNT_MAX} onChange={setCount} />}
          </Field>
          {v.declares && <>
            <Field label="Minimum Keepers" help="keeperMinimum" hint="At the deadline, a team under it is filled with its best players by value." className="min-w-0"><Num value={rules.min} max={rules.count} onChange={(n) => set({ min: n })} /></Field>
            <Field label={SETTINGS_HELP.prospectSpots.label} help="prospectSpots" hint="Only a prospect or rookie can fill them. They count inside the total." className="min-w-0"><Num value={rules.prospectSpots} max={rules.count} onChange={(n) => set({ prospectSpots: n })} /></Field>
            {/* A cap of 0 is a real cap (none kept), as stored leagues mean it and the engine enforces it; blank is no limit. */}
            <Field label="Most Hitters Kept" help="keeperMaxHitters" hint={CAP_HINT} className="min-w-0"><Num value={rules.caps.hitters} nullable placeholder={NO_LIMIT} min={0} max={60} onChange={(n) => set({ caps: { ...rules.caps, hitters: n } })} /></Field>
            <Field label="Most Pitchers Kept" help="keeperMaxPitchers" hint={CAP_HINT} className="min-w-0"><Num value={rules.caps.pitchers} nullable placeholder={NO_LIMIT} min={0} max={60} onChange={(n) => set({ caps: { ...rules.caps, pitchers: n } })} /></Field>
            <Field label={SETTINGS_HELP.keeperMaxMinors.label} help="keeperMaxMinors" hint={CAP_HINT} className="min-w-0"><Num value={rules.caps.minors} nullable placeholder={NO_LIMIT} min={0} max={60} onChange={(n) => set({ caps: { ...rules.caps, minors: n } })} /></Field>
          </>}
        </div>
        {v.declares && <div className="mt-4"><Toggle variant="rule" label={SETTINGS_HELP.minorsKeepFree.label} help="minorsKeepFree" hint="A player in a Minors spot stays without using a keeper spot." checked={rules.minorsFree} onChange={(on) => set({ minorsFree: on })} /></div>}
        {v.declares && <div className="mt-4"><Toggle variant="rule" label={SETTINGS_HELP.minorsKeepExempt.label} help="minorsKeepExempt" hint="A player kept from a Minors spot takes no raise and no seasons limit. His seasons kept start once he is kept from the active roster." checked={rules.minorsExempt} onChange={(on) => set({ minorsExempt: on })} /></div>}
      </Section>}

      {v.declares && (
        <Section only={only} id="keepers-long" title="How Long" line="How many seasons one player can stay.">
          <div className={FIELDS}>
            <Field label="Most Seasons in a Row" help="keeperMaxConsecutive" hint={`Then he goes back to the draft. ${BLANK_NO_LIMIT}`} className="min-w-0"><Num value={rules.years.maxConsecutive} nullable placeholder={NO_LIMIT} min={0} max={10} suf="seasons" onChange={(n) => set({ years: { ...rules.years, maxConsecutive: limitOrNone(n) } })} /></Field>
            <Field label="Most Seasons in All" help="keeperMaxTotal" hint={BLANK_NO_LIMIT} className="min-w-0"><Num value={rules.years.maxTotal} nullable placeholder={NO_LIMIT} min={0} max={30} onChange={(n) => set({ years: { ...rules.years, maxTotal: limitOrNone(n) } })} /></Field>
          </div>
        </Section>
      )}

      {cost === "pick" && (
        <Section only={only} id="keepers-pick" title="Draft Pick Cost" line="Set by draft position. The Keeper Preview shows the round each player costs.">
          <div className={FIELDS}>
            <Field label={SETTINGS_HELP.keeperCost.label} help="keeperCost" hint={rules.cost.model === "none" ? undefined : MODEL_HINT[rules.cost.model]} className="min-w-0"><Select value={rules.cost.model} onChange={(m) => setCost({ model: m, ...(m === "forfeit_pick" && !rules.cost.rounds.length ? { rounds: [2] } : {}) })}>{(["draft_round", "flat_rounds", "forfeit_pick"] as const).map((m) => <option key={m} value={m}>{titleCase(COST_MODEL_LABELS[m])}</option>)}</Select></Field>
            <Field label="Rounds Earlier Each Season" help="keeperPickEscalation" hint="0 keeps him at the same round every season." className="min-w-0"><Num value={rules.cost.escalation} min={0} max={5} onChange={(n) => setCost({ escalation: n })} /></Field>
            {/* Only where the round moves at all: at 0 rounds a season both options charge the same round. */}
            {rules.cost.model === "draft_round" && rules.cost.escalation > 0 && <Field label={SETTINGS_HELP.keeperFirstKeep.label} help="keeperFirstKeep" hint={rules.cost.firstKeep === "earlier" ? "The move earlier starts with his first keep." : "The move earlier starts with his second keep."} className="min-w-0"><Select value={rules.cost.firstKeep} onChange={(x) => setCost({ firstKeep: x })}>{FIRST_KEEP_RULES.map((x) => <option key={x} value={x}>{FIRST_KEEP_LABELS[x]}</option>)}</Select></Field>}
            <Field label="Pickups Cost Round" help="keeperPickupRound" hint="For a waiver or free-agent pickup." className="min-w-0"><Num value={rules.cost.undrafted.round ?? 15} min={1} max={30} pre="Rd" onChange={(n) => setCost({ undrafted: { kind: "fixed", round: Math.max(1, n) } })} /></Field>
            {rules.cost.model === "draft_round" && <Field label="Past the First Round" help="keeperPastFirstRound" className="min-w-0"><Select value={rules.cost.floor} onChange={(f) => setCost({ floor: f })}>{FLOOR_RULES.map((f) => <option key={f} value={f}>{titleCase(FLOOR_LABELS[f])}</option>)}</Select></Field>}
            {rules.cost.model === "draft_round" && <Field label="Two Keepers in One Round" help="keeperSameRound" className="min-w-0"><Select value={rules.cost.collision} onChange={(x) => setCost({ collision: x })}><option value="earlier">Move to the Next Earlier Round</option><option value="later">Move to the Next Later Round</option></Select></Field>}
            {/* Keyed by the saved rounds, so a template or a reset shows them again instead of the text last typed. */}
            {rules.cost.model === "forfeit_pick" && <Field label="Rounds Forfeited" help="keeperRoundsForfeited" hint="In declaration order, for example 2, 5, 8." className="min-w-0"><input key={rules.cost.rounds.join(",")} defaultValue={rules.cost.rounds.join(", ")} onBlur={(e) => setCost({ rounds: e.target.value.split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 60) })} className={inputCls} /></Field>}
          </div>
        </Section>
      )}

      {cost === "salary" && (
        <Section only={only} id="keepers-salary" title="Salary" line={contractsOn ? CONTRACT_MODE_LINES.salary : `Where a salary starts and how it rises each season he stays. ${pct && limitPct ? "All raises are a percent of last season's salary, rounded to whole dollars, at least $1." : "The yearly raise is a percent of last season's salary. This league's finish raises and season limit are in dollars."}`}>
          <Sub first>Where a Salary Starts</Sub>
          <div className={FIELDS}>
            <Field as="div" label="Drafted Players" hint={start.hint} className="min-w-0"><ReadOnly>{start.line}</ReadOnly></Field>
            {/* A pickup's salary source and the round table price players on the team cap (keeperSalaryCap.pickupSalaryFor, roundSalaryFor). */}
            {sc.enabled && <>
              {/* A contract league's claim signs at its bid and a cleared free agent at the lowest salary (the line over this section says so), so its Pickup Salary is not asked. */}
              {!contractsOn && <>{pickupField}
              {src.pickup === "faab"
                ? <Field label="FAAB-to-Salary Ratio" help="faabToCapRatio" hint="A winning bid signs for the bid times this, at least $1." className="min-w-0"><Num value={src.faabRatio} min={0.05} max={100} decimals={2} fallback={1} onChange={(n) => set({ salarySource: { ...src, faabRatio: n } })} /></Field>
                : pickupAmountField}
              </>}
              {/* A dynasty league's rookie draft goes by round even after a startup auction. */}
              {(draft !== "auction" || dynasty) && <Field label="Salary by Draft Round" help="salaryByRound" hint={`round:salary pairs. Rounds left out use the standard scale (round 1 $${defaultRoundSalary(1, sc.amount)}).`} className="col-span-full min-w-0"><input key={JSON.stringify(src.roundTable)} defaultValue={Object.entries(src.roundTable).map(([r, n]) => `${r}:${n}`).join(", ")} onBlur={(e) => { const t: Record<string, number> = {}; for (const part of e.target.value.split(",")) { const [r, n] = part.split(":").map((x) => Number(x.trim())); if (Number.isInteger(r) && r >= 1 && r <= 60 && Number.isFinite(n) && n >= 0) t[String(r)] = n; } set({ salarySource: { ...src, roundTable: t } }); }} placeholder="1:45, 2:38, 3:32" className={inputCls} /></Field>}
            </>}
            {!sc.enabled && !contractsOn && src.keepSeasonSalary && <>{pickupField}{src.pickup === "flat" && pickupAmountField}</>}
          </div>
          {!contractsOn && <div className="mt-4"><Toggle variant="rule" label={SETTINGS_HELP.keepSeasonSalary.label} help="keepSeasonSalary" hint="A player dropped and picked up again this season signs for the salary he had. A player nobody held this season takes the pickup salary." checked={src.keepSeasonSalary} onChange={(on) => set({ salarySource: { ...src, keepSeasonSalary: on } })} /></div>}

          {!contractsOn && <>
          <Sub>Yearly Raise</Sub>
          <div className={FIELDS}>
            <Field label={SETTINGS_HELP.keeperRaisePct.label} help="keeperRaisePct" className="min-w-0"><Num value={rules.raisePct} min={0} max={100} suf="%" onChange={(n) => set({ raisePct: n })} /></Field>
            <Field label={SETTINGS_HELP.keeperMaxRaise.label} help="keeperMaxRaise" hint={BLANK_NO_LIMIT} className="min-w-0"><Num value={rules.escalator.maxRaise} nullable placeholder={NO_LIMIT} min={0} max={raiseUnitMax(rules.escalator.maxRaiseUnit)} pre={limitPct ? undefined : "$"} suf={limitPct ? "%" : undefined} onChange={(n) => setEsc({ maxRaise: limitOrNone(n) })} /></Field>
            <Field label={SETTINGS_HELP.keeperRaiseFlat.label} help="keeperRaiseFlat" className="min-w-0"><Num value={rules.raiseFlat} min={0} max={100} pre="$" onChange={(n) => set({ raiseFlat: n })} /></Field>
            <Field label={SETTINGS_HELP.keeperRaiseFlatMode.label} help="keeperRaiseFlatMode" className="min-w-0"><Select value={rules.raiseFlatMode} onChange={(m) => set({ raiseFlatMode: m })}>{FLAT_RAISE_MODES.map((m) => <option key={m} value={m}>{titleCase(FLAT_RAISE_MODE_LABELS[m])}</option>)}</Select></Field>
            {/* Blank is off (null); keyed by the saved list, so a template or a reset shows it again. */}
            <Field label={SETTINGS_HELP.keeperInflation.label} help="keeperInflation" hint="For example 10, 20, 35: first keep +10%, second +20%, third and later +35%. Replaces the yearly raise." className="col-span-full min-w-0">
              <input key={(rules.inflation ?? []).join(",")} defaultValue={(rules.inflation ?? []).join(", ")} placeholder="Off" onBlur={(e) => { const list = e.target.value.split(/[\s,]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 500).slice(0, 30); set({ inflation: list.length ? list : null }); }} className={inputCls} />
            </Field>
          </div>

          <Sub help="keeperFinishRaise">Finish Raises</Sub>
          {tiers.length > 0 && (
            <div className="grid grid-cols-3 gap-2.5">
              {tiers.map((t, i) => (
                <Field key={`${t.top}-${i}`} label={`Top ${t.top} Finish`} className="min-w-0"><Num value={t.add} min={0} max={raiseUnitMax(rules.escalator.tierUnit)} pre={pct ? "+" : "+$"} suf={pct ? "%" : undefined} onChange={(n) => setEsc({ tiers: tiers.map((x, j) => (j === i ? { ...x, add: n } : x)) })} /></Field>
              ))}
            </div>
          )}
          {tiers.length < MAX_TIERS && lastTop < 1000 && (
            <div className="mb-4 mt-2"><button type="button" onClick={() => setEsc({ tiers: [...tiers, nextFinishTier(tiers, rules.escalator.tierUnit)] })} className="text-[13px] font-bold text-primary hover:underline">+ Add a Finish Tier</button></div>
          )}
          <div className={FIELDS}>
            <Field label={SETTINGS_HELP.keeperFinishRankBy.label} help="keeperFinishRankBy" className="min-w-0"><Select value={rules.escalator.rankBy} onChange={(x) => setEsc({ rankBy: x })}>{FINISH_RANK_BYS.map((r) => <option key={r} value={r}>{titleCase(FINISH_RANK_BY_LABELS[r])}</option>)}</Select></Field>
            <Field label={SETTINGS_HELP.keeperMarketCorrection.label} help="keeperMarketCorrection" hint="A kept salary moves at least this far toward last season's $ Earned." className="min-w-0"><Num value={rules.escalator.market} nullable placeholder="Off" min={1} max={100} suf="%" onChange={(n) => setEsc({ market: n })} /></Field>
          </div>
          </>}
        </Section>
      )}

      {cost === "salary" && (
        <Section only={only} id="keepers-cap" title="Team Salary Cap" line={dynastyKeepsAll ? undefined : "Optional. With it on, every rostered player's salary counts against it."}>
          {/* No frame around the cap (W113): the switch row shows its state and the fields follow it. */}
          <Toggle variant="plain" label="Team Salary Cap" hint={capHint} checked={sc.enabled} disabled={capLocked} onChange={(on) => setCap({ enabled: on, ...(!k.salaryCap ? { amount: budget } : {}) })} />
          {capOffNote && <div className="mt-2.5 rounded-lg bg-[hsl(42_95%_94%)] px-3 py-2.5 text-[13px] leading-[1.45] dark:bg-amber-950/40"><b className="text-[hsl(32_90%_38%)] dark:text-amber-300">Salaries only.</b> {capOffNote}</div>}
          {/* Without the cap, kept salaries come off the auction budget, so the budget shows only for an auction.
              With the cap on, an auction's budget stays beside it, so both are set in one place.
              */}
          {(sc.enabled || draft === "auction") && (
            <div className={`${FIELDS} mt-3`}>
              {sc.enabled && <Field label={SETTINGS_HELP.capTotal.label} help="capTotal" className="min-w-0"><Num value={sc.amount} min={1} max={SALARY_CAP_MAX} pre="$" onChange={(n) => setCap({ amount: Math.max(1, n) })} /></Field>}
              {draft === "auction" && <Field label="Auction Budget" help="auctionBudget" hint={hints.budget} className="min-w-0"><Num aria-label="Auction Budget" value={budget} min={1} max={AUCTION_BUDGET_MAX} pre="$" disabled={!onBudget} onChange={(n) => onBudget?.(Math.max(1, n))} />{budgetAction}</Field>}
              {sc.enabled && <>
                <Field label={SETTINGS_HELP.activeRosterCap.label} help="activeRosterCap" hint="Blank = none. Counts every player not in a spot that counts as reserve (Rosters > Counts As Reserve Roster), at his full salary." className="min-w-0"><Num value={sc.activeCap ?? null} nullable placeholder="None" min={1} max={sc.amount} pre="$" onChange={(n) => setCap({ activeCap: n })} /></Field>
                <Field label="Over the Cap" help="keeperOverCap" className="min-w-0"><Select value={sc.overCap} onChange={(o) => setCap({ overCap: o })}>{OVER_CAP_RULES.map((r) => <option key={r} value={r}>{titleCase(OVER_CAP_LABELS[r])}</option>)}</Select></Field>
                {sc.overCap === "luxury_tax" && <Field label={SETTINGS_HELP.luxuryTax.label} help="luxuryTax" hint="Of the overage, against next season's cap." className="min-w-0"><Num value={sc.luxuryTaxPct} max={1000} suf="%" onChange={(n) => setCap({ luxuryTaxPct: n })} /></Field>}
                <Field label={SETTINGS_HELP.capFloor.label} help="capFloor" hint="0 = no floor. In season a team under it cannot shed salary." className="min-w-0"><Num value={sc.floor} max={sc.amount} pre="$" onChange={(n) => setCap({ floor: n })} /></Field>
                {!contractsOn && <Field label="Dropping a Kept Player" help="keeperDropCost" hint="Of his salary, still on the cap after the drop." className="min-w-0"><Num value={sc.dropPct} min={0} max={100} suf="% this season" onChange={(n) => setCap({ dropPct: n })} /></Field>}
                {/* Contract mode gives the Minors break to rookie deals only, so the share has no box there. */}
                {!contractsOn && <Field label={SETTINGS_HELP.keeperMinorsCount.label} help="keeperMinorsCount" className="min-w-0"><Num value={sc.minorsPct} min={0} max={100} suf="%" onChange={(n) => setCap({ minorsPct: n })} /></Field>}
                <Field label={SETTINGS_HELP.ilRelief.label} help="ilRelief" hint="A player on the IL counts this much less. 100 = he does not count. He counts in full once activated." className="min-w-0"><Num value={sc.ilReliefPct} max={100} suf="%" onChange={(n) => setCap({ ilReliefPct: n })} /></Field>
              </>}
            </div>
          )}
          {sc.enabled && (
            <div className="mt-4">
              <Toggle variant="rule" label="Cap Space in Trades" help="capSpaceTrades" hint="Teams may trade cap space." checked={sc.tradeSpace} onChange={(on) => setCap({ tradeSpace: on })} />
              <Toggle variant="rule" label="Unused Room Carries Over" help="capRollover" hint="Room left at the end of a season adds to next season's cap." checked={sc.carryover.enabled} onChange={(on) => setCap({ carryover: { ...sc.carryover, enabled: on } })} />
              {sc.carryover.enabled && <div className={`${FIELDS} mt-2`}><Field label={SETTINGS_HELP.capRolloverMax.label} help="capRolloverMax" hint={BLANK_NO_LIMIT} className="min-w-0"><Num value={sc.carryover.max} nullable placeholder="All of it" max={SALARY_CAP_MAX} onChange={(n) => setCap({ carryover: { ...sc.carryover, max: n } })} /></Field></div>}
              {teams
                ? teams.length > 0 && <div className={`${FIELDS} mt-3`}>{teams.map((t) => (
                  <Field key={t.id} label={`${t.name} Cap Change`} help="teamCapChange" hint="Added every season. Negative for a penalty." className="min-w-0"><Num value={sc.perTeam[t.id] ?? 0} min={-100000} max={100000} fallback={0} onChange={(n) => { const next = { ...sc.perTeam }; if (n) next[t.id] = n; else delete next[t.id]; setCap({ perTeam: next }); }} /></Field>
                ))}</div>
                : <p className="mt-2 text-[12px] leading-snug text-muted-foreground">Each team's own cap change is set in League Settings once teams are claimed.</p>}
            </div>
          )}
        </Section>
      )}

      {v.deadline && (
        <Section only={only} id="keepers-deadline" title="Deadline" line={v.release ? "With a cost, every team decides each spring which players are worth their new price." : "When keepers are declared, and what happens to a team that misses it."}>
          <div className={FIELDS}>
            {/* The date is the league calendar's (settings.calendar.keeperDeadline), shown here and set there. */}
            {v.release
              ? <Field as="div" label="Release Deadline" help="releaseDeadline" hint={`Every player stays unless his team releases him by this date. New salaries count from it. ${hints.deadline}`} className="min-w-0"><ReadOnly>{fmtIsoDay(deadline, true)}</ReadOnly></Field>
              : <Field as="div" label="Keeper Deadline" help="keeperDeadline" hint={hints.deadline} className="min-w-0"><ReadOnly>{fmtIsoDay(deadline, true)}</ReadOnly></Field>}
            {!v.release && <>
              <Field label={SETTINGS_HELP.keeperVisibility.label} help="keeperVisibility" hint="Hidden shows only who has declared until the deadline." className="min-w-0"><Select value={rules.visibility} onChange={(x) => set({ visibility: x })}><option value="public">Public</option><option value="hidden">Hidden Until the Deadline</option></Select></Field>
              <Field label="Team Misses the Deadline" help="keeperMissedDeadline" className="min-w-0"><Select value={rules.late} onChange={(x) => set({ late: x })}>{LATE_POLICIES.map((p) => <option key={p} value={p}>{titleCase(LATE_LABELS[p])}</option>)}</Select></Field>
            </>}
          </div>
        </Section>
      )}
    </div>
  );
}

/** League Settings > Keepers: the draft and its budget are changed with the draft on the League tab, the deadline on the calendar. */
export const LEAGUE_KEEPERS_HINTS: KeepersHints = { draft: "Change the draft on the League tab.", budget: "Set with the draft on the League tab.", deadline: "Set in the League Calendar." };

/**
 * League Settings > Keepers: the league's type in one line, the editor and, beside it (below it on a phone), the Keeper
 * Preview over one of the league's real rosters, priced under the settings as edited. A manager previews their own
 * team; the commissioner can switch teams. Each edit is written over the league's saved keepers (keepersOverSaved),
 * so a rule a template does not set is cleared on save and the engine's own keys stay.
 */
export function LeagueKeepers({ leagueId, isCommissioner, keepers, onChange, settings, teams, leagueType, deadline, saveProblem = null }: { leagueId: string; isCommissioner: boolean; keepers: any; onChange: (k: any) => void; settings: any; teams: { id: string; name: string }[]; leagueType: string | null | undefined; deadline: string; /** Why Save is off for these keeper rules, shown in the preview as the reason. */ saveProblem?: string | null }) {
  const [team, setTeam] = useState<string>("");
  const { data: latest, isPlaceholderData } = useQuery<KeeperPreviewRoster>({ queryKey: [`/api/hosted/leagues/${leagueId}/keepers/preview${team ? `?team=${encodeURIComponent(team)}` : ""}`], placeholderData: keepPreviousData });
  // The draft and budget are league facts, so a team switch keeps the last answer's rather than the settings' guess,
  // which can differ from the league's real draft. The team's own roster waits for its answer.
  const draft = latest?.draft ?? leagueDraftKind(settings);
  const saved = latest?.budget ?? leagueAuctionBudget(settings);
  // The startup auction's budget is the draft's, saved on its own: the commissioner types a new one and
  // presses Save Budget while the auction has not started; otherwise the box says why it is locked.
  const qc = useQueryClient();
  const [budgetDraft, setBudgetDraft] = useState<number | null>(null);
  const [budgetNote, setBudgetNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);
  const edit = latest?.budgetEdit ?? null;
  const canEditBudget = isCommissioner && !!edit?.draftId;
  const budget = budgetDraft ?? saved;
  const saveBudget = async () => {
    if (!edit?.draftId || budgetDraft == null) return;
    setSavingBudget(true);
    try {
      await apiRequest("PUT", `/api/hosted/drafts/${edit.draftId}/settings`, { budget: budgetDraft });
      await qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith(`/api/hosted/leagues/${leagueId}/keepers/preview`) });
      setBudgetDraft(null);
      setBudgetNote({ ok: true, text: "Budget saved." });
    } catch (e) {
      setBudgetNote({ ok: false, text: errMsg(e) });
    } finally {
      setSavingBudget(false);
    }
  };
  const budgetHints = { ...LEAGUE_KEEPERS_HINTS, budget: edit?.locked ?? (canEditBudget ? AUCTION_BUDGET_LINES.editable : LEAGUE_KEEPERS_HINTS.budget) };
  const budgetAction = canEditBudget && (budgetDraft != null || budgetNote) ? (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px]">
      {budgetDraft != null && budgetDraft !== saved && <button type="button" disabled={savingBudget} onClick={saveBudget} className="rounded-md border border-border px-2.5 py-1 font-semibold disabled:opacity-60">{savingBudget ? "Saving" : "Save Budget"}</button>}
      {budgetNote && <span className={budgetNote.ok ? "text-muted-foreground" : "text-destructive"}>{budgetNote.text}</span>}
    </div>
  ) : null;
  const data = isPlaceholderData ? undefined : latest;
  const players = useMemo(() => data?.players ?? [], [data]);
  const teamName = data ? data.teams.find((t) => t.id === data.franchiseId)?.name ?? "" : "";
  const type = keepingTypeOf(leagueType);
  const head = isCommissioner && data && data.teams.length > 1 ? (
    <Field label="Team">
      <select value={data.franchiseId} onChange={(e) => setTeam(e.target.value)} className="h-9 w-full rounded-md border border-border bg-background px-2 text-[13px] font-normal text-foreground">{data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
    </Field>
  ) : null;
  const preview = data ? <KeeperPreviewPanel keepers={keepers} players={players} baseSeason={data.baseSeason} draft={draft} budget={budget} rounds={data.rounds} keepAll={keepsEveryPlayer(type, keepers)} saveProblem={saveProblem} lastDraft={data.lastDraft ?? null} sub={teamName ? `${teamName}, ${data.baseSeason}` : String(data.baseSeason)} head={head} />
    : <div className="rounded-[10px] border border-border px-3.5 py-6 text-center text-[12px] text-muted-foreground">Loading the Keeper Preview.</div>;
  return (
    <KeepersSplit preview={preview}>
      {/* The type is the one answer no settings write changes (LEAGUE_TYPE_FIXED). */}
      <div className="mb-4 text-[13px] font-semibold text-muted-foreground">{leagueTypeLabelOf({ leagueType, settings })} League · Set when the league was created</div>
      <KeepersEditor keepers={keepers} onChange={(k) => onChange(keepersOverSaved(settings?.keepers, k))} leagueType={type} draft={draft} hints={budgetHints} budget={budget} onBudget={canEditBudget ? (n) => { setBudgetDraft(n); setBudgetNote(null); } : undefined} budgetAction={budgetAction} teams={teams} deadline={deadline} teamCount={teams.length || undefined} contractModeLocked />
    </KeepersSplit>
  );
}

/**
 * The Keepers layout, one for League Settings and the setup wizard, laid out by its own width (audits W025, W092): the
 * step's column and, once the split is 784px wide (340px for the editor, a 24px gap and the 420px preview), the Keeper
 * Preview beside it at 420px; below that the preview stacks under the step, so a phone always stacks.
 * `stickyPreview` (the wizard) keeps the preview in view 80px down, under the 65px site header, while the step
 * scrolls, and a preview taller than the screen scrolls inside itself. League Settings' preview does not stick: its
 * Settings card clips, and unclipping it would set its index nav and Save bar floating too.
 * `previewId` is the preview's anchor for the phone's Preview chip.
 */
export function KeepersSplit({ preview, stickyPreview = false, previewId, children }: { preview: ReactNode; stickyPreview?: boolean; previewId?: string; children: ReactNode }) {
  const sticky = stickyPreview ? " @[784px]:sticky @[784px]:top-[calc(env(safe-area-inset-top,0px)+80px)] @[784px]:self-start @[784px]:max-h-[calc(100dvh-96px)] @[784px]:overflow-y-auto" : "";
  return (
    <div className="@container">
      <div className="grid min-w-0 gap-5 @[784px]:grid-cols-[minmax(0,1fr)_420px] @[784px]:gap-x-6">
        <div className="min-w-0 max-w-[760px]">{children}</div>
        <aside id={previewId} aria-label="Keeper Preview" className={`min-w-0 max-w-[760px]${previewId ? " scroll-mt-20" : ""}${sticky}`}>{preview}</aside>
      </div>
    </div>
  );
}
