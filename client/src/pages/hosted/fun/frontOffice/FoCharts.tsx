/**
 * Front Office, Charts: the league's books as pictures. A season band picks the season; every team's cap
 * that season is one bar drawn to scale, with the deals coming off after it beside them; the runway cards show each
 * team's seasons side by side as columns against the cap; and the Team Sheet lays one team's contracts out as bars
 * across the seasons. A bar's width and a column's height are the only arithmetic here, and neither is printed.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Empty, Panel, PanelFoot, Seg } from "@/components/leagues/look/kit";
import type { FoContract, FoTeam, FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import {
  CapBar, Cell, FILL, GHead, GRow, GridButton, HC, Head, HeadNote, Key, MiniTile, NAME_GREEN, NAVY, PhoneHead, Pn, PlainName, RunwayCol, Scroll, SeasonBlocks, Sub, TeamName,
  anyOf, chargeBlocks, contractBlocks, deals, isHeld, playerSub, rowTone, seasonsWord, shortYear, sortRows, toneOf, type FoProps,
} from "./foParts";

type BarSort = "room" | "pay" | "val";

/** The deals whose last season is the one picked, the biggest first. */
function endingDeals(page: FrontOfficePage, si: number, limit: number): FoContract[] {
  const season = page.seasons[si];
  return sortRows(page.teams.flatMap((t) => t.contracts).filter((c) => c.finalSeason === season && c.seasons[si]?.hit != null), (c) => c.seasons[si]?.hit, -1).slice(0, limit);
}

const COMING_OFF_NOTE = "Counts only the deals already signed. Deals signed at the next auctions will add to it.";

/** The season band: one button a season, each with the league's totals for it. */
function SeasonBand({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  return (
    <div className="grid gap-2 rounded-[9px] bg-secondary p-3" style={{ gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` }} data-testid="fo-season-band">
      {page.league.map((b, i) => {
        const on = i === si;
        const ln = cn("block text-[11.5px]", on ? "text-muted-foreground" : "text-[#c9d3e2]");
        const strong = cn("font-semibold", on ? "text-foreground" : "text-white");
        return (
          <button key={b.season} type="button" aria-pressed={on} onClick={() => fo.setRoute({ season: b.season })}
            className={cn("min-h-[92px] rounded-[7px] border px-3 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", on ? "border-background bg-background text-foreground shadow-[inset_0_-4px_0_hsl(var(--primary))]" : "border-[#3a557c] bg-transparent text-white dark:border-white/25")}>
            <span className="mb-1 block font-display text-[38px] leading-none">{b.season}</span>
            <span className={ln}>Payroll <b className={strong}>{f.usd0(b.used)}</b> · Room <b className={strong}>{f.usd0(b.room)}</b></span>
            <span className={ln}>{deals(b.players)}{values && b.value != null && <> · Frank <b className={strong}>{f.usd0(b.value)}</b></>}</span>
          </button>
        );
      })}
    </div>
  );
}

function TeamSheet({ fo, team }: { fo: FoProps; team: FoTeam }) {
  const { page, f, values, si } = fo;
  const n = page.seasons.length;
  // Frank's two columns need a figure on at least one of the team's deals.
  const over = values && anyOf(team.contracts, (c) => c.valueOverDeal);
  const cols = `minmax(180px,1.7fr) repeat(${n},minmax(78px,1fr)) repeat(${over ? 4 : 2},minmax(66px,0.7fr))`;
  const slots = (team.slots[si] ?? []).filter((s) => s.count != null).map((s) => `${s.years}-Year ${s.left} of ${s.count}`).join(" · ");
  return (
    <Panel className="mt-3.5" data-testid="fo-team-sheet">
      <Head title={<>Team Sheet: {team.name}</>}>{slots && <HeadNote>Contract slots open in {page.seasons[si]}: {slots}</HeadNote>}</Head>
      <Scroll minWidth={values ? 1000 : 860}>
        <GHead cols={cols}>
          <HC l>Contract</HC>
          {page.seasons.map((s, i) => <HC key={s} c sep={i === 0} sorted={i === si}>{s}</HC>)}
          {over && <HC sep>{page.valuesHead} Over Deal</HC>}
          <HC sep={!over}>Cost</HC>
          {over && <HC>Net</HC>}
          <HC>Cut Cost</HC>
        </GHead>
        {team.contracts.length === 0 && team.charges.length === 0 && <Empty className="md:px-5">No contracts on the books.</Empty>}
        {team.contracts.map((c, i) => (
          <GRow key={c.playerId} cols={cols} tone={rowTone(i)}>
            <Cell l><Pn id={c.playerId} name={c.name} /><Sub team={c.mlbTeam}>{playerSub(c)}</Sub>{isHeld(c) && c.note && <Sub wrap>{c.note}</Sub>}</Cell>
            <SeasonBlocks cells={contractBlocks(c)} f={f} on={si} sub={values ? (b) => (b.value == null ? null : f.fv(b.value)) : undefined} />
            {over && <Cell sep>{isHeld(c) ? "" : f.fv(c.valueOverDeal)}</Cell>}
            <Cell sep={!over}>{isHeld(c) ? "" : f.usd(c.costOverDeal)}</Cell>
            {over && <Cell className={toneOf(c.netOverDeal)}>{isHeld(c) ? "" : f.signedTenth(c.netOverDeal)}</Cell>}
            <Cell>{isHeld(c) ? "" : f.usd(c.cutCost)}</Cell>
          </GRow>
        ))}
        {team.charges.map((ch, i) => (
          <GRow key={`${ch.kind}-${i}`} cols={cols}>
            <Cell l><PlainName>{ch.name ?? ch.label}</PlainName>{ch.name && <Sub>{ch.label}</Sub>}</Cell>
            <SeasonBlocks cells={chargeBlocks(ch, page.seasons)} f={f} on={si} />
            {over && <Cell sep />}
            <Cell sep={!over}>{f.usd(ch.total)}</Cell>
            {over && <Cell />}
            <Cell />
          </GRow>
        ))}
        {([["Payroll", "used"], ["Cap Room", "room"]] as const).map(([label, key]) => (
          <GRow key={key} cols={cols} tone="tot">
            <Cell l>{label}</Cell>
            {team.seasons.map((b, i) => <Cell key={b.season} c sep={i === 0} className={cn("flex flex-col justify-center self-stretch px-0", i === si && "bg-primary/[0.09]", key === "room" && b.over && "text-destructive")}>{f.usd(b[key])}</Cell>)}
            {over && <Cell sep />}
            <Cell sep={!over} />
            {over && <Cell />}
            <Cell />
          </GRow>
        ))}
      </Scroll>
      <PanelFoot>{values ? "Under each salary: Frank's value for that season. " : ""}{over ? `Net is ${page.valuesHead} less salary over the seasons the deal covers. ` : ""}Cut Cost is the dead money a cut today would leave.</PanelFoot>
    </Panel>
  );
}

export function FoCharts({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [sortPick, setSort] = useState<BarSort>("room");
  // Frank's pieces for the season picked: he may have no set for a season far out, and then they are left out.
  const frank = values && anyOf(page.teams, (t) => t.seasons[si]?.value);
  const frankNext = values && (page.league[si]?.endingValueNext != null || si >= page.seasons.length - 1);
  const sort: BarSort = !frank && sortPick === "val" ? "room" : sortPick;
  const season = page.seasons[si];
  const total = page.league[si];
  const last = si >= page.seasons.length - 1;
  const cap = page.cap;
  const head = page.valuesHead;
  const sorts: { key: BarSort; label: string }[] = [{ key: "room", label: "Most Room" }, { key: "pay", label: "Biggest Payroll" }, ...(frank ? [{ key: "val" as const, label: `Most ${head}` }] : [])];
  const bars = sortRows(page.teams, (t) => { const b = t.seasons[si]; return !b ? null : sort === "room" ? b.room : sort === "pay" ? b.used : b.value; }, -1);
  const colsBars = `minmax(150px,1.3fr) minmax(200px,3fr) repeat(${frank ? 4 : 3},minmax(54px,0.55fr))`;
  const colsOff = `minmax(150px,1.6fr) repeat(${frankNext ? 2 : 1},minmax(64px,0.6fr))`;
  const ending = endingDeals(page, si, 10);
  const sheetTeam = page.teams.find((t) => t.franchiseId === fo.teamId) ?? page.teams[0];
  const pick = (t: FoTeam) => fo.setRoute({ team: t.franchiseId });
  return (
    <div data-testid="fo-charts">
      <SeasonBand fo={fo} />
      <div className="mt-3.5 flex flex-wrap items-start gap-3.5">
        <Panel className="flex-[999_1_620px]">
          <Head title={<>Every Team's Cap in {season}, to Scale</>}><Seg items={sorts} active={sort} onChange={setSort} itemClassName="min-h-[28px]" label="Order of the teams" /></Head>
          <div className="px-5 pb-2 pt-3 text-[11.5px] text-muted-foreground">
            <Key fill={FILL.sal}>Salaries</Key><Key fill={FILL.dead}>Dead Money</Key><Key fill={FILL.ret}>Retained Salary</Key><Key open>Room Under {f.usd(cap)}</Key>
            {frank && <Key fill={FILL.val} line>{head} Under Contract</Key>}
          </div>
          <GHead cols={colsBars}>
            <HC l>Team</HC>
            <HC l className="flex justify-between"><span>{f.usd(0)}</span><span>{f.usd(cap / 2)}</span><span>{f.usd(cap)}</span></HC>
            <HC>Payroll</HC><HC>Room</HC>{frank && <HC>{head}</HC>}<HC>Deals</HC>
          </GHead>
          {bars.map((t, i) => {
            const b = t.seasons[si];
            if (!b) return null;
            return (
              <GRow key={t.franchiseId} cols={colsBars} tone={rowTone(i, t.mine)}>
                <Cell l><button type="button" data-no-touch-target="" onClick={() => pick(t)} className="border-0 bg-transparent p-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><TeamName mine={t.mine}>{t.name}</TeamName></button></Cell>
                <Cell l><CapBar b={b} cap={cap} values={values} /></Cell>
                <Cell>{f.usd(b.used)}</Cell>
                <Cell b className={b.over ? "text-destructive" : undefined}>{f.usd(b.room)}</Cell>
                {frank && <Cell b className={NAME_GREEN}>{f.usd0(b.value)}</Cell>}
                <Cell>{b.players}</Cell>
              </GRow>
            );
          })}
          {frank && <PanelFoot>The green line is Frank's dollars under contract that season. A line past the end of the navy means the players are worth more than they are paid.</PanelFoot>}
        </Panel>

        <Panel className="flex-[1_1_380px]">
          <Head title={<>Coming Off After {season}</>} />
          <div className="grid border-b border-border/70" style={{ gridTemplateColumns: `repeat(${frankNext ? 3 : 2},minmax(0,1fr))` }}>
            <div className="px-3.5 py-3"><div className={cn("font-display text-[26px] leading-none", NAVY)}>{total?.ending}</div><span className="mt-[3px] block text-[11px] text-muted-foreground">Deals Ending</span></div>
            <div className="border-l border-border/70 px-3.5 py-3"><div className={cn("font-display text-[26px] leading-none", NAVY)}>{f.usd(total?.endingSalary)}</div><span className="mt-[3px] block text-[11px] text-muted-foreground">Salary Coming Off</span></div>
            {frankNext && <div className="border-l border-border/70 px-3.5 py-3"><div className={cn("font-display text-[26px] leading-none", NAVY)}>{last ? "-" : f.usd0(total?.endingValueNext)}</div><span className="mt-[3px] block text-[11px] text-muted-foreground">{head} the Next Season</span></div>}
          </div>
          <GHead cols={colsOff}><HC l>Biggest Deals Ending</HC><HC>Salary</HC>{frankNext && <HC>{head} Next</HC>}</GHead>
          {ending.length === 0 && <Empty className="md:px-5">No deal on the books ends after {season}.</Empty>}
          {ending.map((c, i) => (
            <GRow key={c.playerId} cols={colsOff} tone={rowTone(i, !!page.myFranchiseId && c.franchiseId === page.myFranchiseId)}>
              <Cell l><Pn id={c.playerId} name={c.name} /><Sub team={c.mlbTeam}>{[playerSub({ positions: c.positions, age: si === 0 ? c.age : null }), c.teamName].join(" · ")}</Sub></Cell>
              <Cell b>{f.usd(c.seasons[si]?.hit)}</Cell>
              {frankNext && <Cell>{last ? "-" : f.fv(c.seasons[si + 1]?.value)}</Cell>}
            </GRow>
          ))}
          <PanelFoot>{COMING_OFF_NOTE}</PanelFoot>
        </Panel>
      </div>

      <Panel className="mt-3.5">
        <Head title={`${seasonsWord(page.seasons.length)} Runway`}><HeadNote>Each column is one season against the {f.usd(cap)} cap. Click a team to open its sheet.</HeadNote></Head>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3 px-5 pb-[18px] pt-3.5">
          {page.teams.map((t) => (
            <button key={t.franchiseId} type="button" aria-pressed={t.franchiseId === sheetTeam?.franchiseId} onClick={() => pick(t)} data-testid={`fo-runway-${t.franchiseId}`}
              className={cn("block w-full rounded-lg border bg-background px-3.5 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", t.franchiseId === sheetTeam?.franchiseId ? "border-secondary shadow-[inset_0_0_0_1px_hsl(var(--secondary))]" : "border-[#d5dae0] dark:border-border")}>
              <span className="flex items-baseline justify-between gap-2"><TeamName mine={t.mine}>{t.name}</TeamName>{t.longestDeal != null && <span className="whitespace-nowrap text-[11px] text-muted-foreground">Longest deal {t.longestDeal}</span>}</span>
              <span className="mt-2.5 grid gap-2" style={{ gridTemplateColumns: `repeat(${t.seasons.length},minmax(0,1fr))` }}>
                {t.seasons.map((b, i) => <RunwayCol key={b.season} b={b} cap={cap} h={84} on={i === si} values={values} label={shortYear(b.season)} room={f.usd0(b.room)} />)}
              </span>
            </button>
          ))}
        </div>
        <PanelFoot className="pt-0">Under each column: the season and the team's cap room. The dashed line is the cap.</PanelFoot>
      </Panel>

      {sheetTeam && <TeamSheet fo={fo} team={sheetTeam} />}
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function FoChartsPhone({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [open, setOpen] = useState<string | null>(page.myFranchiseId);
  const season = page.seasons[si];
  const total = page.league[si];
  const last = si >= page.seasons.length - 1;
  const cap = page.cap;
  const head = page.valuesHead;
  const bars = sortRows(page.teams, (t) => t.seasons[si]?.room, -1);
  const abbr = new Map(page.teams.map((t) => [t.franchiseId, t.abbr]));
  const ending = endingDeals(page, si, 8);
  const frank = values && anyOf(page.teams, (t) => t.seasons[si]?.value);
  const frankNext = values && (total?.endingValueNext != null || last);
  const colsOff = `minmax(0,1fr) 58px${frankNext ? " 88px" : ""}`;
  const tiles = [
    { v: String(total?.ending ?? "-"), k: "Deals Ending" }, { v: f.usd0(total?.endingSalary), k: "Salary Coming Off" },
    ...(frankNext ? [{ v: last ? "-" : f.usd0(total?.endingValueNext), k: `${head} Next Season` }] : []),
  ];
  return (
    <div data-testid="fo-charts">
      <div className="bg-secondary px-3 pb-0.5 pt-2.5">
        <div className="grid gap-1.5 pb-2.5" style={{ gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` }} data-testid="fo-season-band">
          {page.league.map((b, i) => <GridButton key={b.season} band on={i === si} onClick={() => fo.setRoute({ season: b.season })}><span className="block font-display text-[19px] font-normal leading-none">{b.season}</span>{f.usd0(b.room)}</GridButton>)}
        </div>
      </div>
      <PhoneHead>Every Team's Cap in {season}</PhoneHead>
      <div className="px-3.5 pb-2 text-[11.5px] text-muted-foreground">
        <Key fill={FILL.sal}>Salaries</Key><Key fill={FILL.dead}>Dead</Key><Key fill={FILL.ret}>Retained</Key>{frank && <Key fill={FILL.val} line>{head}</Key>}
      </div>
      {bars.map((t, i) => {
        const b = t.seasons[si];
        if (!b) return null;
        const isOpen = open === t.franchiseId;
        const tone = rowTone(i, t.mine);
        return (
          <div key={t.franchiseId}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.franchiseId)}
              className={cn("block w-full border-0 border-b border-border/70 px-3.5 pb-2.5 pt-[9px] text-left", tone === "mine" ? "bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]" : tone === "alt" ? "bg-card" : "bg-background")}>
              <span className="mb-[5px] flex items-baseline justify-between gap-2">
                <TeamName mine={t.mine}>{t.name}</TeamName>
                <span className="whitespace-nowrap"><span className={cn("font-display text-[20px] leading-none", b.over && "text-destructive")}>{f.usd0(b.room)}</span> <span className="text-[11px] text-muted-foreground">room</span></span>
              </span>
              <CapBar b={b} cap={cap} values={values} />
              <Sub className="mt-1">Payroll {f.usd0(b.used)}{values && b.value != null ? ` · Frank ${f.usd0(b.value)}` : ""} · {deals(b.players)}</Sub>
            </button>
            {isOpen && (
              <div className="grid gap-2.5 border-b border-border/70 bg-[#f6f8fa] px-3.5 pb-3 pt-2.5 dark:bg-muted/40" style={{ gridTemplateColumns: `repeat(${t.seasons.length},minmax(0,1fr))` }}>
                {t.seasons.map((c, j) => <RunwayCol key={c.season} b={c} cap={cap} h={72} on={j === si} values={values} label={shortYear(c.season)} room={f.usd0(c.room)} plain />)}
              </div>
            )}
          </div>
        );
      })}

      <PhoneHead>Coming Off After {season}</PhoneHead>
      <div className="grid gap-1.5 px-3 py-2.5" style={{ gridTemplateColumns: `repeat(${tiles.length},minmax(0,1fr))` }}>
        {tiles.map((t) => <MiniTile key={t.k} value={t.v} label={t.k} />)}
      </div>
      <GHead phone cols={colsOff}><HC l>Biggest Deals Ending</HC><HC>Salary</HC>{frankNext && <HC>{head} Next</HC>}</GHead>
      {ending.length === 0 && <Empty className="px-3.5">No deal on the books ends after {season}.</Empty>}
      {ending.map((c, i) => (
        <GRow key={c.playerId} phone cols={colsOff} tone={rowTone(i, !!page.myFranchiseId && c.franchiseId === page.myFranchiseId)}>
          <Cell l><Pn id={c.playerId} name={c.name} phone /><Sub team={c.mlbTeam}>{[abbr.get(c.franchiseId), playerSub({ positions: c.positions, age: si === 0 ? c.age : null })].filter(Boolean).join(" · ")}</Sub></Cell>
          <Cell b>{f.usd(c.seasons[si]?.hit)}</Cell>
          {frankNext && <Cell>{last ? "-" : f.fv(c.seasons[si + 1]?.value)}</Cell>}
        </GRow>
      ))}
    </div>
  );
}
