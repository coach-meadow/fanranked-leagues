/**
 * A contract league's My Contracts on the desktop: the Cap Sheet as one table, a season at a
 * time, each team opening to its deals; and my own five seasons side by side. The later seasons are the books'
 * (GET /cap-books) and the season being played is the Cap Sheet's own read, which also carries the commissioner's edits.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CAP_DRAFTED_PAST, CAP_OVER_AFTER_DRAFT, capSheetNote, capSurplus, capTradedNet, capUnderFloorLine, luxuryTaxLine, teamCapLine } from "@shared/hosted/contracts";
import { typeLabelShown } from "@shared/hosted/contractMode";
import { CONTRACT_VALUE_TOGGLE } from "@shared/hosted/keeperOutlook";
import { fmtSurplus, fmtValue } from "@shared/hosted/money";
import { Switch } from "@/components/ui/switch";
import { fmtMoney, Loading, LoadError, SmallButton } from "../AppShell";
import { CapSheetLayers, useCapSeason } from "../CapSheet";
import { useFrankValuesToggle, WhatIfSheet } from "../ContractBooks";
import { FILL_DEAD, FILL_SALARY, pctOf, PlayerLine, SplitBar, TextButton, toneCls } from "../contractLook";
import { Card, CardHead, DeskTable, type Col, type DeskRow } from "../DesktopShell";
import { MY_ROW, Segmented } from "../leagueFrame";
import { evenStatWidth } from "../leagueStats";
import { PlayerName } from "../PlayerCard";
import { TeamTag } from "../teamRows";
import type { PanelCtx } from "../TradesPanel";

const signed = (n: number, unit: string) => (n === 0 ? "-" : `${n > 0 ? "+" : ""}${fmtMoney(n, unit)}`);
const dealWords = (p: any): string => [p.term, typeLabelShown(p.typeLabel ?? "") ? p.typeLabel : null].filter(Boolean).join(", ");

export function CapDesk({ ctx }: { ctx: PanelCtx }) {
  const books = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/cap-books`] });
  const cap = useCapSeason(ctx);
  if (books.isLoading) return <Card><CardHead title="Cap Sheet" /><Loading pad="px-5" /></Card>;
  if (books.error || !books.data) return <Card><CardHead title="Cap Sheet" /><LoadError pad="px-5" error={books.error} retry={() => books.refetch()} /></Card>;
  return <div data-testid="cap-desk"><SeasonSheet ctx={ctx} books={books.data} cap={cap} /><FiveSeasons ctx={ctx} books={books.data} cap={cap} /></div>;
}

/** Whether Frank has a figure for this season on the books; the season being played has what was earned instead. */
const frankHas = (books: any, i: number): boolean => (books.teams ?? []).some((t: any) => t.players.some((p: any) => p.seasons[i]?.value != null));

function SeasonSheet({ ctx, books, cap }: { ctx: PanelCtx; books: any; cap: ReturnType<typeof useCapSeason> }) {
  const [i, setI] = useState(0);
  // My own deals start open; a team shows them or hides them on its own.
  const [open, setOpen] = useState<Record<string, boolean>>(ctx.myFranchiseId ? { [ctx.myFranchiseId]: true } : {});
  const [whatIf, setWhatIf] = useState(false);
  const { data, unit, sheets, leagueCap, values } = cap;
  const season: number = books.seasons[i];
  // The first season on the books is the one the Cap Sheet reads: its flags, seats, edits and dollars earned.
  const now = i === 0 && season === cap.season;
  const frank = frankHas(books, i);
  const showWorth = frank ? !!books.values?.on : now;
  const sheetOf = new Map<string, any>(sheets.map((s) => [s.franchiseId, s]));
  const teams = [...books.teams].sort((a: any, b: any) => b.seasons[i].room - a.seasons[i].room || a.name.localeCompare(b.name));
  // A cut's dead money is named where the Front Office's read names it, asked for only when a team shown owes some.
  const owes = teams.some((t: any) => open[t.franchiseId] && (t.seasons[i].deadCap > 0 || (t.seasons[i].retainedOut ?? 0) > 0));
  const office = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/front-office`], enabled: owes, staleTime: 5 * 60_000 });

  const cols: Col[] = ["Team", "Salaries", "Dead", "Traded", "Used", "Room", ""].map((label, k) => ({ key: `c${k}`, label, align: k ? "r" as const : "l" as const }));
  const stat = evenStatWidth(cols.map((c) => c.label), teams.map((t: any) => [fmtMoney(t.seasons[i].used, unit), fmtMoney(t.seasons[i].room, unit)]), { headPx: 12, pad: 24, min: 82 });
  cols.forEach((c, k) => { if (k > 0 && k < 6) c.width = `${stat}px`; if (k === 6) c.width = "24%"; });
  const line = (words: ReactNode, tone = "text-muted-foreground") => <span className={`block whitespace-normal text-[11px] font-normal leading-snug ${tone}`}>{words}</span>;

  const deals = (t: any) => {
    const s = t.seasons[i], sheet = sheetOf.get(t.franchiseId);
    const held = now ? new Map<string, any>((sheet?.contracts ?? []).map((c: any) => [c.playerId, c])) : new Map<string, any>();
    const list = t.players.filter((p: any) => p.seasons[i].hit != null).sort((a: any, b: any) => b.seasons[i].hit - a.seasons[i].hit || a.name.localeCompare(b.name));
    const flagged: string[] = now ? data?.draftFlags?.[t.franchiseId]?.playerIds ?? [] : [];
    const charges = (office.data?.teams ?? []).find((x: any) => x.franchiseId === t.franchiseId)?.charges ?? [];
    const at: number = (office.data?.seasons ?? []).indexOf(season);
    const named = charges.filter((c: any) => (c.bySeason?.[at] ?? 0) > 0);
    // Until (or unless) the charges come with names, the season's own totals stand in for them.
    const extra: { label: string; name: string | null; amount: number }[] = named.length ? named.map((c: any) => ({ label: c.label, name: c.name, amount: c.bySeason[at] }))
      : [...(s.deadCap > 0 ? [{ label: "Dead Money", name: null, amount: s.deadCap }] : []), ...((s.retainedOut ?? 0) > 0 ? [{ label: "Retained Salary", name: null, amount: s.retainedOut }] : [])];
    const edit = ctx.isCommissioner && now;
    const w = `${evenStatWidth(["Earned in 2026"], [], { headPx: 12, pad: 40 })}px`;
    const dc: Col[] = [{ key: "p", label: "Player" }, { key: "deal", label: "Contract" }, { key: "hit", label: `${season} Hit`, align: "r", width: w },
      ...(showWorth ? [{ key: "worth", label: frank ? `${books.values.head} ${season}` : `Earned in ${season}`, align: "r" as const, width: w }, { key: "net", label: "Surplus", align: "r" as const, width: w }] : []),
      ...(edit ? [{ key: "edit", label: "", align: "r" as const, width: "1%" }] : [])];
    const rows: DeskRow[] = list.map((p: any) => {
      const c = held.get(p.playerId), who = data?.playersById?.[p.playerId], hit = p.seasons[i].hit;
      const worth: number | null = frank ? p.seasons[i].value : values[p.playerId]?.dollars ?? null, net = capSurplus(worth, hit);
      return { key: p.playerId, cells: {
        p: <><PlayerLine id={p.playerId} name={p.name} club={who?.team} extra={[(who?.positions ?? []).join(", "), c?.slot === "il" ? "IL" : c?.slot === "minors" ? "MiLB" : null].filter(Boolean).join(" · ")} />{flagged.includes(p.playerId) && line(CAP_DRAFTED_PAST, "text-destructive")}</>,
        deal: <span className="text-muted-foreground">{dealWords(p)}</span>,
        hit: <><b className="font-semibold">{fmtMoney(hit, unit)}</b>{now && c && c.salary !== hit && line(`Salary ${fmtMoney(c.salary, unit)}`)}</>, worth: fmtValue(worth, unit), net: <span className={toneCls(net)}>{fmtSurplus(net, unit)}</span>,
        edit: c ? <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setEditing({ ...c, franchiseId: t.franchiseId, name: p.name })}>Edit</SmallButton> : null,
      } };
    });
    extra.forEach((c, k) => rows.push({ key: `x${k}`, cells: { p: <b className="font-semibold">{c.name ?? c.label}</b>, deal: c.name ? <span className="text-muted-foreground">{c.label}</span> : "", hit: <b className="font-semibold">{fmtMoney(c.amount, unit)}</b>, worth: "-", net: "-" } }));
    return (
      <div className="bg-muted/30 [&_td]:py-1.5 [&_tr]:bg-transparent" data-testid={`cap-deals-${t.franchiseId}`}>
        {rows.length ? <DeskTable cols={dc} rows={rows} /> : <div className="border-b border-border px-5 py-3 text-[12.5px] text-muted-foreground">No deals run to {season}.</div>}
      </div>
    );
  };

  const rows: DeskRow[] = teams.map((t: any) => {
    const s = t.seasons[i], sheet = now ? sheetOf.get(t.franchiseId) : null, on = !!open[t.franchiseId];
    return {
      key: t.franchiseId, className: t.franchiseId === ctx.myFranchiseId ? MY_ROW : "", after: on ? deals(t) : undefined,
      cells: {
        c0: <><TeamTag id={t.franchiseId} name={t.name} logoOf={(id) => ctx.franchises.find((f) => f.id === id)?.logoUrl ?? null} className="text-[13px]" />
          {sheet?.floorShortfall > 0 && line(capUnderFloorLine(sheet.floorShortfall, unit))}{now && data?.draftFlags?.[t.franchiseId] && line(CAP_OVER_AFTER_DRAFT, "text-destructive")}{sheet && sheet.capTotal !== leagueCap && line(teamCapLine(sheet.capTotal, unit))}</>,
        c1: fmtMoney(s.salaries, unit), c2: fmtMoney(s.deadCap, unit), c3: signed(sheet ? capTradedNet(sheet) : s.capTraded ?? 0, unit), c4: fmtMoney(s.used, unit),
        c5: <><b className={`font-semibold ${s.room < 0 ? "text-destructive" : ""}`}>{fmtMoney(s.room, unit)}</b>{sheet?.luxuryTax > 0 && line(luxuryTaxLine(sheet.luxuryTax, unit))}</>,
        c6: <TextButton expanded={on} onClick={() => setOpen({ ...open, [t.franchiseId]: !on })}>{on ? "Hide Deals" : "Show Deals"}</TextButton>,
      },
    };
  });
  const seasonCap: number | null = books.league?.[i]?.cap ?? (leagueCap || null);
  return (
    <Card>
      <CardHead title="Cap Sheet"
        info={<><span>{capSheetNote(unit, seasonCap ?? leagueCap, sheets[0]?.floor)}</span>{books.note && <span>{books.note}</span>}{showWorth && <span>Surplus is {frank ? "The projected dollars for the season" : "what he earned"}, less his cap hit.</span>}{frank && books.values?.on && books.values.note && <span>{books.values.note}</span>}</>}
        right={(ctx.myFranchiseId || ctx.isCommissioner) && <TextButton onClick={() => setWhatIf(true)}>What If</TextButton>} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-2.5">
        <Segmented label="Season" items={books.seasons.map((y: number, k: number) => ({ key: String(k), label: String(y) }))} active={String(i)} onChange={(k: string) => setI(Number(k))} />
        {seasonCap != null && <span className="text-[13px] text-muted-foreground">{season} cap, {fmtMoney(seasonCap, unit)}</span>}
        {ctx.isCommissioner && (
          <span className="ml-auto flex flex-wrap gap-2">
            <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setImportingRosters(true)}>Import Rosters</SmallButton>
            <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setGenerating(true)}>Generate Salaries</SmallButton>
            <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setConverting(true)}>Convert Salaries</SmallButton>
          </span>
        )}
      </div>
      <div className="[&_td:not([colspan])]:py-1.5"><DeskTable cols={cols} rows={rows} /></div>
      <CapSheetLayers ctx={ctx} cap={cap} />
      {whatIf && <WhatIfSheet ctx={ctx} books={books} onClose={() => setWhatIf(false)} />}
    </Card>
  );
}

/** My deals under each of the five seasons they cover, over that season's cap. Nothing for a reader with no team. */
function FiveSeasons({ ctx, books, cap }: { ctx: PanelCtx; books: any; cap: ReturnType<typeof useCapSeason> }) {
  const [show, setShow] = useFrankValuesToggle();
  const mine = (books.teams ?? []).find((t: any) => t.franchiseId === ctx.myFranchiseId);
  if (!mine) return null;
  const { unit, values } = cap;
  const worth = (p: any, i: number): number | null => (frankHas(books, i) ? p.seasons[i].value : i === 0 ? values[p.playerId]?.dollars ?? null : null);
  const earned = !frankHas(books, 0);
  return (
    <Card>
      <CardHead title="Five Seasons" info={<>{books.values?.on && <span>Beside each salary is the projected value for that season{earned ? `, or what he earned in ${books.seasons[0]}` : ""}.</span>}<span>{books.note}</span>{books.values?.on && books.values.note && <span>{books.values.note}</span>}</>} />
      {books.values?.on && <label className="flex items-center gap-2 border-b border-border px-5 py-2.5 text-[12px] text-muted-foreground">{CONTRACT_VALUE_TOGGLE}<Switch checked={show} onCheckedChange={setShow} aria-label={CONTRACT_VALUE_TOGGLE} /></label>}
      <div className="grid divide-x divide-border" style={{ gridTemplateColumns: `repeat(${books.seasons.length},minmax(0,1fr))` }}>
        {books.seasons.map((y: number, i: number) => {
          const s = mine.seasons[i], list = mine.players.filter((p: any) => p.seasons[i].hit != null).sort((a: any, b: any) => b.seasons[i].hit - a.seasons[i].hit || a.name.localeCompare(b.name));
          return (
            <div key={y} className="px-4 py-3" data-testid={`five-${y}`}>
              <div className="mb-[7px] flex items-baseline justify-between gap-2"><span className="font-display text-[24px] leading-none text-secondary dark:text-foreground">{y}</span><span className="text-[13px] text-muted-foreground"><b className={`font-semibold tabular-nums ${s.room < 0 ? "text-destructive" : "text-success"}`}>{fmtMoney(s.room, unit)}</b> room</span></div>
              <SplitBar h={10} parts={[{ pct: pctOf(s.salaries, s.capTotal), fill: FILL_SALARY }, { pct: pctOf(s.deadCap, s.capTotal), fill: FILL_DEAD }]} label={`${fmtMoney(s.used, unit)} of ${fmtMoney(s.capTotal, unit)} used`} />
              <div className="mb-2 mt-1.5 text-[12px] tabular-nums text-muted-foreground">{list.length === 1 ? "1 deal" : `${list.length} deals`}, {fmtMoney(s.used, unit)} used{s.deadCap > 0 && `, ${fmtMoney(s.deadCap, unit)} dead`}</div>
              {list.map((p: any) => (
                <div key={p.playerId} className="flex items-center justify-between gap-2 border-t border-border/70 py-[5px] text-[12.5px]" title={dealWords(p)}>
                  <PlayerName id={p.playerId} name={p.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
                  <span className="whitespace-nowrap tabular-nums"><b className="font-semibold">{fmtMoney(p.seasons[i].hit, unit)}</b>{books.values?.on && show && <span className="ml-1 text-muted-foreground">{fmtValue(worth(p, i), unit)}</span>}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
