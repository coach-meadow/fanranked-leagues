/**
 * Front Office, Team View: one team in fine detail. The statement lays its cap and its players out season
 * by season with the team's rank under each number; the dot strips place it among the league's teams; and the what-if
 * tries cuts and auction targets on its books. Nothing is saved: every change asks the server for the
 * team as it would stand (POST front-office/what-if) and the statement, the dots and the contracts redraw from the
 * answer. A member tries a what-if on his own team, the commissioner on any; any member may look at any team.
 */
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TeamBadge } from "@/components/ui/team-badge";
import { PanelFoot } from "@/components/leagues/look/kit";
import { ordinal } from "@shared/hosted/ordinal";
import type { FoChange, FoContract, FoRanks, FoSeason, FoTeam } from "@shared/hosted/frontOfficeTypes";
import { PlayerTwo, TextButton, TextPicks } from "../contractLook";
import { Card, CardHead, DeskTable } from "../DesktopShell";
import { FrameBand, LeagueFrameProvider } from "../leagueFrame";
import { mineFirst } from "./sortRows";
import { useWhatIf } from "./useWhatIf";
import { steadyRows, toggleCut, toggleTarget } from "./whatIfScenario";
import {
  Cell, DOWN, GHead, GRow, GridButton, HC, NAME_GREEN, NAVY, PhoneHead, Pn, PlainName, Sub, TryButton, UP,
  anyOf, chargeBlocks, contractBlocks, countWord, deals, isHeld, playerSub, rowTone, seasonsWord, shortYear, yrs, type BlockCell, type FoFmt, type FoProps,
} from "./foParts";

// ── The statement ────────────────────────────────────────────────────────────

interface Line {
  label: string;
  /** The figure. */
  main: (b: FoSeason) => string;
  /** The what-if's change to it, when there is one. */
  change?: keyof FoChange;
  changeText?: (d: number) => string;
  /** A rise in it is bad for the team (salaries, dead money), so it prints red. */
  lessIsGood?: boolean;
  /** The team's rank in it, and the word after the rank: "3rd most". */
  rank?: keyof FoRanks;
  rankWord?: string;
  /** The line under the figure when there is no change and no rank. */
  note?: (b: FoSeason) => string;
  /** Green above zero, red below. */
  signedTone?: boolean;
  row?: "b" | "tot";
  /** One of Frank's lines: the figure it prints, so the line is left out when Frank has none for any season. */
  frank?: (b: FoSeason) => number | null;
}

function statementLines(f: FoFmt, values: boolean, head: string): { cap: Line[]; players: Line[] } {
  const plain = (d: number) => `${d > 0 ? "+" : ""}${d}`;
  const cap: Line[] = [
    { label: "Salary Cap", main: (b) => f.usd(b.capTotal) },
    { label: "Salaries", main: (b) => f.usd(b.salaries), change: "salaries", lessIsGood: true, note: (b) => deals(b.players) },
    { label: "Dead Money", main: (b) => f.usd(b.deadCap), change: "deadCap", lessIsGood: true },
    { label: "Retained Salary", main: (b) => f.usd(b.retainedOut), change: "retainedOut", lessIsGood: true },
    { label: "Total Charged", main: (b) => f.usd(b.used), change: "used", lessIsGood: true, rank: "used", rankWord: "highest", row: "b" },
    { label: "Cap Room", main: (b) => f.usd(b.room), change: "room", rank: "room", rankWord: "most", row: "tot" },
  ];
  const players: Line[] = [
    { label: "Players Under Contract", main: (b) => String(b.players), change: "players", changeText: plain },
    ...(values ? [
      { label: `${head} Under Contract`, main: (b: FoSeason) => f.usd0(b.value), change: "value" as const, rank: "value" as const, rankWord: "most", frank: (b: FoSeason) => b.value },
      { label: `${head} Less Salary`, main: (b: FoSeason) => f.signed0(b.net), change: "net" as const, rank: "net" as const, rankWord: "best", signedTone: true, row: "b" as const, frank: (b: FoSeason) => b.net },
    ] : []),
    { label: "Average Age, Weighted by Salary", main: (b) => (b.avgAge == null ? "-" : b.avgAge.toFixed(1)), change: "avgAge", changeText: (d) => `${d > 0 ? "+" : ""}${d.toFixed(1)}`, lessIsGood: true, rank: "avgAge", rankWord: "oldest" },
    { label: "Payroll on Players 30 and Over", main: (b) => (b.over30Pct == null ? "-" : `${Math.round(b.over30Pct)}%`), change: "over30Pct", changeText: (d) => `${d > 0 ? "+" : ""}${Math.round(d)} pts`, lessIsGood: true, rank: "over30", rankWord: "highest" },
    { label: "Deals Ending", main: (b) => String(b.ending), change: "ending", changeText: plain, lessIsGood: true, note: (b) => (b.ending ? `${f.usd(b.endingSalary)} comes off` : "") },
  ];
  return { cap, players };
}

/** What prints under a statement figure: the what-if's change, else the team's rank, else the line's own note. */
function underLine(line: Line, b: FoSeason, f: FoFmt): { text: string; tone: "up" | "down" | null } {
  const d = line.change ? b.change?.[line.change] : undefined;
  if (d != null && d !== 0) return { text: `${line.changeText ? line.changeText(d) : f.signed(d)} what if`, tone: (d > 0) === !line.lessIsGood ? "up" : "down" };
  const rank = line.rank ? b.rank?.[line.rank] : null;
  if (rank != null) return { text: `${ordinal(rank)} ${line.rankWord}`, tone: null };
  return { text: line.note ? line.note(b) : "", tone: null };
}

const ST_CELL = "border-b border-border/70 py-1.5 text-[13px]";

function StatementRows({ title, lines, seasons, years, f }: { title: string; lines: Line[]; seasons: FoSeason[]; years: number[]; f: FoFmt }) {
  return (
    <>
      <thead>
        <tr className="bg-muted/60 text-[12px] font-semibold text-muted-foreground">
          <th scope="col" className="border-b border-border py-2 pl-5 pr-3 text-left font-semibold">{title}</th>
          {years.map((y, i) => <th key={y} scope="col" className={cn("border-b border-border px-2.5 py-2 text-right font-semibold last:pr-5", i === 0 && "border-l")}>{y}</th>)}
        </tr>
      </thead>
      <tbody>
        {lines.filter((line) => !line.frank || anyOf(seasons, line.frank)).map((line, r) => {
          const total = line.row === "tot";
          return (
            <tr key={line.label} className={cn(total ? "bg-secondary/[0.08] font-bold text-secondary dark:bg-muted dark:text-foreground" : r % 2 === 1 ? "bg-card" : "", line.row === "b" && "font-semibold")}>
              <td className={cn(ST_CELL, "whitespace-nowrap pl-5 pr-3")}>{line.label}</td>
              {seasons.map((b, i) => {
                // A season Frank has no set for: his line prints a dash there, with nothing under it.
                const under = line.frank && line.frank(b) == null ? { text: "", tone: null } : underLine(line, b, f);
                const tone = line.signedTone && b.net != null ? (b.net < 0 ? DOWN : b.net > 0 ? UP : "") : line.change === "room" && b.over ? "text-destructive" : "";
                return <td key={b.season} className={cn(ST_CELL, "whitespace-nowrap px-2.5 text-right last:pr-5", i === 0 && "border-l border-l-border")}><span className={tone}>{line.main(b)}</span>{under.text && <Under tone={under.tone}>{under.text}</Under>}</td>;
              })}
            </tr>
          );
        })}
      </tbody>
    </>
  );
}

/** The small line under a figure on the desktop. */
function Under({ tone, children }: { tone?: "up" | "down" | null; children: ReactNode }) {
  return <span className={cn("block whitespace-nowrap text-[11.5px] leading-[1.35]", tone === "up" ? UP : tone === "down" ? DOWN : "font-normal text-muted-foreground")}>{children}</span>;
}

// ── Where the team stands ────────────────────────────────────────────────────

interface Measure { label: string; get: (b: FoSeason) => number | null; rank: (r: FoRanks) => number | null; fmt: (n: number | null) => string; word: string }

/** One measure across the league: a dot a team, placed between the lowest and the highest. */
function DotStrip({ m, team, others, was, total }: { m: Measure; team: { abbr: string; b: FoSeason }; others: { id: string; abbr: string; b: FoSeason }[]; /** Where the team stood before the what-if. */ was: FoSeason | null; total: number }) {
  const mine = m.get(team.b);
  const before = was ? m.get(was) : null;
  const moved = before != null && mine != null && before !== mine;
  const field = [...others, team].map((t) => ({ abbr: t.abbr, v: m.get(t.b) })).filter((t): t is { abbr: string; v: number } => t.v != null);
  if (mine == null || field.length === 0) return null;
  const lowTeam = field.reduce((a, t) => (t.v < a.v ? t : a));
  const highTeam = field.reduce((a, t) => (t.v > a.v ? t : a));
  // The strip runs from the lowest to the highest point drawn, the ring of the old place among them.
  const lo = moved ? Math.min(lowTeam.v, before) : lowTeam.v;
  const hi = moved ? Math.max(highTeam.v, before) : highTeam.v;
  const left = (v: number) => `${hi === lo ? 50 : Math.round(((v - lo) / (hi - lo)) * 1000) / 10}%`;
  const rank = team.b.rank ? m.rank(team.b.rank) : null;
  return (
    <div className="border-b border-border py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-bold">{m.label}</span>
        <span className="whitespace-nowrap"><span className={cn("font-display text-[22px] leading-none", NAVY)}>{m.fmt(mine)}</span>{rank != null && <> <span className="text-[12px] text-muted-foreground">{ordinal(rank)} {m.word} of {total}</span></>}</span>
      </div>
      <div className="relative mx-2.5 my-[3px] h-[22px]" aria-hidden>
        <span className="absolute inset-x-0 top-2.5 h-0.5 bg-[#C9D3E2] dark:bg-border" />
        {others.map((t) => { const v = m.get(t.b); return v == null ? null : <span key={t.id} title={`${t.abbr} ${m.fmt(v)}`} className="absolute top-1.5 -ml-[5px] h-2.5 w-2.5 rounded-full border-[1.5px] border-background bg-[#8795ab]" style={{ left: left(v) }} />; })}
        {moved && <span className="absolute top-1 z-[1] -ml-[7px] h-3.5 w-3.5 rounded-full border-[1.5px] border-dashed border-primary bg-background" style={{ left: left(before) }} />}
        <span className="absolute top-[3px] z-[2] -ml-2 h-4 w-4 rounded-full border-2 border-background bg-primary shadow-[0_0_0_1.5px_hsl(var(--primary))]" style={{ left: left(mine) }} />
      </div>
      <div className="flex justify-between text-[12px] text-muted-foreground"><span>{m.fmt(lowTeam.v)} {lowTeam.abbr}</span><span>{highTeam.abbr} {m.fmt(highTeam.v)}</span></div>
    </div>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────

const changeLine = (n: number, noun = "what-if change") => (n === 0 ? "Today's books" : n === 1 ? `1 ${noun}` : `${n} ${noun}s`);

/** The line under a contract's name: what the what-if did to it, else who he is. */
function contractSub(c: FoContract, f: FoFmt): { text: string; tone: "up" | "down" | null } {
  if (c.tried === "cut") return { text: `Cut: ${f.usd(c.cutCost)} of dead money in all`, tone: "down" };
  if (c.tried === "target") return { text: `Auction target: starts at ${f.usd(c.salary)}, ${c.term}`, tone: "up" };
  // A held deal (it ran out, the team has not decided yet): the server's note says so.
  if (isHeld(c) && c.note) return { text: `${playerSub(c)} · ${c.note}`, tone: null };
  return { text: playerSub(c), tone: null };
}

export function TeamView({ fo }: { fo: FoProps }) {
  const team = fo.page.teams.find((t) => t.franchiseId === fo.teamId) ?? fo.page.teams[0];
  if (!team) return null;
  return (
    <div data-testid="fo-team">
      <div className={cn("grid gap-[7px]", fo.page.teams.length === 12 ? "grid-cols-6 xl:grid-cols-12" : "grid-cols-[repeat(auto-fit,minmax(92px,1fr))]")}>
        {mineFirst(fo.page.teams).map((t) => {
          const on = t.franchiseId === team.franchiseId;
          return (
            <button key={t.franchiseId} type="button" aria-pressed={on} title={t.name} onClick={() => fo.setRoute({ team: t.franchiseId })} data-testid={`fo-pick-${t.franchiseId}`}
              className={cn("rounded-[9px] border px-[9px] py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background hover:border-secondary")}>
              <span className={cn("block font-display text-[22px] leading-none", !on && NAVY)}>{t.abbr}</span>
              <span className={cn("mt-0.5 block whitespace-nowrap text-[11.5px]", on ? "text-[#D3DBE8]" : "text-muted-foreground")}>{fo.f.usd(t.seasons[0]?.room)} room</span>
            </button>
          );
        })}
      </div>
      <TeamBooks key={team.franchiseId} fo={fo} base={team} />
    </div>
  );
}

/** One team's statement, dot strips and what-if. Keyed by team, so a new team starts from today's books. */
function TeamBooks({ fo, base }: { fo: FoProps; base: FoTeam }) {
  const { page, f, values, si } = fo;
  const wi = useWhatIf(fo.leagueId, base.franchiseId, { keep: true });
  const team = wi.answer?.team ?? base;
  const changes = wi.answer?.changes ?? 0;
  const canTry = page.isCommissioner || (page.myFranchiseId != null && base.franchiseId === page.myFranchiseId);
  const n = page.seasons.length;
  const head = page.valuesHead;
  const lines = statementLines(f, values, head);

  const measures: Measure[] = [
    { label: "Cap Room", get: (b) => b.room, rank: (r) => r.room, fmt: f.usd, word: "most" },
    { label: "Payroll", get: (b) => b.used, rank: (r) => r.used, fmt: f.usd, word: "highest" },
    ...(values ? [
      { label: `${head} Under Contract`, get: (b: FoSeason) => b.value, rank: (r: FoRanks) => r.value, fmt: f.usd0, word: "most" },
      { label: `${head} Less Salary`, get: (b: FoSeason) => b.net, rank: (r: FoRanks) => r.net, fmt: f.signed0, word: "best" },
    ] : []),
  ];
  const others = page.teams.filter((t) => t.franchiseId !== base.franchiseId && t.seasons[si]).map((t) => ({ id: t.franchiseId, abbr: t.abbr, b: t.seasons[si] }));
  const now = team.seasons[si];
  // 1-year deals have none.
  const slots = (team.slots[0] ?? []).filter((s) => s.count != null);

  const cut = (c: FoContract) => wi.apply(toggleCut(wi.scenario, c.playerId));
  const sign = (playerId: string, y: number) => wi.apply(toggleTarget(wi.scenario, playerId, y));
  const cutTried = (id: string) => (wi.scenario.cuts ?? []).includes(id);
  const targetFor = (id: string) => (wi.scenario.targets ?? []).find((t) => t.playerId === id)?.years ?? null;

  // The Net column needs Frank's figure on at least one deal.
  const net = values && anyOf(team.contracts, (c) => c.netOverDeal);
  const [adding, setAdding] = useState(false);
  const status = (<>
    <span className={cn("text-[12.5px]", changes ? "font-semibold text-foreground" : "text-muted-foreground")} aria-live="polite">{changeLine(changes)}</span>
    {canTry && <TryButton onClick={wi.reset} className="bg-transparent hover:bg-transparent">Reset</TryButton>}
  </>);
  // A target signs at his projected price, so there are targets only where the market has a price index.
  const canPrice = canTry && values && page.market.index != null;
  const targets = canPrice ? page.market.freeAgents.filter((p) => p.price != null).slice(0, 8) : [];
  const terms = Array.from({ length: Math.max(1, page.maxYears) }, (_, i) => i + 1);
  const next = anyOf(targets, (p) => p.values[1]) ? page.seasons[1] : undefined;

  return (
    <>
      <div className="mt-4 grid items-start gap-x-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div data-testid="fo-statement" aria-busy={wi.busy || undefined} className="min-w-0">
          <Card>
            <CardHead title={<>{base.name}: {seasonsWord(n)} Statement</>} right={<span className="flex items-center gap-3.5 [&_.text-foreground]:text-white">{status}</span>}
              info={<><span>Under a number is where the team ranks in the league that season. After a what-if, the change from today's books takes its place.</span>{values && page.copy.values && <span>{page.copy.values}</span>}</>} />
            <div className="overflow-x-auto">
              <table className="w-full table-fixed border-collapse">
                <colgroup><col style={{ width: "34%" }} />{page.seasons.map((s) => <col key={s} />)}</colgroup>
                <StatementRows title="The Cap" lines={lines.cap} seasons={team.seasons} years={page.seasons} f={f} />
                <StatementRows title="The Players" lines={lines.players} seasons={team.seasons} years={page.seasons} f={f} />
              </table>
            </div>
          </Card>
        </div>

        <LeagueFrameProvider value="open">
          <div data-testid="fo-stands" className="min-w-0">
            <Card>
              <CardHead title={<>Where {base.abbr} Stands</>} info={<span>Each dot is a team, placed at its real total. The green dot is {base.abbr}; a dashed ring marks where it stood before the what-if.</span>} />
              <TextPicks items={page.seasons.map((s) => ({ key: String(s), label: String(s) }))} active={String(page.seasons[si])} onChange={(k) => fo.setRoute({ season: Number(k) })} label="Season" />
              {now && measures.map((m) => <DotStrip key={m.label} m={m} team={{ abbr: base.abbr, b: now }} others={others} was={wi.answer?.before[si] ?? null} total={page.teams.length} />)}
              {slots.length > 0 && (<>
                <FrameBand className="mt-3 border-b-0 bg-transparent">Contract Slots in {page.season}</FrameBand>
                <DeskTable titleCaseHeads cols={[{ key: "len", label: "Deal Length" }, { key: "used", label: "Used", align: "r" }, { key: "open", label: "Open", align: "r" }]}
                  rows={slots.map((s) => {
                    const over = s.count != null && s.used > s.count;
                    return { key: String(s.years), cells: { len: s.label, used: <span className={over ? DOWN : undefined}>{s.used} of {s.count}</span>, open: <b>{over ? "Over" : s.left}</b> } };
                  })} />
              </>)}
            </Card>
          </div>
        </LeagueFrameProvider>
      </div>

      <div data-testid="fo-what-if">
        <Card>
          <CardHead title={canTry ? "Contracts and What If" : "Contracts"} info={canTry ? <><span>{page.copy.whatIf}</span><span>Each cut or target moves the statement and the league standing above.</span>{targets.length > 0 && <span>{page.market.line}</span>}</> : undefined}
            right={canTry ? <span className="flex flex-wrap items-center gap-x-3.5 gap-y-1 [&_.text-foreground]:text-white">{status}{targets.length > 0 && <TextButton onClick={() => setAdding(!adding)} expanded={adding}>{adding ? "Hide Auction Targets" : "Add an Auction Target ›"}</TextButton>}</span> : undefined} />
          {adding && targets.length > 0 && (
            <div className="border-b border-border">
              <DeskTable titleCaseHeads cols={[{ key: "who", label: "Free Agent" }, { key: "now", label: `${head} ${page.season}`, align: "r" }, { key: "price", label: "Projected Price", align: "r" }, ...(next != null ? [{ key: "next", label: `${head} ${next}`, align: "r" as const }] : []), { key: "sign", label: "Sign For", align: "r" }]}
                rows={targets.map((p) => ({ key: p.playerId, cells: {
                  who: <PlayerTwo id={p.playerId} name={p.name} club={p.mlbTeam} extra={playerSub({ positions: p.positions, age: p.age })} />,
                  now: f.fv(p.values[0]), price: <b>{f.usd(p.price)}</b>, next: f.fv(p.values[1]),
                  sign: <span className="inline-flex gap-[5px]">{terms.map((y) => <TryButton key={y} state={targetFor(p.playerId) === y ? "go" : null} onClick={() => sign(p.playerId, y)}>{yrs(y)}</TryButton>)}</span>,
                } }))} />
            </div>
          )}
          <DeskTable titleCaseHeads cols={[{ key: "who", label: "Contract" }, ...page.seasons.map((s) => ({ key: `s${s}`, label: String(s), align: "c" as const, width: "12%" })), ...(net ? [{ key: "net", label: "Net", align: "r" as const, sep: true, width: "90px" }] : []), ...(canTry ? [{ key: "try", label: "Try It", align: "r" as const, width: "130px" }] : [])]}
            rows={[
              ...steadyRows(base.contracts, team.contracts).map((c) => {
                const under = contractSub(c, f);
                const isCut = c.tried === "cut";
                const cells: Record<string, ReactNode> = {
                  who: <><Pn id={c.playerId} name={c.name} struck={isCut} /><span className={cn("mt-0.5 flex items-baseline gap-1.5 whitespace-normal text-[12px]", under.tone === "up" ? UP : under.tone === "down" ? DOWN : "text-muted-foreground")}>{c.mlbTeam && !under.tone && <TeamBadge team={c.mlbTeam} />}{under.text}</span></>,
                  net: c.netOverDeal == null || isHeld(c) ? "" : <span className={c.netOverDeal < 0 ? DOWN : UP}>{`${c.netOverDeal < 0 ? "-" : "+"}${f.fv(Math.abs(c.netOverDeal))}`}</span>,
                  // Nothing to cut where he counts nothing this season (a rookie in the Minors) or his deal already ran out.
                  try: c.tried === "target" ? <TryButton onClick={() => sign(c.playerId, targetFor(c.playerId) ?? c.years)}>Remove</TryButton>
                    : (c.seasons[0]?.hit !== 0 && !isHeld(c)) || isCut ? <TryButton state={cutTried(c.playerId) ? "cut" : null} onClick={() => cut(c)}>{cutTried(c.playerId) ? "Undo Cut" : "Cut"}</TryButton> : "",
                };
                const blocks = contractBlocks(c).map((b) => ({ b, under: b.dead ? "Dead money" : values && b.value != null ? f.fv(b.value) : null }));
                // One season with a line under its block keeps that line's height in every season, so the blocks sit level.
                const two = blocks.some((x) => x.under);
                for (const { b, under: line } of blocks) cells[`s${b.season}`] = <DeskBlock b={b} f={f} under={line ?? (two ? "\u00a0" : null)} />;
                return { key: c.playerId, cells };
              }),
              ...team.charges.map((ch, i) => {
                const cells: Record<string, ReactNode> = { who: <><PlainName>{ch.name ?? ch.label}</PlainName>{ch.name && <span className="mt-0.5 block text-[12px] text-muted-foreground">{ch.label}</span>}</>, net: <span className={DOWN}>{f.usd(-ch.total)}</span> };
                for (const b of chargeBlocks(ch, page.seasons)) cells[`s${b.season}`] = <DeskBlock b={b} f={f} />;
                return { key: `${ch.kind}-${i}`, cells };
              }),
            ]} />
        </Card>
      </div>
    </>
  );
}

const BLOCK: Record<NonNullable<BlockCell["kind"]>, string> = {
  sal: "bg-secondary text-white",
  /** Counts nothing against the cap this season (a rookie deal in a Minors spot): an outline. */
  min: "bg-background text-secondary shadow-[inset_0_0_0_1px_hsl(var(--secondary))] dark:text-foreground dark:shadow-[inset_0_0_0_1px_hsl(var(--border))]",
  tgt: "bg-[color:var(--brand-wash)] text-[color:var(--brand-deep)] shadow-[inset_0_0_0_1px_hsl(var(--primary))] dark:bg-primary/15 dark:text-primary",
  dead: "bg-[#c9463d] text-white",
  ret: "bg-[#e3a13a] text-[#132339]",
};

/** One season of a deal on the desktop: a block with the cap hit, and a line under it. */
function DeskBlock({ b, f, under }: { b: BlockCell; f: FoFmt; under?: ReactNode }) {
  if (!b.kind) return null;
  return <span className="-mx-[9px] block"><span className={cn("block rounded-[3px] text-center text-[12px] font-semibold leading-5", BLOCK[b.kind])}>{f.usd(b.hit)}</span>{under && <span className="block text-center text-[11.5px] leading-[1.35] text-muted-foreground">{under}</span>}</span>;
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function TeamViewPhone({ fo }: { fo: FoProps }) {
  const team = fo.page.teams.find((t) => t.franchiseId === fo.teamId) ?? fo.page.teams[0];
  if (!team) return null;
  return (
    <div data-testid="fo-team">
      <div className="grid grid-cols-6 gap-1.5 border-b border-border bg-background px-3 py-2.5">
        {mineFirst(fo.page.teams).map((t) => (
          <GridButton key={t.franchiseId} on={t.franchiseId === team.franchiseId} title={t.name} onClick={() => fo.setRoute({ team: t.franchiseId })} data-testid={`fo-pick-${t.franchiseId}`}>
            <span className="block font-display text-[17px] font-normal leading-none">{t.abbr}</span>
          </GridButton>
        ))}
      </div>
      <TeamBooksPhone key={team.franchiseId} fo={fo} base={team} />
    </div>
  );
}

function TeamBooksPhone({ fo, base }: { fo: FoProps; base: FoTeam }) {
  const { page, f, values } = fo;
  const wi = useWhatIf(fo.leagueId, base.franchiseId);
  const team = wi.answer?.team ?? base;
  const changes = wi.answer?.changes ?? 0;
  const canTry = page.isCommissioner || (page.myFranchiseId != null && base.franchiseId === page.myFranchiseId);
  const cols = `minmax(0,1.5fr) repeat(${page.seasons.length},minmax(0,1fr))`;
  const colsContracts = `minmax(0,1fr) 84px${canTry ? " 70px" : ""}`;
  const lines: { label: string; main: (b: FoSeason) => string; row?: "tot"; ranked?: boolean; signedTone?: boolean }[] = [
    { label: "Salaries", main: (b) => f.usd0(b.salaries) },
    { label: "Dead Money", main: (b) => f.usd0(b.deadCap) },
    { label: "Retained Salary", main: (b) => f.usd0(b.retainedOut) },
    { label: "Cap Room", main: (b) => f.usd0(b.room), row: "tot", ranked: true },
    { label: "Players", main: (b) => String(b.players) },
    ...(values && anyOf(team.seasons, (b) => b.value) ? [{ label: page.valuesHead, main: (b: FoSeason) => f.usd0(b.value) }] : []),
    ...(values && anyOf(team.seasons, (b) => b.net) ? [{ label: "Less Salary", main: (b: FoSeason) => f.signed0(b.net), signedTone: true }] : []),
    { label: "Deals Ending", main: (b) => String(b.ending) },
  ];
  const cutTried = (id: string) => (wi.scenario.cuts ?? []).includes(id);
  const tight = "px-[3px] text-[12px]";
  return (
    <>
      <div className="flex items-center justify-between gap-2 pr-3">
        <PhoneHead>{base.name}</PhoneHead>
        <span className={cn("pt-2 text-[11.5px]", changes ? cn("font-semibold", NAME_GREEN) : "text-muted-foreground")} aria-live="polite">{changeLine(changes, "what-if cut")}</span>
      </div>
      <GHead phone cols={cols}><HC l className={tight}>{countWord(page.seasons.length)} Seasons</HC>{page.seasons.map((s) => <HC key={s} className={tight}>{shortYear(s)}</HC>)}</GHead>
      {lines.map((line) => (
        <GRow key={line.label} phone cols={cols} minH={42} tone={line.row ?? null}>
          <Cell l className={tight}>{line.label}</Cell>
          {team.seasons.map((b) => {
            const d = line.ranked ? b.change?.room : undefined;
            const rank = line.ranked ? b.rank?.room : null;
            return (
              <Cell key={b.season} className={tight}>
                <span className={line.signedTone && b.net != null ? (b.net < 0 ? DOWN : UP) : line.ranked && b.over ? "text-destructive" : undefined}>{line.main(b)}</span>
                {line.ranked && (d != null && d !== 0 ? <Sub tone={d > 0 ? "up" : "down"}>{f.signed0(d)}</Sub> : rank != null ? <Sub>{ordinal(rank)}</Sub> : null)}
              </Cell>
            );
          })}
        </GRow>
      ))}
      <PanelFoot className="px-3.5 py-2">Under Cap Room: the team's rank in the league that season, or the change after a what-if.</PanelFoot>

      <PhoneHead>{canTry ? "Contracts and What If" : "Contracts"}</PhoneHead>
      <GHead phone cols={colsContracts}><HC l>Contract</HC><HC>Salary</HC>{canTry && <HC>Try It</HC>}</GHead>
      {steadyRows(base.contracts, team.contracts).map((c, i) => {
        const isCut = c.tried === "cut";
        return (
          <GRow key={c.playerId} phone cols={colsContracts} minH={56} tone={rowTone(i)}>
            <Cell l>
              <Pn id={c.playerId} name={c.name} phone struck={isCut} />
              <Sub tone={isCut ? "down" : null} wrap team={c.mlbTeam}>{isCut ? `${f.usd(c.cutCost)} of dead money` : isHeld(c) && c.note ? c.note : [playerSub({ positions: c.positions, age: null }), c.yearsText, `Through ${c.finalSeason}`].join(" · ")}</Sub>
            </Cell>
            <Cell><span className="font-semibold">{isHeld(c) ? "-" : f.usd(isCut ? c.salary : c.seasons[0]?.hit ?? c.salary)}</span>{values && !isHeld(c) && c.seasons[0]?.value != null && <Sub>Projected {f.fv(c.seasons[0].value)}</Sub>}</Cell>
            {canTry && <Cell>{((c.seasons[0]?.hit !== 0 && !isHeld(c)) || isCut) && <TryButton phone state={cutTried(c.playerId) ? "cut" : null} onClick={() => wi.apply(toggleCut(wi.scenario, c.playerId))}>{cutTried(c.playerId) ? "Undo" : "Cut"}</TryButton>}</Cell>}
          </GRow>
        );
      })}
      {canTry && <PanelFoot className="px-3.5">{page.copy.whatIf}</PanelFoot>}
    </>
  );
}
