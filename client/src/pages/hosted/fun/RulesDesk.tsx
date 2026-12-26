/**
 * The desktop Rules tab in the league's navy frame. The same sections in the same order, a card each: the
 * dates on a timeline, the categories in two tables, a square per roster spot, transactions in four columns, the
 * playoffs as a bracket, and the dues beside them. Every word is the rule book's (shared/hosted/rulesBook.ts).
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { KeyDate } from "@shared/hosted/calendar";
import { bracketPlayed } from "@shared/hosted/playoffEligibility";
import { duesPaidLine } from "@shared/hosted/duesCollection";
import { fmtMoney } from "@shared/hosted/money";
import type { RuleBook, RuleBookRow, RuleBookSection, RuleBookSlot, RuleBookStat } from "@shared/hosted/rulesBook";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { PAYOUTS_LABEL } from "@shared/hosted/payouts";
import { titleCase } from "@shared/hosted/titleCase";
import { FOCUS } from "./AppShell";
import { ProjectedBracket, useSeeds } from "./ProjectedBracket";
import { Card, CardHead, DeskTable } from "./DesktopShell";
import { keyDatesLine, labelY, LINE_W } from "./keyDatesLine";
import { InfoPop, LeagueFrameProvider, useFramePad } from "./leagueFrame";
import { CommishDecisions } from "./CommishDecisions";
import { ConstitutionPanel } from "./ConstitutionPanel";

const NAVY = "text-secondary dark:text-foreground";
const fullOf = (r: RuleBookRow) => `${r.full}${r.tail?.full ?? ""}`;
/** The full wording where it says more than the short answer. */
const wordingOf = (r: RuleBookRow) => (fullOf(r).replace(/\.$/, "") === r.short.replace(/\.$/, "") ? null : fullOf(r));

/** One rule: its name, the league's short answer, and the full wording on a click. */
export function RuleLine({ label, value, children }: { label: ReactNode; value: ReactNode; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pad = useFramePad();
  const line = <><span className="min-w-0 flex-1 text-left">{label}</span><b className="max-w-[62%] text-right font-semibold [overflow-wrap:anywhere]">{value}</b></>;
  const cls = `flex w-full items-center gap-3 ${pad} py-2 text-[13px]`;
  if (!children) return <div className={`border-b border-border/70 last:border-b-0 ${cls}`}>{line}<span aria-hidden className="w-3" /></div>;
  return (
    <div className={`border-b border-border/70 last:border-b-0 ${open ? "bg-muted/40" : ""}`}>
      <button type="button" data-no-touch-target aria-expanded={open} onClick={() => setOpen(!open)} className={`${cls} hover:bg-muted/40 ${FOCUS}`}>{line}<span aria-hidden className="w-3 text-[11px] text-muted-foreground">{open ? "▴" : "▾"}</span></button>
      {open && <div className={`${pad} pb-3 pr-11 text-[13px] leading-relaxed text-foreground/80`}>{children}</div>}
    </div>
  );
}
/** The answer for a narrow cell. */
const briefOf = (r: RuleBookRow) => r.brief ?? r.short;
const ruleLines = (rows: RuleBookRow[]) => rows.map((r, i) => <RuleLine key={`${r.label}${i}`} label={r.label} value={briefOf(r)}>{wordingOf(r)}</RuleLine>);

/** Rules read as sentences: the name on the left, the words on the right. */
function Sentences({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  const pad = useFramePad();
  return <>{rows.map((r, i) => <div key={`${r.label}${i}`} className={`grid gap-5 border-b border-border/70 last:border-b-0 ${pad} py-[9px] text-[13px] leading-relaxed`} style={{ gridTemplateColumns: "190px minmax(0,1fr)" }}><div className="font-semibold">{r.label}</div><div className="min-w-0 max-w-[820px] has-[.columns-2]:max-w-none">{r.value}</div></div>)}</>;
}
/** Past this many sentences they run in two columns. */
const LONG_RUN = 8;
/** A long run of rules reads one sentence to a line. */
const sentences = (text: string) => { const list = text.split(/(?<=[a-z0-9)]\.)\s+(?=[A-Z])/); return list.length > LONG_RUN ? <span className="block columns-2 gap-10">{list.map((x) => <span key={x} className="block break-inside-avoid pb-1.5">{x}</span>)}</span> : list.length > 3 ? <span className="flex flex-col gap-1.5">{list.map((x) => <span key={x}>{x}</span>)}</span> : text; };
const sentenceRows = (rows: RuleBookRow[]) => rows.map((r) => ({ label: r.label, value: r.tail?.full ? <>{r.full}<span className="text-muted-foreground">{r.tail.full}</span></> : sentences(r.full) }));
const SentenceCard = ({ section }: { section: RuleBookSection | null }) => section && (
  <Card><CardHead title={section.title} info={section.desc ? <span>{section.desc}</span> : undefined} /><Sentences rows={sentenceRows(section.rows)} /></Card>
);

export function KeyDatesCard({ dates, phase, today }: { dates: KeyDate[]; phase: string; today: string }) {
  if (!dates.length) return null;
  const line = keyDatesLine(dates, today);
  const { y } = line;
  const seg = (at: [number, number] | null, cls: string) => at && <line x1={at[0]} x2={at[1]} y1={y} y2={y} className={cls} strokeWidth={8} />;
  // A dark card needs a lighter navy than the light one.
  const navy = "stroke-secondary dark:stroke-[#6E87B5]";
  return (
    <Card>
      <CardHead title="Key Dates" right={<span className="text-[12px] text-muted-foreground">{phase}</span>}
        info={dates.filter((d) => d.help).map((d) => <span key={d.key}><b>{d.label}</b> {d.help}</span>)} />
      <div className="px-5 py-3">
        <svg viewBox={`0 0 ${LINE_W} ${line.height}`} role="img" aria-label="The season's dates on a line" className="block w-full fill-muted-foreground text-[12px]">
          <line x1={40} x2={LINE_W - 40} y1={y} y2={y} strokeWidth={8} strokeLinecap="round" className="stroke-border" />
          {seg(line.played, "stroke-primary")}
          {seg(line.playoffs, navy)}
          {line.labels.map((l) => {
            const [a, b] = labelY(l, line);
            return l.lane > 0 || Math.abs(l.textX - l.x) > 60 ? <line key={l.key} x1={l.x} x2={l.x} y1={y} y2={l.up ? b + 6 : a - 14} strokeWidth={1} className="stroke-border" /> : null;
          })}
          {line.labels.map((l) => {
            const [a, b] = labelY(l, line);
            return (
              <g key={l.key} textAnchor="middle" strokeWidth={5} className="stroke-background [paint-order:stroke]">
                <circle cx={l.x} cy={y} r={8} strokeWidth={2.5} className={`stroke-background ${l.past ? "fill-primary" : "fill-secondary dark:fill-[#6E87B5]"}`} />
                <text x={l.textX} y={a} className="fill-foreground text-[13px] font-semibold">{l.label}</text>
                <text x={l.textX} y={b} className="tabular-nums">{l.when}</text>
              </g>
            );
          })}
          {line.todayX != null && <>
            <line x1={line.todayX} x2={line.todayX} y1={y - 26} y2={y - 9} strokeWidth={2} className="stroke-primary" />
            <text x={line.todayX} y={y - 32} textAnchor="middle" strokeWidth={5} className="fill-foreground stroke-background text-[13px] font-semibold [paint-order:stroke]">Today</text>
          </>}
        </svg>
      </div>
    </Card>
  );
}

/** Cells of a bold line over a muted one, under a card's main table. */
function FactLine({ facts }: { facts: { label: string; value: string }[] }) {
  return <div className="grid grid-cols-3 gap-x-8 gap-y-3 border-t border-border px-5 py-3 text-[13px]">{facts.map((f) => <div key={f.label}><b className="block font-semibold">{f.label}</b><span className="block text-balance text-[12px] leading-snug text-muted-foreground">{f.value}</span></div>)}</div>;
}

function ScoringCard({ scoring }: { scoring: RuleBook["scoring"] }) {
  const { hitting, pitching } = scoring.stats;
  const points = [...hitting, ...pitching].some((s) => s.points != null);
  const table = (title: string, list: RuleBookStat[]) => list.length > 0 && (
    <DeskTable cols={[{ key: "label", label: title, width: "26%" }, { key: "name", label: "" }, { key: "wins", label: points ? "Points" : "Wins", align: "r" }]}
      rows={list.map((s) => ({ key: s.label, cells: { label: <b className="font-semibold">{s.label}</b>, name: s.name, wins: s.points ?? (s.lower ? <b className="font-semibold">Lower</b> : "Higher") } }))} />
  );
  // The first fact is the format; the rest of its line says how a week or a season is decided.
  const how = scoring.note ? scoring.desc.replace(`${scoring.note}.`, "").trim() : scoring.desc;
  return (
    <Card>
      <CardHead title={scoring.title} />
      {hitting.length + pitching.length > 0 && <div className={`grid items-start [&_td]:py-1.5 ${hitting.length && pitching.length ? "grid-cols-2 [&>*+*]:border-l [&>*+*]:border-border" : ""}`}>{table("Hitting", hitting)}{table("Pitching", pitching)}</div>}
      <FactLine facts={[
        { label: titleCase(scoring.note ?? "Format"), value: how || (points ? "Every stat is worth points, and the points decide it." : "") },
        ...scoring.rows.map((r) => ({ label: r.label, value: fullOf(r) })),
        ...(scoring.customs ? [{ label: "Custom Categories", value: scoring.customs }] : []),
      ]} />
    </Card>
  );
}

const SPOT_NAME: Record<string, string> = { BN: "Bench", MiLB: "Minors", IL60: "60-Day IL", RES: "Reserve" };
const SPOT_COLOR: Record<RuleBookSlot["tone"], string> = { hit: "bg-primary", pit: "bg-secondary dark:bg-[#6E87B5]", bench: "bg-[#C3CBD6] dark:bg-muted-foreground/60", minors: "bg-[#C3CBD6] dark:bg-muted-foreground/60", il: "bg-[#C3CBD6] dark:bg-muted-foreground/60" };

function RostersCard({ rosters }: { rosters: RuleBook["rosters"] }) {
  // The problems the league acts on take a row each, in place of the one sentence that lists them.
  const enforce = rosters.rows.findIndex((r) => r.label === SETTINGS_HELP.illegalRosterMode.label);
  const left = enforce < 0 ? rosters.rows : rosters.rows.slice(0, enforce);
  const right = enforce < 0 ? [] : [...rosters.enforcement, ...rosters.rows.slice(enforce + 1)];
  // Two even columns: a long list on the left runs on at the top of the right one.
  const half = Math.ceil((left.length + right.length) / 2);
  const both = [...left, ...right];
  const cut = Math.max(half, both.length - half);
  return (
    <Card>
      <CardHead title={rosters.title} right={rosters.total > 0 ? <b className="text-[12px] font-semibold tabular-nums">{rosters.total} spots</b> : undefined} />
      {rosters.slots.length > 0 && (
        <div className="flex flex-wrap gap-x-[18px] gap-y-3 border-b border-border px-5 py-4">
          {rosters.slots.map((s) => (
            <div key={s.label} className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-semibold text-muted-foreground">{SPOT_NAME[s.label] ?? s.label}</span>
              <span className="flex gap-1" aria-hidden>{Array.from({ length: s.count }, (_, i) => <i key={i} className={`h-[22px] w-3.5 rounded-[3px] ${SPOT_COLOR[s.tone]}`} />)}</span>
              <span className={`font-display text-[20px] leading-none ${NAVY}`}>{s.count}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 items-start [&>*+*]:border-l [&>*+*]:border-border"><div>{ruleLines(both.slice(0, cut))}</div><div className="self-stretch">{ruleLines(both.slice(cut))}</div></div>
    </Card>
  );
}

/** Past this many characters an answer reads as wording under its label, not as the bold answer beside it. */
const ANSWER_MAX = 34;

/** The unit in a setting's name, which the answer beside it says: "Offer Expiry (Hours)", "72 hours". */
const UNIT = / \((Hours|Days)\)$| Days$/;
/** The words under an answer, without the answer said over again at their start. */
function restOf(r: RuleBookRow, long: boolean): string | null {
  const full = wordingOf(r);
  if (long || !full) return full ?? (long || (r.brief && r.short.length > ANSWER_MAX) ? r.short : null);
  const said = [briefOf(r), r.short].find((s) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\. | · )`).test(full));
  const rest = said ? full.slice(said.length).replace(/^(\. | · )/, "") : full;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function TransactionsCard({ section }: { section: RuleBook["transactions"] }) {
  if (!section.groups.length) return <SentenceCard section={section} />;
  return (
    <Card>
      <CardHead title={section.title} />
      <div className="grid [&>*+*]:border-l [&>*+*]:border-border/70" style={{ gridTemplateColumns: `repeat(${section.groups.length}, minmax(0,1fr))` }}>
        {section.groups.map((g) => (
          <section key={g.key} className="px-4 py-3.5">
            <h3 className={`pb-1 font-display text-[23px] font-normal leading-none ${NAVY}`}>{g.title}</h3>
            {g.rows.map((r) => {
              const answer = briefOf(r), long = answer.length > ANSWER_MAX;
              const words = restOf(r, long);
              return (
                <div key={r.label} className="border-b border-border/70 py-[7px] text-[13px] last:border-b-0">
                  <div className="flex justify-between gap-3"><span>{r.label.replace(UNIT, "")}</span>{!long && <b className="text-right font-semibold">{answer}</b>}</div>
                  {words && <div className="pt-0.5 text-[12px] leading-[1.45] text-muted-foreground">{words}</div>}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      {section.other.length > 0 && <div className="border-t border-border"><Sentences rows={sentenceRows(section.other)} /></div>}
    </Card>
  );
}

function PlayoffsCard({ section, league, franchises, mine, startsOn, today }: { section: RuleBookSection; league: any; franchises: any[]; mine: string | null; startsOn: string | null; today: string }) {
  const p = league.settings?.playoffs ?? {};
  const on = bracketPlayed(league.settings?.scoring?.format, Number(p.teams) || 0);
  const bracket = useSeeds(league, on, !!startsOn && today >= startsOn);
  const { seeded, line } = bracket;
  const team = (id: string) => franchises.find((f) => f.id === id);
  return (
    <Card>
      <CardHead title={section.title} info={<span>{section.desc}</span>} right={line ? <span className="text-[12px] text-muted-foreground">{line}</span> : undefined} />
      {on && seeded.length > 1 && startsOn && (
        <div className="px-5 pb-3 pt-2">
          <ProjectedBracket league={league} seeds={bracket} startsOn={startsOn} fname={(id) => team(id)?.name ?? "Team"} team={(id) => ({ logo: team(id)?.logoUrl, record: bracket.record.get(id) ?? null })} me={mine} stacked={false} />
        </div>
      )}
      {on ? <Facts rows={section.rows} /> : <Sentences rows={sentenceRows(section.rows)} />}
    </Card>
  );
}

/** Short answers in cells, four across; longer wording sits behind the "i" beside the label. */
function Facts({ rows }: { rows: RuleBookRow[] }) {
  return (
    <div className="grid grid-cols-4 border-t border-border/70 text-[13px]">
      {rows.map((r, i) => (
        <div key={r.label} className={`border-border/70 px-5 py-[9px] ${i % 4 ? "border-l" : ""} ${i >= 4 ? "border-t" : ""}`}>
          <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">{r.label}{wordingOf(r) && <InfoPop label={`About ${r.label}`}><span className="text-foreground">{fullOf(r)}</span></InfoPop>}</span>
          <b className="block font-semibold">{briefOf(r)}</b>
        </div>
      ))}
    </div>
  );
}

const RING = ["var(--brand-ink)", "#1C3155", "#8793A5", "var(--brand-pale)", "#5C7FB8", "#C3CBD6"];

/** The pot as a ring, split by payout, with what each place takes; the league's other money rules under it. */
export function DuesRing({ section, dues, pay }: { section: RuleBookSection; dues: any; pay: any }) {
  const lines: { label: string; pct: number; amount: number }[] = pay?.lines ?? [];
  const pot = Number(pay?.pot ?? dues?.collected ?? 0);
  const expected = Number(dues?.expected ?? 0);
  const R = 67, C = 2 * Math.PI * R;
  let at = 0;
  // The payouts are drawn, so their row is not said again; without them the section reads as its rows.
  const rows = lines.length ? section.rows.filter((r) => r.label !== PAYOUTS_LABEL) : section.rows;
  return (
    <>
      {lines.length > 0 && (
        <div className="flex items-center gap-5 py-4">
          <svg viewBox="0 0 170 170" className="w-[160px] shrink-0" role="img" aria-label="How the pot is split">
            <circle cx={85} cy={85} r={R} fill="none" strokeWidth={24} className="stroke-muted" />
            {lines.map((l, i) => {
              const dash = (Math.min(100 - at, l.pct) / 100) * C;
              const turn = -90 + at * 3.6;
              at += l.pct;
              return <circle key={l.label} cx={85} cy={85} r={R} fill="none" strokeWidth={24} stroke={RING[i % RING.length]} strokeDasharray={`${dash} ${C - dash}`} transform={`rotate(${turn} 85 85)`} />;
            })}
            <text x={85} y={87} textAnchor="middle" className="fill-secondary font-display text-[30px] dark:fill-foreground">{fmtMoney(pot)}</text>
            <text x={85} y={104} textAnchor="middle" className="fill-muted-foreground text-[12px]">Pot now</text>
          </svg>
          <div className="min-w-0 flex-1 text-[13px]">
            {lines.map((l, i) => (
              <div key={l.label} className="my-[9px] flex items-center gap-2">
                <i aria-hidden className="h-[11px] w-[11px] shrink-0 rounded-[2px]" style={{ background: RING[i % RING.length] }} />
                <span className="min-w-0 flex-1 leading-tight">{/^\d/.test(l.label) ? `${l.label} Place` : l.label}<span className="block text-[12px] text-muted-foreground">{l.pct}%</span></span>
                <span className={`font-display text-[26px] leading-none ${NAVY}`}>{fmtMoney(l.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="text-[13px]">
        {rows.map((r, i) => <div key={`${r.label}${i}`} className="flex justify-between gap-5 border-b border-border/70 py-[9px]"><span className="flex shrink-0 items-center gap-1.5">{r.label}{r.brief && r.full !== `${r.brief} per team` && <InfoPop label={`About ${r.label}`}>{r.full}</InfoPop>}</span><b className="text-right font-semibold">{r.brief ?? r.full}</b></div>)}
        {expected > 0 && (
          <>
            <div className="flex justify-between gap-5 py-[9px]"><span>Collected, {duesPaidLine(dues)}</span><b className="font-semibold tabular-nums">{fmtMoney(dues.collected)} of {fmtMoney(expected)}</b></div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (Number(dues.collected) / expected) * 100)}%` }} /></div>
          </>
        )}
      </div>
    </>
  );
}
function DuesRail({ section, leagueId, wide = false }: { section: RuleBookSection; leagueId: string; /** The whole page's width: the ring beside the rows. */ wide?: boolean }) {
  const dues = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/dues`], retry: false });
  const pay = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/dues/payouts`], retry: false });
  return <Card><CardHead title={section.title} /><div className={wide ? "grid grid-cols-2 items-center gap-x-10 px-5 py-2 [&>:only-child]:col-span-2" : ""}><DuesRing section={section} dues={dues.data} pay={pay.data} /></div></Card>;
}

/** The page. `banner` is the commissioner's settings-changed notice, `onOpenEditor` the constitution written from League Settings. */
export function RulesDesk({ meta, book, today, banner, onOpenEditor }: { meta: any; book: RuleBook; today: string; banner?: ReactNode; onOpenEditor?: () => void }) {
  const { league, franchises, isCommissioner, myFranchiseId } = meta;
  // The bracket is as tall as the dues beside it; with none, the dues run the page's width under the one-line playoffs.
  const beside = bracketPlayed(league.settings?.scoring?.format, Number(league.settings?.playoffs?.teams) || 0);
  const playoffs = <PlayoffsCard section={book.playoffs} league={league} franchises={franchises ?? []} mine={myFranchiseId ?? null} startsOn={book.keyDates.find((k) => k.key === "playoffsStart")?.date ?? null} today={today} />;
  return (
    <LeagueFrameProvider value="navy">
      {banner}
      <KeyDatesCard dates={book.keyDates} phase={book.phase} today={today} />
      <ScoringCard scoring={book.scoring} />
      <RostersCard rosters={book.rosters} />
      <SentenceCard section={book.cap} />
      <TransactionsCard section={book.transactions} />
      {book.dues && beside ? (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,380px)] items-start gap-6">
          <div className="min-w-0">{playoffs}</div>
          <LeagueFrameProvider value="open"><DuesRail section={book.dues} leagueId={league.id} /></LeagueFrameProvider>
        </div>
      ) : <>{playoffs}{book.dues && <DuesRail section={book.dues} leagueId={league.id} wide />}</>}
      <SentenceCard section={book.keepers} />
      <SentenceCard section={book.draft} />
      <CommishDecisions leagueId={league.id} compact={false} section={(p) => <Card><CardHead title={p.title} info={p.desc ? <span>{p.desc}</span> : undefined} />{p.children}</Card>} />
      <ConstitutionPanel leagueId={league.id} leagueName={league.name} isCommissioner={!!isCommissioner} desk onOpenEditor={onOpenEditor} />
    </LeagueFrameProvider>
  );
}
