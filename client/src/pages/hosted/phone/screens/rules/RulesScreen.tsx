/**
 * Spec block `rules` (Rules): the sections as green tabs (Key Dates, Scoring, Rosters, Moves; transactions, playoffs,
 * the cap, keepers, the draft and dues join Moves), each rule a two-column row with a fixed label column, the roster
 * slots as a grid of counts, and the constitution with the commissioner's decisions behind one row.
 *
 * Every word is today's rule book (shared/hosted/rulesBook.ts ruleBook, as fun/RulesTab.tsx builds it, with the next
 * draft's read /api/hosted/drafts/:id); the Constitution and the commissioner's decisions are today's panels
 * (ConstitutionPanel, CommishDecisions: L/constitution, L/fun/commish-overrides), drawn outside the kit's scope.
 */
import "./rules.css";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { ruleBook, type RuleBookRow, type RuleBookSection } from "@shared/hosted/rulesBook";
import { etToday } from "../../../fun/AppShell";
import { ConstitutionPanel } from "../../../fun/ConstitutionPanel";
import { CommishDecisions } from "../../../fun/CommishDecisions";
import { HostedCard, HostedRoot, SectionHead, ViewTabs } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import type { HostedScreenProps } from "../../types";
import { MoreRow } from "../h4parts";
import { headlineCase, keyDateWhen } from "../h4words";

const TABS = [{ id: "dates", label: "Key Dates" }, { id: "scoring", label: "Scoring" }, { id: "rosters", label: "Rosters" }, { id: "moves", label: "Moves" }];

/** A rule as the spec's two-column row: the label, then the short value and its quiet words. */
const rr = (r: RuleBookRow, i: number) => (
  <div key={`${r.label}${i}`} className="rr"><span>{r.label}</span><span>{r.plain ?? r.short}{r.tail?.short && <span className="hru-tail">{r.tail.short}</span>}</span></div>
);

/** A section on the phone: its head (with its note) and its rows in a card. */
function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <><SectionHead title={title} level={3} meta={note ?? undefined} /><HostedCard>{children}</HostedCard></>;
}
const plain = (s: RuleBookSection | null) => (s && s.rows.length ? <Part key={s.key} title={s.title} note={s.note}>{s.rows.map(rr)}</Part> : null);

/** Today's section frame for the Constitution and the commissioner's decisions, outside the kit. */
function TodaySection({ title, desc, note, children }: { title: string; desc?: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3"><h2 className="font-display text-[22px] leading-none">{title}</h2>{note != null && <span className="text-[12px] text-muted-foreground">{note}</span>}</div>
      {desc != null && <div className="text-[12px] text-muted-foreground">{desc}</div>}
      {children}
    </section>
  );
}

export function RulesScreen({ ctx }: HostedScreenProps) {
  const meta = ctx.meta ?? {};
  const [tab, setTab] = useState("dates");
  const [showPast, setShowPast] = useState(false);
  const [constitution, setConstitution] = useState(false);
  const nextDraft: any = Array.isArray(meta.drafts) ? meta.drafts.find((d: any) => d.status !== "complete") ?? null : null;
  const draftQ = useQuery<any>({ queryKey: [`/api/hosted/drafts/${nextDraft?.id}`], enabled: !!nextDraft?.id, staleTime: 5 * 60_000, retry: false });
  const book = ruleBook({ league: ctx.league, franchises: ctx.franchises, isCommissioner: !!ctx.isCommissioner, today: etToday(), draft: nextDraft && { ...nextDraft, row: draftQ.data?.draft ?? null, bidding: draftQ.data?.auction?.settings?.bidding ?? null } });
  const { scoring, rosters } = book;

  if (constitution) {
    return (
      <>
        <HostedRoot><div className="pad" style={{ paddingTop: 10 }}><button type="button" className="link hru-back" onClick={() => setConstitution(false)}><HostedIcon name="back" size="xs" /> Rules</button></div></HostedRoot>
        <div className="flex flex-col gap-8 bg-background px-4 pb-8 pt-4">
          <CommishDecisions leagueId={ctx.leagueId} section={(p) => <TodaySection {...p} />} compact />
          <ConstitutionPanel leagueId={ctx.leagueId} isCommissioner={!!ctx.isCommissioner} compact section={(p: any) => <TodaySection {...p} />} />
        </div>
      </>
    );
  }

  const past = book.keyDates.filter((k) => k.past);
  const upcoming = book.keyDates.filter((k) => !k.past);
  const dateRow = (k: (typeof book.keyDates)[number]) => (
    <div key={k.key} className={`td hru-date${k.past ? " past" : ""}`}>
      <span>{k.label}<span className="xs">{keyDateWhen(k.daysAway)}</span></span>
      <b>{fmtIsoDay(k.date)}</b>
    </div>
  );
  const keyDates = (
    <>
      <SectionHead title="Key Dates" meta={book.phase} />
      <HostedCard>
        {showPast && past.map(dateRow)}
        {upcoming.map(dateRow)}
        {past.length > 0 && <MoreRow onClick={() => setShowPast(!showPast)}>{showPast ? "Hide Past Dates" : `${past.length} Past Date${past.length === 1 ? "" : "s"}`}</MoreRow>}
      </HostedCard>
    </>
  );
  const rosterPart = (
    <>
      <SectionHead title={rosters.title} level={3} meta={rosters.note ? headlineCase(rosters.note) : undefined} />
      {rosters.starters > 0 && <div className="slotg">{rosters.slots.map((x) => <span key={x.label}>{x.label}<b>{x.count}</b></span>)}</div>}
      {rosters.rows.length > 0 && <HostedCard style={{ marginTop: 10 }}>{rosters.rows.map(rr)}</HostedCard>}
    </>
  );
  const scoringPart = (
    <Part title={scoring.title} note={scoring.note}>
      {scoring.hitting.length > 0 && <div className="rr"><span>Hitting</span><span className="hru-cats">{scoring.hitting.join(", ")}</span></div>}
      {scoring.pitching.length > 0 && <div className="rr"><span>Pitching</span><span className="hru-cats">{scoring.pitching.join(", ")}</span></div>}
      {scoring.pointRows.map((r, i) => rr(r, -1 - i))}
      {scoring.rows.map(rr)}
      {scoring.lowerWins && <div className="onl hru-note">{scoring.lowerWins}</div>}
    </Part>
  );
  const constitutionRow = (
    <>
      <SectionHead title="Constitution" level={3} />
      <HostedCard>
        <button type="button" className="lrow nodot" onClick={() => setConstitution(true)}>
          <span>League Constitution<span className="d">Version history and the commissioner&apos;s decisions</span></span>
          <span className="chv"><HostedIcon name="chev" size="s" /></span>
        </button>
      </HostedCard>
    </>
  );
  return (
    <HostedRoot>
      <ViewTabs items={TABS} active={tab} onChange={setTab} />
      <div className="body">
        {tab === "dates" && <>{keyDates}{rosterPart}</>}
        {tab === "scoring" && scoringPart}
        {tab === "rosters" && rosterPart}
        {tab === "moves" && <>{plain(book.transactions)}{plain(book.playoffs)}{plain(book.cap)}{plain(book.keepers)}{plain(book.draft)}{plain(book.dues)}</>}
        {constitutionRow}
      </div>
    </HostedRoot>
  );
}
