/**
 * League Books on the desktop. Table is every team's books season by
 * season, a team opening to its contracts; Bars adds a bar of the cap to every season; Team ranks the league for one
 * season on the left with the chosen team's contracts always open on the right. What the seasons show (cap room,
 * payroll, Frank's dollars, those less salary) is one switch for all three. Every figure is a field the server sent.
 */
import { Fragment, useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { FoCharge, FoContract, FoSeason, FoTeam } from "@shared/hosted/frontOfficeTypes";
import { FOCUS } from "../../AppShell";
import { Card, CardHead } from "../../DesktopShell";
import { FrameBand, Segmented } from "../../leagueFrame";
import { deadLine, metricFor, metricOf, type BooksMetric } from "../LeagueBooks";
import { NAME_GREEN, NAVY, deals, isHeld, nextSort, pct, sortRows, toneOf, type FoProps, type SortState } from "../foParts";
import { NAVY_FILL, PlayerOne, PlayerTwo, SortBtn, TRACK, TeamDot, TeamTag, ToolRow, ariaSort, figureWidth, listRow, useTdClass, useThClass } from "./parts";

type BooksView = "table" | "bars" | "team";
type BooksSort = "name" | "paid" | "earned" | "per" | "ending" | "endSal" | "slots" | `s${number}`;
const VIEWS: { key: BooksView; label: string }[] = [{ key: "table", label: "Table" }, { key: "bars", label: "Bars" }, { key: "team", label: "Team" }];

/** What the figures mean, behind the "i". */
export function booksInfo({ page, values }: Pick<FoProps, "page" | "values">): ReactNode {
  return <><span>{page.copy.books}</span>{page.leagueLast && page.copy.paidEarned && <span>{page.copy.paidEarned}</span>}{values && page.copy.values && <span>{page.copy.values}</span>}</>;
}

/** What the season figures print, whichever view draws them. */
function useBooks(fo: FoProps) {
  const { page, f, values } = fo;
  const [metricPick, setMetric] = useState<BooksMetric>("room");
  const [frankUnder, setFrankUnder] = useState(false);
  const metric = metricFor(metricPick, values);
  const head = page.valuesHead;
  const under = values && frankUnder;
  const title: Record<BooksMetric, string> = { room: "Cap Room", pay: "Payroll", val: head, net: `${head} Less Salary` };
  const metrics = ([["room", true], ["pay", true], ["val", values], ["net", values]] as const).filter(([, on]) => on).map(([key]) => ({ key, label: title[key] }));
  const show = (b: FoSeason) => (metric === "val" ? f.usd0(b.value) : metric === "net" ? f.signed0(b.net) : f.usd(metric === "room" ? b.room : b.used));
  const tone = (b: FoSeason) => (metric === "room" && b.over ? "text-destructive" : metric === "net" ? toneOf(b.net) : "");
  // Frank has no set for some seasons: the line under the number falls back to what the books hold.
  const sub = (b: FoSeason) => (under && b.value != null ? `Projected\u00a0${f.usd0(b.value)}` : (metric === "pay" && deadLine(b, f.usd)) || deals(b.players));
  const per = (x: number | null | undefined) => (x == null ? "-" : `${page.capUnit}${x.toFixed(2)}`);
  const tools = (
    <ToolRow>
      <Segmented items={metrics} active={metric} onChange={setMetric} label="What the seasons show" />
      {values && <label className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">{head} Under Each Number <Switch checked={frankUnder} onCheckedChange={setFrankUnder} data-no-touch-target className="h-[22px] w-10 [&>span]:h-[18px] [&>span]:w-[18px] [&>span]:data-[state=checked]:translate-x-[18px]" /></label>}
    </ToolRow>
  );
  return { metric, title: title[metric], under, show, tone, sub, per, tools };
}
type Books = ReturnType<typeof useBooks>;

export function LeagueBooks({ fo }: { fo: FoProps }) {
  const [view, setView] = useState<BooksView>("table");
  const [open, setOpen] = useState<string | null>(fo.page.myFranchiseId);
  const bk = useBooks(fo);
  return (
    <div data-testid="fo-books">
      <Card>
        <CardHead title="League Books" info={booksInfo(fo)} right={<Segmented items={VIEWS} active={view} onChange={setView} label="Layout" />} />
        {bk.tools}
        {view === "team" ? <TeamBooks fo={fo} bk={bk} open={open} onOpen={setOpen} /> : <BooksTable fo={fo} bk={bk} bars={view === "bars"} open={open} onOpen={setOpen} />}
      </Card>
    </div>
  );
}

const LINE = "block text-[11px] font-normal leading-[1.25] text-muted-foreground";

/** A season's cap hit as a block: an outline where he counts nothing. */
const Block = ({ children, zero }: { children: ReactNode; zero: boolean }) => (
  <span className={cn("block rounded-[3px] text-center text-[12px] font-semibold leading-5", zero ? "text-secondary shadow-[inset_0_0_0_1px_hsl(var(--secondary))] dark:text-foreground" : `${NAVY_FILL} text-secondary-foreground`)}>{children}</span>
);

function BooksTable({ fo, bk, bars, open, onOpen }: { fo: FoProps; bk: Books; bars: boolean; open: string | null; onOpen: (id: string | null) => void }) {
  const { page, f } = fo;
  const [sort, setSort] = useState<SortState<BooksSort>>({ key: "s0", dir: -1 });
  const th = useThClass(), td = useTdClass();
  const lastSeason = page.leagueLast?.season ?? page.teams.find((t) => t.last)?.last?.season ?? null;
  const hasLast = lastSeason != null;
  const n = page.seasons.length;
  const perHead = `Per ${page.capUnit}1`;
  const lastHeads: { k: BooksSort; label: string }[] = hasLast ? [{ k: "paid", label: "Paid" }, { k: "earned", label: "Earned" }, { k: "per", label: perHead }] : [];
  const afterHeads: { k: BooksSort; label: string }[] = [{ k: "ending", label: "Deals Ending" }, { k: "endSal", label: "Salary Ending" }, { k: "slots", label: "Open Slots" }];
  const totals = page.league;
  // Every figure column takes one width: the widest header, figure or line under a figure.
  const width = figureWidth([...lastHeads, ...afterHeads].map((h) => h.label), [...page.teams.map((t) => t.seasons), totals].map((s) => s.flatMap((b) => [bk.show(b), bk.under ? bk.sub(b) : null])), true);

  const by = (t: FoTeam): number | string | null | undefined => {
    const k = sort.key;
    if (k === "name") return t.name;
    if (k === "paid") return t.last?.paid;
    if (k === "earned") return t.last?.earned;
    if (k === "per") return t.last?.perDollar;
    if (k === "ending") return t.seasons[0]?.ending;
    if (k === "endSal") return t.seasons[0]?.endingSalary;
    if (k === "slots") return t.slotsOpen;
    const b = t.seasons[Number(k.slice(1))];
    return b ? metricOf(bk.metric, b) : null;
  };
  const onSort = (k: BooksSort) => setSort(nextSort(sort, k));
  const head = (k: BooksSort, label: string, o: Parameters<typeof th>[0]) => <th key={k} scope="col" aria-sort={ariaSort(sort, k)} style={o?.first ? undefined : { width }} className={th({ ...o, wrap: true })}><SortBtn k={k} label={label} sort={sort} onSort={onSort} /></th>;
  const group = (span: number, label?: string, last?: boolean) => <th colSpan={span} scope="colgroup" className={cn("bg-muted/60 px-2.5 pb-1 pt-2.5 text-center font-display text-[16px] font-normal leading-none", NAVY, label && "border-l border-border", last && "pr-5")}>{label}</th>;

  const season = (b: FoSeason, j: number, key: number) => (
    <td key={key} className={cn(td({ right: true, sep: j === 0 }), "tabular-nums")}>
      {bars ? (
        <span className="block">
          <b className={cn("font-semibold", bk.tone(b))}>{bk.show(b)}</b>
          <span className={cn("my-0.5 block h-[7px] overflow-hidden rounded-[3px]", TRACK)}><i className={cn("block h-full", bk.metric === "val" || bk.metric === "net" ? "bg-primary" : b.over ? "bg-destructive" : NAVY_FILL)} style={{ width: `${pct(bk.metric === "val" || bk.metric === "net" ? b.value : b.used, b.capTotal)}%` }} /></span>
          <span className={LINE}>{bk.sub(b)}</span>
        </span>
      ) : <><b className={cn("font-semibold", bk.tone(b))}>{bk.show(b)}</b><span className={LINE}>{bk.sub(b)}</span></>}
    </td>
  );
  const inner = "bg-card text-[13px]";
  const contract = (c: FoContract) => (
    <tr key={c.playerId} className={inner}>
      <td className={cn(td({ first: true }), "!pl-14")}><PlayerTwo p={c} note={hasLast ? null : c.term} /></td>
      {hasLast && <td colSpan={3} className={cn(td({ sep: true }), "text-[12px] leading-snug text-muted-foreground")}>{c.term}<br />{c.yearsText}</td>}
      {c.seasons.map((s, j) => (
        <td key={s.season} className={cn(td({ right: true, sep: j === 0 }), "tabular-nums")}>
          {s.hit == null ? (bars ? "" : "-") : bars ? <Block zero={s.hit === 0}>{f.usd(s.hit)}</Block> : f.usd(s.hit)}
          {bk.under && s.hit != null && s.value != null && <span className={LINE}>{`Projected\u00a0${f.fv(s.value)}`}</span>}
        </td>
      ))}
      <td colSpan={3} className={cn(td({ right: true, last: true, sep: true }), "text-[12px] leading-snug text-muted-foreground")}>{c.note && (c.cutCost === 0 || isHeld(c)) ? c.note : <>Cut Cost {f.usd(c.cutCost)}{c.note && <span className="block">{c.note}</span>}</>}</td>
    </tr>
  );
  const charge = (ch: FoCharge, i: number) => (
    <tr key={`${ch.kind}-${i}`} className={inner}>
      <td className={cn(td({ first: true }), "!pl-14")}><b className="font-semibold">{ch.name ?? ch.label}</b>{ch.name && <span className="block text-[11.5px] text-muted-foreground">{ch.label}</span>}</td>
      {hasLast && <td colSpan={3} className={td({ sep: true })} />}
      {page.seasons.map((s, j) => <td key={s} className={cn(td({ right: true, sep: j === 0 }), "tabular-nums text-destructive")}>{ch.bySeason[j] ? f.usd(ch.bySeason[j]) : "-"}</td>)}
      <td colSpan={3} className={td({ sep: true, last: true })} />
    </tr>
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-[13px]">
        <thead>
          <tr>{group(1)}{hasLast && group(3, `${lastSeason} Season`)}{group(n, `${bk.title} by Season`)}{group(3, `After ${page.season}`, true)}</tr>
          <tr>
            {head("name", "Team", { first: true })}
            {lastHeads.map((h, i) => head(h.k, h.label, { right: true, sep: i === 0 }))}
            {page.seasons.map((s, i) => head(`s${i}`, String(s), { right: true, sep: i === 0 }))}
            {afterHeads.map((h, i) => head(h.k, h.label, { right: true, sep: i === 0, last: i === 2 }))}
          </tr>
        </thead>
        <tbody>
          {sortRows(page.teams, by, sort.dir).map((t, i) => {
            const on = open === t.franchiseId;
            return (
              <Fragment key={t.franchiseId}>
                <tr className={listRow(i, t.mine)} data-testid={`fo-books-team-${t.franchiseId}`}>
                  <td className={cn(td({ first: true }), "py-2")}>
                    <button type="button" data-no-touch-target aria-expanded={on} onClick={() => onOpen(on ? null : t.franchiseId)} className={cn("rounded-sm", FOCUS)}>
                      <TeamTag id={t.franchiseId} name={t.name} size={26} sub={[t.manager, on ? "Hide Contracts" : "Show Contracts"].filter(Boolean).join(" · ")} />
                    </button>
                  </td>
                  {hasLast && <><td className={cn(td({ right: true, sep: true }), "tabular-nums")}>{f.usd(t.last?.paid)}</td><td className={cn(td({ right: true }), "tabular-nums")}>{f.usd0(t.last?.earned)}</td><td className={cn(td({ right: true }), "font-semibold tabular-nums")}>{bk.per(t.last?.perDollar)}</td></>}
                  {t.seasons.map((b, j) => season(b, j, b.season))}
                  <td className={cn(td({ right: true, sep: true }), "tabular-nums")}>{t.seasons[0]?.ending}</td><td className={cn(td({ right: true }), "tabular-nums")}>{f.usd(t.seasons[0]?.endingSalary)}</td><td className={cn(td({ right: true, last: true }), "whitespace-nowrap tabular-nums")}>{t.slotsOpen} of {t.slotsTotal}</td>
                </tr>
                {on && <>
                  {t.contracts.map(contract)}
                  {t.charges.map(charge)}
                  <tr className={inner}><td colSpan={1 + (hasLast ? 3 : 0) + n + 3} className={cn(td({ first: true, last: true }), "!pl-14 text-[12px] text-muted-foreground")}><b className={cn("font-semibold", NAVY)}>Contract Slots in {page.season}</b> · {(t.slots[0] ?? []).map((s) => (s.count == null ? `${s.label}: No limit` : `${s.label}: ${s.used} of ${s.count} used`)).join(" · ")}</td></tr>
                </>}
              </Fragment>
            );
          })}
          <tr className={cn("bg-[#EEF2F7] font-bold dark:bg-muted [&>td]:border-b-0", NAVY)}>
            <td className={cn(td({ first: true }), "py-2")}>League</td>
            {hasLast && <><td className={cn(td({ right: true, sep: true }), "tabular-nums")}>{f.usd0(page.leagueLast?.paid)}</td><td className={cn(td({ right: true }), "tabular-nums")}>{f.usd0(page.leagueLast?.earned)}</td><td className={cn(td({ right: true }), "tabular-nums")}>{bk.per(page.leagueLast?.perDollar)}</td></>}
            {totals.map((b, j) => season(b, j, b.season))}
            <td className={cn(td({ right: true, sep: true }), "tabular-nums")}>{totals[0]?.ending}</td><td className={cn(td({ right: true }), "tabular-nums")}>{f.usd(totals[0]?.endingSalary)}</td><td className={cn(td({ right: true, last: true }), "whitespace-nowrap tabular-nums")}>{page.slotsOpen} of {page.slotsTotal}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** The league ranked for one season beside the chosen team's contracts. */
function TeamBooks({ fo, bk, open, onOpen }: { fo: FoProps; bk: Books; open: string | null; onOpen: (id: string | null) => void }) {
  const { page, f, si } = fo;
  const th = useThClass(), td = useTdClass();
  const team = page.teams.find((t) => t.franchiseId === (open ?? page.myFranchiseId)) ?? page.teams[0];
  const at = (t: FoTeam) => (t.seasons[si] ? metricOf(bk.metric, t.seasons[si]) : null);
  const list = sortRows(page.teams, at, -1);
  const most = Math.max(1, ...page.teams.map((t) => Math.abs(at(t) ?? 0)));
  const total = page.league[si];
  const width = figureWidth(["Cut Cost"], [...team.seasons.flatMap((b) => [[bk.show(b), bk.sub(b)]]), ...team.contracts.map((c) => c.seasons.flatMap((s) => [f.usd(s.hit), bk.under && s.value != null ? `Projected\u00a0${f.fv(s.value)}` : null]))]);
  const facts: [ReactNode, string][] = [
    ...(team.last ? [[f.usd(team.last.paid), "Paid"], [f.usd0(team.last.earned), "Earned"], [bk.per(team.last.perDollar), `Per ${page.capUnit}1`]] as [ReactNode, string][] : []),
    [team.seasons[0]?.ending, "Deals Ending"], [f.usd(team.seasons[0]?.endingSalary), "Salary Ending"], [`${team.slotsOpen} of ${team.slotsTotal}`, "Open Slots"],
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[390px_minmax(0,1fr)]" data-testid="fo-books-side">
      <div className="lg:border-r lg:border-border">
        <FrameBand className="justify-between">
          <span>{bk.title}</span>
          <span role="group" aria-label="Season" className="inline-flex gap-2.5">{page.seasons.map((s, i) => <button key={s} type="button" data-no-touch-target aria-pressed={i === si} onClick={() => fo.setRoute({ season: s })} className={cn("border-b-2 font-semibold", FOCUS, i === si ? cn("border-primary", NAVY) : "border-transparent text-muted-foreground")}>{s}</button>)}</span>
        </FrameBand>
        {list.map((t, i) => {
          const on = t.franchiseId === team.franchiseId;
          return (
            <button key={t.franchiseId} type="button" aria-pressed={on} onClick={() => onOpen(t.franchiseId)} className={cn("flex w-full items-center gap-2.5 border-b border-border/70 px-5 py-[7px] text-left", FOCUS, on && "bg-primary/10 shadow-[inset_3px_0_hsl(var(--primary))]")}>
              <span className={cn("w-5 font-display text-[20px] leading-none", NAME_GREEN)}>{i + 1}</span>
              <TeamDot id={t.franchiseId} name={t.name} />
              <span className="min-w-0 flex-1"><span className={cn("font-semibold", NAME_GREEN)}>{t.name}</span><span className={cn("mt-1 block h-1.5 overflow-hidden rounded-[3px]", TRACK)}><i className={cn("block h-full", t.mine ? "bg-primary" : NAVY_FILL)} style={{ width: `${pct(Math.abs(at(t) ?? 0), most)}%` }} /></span></span>
              <b className={cn("w-16 text-right font-semibold tabular-nums", t.seasons[si] && bk.tone(t.seasons[si]))}>{t.seasons[si] ? bk.show(t.seasons[si]) : "-"}</b>
            </button>
          );
        })}
        <div className="flex justify-between border-b border-border px-5 py-2.5 font-semibold"><span>League</span><span className="tabular-nums">{total ? bk.show(total) : "-"}</span></div>
        <FrameBand>Contract Slots in {page.season}</FrameBand>
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead><tr><th scope="col" className={th({ first: true })}>Deal Length</th><th scope="col" className={th({ right: true })}>Used</th><th scope="col" className={th({ right: true, last: true })}>Open</th></tr></thead>
          <tbody>{(team.slots[0] ?? []).map((s) => <tr key={s.years}><td className={td({ first: true })}>{s.label}</td><td className={td({ right: true })}>{s.count == null ? s.used : `${s.used} of ${s.count}`}</td><td className={td({ right: true, last: true })}>{s.count == null ? "No limit" : s.left}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2.5 px-5 py-3">
          <span className="flex items-center gap-2.5"><TeamDot id={team.franchiseId} name={team.name} size={34} /><span><span className={cn("text-[15px] font-semibold", NAME_GREEN)}>{team.name}</span>{team.manager && <span className="block text-[12px] text-muted-foreground">{team.manager}</span>}</span></span>
          {facts.map(([v, label]) => <span key={label} className="whitespace-nowrap text-[12px] text-muted-foreground"><b className={cn("text-[14px] tabular-nums", NAVY)}>{v}</b> {label}</span>)}
        </div>
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full border-separate border-spacing-0 text-[13px]">
            <thead><tr><th scope="col" className={th({ first: true })}>Contract</th><th scope="col" className={th()}>Term</th>{page.seasons.map((s) => <th key={s} scope="col" style={{ width }} className={th({ right: true })}>{s}</th>)}<th scope="col" style={{ width }} className={th({ right: true, last: true })}>Cut Cost</th></tr></thead>
            <tbody>
              {team.contracts.map((c, i) => (
                <tr key={c.playerId} className={listRow(i)}>
                  <td className={td({ first: true })}><PlayerOne p={c} />{c.note && <span className={LINE}>{c.note}</span>}</td>
                  <td className={cn(td(), "whitespace-nowrap text-muted-foreground")}>{c.yearsLeft > 1 ? `Through ${c.finalSeason}` : c.yearsText}</td>
                  {c.seasons.map((s) => <td key={s.season} className={cn(td({ right: true }), "tabular-nums")}>{s.hit == null ? "-" : f.usd(s.hit)}{bk.under && s.hit != null && s.value != null && <span className={LINE}>{`Projected\u00a0${f.fv(s.value)}`}</span>}</td>)}
                  <td className={cn(td({ right: true, last: true }), "tabular-nums")}>{isHeld(c) ? "-" : f.usd(c.cutCost)}</td>
                </tr>
              ))}
              {team.charges.map((ch, i) => (
                <tr key={`${ch.kind}-${i}`}>
                  <td className={cn(td({ first: true }), "font-semibold")}>{ch.name ?? ch.label}</td><td className={cn(td(), "whitespace-nowrap text-destructive")}>{ch.name ? ch.label : ""}</td>
                  {page.seasons.map((s, j) => <td key={s} className={cn(td({ right: true }), "tabular-nums text-destructive")}>{ch.bySeason[j] ? f.usd(ch.bySeason[j]) : "-"}</td>)}
                  <td className={td({ last: true })} />
                </tr>
              ))}
              <tr className={cn("bg-[#EEF2F7] font-bold dark:bg-muted [&>td]:border-b-0", NAVY)}>
                <td className={cn(td({ first: true }), "py-2")}>{bk.title}</td><td className={td()} />
                {team.seasons.map((b) => <td key={b.season} className={cn(td({ right: true }), "tabular-nums")}><span className={bk.tone(b)}>{bk.show(b)}</span><span className={LINE}>{bk.sub(b)}</span></td>)}
                <td className={td({ last: true })} />
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
