/**
 * The Keepers step: the Keeper Preview in the step itself, the way
 * the calendar sits in the Season step, and each section of the keeper editor as the editor of its row. The draft and
 * its budget are the Draft step's answers: the editor shows them and changes neither (knock-ons only run forward).
 *
 * A contract league: the step is Contracts, and the Keeper Preview, which
 * prices keepers, gives way to the Rule Check: made-up players run through the salary rules as set
 * (contractMode.contractRuleCheck). The contract slots open their own small editor.
 */
import { useMemo } from "react";
import { samplePlayers, keepsEveryPlayer } from "@shared/hosted/keeperPreview";
import { KEEPER_PREVIEW_ID, type KeeperSectionId } from "@shared/hosted/keeperSections";
import { KeepersEditor } from "../KeepersEditor";
import { KeeperPreviewPanel } from "../KeeperPreview";
import { keepersFieldHints, keepersPreviewHead, wizardContracts, wizardDraftKind, wizardKeeperDeadline, wizardKeepingType, type WizardState } from "./wizardState";
import { contractRuleCheck, leagueSlotCounts, slotLabel, workedOutSlotCount, keptKindCards, keptRuleCheck, keptPlainWords, keptSetupNotes, KEPT_RULE_CHECK_NOTE } from "@shared/hosted/contractMode";
import { keptModel, resolveContracts, SLOT_COUNT_MAX } from "@shared/hosted/keeperSalaryCap";
import { CONTRACT_GUIDE_BOX } from "@shared/hosted/contractGuideLink";
import { Field, Num } from "../Sheet";
import type { EditorProps, StepPart } from "./stepParts";

/** The sample team, in the league's first season, priced under the keeper settings as edited. */
function Preview({ s }: { s: WizardState }) {
  const draft = wizardDraftKind(s);
  const players = useMemo(() => samplePlayers(draft), [draft]);
  return (
    <aside id={KEEPER_PREVIEW_ID} aria-label="Keeper Preview" className="min-w-0 scroll-mt-24">
      <KeeperPreviewPanel keepers={s.keeperSettings} players={players} {...keepersPreviewHead(s)} draft={draft} budget={s.draft.budget} rounds={s.draft.rounds} keepAll={keepsEveryPlayer(wizardKeepingType(s), s.keeperSettings)} sample />
    </aside>
  );
}

/** The Rule Check: each made-up player's salary over a 3-year deal under the rules as set, for each contract type offered. */
function RuleCheck({ s }: { s: WizardState }) {
  const cases = contractRuleCheck({ keepers: s.keeperSettings });
  return (
    <aside aria-label="Rule Check" className="min-w-0 rounded-lg border border-border px-4 py-3 text-[13px]">
      <div className="font-semibold">Rule Check</div>
      <div className="mt-0.5 text-muted-foreground">Made-up players run through your rules: each salary for the 3 seasons of a 3-year deal.</div>
      <div className="mt-2.5 grid gap-2.5 md:grid-cols-2">
        {cases.map((c) => (
          <div key={c.title} className="rounded-md bg-muted/50 px-3 py-2">
            <div className="font-semibold">{c.title}</div>
            {c.rows.map((r) => <div key={r.label} className="mt-0.5 flex justify-between gap-3"><span className="text-muted-foreground">{r.label}</span><span className="tabular-nums">{r.path}</span></div>)}
          </div>
        ))}
      </div>
    </aside>
  );
}

/**
 * The top of the Contracts step in the every-player-kept model: the guide's box,
 * the two kinds of player, then the Rule Check, the rules in plain words and the two notes. Every word is contractMode's.
 */
function KeptTop({ s }: { s: WizardState }) {
  const settings = { keepers: s.keeperSettings };
  const cards = keptKindCards(settings, s.teamCount);
  const chip = "rounded px-1.5 py-0.5 text-[11px] font-bold";
  return (
    <div className="grid gap-4 text-[13px]">
      <div className="rounded-[9px] border border-border bg-card px-3.5 py-3 leading-relaxed">
        {CONTRACT_GUIDE_BOX.text} <a href={CONTRACT_GUIDE_BOX.href} target="_blank" rel="noopener" className="font-bold text-primary hover:underline">{CONTRACT_GUIDE_BOX.label}</a>
      </div>
      <div>
        <div className="mb-2 font-bold">Two Kinds of Player</div>
        <div className="grid gap-2.5 md:grid-cols-2">
          <div className="rounded-[9px] border border-border p-3.5"><div className="flex items-center gap-2 font-display text-[22px] leading-none"><span className={`${chip} bg-primary/10 font-sans text-primary`}>Floating</span>Every Player to Start</div><div className="mt-1.5 text-muted-foreground">{cards.floating}</div></div>
          <div className="rounded-[9px] border border-border p-3.5"><div className="flex items-center gap-2 font-display text-[22px] leading-none"><span className={`${chip} bg-[#1C3354]/10 font-sans text-[#1C3354] dark:text-[#AFC3E0]`}>Locked</span>A Contract</div><div className="mt-1.5 text-muted-foreground">{cards.locked}</div></div>
        </div>
      </div>
      <div className="grid gap-3.5 md:grid-cols-2">
        <aside aria-label="Rule Check" className="min-w-0 rounded-lg border border-border px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-semibold">Rule Check</span><span className="text-[12px] text-muted-foreground">Your rules on made-up players</span></div>
          {keptRuleCheck(settings).map((c) => (
            <div key={c.title} className="mt-2.5 border-t border-border/70 pt-2.5 first-of-type:border-t-0">
              <div className="text-[12.5px] font-semibold">{c.title}</div>
              {c.rows.map((r) => <div key={r.label} className="mt-1 grid grid-cols-[76px_minmax(0,1fr)] items-center gap-2"><span className={`${chip} w-fit ${r.label === "Locked" ? "bg-[#1C3354]/10 text-[#1C3354] dark:text-[#AFC3E0]" : "bg-primary/10 text-primary"}`}>{r.label}</span><span className="font-semibold tabular-nums">{r.path}</span></div>)}
            </div>
          ))}
          <div className="mt-2.5 text-[12px] text-muted-foreground">{KEPT_RULE_CHECK_NOTE}</div>
        </aside>
        <aside aria-label="In Plain Words" className="min-w-0 rounded-lg border border-border px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-semibold">In Plain Words</span><span className="text-[12px] text-muted-foreground">What the invite page says</span></div>
          <ol className="mt-2 grid gap-2">
            {keptPlainWords(settings, s.teamCount).map((t, i) => <li key={i} className="grid grid-cols-[22px_minmax(0,1fr)] gap-1.5"><b className="text-primary">{i + 1}</b><span>{t}</span></li>)}
          </ol>
        </aside>
      </div>
      <div className="grid gap-2.5 md:grid-cols-2">
        {keptSetupNotes(settings, s.teamCount).map((n) => <div key={n.title} className="rounded-lg bg-muted/50 px-3.5 py-2.5"><div className="font-semibold">{n.title}</div><div className="mt-0.5 text-muted-foreground">{n.line}</div></div>)}
      </div>
    </div>
  );
}

/** How many contracts of each length a team can hold; a blank box uses the count sized to the league. */
function SlotsEditor({ s, set }: EditorProps) {
  const k = s.keeperSettings ?? {};
  const counts = resolveContracts({ keepers: k }).slotCounts;
  const lengths = leagueSlotCounts({ keepers: k }, s.teamCount).filter((x) => x.years > 1);
  const put = (years: number, n: number | null) => {
    const next: Record<number, number> = { ...counts };
    if (n == null) delete next[years]; else next[years] = n;
    set({ keeperSettings: { ...k, contracts: { ...(k.contracts ?? {}), slotCounts: next } } });
  };
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {lengths.map((x) => (
        <Field key={x.years} label={slotLabel(x.years)} className="min-w-0">
          <Num value={counts[x.years] ?? null} nullable placeholder={String(workedOutSlotCount(x.years, s.teamCount))} min={0} max={SLOT_COUNT_MAX} onChange={(n) => put(x.years, n)} />
        </Field>
      ))}
    </div>
  );
}

const section = (only: KeeperSectionId) => ({ s, set, ctx }: EditorProps) => (
  <KeepersEditor only={only} keepers={s.keeperSettings} onChange={(k) => set({ keeperSettings: k })} leagueType={wizardKeepingType(s)} draft={wizardDraftKind(s)} hints={keepersFieldHints(s)}
    budget={s.draft.budget} deadline={wizardKeeperDeadline(s, ctx.today)} teamCount={s.teamCount} />
);

export const keepersStep: StepPart<"keepers"> = {
  top: ({ s }) => (!wizardContracts(s) ? <Preview s={s} /> : keptModel({ keepers: s.keeperSettings }) ? <KeptTop s={s} /> : <RuleCheck s={s} />),
  // Every section the editor can show, so a row always finds its editor whatever the keeper rules are.
  editors: {
    "keepers:keepers-cost": section("keepers-cost"), "keepers:keepers-contracts": section("keepers-contracts"), "keepers:keepers-who": section("keepers-who"), "keepers:keepers-long": section("keepers-long"),
    "keepers:keepers-pick": section("keepers-pick"), "keepers:keepers-salary": section("keepers-salary"), "keepers:keepers-cap": section("keepers-cap"), "keepers:keepers-deadline": section("keepers-deadline"),
    "keepers:slots": (p) => <SlotsEditor {...p} />,
  },
};
