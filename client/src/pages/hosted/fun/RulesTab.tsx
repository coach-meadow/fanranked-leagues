/**
 * Rules tab: every rule the
 * league runs on, read from the resolved settings, in one place. Desktop =
 * each section's title and a one-line summary on the left, the content on
 * the right; phone = the same sections stacked, one row rhythm. Key dates,
 * scoring, rosters (a lineup card), transactions, playoffs, then the
 * constitution.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { fmtIsoDay } from "@shared/hosted/etTime";
import type { KeyDate } from "@shared/hosted/calendar";
import { ruleBook, type RuleBook, type RuleBookRow, type RuleBookSection } from "@shared/hosted/rulesBook";
import { etToday } from "./AppShell";
import { ConstitutionPanel } from "./ConstitutionPanel";
import { ConstitutionEditor, ConstitutionReview, ConstitutionStaleBanner, type ConstitutionData } from "./ConstitutionEditor";
import { CommishDecisions } from "./CommishDecisions";
import { RulesDesk } from "./RulesDesk";
import { Card } from "./DesktopShell";
import { LeagueFrameProvider, useLeagueFrame } from "./leagueFrame";

const fmtShort = (iso: string) => fmtIsoDay(iso);
const fmtLong = (iso: string) => fmtIsoDay(iso, true);
const relDay = (k: KeyDate) => (k.daysAway === 0 ? "today" : k.past ? `${-k.daysAway} day${k.daysAway === -1 ? "" : "s"} ago` : `in ${k.daysAway} day${k.daysAway === 1 ? "" : "s"}`);

/** Section shell. Desktop: title + summary left, content right. Phone: title row (with a short note on the right), content under it. */
function Section({ title, desc, note, compact, last, children }: { title: string; desc?: ReactNode; note?: ReactNode; compact: boolean; last?: boolean; children: ReactNode }) {
  if (compact) {
    return (
      <section className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-[22px] leading-none">{title}</h2>
          {note != null && <span className="text-[12px] text-muted-foreground">{note}</span>}
        </div>
        {children}
      </section>
    );
  }
  return (
    <section className={`grid gap-12 px-6 py-9 ${last ? "" : "border-b border-border"}`} style={{ gridTemplateColumns: "280px minmax(0,1fr)" }}>
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-[26px] leading-none">{title}</h2>
        {desc != null && <div className="text-[13px] leading-relaxed text-muted-foreground">{desc}</div>}
      </div>
      <div className="flex min-w-0 flex-col">{children}</div>
    </section>
  );
}

/** Rows share one column for their labels: 190px bold on desktop, 120px muted on the phone. */
function Rows({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-col border-t border-border ${className}`}>{children}</div>;
}
function Row({ label, value, compact }: { label: string; value: ReactNode; compact: boolean }) {
  return compact ? (
    <div className="grid gap-3 border-b border-border/60 py-[11px] text-[14px]" style={{ gridTemplateColumns: "128px minmax(0,1fr)" }}><div className="text-muted-foreground">{label}</div><div className="min-w-0">{value}</div></div>
  ) : (
    <div className="grid gap-5 border-b border-border px-3 py-2.5 text-[14px]" style={{ gridTemplateColumns: "190px minmax(0,1fr)" }}><div className="font-semibold">{label}</div><div className="min-w-0">{value}</div></div>
  );
}
const Mut = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground">{children}</span>;
const Note = ({ children, compact }: { children: ReactNode; compact: boolean }) => <div className={`text-[12px] text-muted-foreground ${compact ? "pt-2" : "px-3 pt-2"}`}>{children}</div>;

/** A roster slot box. Desktop: one per slot. Phone: one per position with its count. */
function SlotBox({ label, count, tone }: { label: string; count?: number; tone: "hit" | "pit" | "bench" | "minors" | "il" }) {
  const look = tone === "pit" ? "border-primary/30 bg-primary/10" : tone === "bench" ? "border-border bg-card text-muted-foreground" : tone === "minors" ? "border-dashed border-border text-muted-foreground" : tone === "il" ? "border-dashed border-destructive/40 text-destructive" : "border-border";
  return count == null ? (
    <div className={`flex h-10 w-10 items-center justify-center rounded-md border text-[12px] font-semibold ${look}`}>{label}</div>
  ) : (
    <div className={`flex h-[54px] flex-col items-center justify-center gap-0.5 rounded-md border ${look}`}><span className="text-[11px] font-semibold">{label}</span><span className="font-display text-[20px] leading-none">{count}</span></div>
  );
}

function KeyDatesSection({ book, compact }: { book: RuleBook; compact: boolean }) {
  const [showPast, setShowPast] = useState(false);
  const all = book.keyDates;
  const past = all.filter((k) => k.past);
  const upcoming = all.filter((k) => !k.past);
  const phaseEl = <span className="font-bold text-primary">{book.phase}</span>;
  if (compact) {
    return (
      <Section title="Key Dates" note={phaseEl} compact>
        <Rows>
          {showPast && past.map((k) => (
            <div key={k.key} className="flex items-center justify-between gap-3 border-b border-border/60 py-[11px] text-[13px] text-muted-foreground"><span className="truncate">{k.label}</span><span className="tabular-nums">{fmtShort(k.date)}</span></div>
          ))}
          {upcoming.map((k) => (
            <div key={k.key} className="flex items-center justify-between gap-3 border-b border-border/60 py-[11px]">
              <div className="min-w-0 truncate text-[14px] font-semibold">{k.label}</div>
              <div className="flex shrink-0 items-baseline gap-2 text-[14px] tabular-nums"><span>{fmtShort(k.date)}</span><span className={`min-w-[62px] text-right text-[12px] ${k.daysAway === 0 ? "font-bold text-primary" : "text-muted-foreground"}`}>{relDay(k)}</span></div>
            </div>
          ))}
          {past.length > 0 && (
            <button type="button" onClick={() => setShowPast((v) => !v)} className="flex items-center justify-between gap-3 py-[11px] text-[13px] font-semibold text-muted-foreground">
              <span>{showPast ? "Hide past dates" : `${past.length} past date${past.length === 1 ? "" : "s"}`}</span>{showPast ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </Rows>
      </Section>
    );
  }
  const cols = "150px 190px minmax(0,1fr) 110px";
  return (
    <Section title="Key Dates" desc={<>The league calendar. The league is in the {phaseEl}.</>} compact={false}>
      <div className="grid gap-5 border-b border-border px-3 pb-2 text-[12px] font-semibold text-muted-foreground" style={{ gridTemplateColumns: cols }}><div>Date</div><div>Event</div><div>What Happens</div><div /></div>
      {all.map((k) => {
        const today_ = k.daysAway === 0;
        return (
          <div key={k.key} className={`grid gap-5 border-b border-border px-3 py-[9px] text-[13px] tabular-nums ${k.past ? "text-muted-foreground/80" : ""} ${today_ ? "bg-primary/10" : ""}`} style={{ gridTemplateColumns: cols }}>
            <div className={today_ ? "font-semibold" : ""}>{fmtLong(k.date)}</div>
            <div className={k.past ? "" : "font-semibold"}>{k.label}</div>
            <div>{k.help}</div>
            <div className={`text-right ${today_ ? "font-bold text-primary" : "text-muted-foreground"}`}>{relDay(k)}</div>
          </div>
        );
      })}
    </Section>
  );
}

/** The value a row prints in this layout, with its quiet words where it has them. */
function rowValue(r: RuleBookRow, compact: boolean): ReactNode {
  const tail = compact ? r.tail?.short : r.tail?.full;
  const value = compact ? r.short : r.full;
  return tail ? <>{value}<Mut>{tail}</Mut></> : value;
}

export function RulesTab({ meta, compact }: { meta: any; compact: boolean }) {
  const { league, franchises, isCommissioner } = meta;
  const framed = useLeagueFrame() != null;
  // The next draft's options: linear order, clock by round, days off, reserve draft, sealed bids.
  const nextDraft: any = Array.isArray(meta.drafts) ? meta.drafts.find((d: any) => d.status !== "complete") ?? null : null;
  const draftQ = useQuery<any>({ queryKey: [`/api/hosted/drafts/${nextDraft?.id}`], enabled: !!nextDraft?.id, staleTime: 5 * 60_000, retry: false });
  const bookInput = { league, franchises, isCommissioner: !!isCommissioner, today: etToday(), draft: nextDraft && { ...nextDraft, row: draftQ.data?.draft ?? null, bidding: draftQ.data?.auction?.settings?.bidding ?? null } };
  const book = ruleBook(bookInput);
  // The constitution written from League Settings: the commissioner's editor and the settings-changed review
  // take the whole tab. The constitution reads the book as any member does, with no commissioner-only column.
  const [constitutionView, setConstitutionView] = useState<"edit" | "review" | null>(null);
  const constitutionQ = useQuery<ConstitutionData>({ queryKey: [`/api/hosted/leagues/${league.id}/constitution`] });
  const commishConstitution = isCommissioner && constitutionQ.data?.commish ? constitutionQ.data : null;
  if (constitutionView && commishConstitution) {
    const close = () => { setConstitutionView(null); window.scrollTo({ top: 0 }); };
    const view = constitutionView === "review"
      ? <ConstitutionReview league={league} data={commishConstitution} onClose={close} />
      : <ConstitutionEditor league={league} franchises={franchises ?? []} book={ruleBook({ ...bookInput, isCommissioner: false })} data={commishConstitution} onClose={close} onReview={() => setConstitutionView("review")} />;
    // It has a page style of its own, so it keeps the plain card on a framed page.
    return framed ? <LeagueFrameProvider value={null}><Card>{view}</Card></LeagueFrameProvider> : view;
  }
  const openEditor = commishConstitution?.commish?.offered ? () => { setConstitutionView("edit"); window.scrollTo({ top: 0 }); } : undefined;
  // On a league page's navy frame the desktop tab is a card per section; every other place it draws keeps this layout.
  if (framed && !compact) {
    const review = () => { setConstitutionView("review"); window.scrollTo({ top: 0 }); };
    return <RulesDesk meta={meta} book={book} today={bookInput.today} onOpenEditor={openEditor} banner={commishConstitution && <ConstitutionStaleBanner data={commishConstitution} onReview={review} />} />;
  }
  const { scoring, rosters } = book;
  const { hitting: hit, pitching: pit, lowerWins } = scoring;
  const { starters, hitters, bench, minors, il, il60, slots } = rosters;

  const rowList = (rows: RuleBookRow[]) => rows.map((r, i) => <Row key={`${r.label}${i}`} compact={compact} label={r.label} value={rowValue(r, compact)} />);
  const plain = (section: RuleBookSection | null) => section && (
    <Section title={section.title} desc={section.desc} note={section.note} compact={compact}>
      <Rows>{rowList(section.rows)}</Rows>
    </Section>
  );

  const nCols = Math.max(hit.length, pit.length, 1);
  const catRow = (label: string, list: string[], top: boolean) => (
    <div className={`grid items-baseline gap-3 px-3 py-2.5 text-[14px] ${top ? "border-t border-border" : ""} border-b border-border`} style={{ gridTemplateColumns: `120px repeat(${nCols}, minmax(0,1fr))` }}>
      <div className="text-[13px] text-muted-foreground">{label}</div>
      {list.map((c) => <div key={c} className="font-semibold">{c}</div>)}
    </div>
  );

  const body = (
    <>
      {commishConstitution && <div className={compact ? "" : "px-6 pt-6"}><ConstitutionStaleBanner data={commishConstitution} onReview={() => { setConstitutionView("review"); window.scrollTo({ top: 0 }); }} /></div>}
      <KeyDatesSection book={book} compact={compact} />

      <Section title={scoring.title} desc={scoring.desc} note={scoring.note} compact={compact}>
        {compact ? (
          <Rows>
            {hit.length > 0 && <Row compact label="Hitting" value={<span className="font-semibold leading-relaxed">{hit.join(", ")}</span>} />}
            {pit.length > 0 && <Row compact label="Pitching" value={<span className="font-semibold leading-relaxed">{pit.join(", ")}</span>} />}
            {scoring.pointRows.map((r) => <Row key={r.label} compact label={r.label} value={r.short} />)}
            {rowList(scoring.rows)}
          </Rows>
        ) : (
          <>
            {hit.length > 0 && catRow("Hitting", hit, true)}
            {pit.length > 0 && catRow("Pitching", pit, hit.length === 0)}
            {scoring.pointRows.length > 0 && <Rows>{scoring.pointRows.map((r) => <Row key={r.label} compact={false} label={r.label} value={r.full} />)}</Rows>}
            {lowerWins && <Note compact={false}>{lowerWins}</Note>}
            {scoring.customs && <Note compact={false}>{scoring.customs}</Note>}
            <Rows className="mt-4">{rowList(scoring.rows)}</Rows>
          </>
        )}
        {compact && lowerWins && <Note compact>{lowerWins}</Note>}
      </Section>

      <Section title={rosters.title} desc={rosters.desc} note={rosters.note} compact={compact}>
        {compact ? (
          <>
            {starters > 0 && (
              <div className="grid grid-cols-7 gap-1.5 border-t border-border pt-2.5">
                {slots.map((x) => <SlotBox key={x.label} label={x.label} count={x.count} tone={x.tone} />)}
              </div>
            )}
            <Rows className="mt-1">{rowList(rosters.rows)}</Rows>
          </>
        ) : (
          <>
            {starters > 0 && (
              <div className="flex flex-col gap-4 px-3">
                <div className="flex flex-col gap-2">
                  <div className="text-[13px] text-muted-foreground">Lineup <span className="font-semibold text-foreground">{starters}</span></div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {slots.filter((x) => x.tone === "hit").flatMap((x) => Array.from({ length: x.count }, (_, i) => <SlotBox key={`${x.label}${i}`} label={x.label} tone="hit" />))}
                    {hitters > 0 && starters > hitters && <div className="w-3" />}
                    {slots.filter((x) => x.tone === "pit").flatMap((x) => Array.from({ length: x.count }, (_, i) => <SlotBox key={`${x.label}${i}`} label={x.label} tone="pit" />))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-10">
                  {bench > 0 && <div className="flex flex-col gap-2"><div className="text-[13px] text-muted-foreground">Bench <span className="font-semibold text-foreground">{bench}</span></div><div className="flex flex-wrap gap-1.5">{Array.from({ length: bench }, (_, i) => <SlotBox key={i} label="BN" tone="bench" />)}</div></div>}
                  {minors > 0 && <div className="flex flex-col gap-2"><div className="text-[13px] text-muted-foreground">Minors Spots <span className="font-semibold text-foreground">{minors}</span></div><div className="flex flex-wrap gap-1.5">{Array.from({ length: minors }, (_, i) => <SlotBox key={i} label="MiLB" tone="minors" />)}</div></div>}
                  {il > 0 && <div className="flex flex-col gap-2"><div className="text-[13px] text-muted-foreground">IL Spots <span className="font-semibold text-foreground">{il}</span></div><div className="flex flex-wrap gap-1.5">{Array.from({ length: il }, (_, i) => <SlotBox key={i} label="IL" tone="il" />)}</div></div>}
                  {il60 > 0 && <div className="flex flex-col gap-2"><div className="text-[13px] text-muted-foreground">60-Day IL Spots <span className="font-semibold text-foreground">{il60}</span></div><div className="flex flex-wrap gap-1.5">{Array.from({ length: il60 }, (_, i) => <SlotBox key={i} label="IL60" tone="il" />)}</div></div>}
                </div>
              </div>
            )}
            <Rows className={starters > 0 ? "mt-5" : ""}>{rowList(rosters.rows)}</Rows>
          </>
        )}
      </Section>

      {plain(book.cap)}
      {plain(book.transactions)}
      {plain(book.playoffs)}
      {plain(book.keepers)}
      {plain(book.draft)}
      {plain(book.dues)}

      <CommishDecisions leagueId={league.id} section={(props) => <Section {...props} compact={compact} />} compact={compact} />

      <ConstitutionPanel leagueId={league.id} leagueName={league.name} isCommissioner={!!isCommissioner} compact={compact} onOpenEditor={openEditor} section={(props) => <Section {...props} compact={compact} last />} />
    </>
  );

  return compact ? <div className="flex flex-col gap-8 px-4 pb-8 pt-4">{body}</div> : <div className="flex flex-col">{body}</div>;
}
