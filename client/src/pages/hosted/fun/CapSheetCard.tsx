/**
 * The desktop League tab's Cap Sheet: one row per team by cap room; a row opens the
 * team's players with their cap hit and value. The cap and the season sit in the head, with the years on either side. A
 * contract league switches to its Five Seasons books. The read, the sums and the commissioner's sheets are CapSheet.tsx's;
 * every other page keeps that sheet.
 */
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { CAP_DRAFTED_PAST, CAP_OVER_AFTER_DRAFT, CAP_PROJECTED_LABEL, capPlayerLine, capSheetEmptyLine, capSheetNote, capSurplus, capSurplusLabel, capTradedNet, capUnderFloorLine, luxuryTaxLine, teamCapLine } from "@shared/hosted/contracts";
import { Avatar, FOCUS, fmtMoney, Loading, LoadError, rowKeys, SmallButton } from "./AppShell";
import { CapSheetLayers, useCapSeason } from "./CapSheet";
import { CapBooks } from "./ContractBooks";
import { Card, CardHead } from "./DesktopShell";
import { FRAME_CELL, FRAME_TH, MY_ROW, Segmented, useFramePad, useLeagueFrame } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { teamInitials } from "./teamInitials";
import type { PanelCtx } from "./TradesPanel";

export function CapSheetCard({ ctx, phone = false }: { ctx: PanelCtx; /** The phone's screen: Salaries, Used and Room, each the same width. */ phone?: boolean }) {
  const contracts = contractModeOn(ctx.settings);
  const [five, setFive] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const cap = useCapSeason(ctx);
  const books = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/cap-books`], enabled: contracts && five });
  const frame = useLeagueFrame() ?? "navy";
  const rail = frame === "open";
  const pad = useFramePad();
  const { season, setSeason, data, isLoading, error, refetch, unit, sheets, leagueCap, values, kept, projectedIds } = cap;
  const money = (n: number) => fmtMoney(n, unit);
  const team = (id: string) => ctx.franchises.find((f) => f.id === id);
  // Dead money takes a column only where a team has some.
  const dead = !rail && sheets.some((s) => s.deadCap !== 0);
  const cols: { label: string; of: (s: any) => React.ReactNode }[] = [
    ...(rail && !phone ? [] : [{ label: "Salaries", of: (s: any) => money(s.salaries) }]),
    ...(dead ? [{ label: "Dead", of: (s: any) => (s.deadCap ? money(s.deadCap) : "-") }] : []),
    ...(rail ? [] : [{ label: "Traded", of: (s: any) => (capTradedNet(s) ? money(capTradedNet(s)) : "-") }]),
    { label: "Used", of: (s) => money(s.used) },
    { label: "Room", of: (s) => <><b className={s.room < 0 ? "text-destructive" : ""}>{money(s.room)}</b>{s.luxuryTax > 0 && <span className="block text-[11px] font-normal text-muted-foreground">{luxuryTaxLine(s.luxuryTax, unit)}</span>}</> },
  ];
  const edge = (i: number, last: boolean) => `${i === 0 ? FRAME_CELL[frame].first : "pl-2.5"} ${last ? FRAME_CELL[frame].last : "pr-2.5"}`;
  const step = (by: number, label: string, Icon: typeof ChevronLeft) => <button type="button" aria-label={label} data-no-touch-target onClick={() => setSeason(season + by)} className={`inline-flex h-7 w-6 items-center justify-center rounded-sm ${FOCUS}`}><Icon className="h-4 w-4" /></button>;
  const subline = (text: string, tone = "text-muted-foreground") => <span className={`block text-[11px] font-normal leading-snug ${tone}`}>{text}</span>;

  const players = (s: any) => (
    <table className="w-full border-collapse text-[13px]">
      <thead><tr className="text-[12px] text-muted-foreground"><th scope="col" className={`py-1.5 text-left font-semibold ${FRAME_CELL[frame].first}`}>Player</th><th scope="col" className="px-2.5 text-right font-semibold">Cap Hit</th><th scope="col" className={`text-right font-semibold ${ctx.isCommissioner ? "px-2.5" : FRAME_CELL[frame].last}`}>Value</th>{ctx.isCommissioner && <th className={FRAME_CELL[frame].last}><span className="sr-only">Edit</span></th>}</tr></thead>
      <tbody>
        {s.contracts.map((c: any) => {
          const name = data?.playersById?.[c.playerId]?.name ?? c.playerId;
          const v = values[c.playerId]?.dollars; const surplus = capSurplus(v, c.salary);
          return (
            <tr key={c.playerId} className="border-t border-border/70">
              <td className={`py-1.5 ${FRAME_CELL[frame].first}`}>
                <PlayerName id={c.playerId} name={name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />{(c.slot === "il" || c.slot === "minors") && <span className="ml-1.5 text-[11px] text-muted-foreground">{c.slot === "il" ? "IL" : "MiLB"}</span>}
                {subline(`${capPlayerLine(c, kept[c.playerId] ?? 0, unit)}${projectedIds.has(c.playerId) ? ` · ${CAP_PROJECTED_LABEL}` : ""}`)}
                {data?.draftFlags?.[s.franchiseId]?.playerIds?.includes(c.playerId) && subline(CAP_DRAFTED_PAST, "text-destructive")}
              </td>
              <td className="px-2.5 text-right tabular-nums">{money(c.hit)}</td>
              <td className={`whitespace-nowrap text-right tabular-nums ${ctx.isCommissioner ? "px-2.5" : FRAME_CELL[frame].last}`}>{v != null ? <>{money(v)} <span className="text-[11px] text-muted-foreground">{capSurplusLabel(surplus!)}</span></> : "-"}</td>
              {ctx.isCommissioner && <td className={`w-px text-right ${FRAME_CELL[frame].last}`}><SmallButton size="xs" variant="outline" onClick={() => cap.setEditing({ ...c, franchiseId: s.franchiseId, name })}>Edit</SmallButton></td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  const table = (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead><tr>{["Team", ...cols.map((c) => c.label)].map((l, i) => <th key={l} scope="col" style={phone && i ? { width: 60 } : undefined} className={`whitespace-nowrap border-b py-2 text-[12px] font-bold ${FRAME_TH[frame]} ${edge(i, i === cols.length)} ${i ? "text-right" : "text-left"}`}>{l}</th>)}</tr></thead>
        <tbody>
          {sheets.map((s, i) => {
            const id: string = s.franchiseId, on = open === id, name = team(id)?.name ?? "A team";
            const flags = [s.floorShortfall > 0 ? subline(capUnderFloorLine(s.floorShortfall, unit)) : null, data?.draftFlags?.[id] ? subline(CAP_OVER_AFTER_DRAFT, "text-destructive") : null, s.capTotal !== leagueCap ? subline(teamCapLine(s.capTotal, unit)) : null];
            return (
              <Fragment key={id}>
                <tr onClick={() => setOpen(on ? null : id)} className={`cursor-pointer ${id === ctx.myFranchiseId ? MY_ROW : i % 2 ? "bg-card" : ""}`} data-testid="cap-team">
                  <td className={`border-b border-border/70 py-[7px] ${edge(0, false)}`}>
                    <span {...rowKeys(() => setOpen(on ? null : id))} onClick={undefined} aria-expanded={on} className={`flex items-center gap-2.5 rounded-sm ${FOCUS}`}>
                      <Avatar text={teamInitials(name)} src={team(id)?.logoUrl} size={26} textSize={9} />
                      <span className="min-w-0"><span className="font-semibold text-primary [overflow-wrap:anywhere]">{name}</span><ChevronDown aria-hidden className={`${phone ? "ml-0.5" : "ml-1"} inline h-3.5 w-3.5 text-muted-foreground ${on ? "rotate-180" : ""}`} />{flags.map((f, k) => <Fragment key={k}>{f}</Fragment>)}</span>
                    </span>
                  </td>
                  {cols.map((c, k) => <td key={c.label} className={`whitespace-nowrap border-b border-border/70 py-[7px] text-right tabular-nums ${edge(k + 1, k === cols.length - 1)}`}>{c.of(s)}</td>)}
                </tr>
                {on && <tr><td colSpan={cols.length + 1} className="border-b border-border bg-muted/30 p-0">{s.contracts.length ? players(s) : <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>{capSheetEmptyLine(season)}</div>}</td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <Card>
      <CardHead title="Cap Sheet"
        info={five ? books.data && <><span>{books.data.note}</span>{books.data.values?.on && books.data.values.note && <span>{books.data.values.note}</span>}</>
          : sheets.length > 0 && <><span>{capSheetNote(unit, leagueCap, sheets[0]?.floor)}</span>{data?.projectedNote && <span>{data.projectedNote}</span>}<span>Open a team for its players. Value is the player's dollars in this league, then how far that is over or under his salary.</span></>}
        right={<>
          {contracts && <Segmented items={[{ key: "one", label: "One Season" }, { key: "five", label: "Five Seasons" }]} active={five ? "five" : "one"} onChange={(k) => setFive(k === "five")} label="Seasons" />}
          {!five && <span className="inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums">{step(-1, "Previous season", ChevronLeft)}<span>{sheets.length > 0 && `${money(leagueCap)} Cap, `}{season}{data?.projected && ` ${CAP_PROJECTED_LABEL}`}</span>{step(1, "Next season", ChevronRight)}</span>}
        </>} />
      {five ? <CapBooks ctx={ctx} /> : (
        <>
          {ctx.isCommissioner && (
            <div className={`flex flex-wrap gap-2 border-b border-border py-2.5 ${pad}`}>
              <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setImportingRosters(true)}>Import Rosters</SmallButton>
              <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setGenerating(true)}>Generate Salaries</SmallButton>
              <SmallButton size="xs" variant="outline" className="my-0" onClick={() => cap.setConverting(true)}>Convert Salaries</SmallButton>
            </div>
          )}
          {isLoading ? <Loading pad={pad} /> : error ? <LoadError pad={pad} error={error} retry={() => refetch()} /> : table}
        </>
      )}
      <CapSheetLayers ctx={ctx} cap={cap} />
    </Card>
  );
}
