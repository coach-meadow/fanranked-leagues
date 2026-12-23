/**
 * Front Office, Team View: one team in fine detail. The statement lays its cap and its players out season
 * by season with the team's rank under each number; the dot strips place it among the league's teams; and the what-if
 * tries cuts and auction targets on its books. Nothing is saved: every change asks the server for the
 * team as it would stand (POST front-office/what-if) and the statement, the dots and the contracts redraw from the
 * answer. A member tries a what-if on his own team, the commissioner on any; any member may look at any team.
 */
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Panel, PanelFoot, PanelNote, Seg } from "@/components/leagues/look/kit";
import { ordinal } from "@shared/hosted/ordinal";
import type { FoChange, FoContract, FoRanks, FoScenario, FoSeason, FoTeam, FoWhatIf } from "@shared/hosted/frontOfficeTypes";
import { errMsg } from "../Sheet";
import { mineFirst } from "./sortRows";
import { NO_CHANGES, changesIn, steadyRows, toggleCut, toggleTarget } from "./whatIfScenario";
import {
  Cell, DOWN, GHead, GRow, GridButton, HC, Head, HeadNote, NAME_GREEN, NAVY, PhoneHead, Pn, PlainName, Scroll, SeasonBlocks, Sub, SubHead, TryButton, UP,
  anyOf, chargeBlocks, contractBlocks, countWord, deals, isHeld, playerSub, rowTone, seasonsWord, shortYear, yrs, type FoFmt, type FoProps,
} from "./foParts";

// ── The what-if ──────────────────────────────────────────────────────────────

interface WhatIf { scenario: FoScenario; answer: FoWhatIf | null; busy: boolean; apply: (next: FoScenario) => void; reset: () => void }

/**
 * One team's what-if. The buttons follow `scenario` at once; the books follow the server's last answer, which stays up
 * while the next one loads. A refusal shows as a toast and the scenario goes back to the last one the server answered.
 */
function useWhatIf(leagueId: string, teamId: string): WhatIf {
  const { toast } = useToast();
  const [scenario, setScenario] = useState<FoScenario>(NO_CHANGES);
  const [answer, setAnswer] = useState<FoWhatIf | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const answered = useRef<FoScenario>(NO_CHANGES);
  const apply = (next: FoScenario) => {
    const mine = ++turn.current;
    setScenario(next);
    if (changesIn(next) === 0) { answered.current = NO_CHANGES; setAnswer(null); setBusy(false); return; }
    setBusy(true);
    apiRequest("POST", `/api/hosted/leagues/${leagueId}/front-office/what-if`, { team: teamId, scenario: next })
      .then((r) => r.json())
      .then((data: FoWhatIf) => { if (turn.current !== mine) return; answered.current = next; setAnswer(data); setBusy(false); })
      .catch((e: unknown) => {
        if (turn.current !== mine) return;
        setScenario(answered.current);
        setBusy(false);
        toast({ title: "That what-if did not run", description: errMsg(e), variant: "destructive" });
      });
  };
  return { scenario, answer, busy, apply, reset: () => apply(NO_CHANGES) };
}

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

function StatementRows({ lines, seasons, cols, f }: { lines: Line[]; seasons: FoSeason[]; cols: string; f: FoFmt }) {
  return (
    <>
      {lines.filter((line) => !line.frank || anyOf(seasons, line.frank)).map((line) => (
        <GRow key={line.label} cols={cols} tone={line.row === "tot" ? "tot" : null} className={line.row === "b" ? "font-semibold" : undefined}>
          <Cell l>{line.label}</Cell>
          {seasons.map((b, i) => {
            // A season Frank has no set for: his line prints a dash there, with nothing under it.
            const under = line.frank && line.frank(b) == null ? { text: "", tone: null } : underLine(line, b, f);
            const tone = line.signedTone && b.net != null ? (b.net < 0 ? DOWN : b.net > 0 ? UP : "") : line.change === "room" && b.over ? "text-destructive" : "";
            return <Cell key={b.season} sep={i === 0}><span className={tone}>{line.main(b)}</span><Sub tone={under.tone}>{under.text}</Sub></Cell>;
          })}
        </GRow>
      ))}
    </>
  );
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
    <div className="border-b border-border/70 px-5 pb-2.5 pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{m.label}</span>
        <span><span className={cn("font-display text-[22px] leading-none", NAVY)}>{m.fmt(mine)}</span>{rank != null && <> <span className="text-[11.5px] text-muted-foreground">{ordinal(rank)} {m.word} of {total}</span></>}</span>
      </div>
      <div className="relative mx-2.5 mt-1 h-[26px]" aria-hidden>
        <span className="absolute inset-x-0 top-3 h-0.5 bg-[#d5dae0] dark:bg-border" />
        {others.map((t) => { const v = m.get(t.b); return v == null ? null : <span key={t.id} className="absolute top-2 -ml-[5px] h-2.5 w-2.5 rounded-full border-[1.5px] border-background bg-[#8795ab]" style={{ left: left(v) }} />; })}
        {moved && <span className="absolute top-1.5 z-[1] -ml-[7px] h-3.5 w-3.5 rounded-full border-[1.5px] border-dashed border-primary bg-background" style={{ left: left(before) }} />}
        <span className="absolute top-[5px] z-[2] -ml-2 h-4 w-4 rounded-full border-2 border-background bg-primary shadow-[0_0_0_1.5px_hsl(var(--primary))]" style={{ left: left(mine) }} />
      </div>
      <div className="mx-1 flex justify-between text-[10.5px] text-muted-foreground"><span>{m.fmt(lowTeam.v)} {lowTeam.abbr}</span><span>{highTeam.abbr} {m.fmt(highTeam.v)}</span></div>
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
      <div className="grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-1.5">
        {mineFirst(fo.page.teams).map((t) => {
          const on = t.franchiseId === team.franchiseId;
          return (
            <button key={t.franchiseId} type="button" aria-pressed={on} title={t.name} onClick={() => fo.setRoute({ team: t.franchiseId })} data-testid={`fo-pick-${t.franchiseId}`}
              className={cn("min-h-[50px] rounded-md border px-2 py-1.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", on ? "border-secondary bg-secondary text-secondary-foreground" : "border-[#d5dae0] bg-background dark:border-border")}>
              <span className="block font-display text-[20px] leading-none">{t.abbr}</span>
              <span className={cn("block text-[10.5px]", on ? "text-[#c9d3e2]" : "text-muted-foreground")}>{fo.f.usd(t.seasons[0]?.room)} room</span>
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
  const wi = useWhatIf(fo.leagueId, base.franchiseId);
  const team = wi.answer?.team ?? base;
  const changes = wi.answer?.changes ?? 0;
  const canTry = page.isCommissioner || (page.myFranchiseId != null && base.franchiseId === page.myFranchiseId);
  const n = page.seasons.length;
  const head = page.valuesHead;
  const lines = statementLines(f, values, head);
  const colsStatement = `minmax(180px,1.5fr) repeat(${n},minmax(84px,1fr))`;
  const years = (label: string) => <GHead cols={colsStatement}><HC l>{label}</HC>{page.seasons.map((s, i) => <HC key={s} sep={i === 0}>{s}</HC>)}</GHead>;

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
  const colsContracts = `minmax(150px,1.5fr) repeat(${n},minmax(60px,1fr))${net ? " 74px" : ""}${canTry ? " 266px" : ""}`;
  // A target signs at his projected price, so there are targets only where the market has a price index.
  const canPrice = canTry && values && page.market.index != null;
  const targets = canPrice ? page.market.freeAgents.filter((p) => p.price != null).slice(0, 8) : [];
  const terms = Array.from({ length: Math.max(1, page.maxYears) }, (_, i) => i + 1);
  const next = anyOf(targets, (p) => p.values[1]) ? page.seasons[1] : undefined;
  const colsTargets = `minmax(170px,1.5fr) repeat(${next != null ? 3 : 2},minmax(76px,0.6fr)) ${Math.max(190, terms.length * 58 + 12)}px`;

  return (
    <>
      <div className="mt-3.5 flex flex-wrap items-start gap-3.5">
        <Panel className="flex-[999_1_640px]" data-testid="fo-statement" aria-busy={wi.busy || undefined}>
          <Head title={<>{base.name}: {seasonsWord(n)} Statement</>}>
            <div className="flex items-center gap-2.5">
              <span className={cn("text-[12px]", changes ? cn("font-semibold", NAME_GREEN) : "text-muted-foreground")} aria-live="polite">{changeLine(changes)}</span>
              {canTry && <TryButton onClick={wi.reset}>Reset</TryButton>}
            </div>
          </Head>
          <Scroll minWidth={640}>
            {years("The Cap")}
            <StatementRows lines={lines.cap} seasons={team.seasons} cols={colsStatement} f={f} />
            {years("The Players")}
            <StatementRows lines={lines.players} seasons={team.seasons} cols={colsStatement} f={f} />
          </Scroll>
          <PanelFoot>Under a number: where the team ranks in the league that season. After a what-if, the change from today's books takes its place.{values && page.copy.values ? ` ${page.copy.values}` : ""}</PanelFoot>
        </Panel>

        <Panel className="flex-[1_1_400px]" data-testid="fo-stands">
          <Head title={<>Where {base.abbr} Stands</>}>
            <Seg items={page.seasons.map((s) => ({ key: String(s), label: String(s) }))} active={String(page.seasons[si])} onChange={(k) => fo.setRoute({ season: Number(k) })} itemClassName="min-h-[28px]" label="Season" />
          </Head>
          {now && measures.map((m) => <DotStrip key={m.label} m={m} team={{ abbr: base.abbr, b: now }} others={others} was={wi.answer?.before[si] ?? null} total={page.teams.length} />)}
          <SubHead>Contract Slots in {page.season}</SubHead>
          <GHead cols="minmax(90px,1fr) repeat(2,minmax(60px,0.7fr))"><HC l>Deal Length</HC><HC>Used</HC><HC>Open</HC></GHead>
          {slots.map((s) => {
            const over = s.count != null && s.used > s.count;
            return (
              <GRow key={s.years} cols="minmax(90px,1fr) repeat(2,minmax(60px,0.7fr))" minH={32}>
                <Cell l>{s.label}</Cell>
                <Cell className={over ? DOWN : undefined}>{s.used} of {s.count}</Cell>
                <Cell b>{over ? "Over" : s.left}</Cell>
              </GRow>
            );
          })}
          <PanelFoot>Each dot is a team, placed at its real total. The green dot is {base.abbr}; a dashed ring marks where it stood before the what-if.</PanelFoot>
        </Panel>
      </div>

      <Panel className="mt-3.5" data-testid="fo-what-if">
        <Head title={canTry ? "Contracts and What If" : "Contracts"}>{canTry && <HeadNote>Nothing is saved. The statement and the dots above move with every change.</HeadNote>}</Head>
        <Scroll minWidth={canTry ? 1000 : 760}>
          <GHead cols={colsContracts}>
            <HC l>Contract</HC>
            {page.seasons.map((s, i) => <HC key={s} c sep={i === 0}>{s}</HC>)}
            {net && <HC sep>Net</HC>}
            {canTry && <HC>Try It</HC>}
          </GHead>
          {steadyRows(base.contracts, team.contracts).map((c, i) => {
            const under = contractSub(c, f);
            const isCut = c.tried === "cut";
            return (
              <GRow key={c.playerId} cols={colsContracts} tone={c.tried === "target" ? null : rowTone(i)}>
                <Cell l><Pn id={c.playerId} name={c.name} struck={isCut} /><Sub tone={under.tone} wrap team={c.mlbTeam}>{under.text}</Sub></Cell>
                <SeasonBlocks cells={contractBlocks(c)} f={f} sub={(b) => (b.dead ? "Dead money" : values && b.value != null ? f.fv(b.value) : null)} />
                {net && <Cell sep className={c.netOverDeal == null || isHeld(c) ? undefined : c.netOverDeal < 0 ? DOWN : UP}>{c.netOverDeal == null || isHeld(c) ? "" : f.signedTenth(c.netOverDeal)}</Cell>}
                {canTry && (
                  <Cell className="flex flex-wrap items-center justify-end gap-[5px]">
                    {c.tried === "target" ? <TryButton onClick={() => sign(c.playerId, targetFor(c.playerId) ?? c.years)}>Remove</TryButton> : (<>
                      {/* Nothing to cut where he counts nothing this season (a rookie in the Minors) or his deal already ran out. */}
                      {((c.seasons[0]?.hit !== 0 && !isHeld(c)) || isCut) && <TryButton state={cutTried(c.playerId) ? "cut" : null} onClick={() => cut(c)}>{cutTried(c.playerId) ? "Undo Cut" : "Cut"}</TryButton>}
                    </>)}
                  </Cell>
                )}
              </GRow>
            );
          })}
          {team.charges.map((ch, i) => (
            <GRow key={`${ch.kind}-${i}`} cols={colsContracts}>
              <Cell l><PlainName>{ch.name ?? ch.label}</PlainName>{ch.name && <Sub>{ch.label}</Sub>}</Cell>
              <SeasonBlocks cells={chargeBlocks(ch, page.seasons)} f={f} />
              {net && <Cell sep><span className="font-semibold text-destructive">{f.usd(-ch.total)}</span></Cell>}
              {canTry && <Cell />}
            </GRow>
          ))}
        </Scroll>
        {canTry && <PanelFoot className={targets.length ? "border-b border-border/70" : undefined}>{page.copy.whatIf}</PanelFoot>}

        {targets.length > 0 && (<>
          <SubHead>Add an Auction Target</SubHead>
          <PanelNote className="border-b-0 pt-0">{page.market.line}</PanelNote>
          <Scroll minWidth={760}>
            <GHead cols={colsTargets}><HC l>Free Agent</HC><HC>{head} {page.season}</HC><HC>Projected Price</HC>{next != null && <HC>{head} {next}</HC>}<HC>Sign For</HC></GHead>
            {targets.map((p, i) => (
              <GRow key={p.playerId} cols={colsTargets} tone={rowTone(i)}>
                <Cell l><Pn id={p.playerId} name={p.name} /><Sub team={p.mlbTeam}>{playerSub({ positions: p.positions, age: p.age })}</Sub></Cell>
                <Cell>{f.fv(p.values[0])}</Cell>
                <Cell b>{f.usd(p.price)}</Cell>
                {next != null && <Cell>{f.fv(p.values[1])}</Cell>}
                <Cell className="flex flex-wrap items-center justify-end gap-[5px]">
                  {terms.map((y) => <TryButton key={y} state={targetFor(p.playerId) === y ? "go" : null} onClick={() => sign(p.playerId, y)}>{yrs(y)}</TryButton>)}
                </Cell>
              </GRow>
            ))}
          </Scroll>
        </>)}
      </Panel>
    </>
  );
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
            <Cell><span className="font-semibold">{isHeld(c) ? "-" : f.usd(isCut ? c.salary : c.seasons[0]?.hit ?? c.salary)}</span>{values && !isHeld(c) && c.seasons[0]?.value != null && <Sub>Frank {f.fv(c.seasons[0].value)}</Sub>}</Cell>
            {canTry && <Cell>{((c.seasons[0]?.hit !== 0 && !isHeld(c)) || isCut) && <TryButton phone state={cutTried(c.playerId) ? "cut" : null} onClick={() => wi.apply(toggleCut(wi.scenario, c.playerId))}>{cutTried(c.playerId) ? "Undo" : "Cut"}</TryButton>}</Cell>}
          </GRow>
        );
      })}
      {canTry && <PanelFoot className="px-3.5">{page.copy.whatIf}</PanelFoot>}
    </>
  );
}
