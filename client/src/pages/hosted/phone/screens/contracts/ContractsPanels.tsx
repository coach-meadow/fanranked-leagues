/**
 * The contract panels on the hosted phone's Team tab (spec block `contracts`, tools/s1.mjs decBody and keptBody).
 *
 * The Contract Offseason (today's ContractOffseasonPanel): the phases as a card of dates (three, then All N Dates), the
 * deals that ran out as player rows with Tag and Let Go under each (four, then All N Deals), and Who Still Owes (three
 * with the viewer's team, then All N Teams). The kept model's Re-Sign and Lock choices ride the same rows.
 *
 * The Contracts panel of a kept-model league (today's KeptContractsPanel): All / Floating / Locked, four stat tiles, then
 * each player's kind, salary, next season's salary and what a cut costs. No sample league runs the kept model, so this
 * panel is built from the code and its read's shape (server/hosted/contractMode.ts keptRosterRead).
 *
 * Same reads and the same writes as today's panels (GET L/contracts/offseason, L/contracts/roster?team=; POST
 * L/contracts/decision and L/contracts/lock); every word, price and choice comes from the reads. The Assign Contracts
 * card and the keepers panel stay today's, drawn outside the kit's roots (CODEMAP.md 4).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { keptModel } from "@shared/hosted/keeperSalaryCap";
import { fmtMoney } from "../../../fun/AppShell";
import { HostedKeepersLine } from "../team/KeepersLine";
import { ContractYearsPanel } from "../../../fun/ContractYearsPanel";
import { contractFootnotes, contractTagNote, useContractOffseason } from "../../../fun/ContractOffseasonPanel";
import { KEPT_SHOWN, KEPT_SHOWS, type KeptShow } from "../../../fun/KeptContractsPanel";
import type { PanelCtx } from "../../../fun/TradesPanel";
import { HostedPlayerRow, HostedRoot, Kpis, PlayerList, Seg, SectionHead, HostedCard, type RowAction } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { ageText } from "../player/cardModel";
import { dealsLine, endsLine, firstWithMine, keptDetail, owedHead, phaseRows, tagLabel } from "./contractWords";
import "./contracts.css";

/** A card's footer row that opens the rest ("All 8 Dates"), and closes it again. */
function MoreRow({ open, total, noun, onToggle }: { open: boolean; total: number; noun: string; onToggle: () => void }) {
  return <button type="button" className="td link" style={{ gridTemplateColumns: "1fr", textAlign: "center" }} onClick={onToggle}>{open ? "Show Fewer" : `All ${total} ${noun}`}</button>;
}

const DEALS_SHOWN = 4;
const DATES_SHOWN = 3;
const OWED_SHOWN = 3;

export function HostedContractOffseason({ ctx }: { ctx: PanelCtx }) {
  const read = useContractOffseason(ctx);
  const [allDates, setAllDates] = useState(false);
  const [allDeals, setAllDeals] = useState(false);
  const [allOwed, setAllOwed] = useState(false);
  if (!read) return null;
  const { data, unit, players, kept, lockable, locked, lockOff, decide, lock, saving, resignYears } = read;
  const money = (n: number | null | undefined) => (n == null ? "-" : fmtMoney(n, unit));

  // The tag's sentence when every row shares it goes into the one line under the head; each row's own words stay on
  // its buttons' labels.
  const tagNote = contractTagNote;
  const sharedTag = contractFootnotes(players).find((n) => n.label === "Tag")?.line ?? null;

  const tagAct = (p: any): RowAction => ({
    label: saving(p, "tag") ? "Saving" : tagLabel(p.choices.tag, unit),
    kind: p.choices.tag.allowed ? "out" : "off", disabled: locked || !p.choices.tag.allowed, onClick: () => decide(p, "tag"),
    ariaLabel: tagNote(p) ?? undefined,
  });
  const letGoAct = (p: any): RowAction => ({ label: saving(p, "let_go") ? "Saving" : "Let Go", kind: "out", disabled: locked, onClick: () => decide(p, "let_go"), ariaLabel: p.choices.letGo.line ?? undefined });
  const extraActs = (p: any): RowAction[] => (kept ? [
    ...resignYears(p).map((y): RowAction => ({ label: saving(p, `resign${y}`) ? "Saving" : `Re-Sign ${y}`, kind: "out", disabled: locked, onClick: () => decide(p, "resign", y), ariaLabel: p.choices.resign.line ?? undefined })),
    ...(p.choices.resign && !p.choices.resign.allowed ? [{ label: "Re-Sign", kind: "off", disabled: true, ariaLabel: p.choices.resign.why ?? undefined } as RowAction] : []),
  ] : []);

  const phases = phaseRows(data.calendar?.phases ?? []);
  const datesShown = allDates ? data.calendar?.phases ?? [] : phases.slice(0, DATES_SHOWN);
  const dealsShown = allDeals ? players : players.slice(0, DEALS_SHOWN);
  const owed: any[] = data.owed ?? [];
  const owedShown = allOwed ? owed : firstWithMine(owed, ctx.myFranchiseId, OWED_SHOWN);

  return (
    <div data-testid="contract-offseason">
      <SectionHead title="Contract Offseason" meta={endsLine(data.calendar) ?? undefined} />
      {data.calendar && (
        <HostedCard>
          {datesShown.map((ph: any) => (
            <div key={ph.key} className={ph.state === "past" ? "td hp-past" : "td"} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }} title={ph.help}>
              <span>{ph.label}</span>{ph.state === "now" ? <b>{ph.when}</b> : <span>{ph.when}</span>}
            </div>
          ))}
          {(data.calendar.phases ?? []).length > DATES_SHOWN && <MoreRow open={allDates} total={data.calendar.phases.length} noun="Dates" onToggle={() => setAllDates((v) => !v)} />}
        </HostedCard>
      )}

      {players.length > 0 && (<>
        <SectionHead title={kept ? "Contracts Ending" : "Deals That Ran Out"} meta={`${kept ? "Salary · Earned" : "Salary"} · ${players.length} Need a Decision`} />
        <div className="onl" style={{ paddingTop: 0, paddingBottom: 8 }}>{dealsLine({ kept, window: data.window, sharedTag })}</div>
        <PlayerList more={players.length > DEALS_SHOWN ? (allDeals ? "Show Fewer" : `All ${players.length} Deals`) : undefined} onMore={() => setAllDeals((v) => !v)}>
          {dealsShown.map((p) => {
            const extra = extraActs(p);
            return (
              <div key={p.playerId} className={extra.length ? "hp-dealwrap" : undefined}>
                <HostedPlayerRow name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={p.positions.join(", ")} meta={[ageText(p.age), p.term].filter((x): x is string => !!x)} right={fmtMoney(p.salary, unit)}
                  detail={kept ? `Earned ${money(p.earned)}` : undefined} acts={[tagAct(p), letGoAct(p)]} />
                {extra.length > 0 && <div className="pacts hp-moreacts">{extra.map((a) => <button key={a.label} type="button" className={a.kind === "off" ? "btn gray pa" : "btn out pa"} disabled={a.disabled} onClick={a.onClick} aria-label={a.ariaLabel}>{a.label}</button>)}</div>}
              </div>
            );
          })}
        </PlayerList>
        {/* The deal slots left, one quiet line (today's information). */}
        {data.slotsLine && <div className="onl hp-notes">{data.slotsLine}</div>}
      </>)}

      {lockable.length > 0 && (<>
        <SectionHead level={3} title="Floating Players" meta="Lock Price" />
        <div className="onl" style={{ paddingTop: 0, paddingBottom: 8 }}>Each one floats unless you lock him into a contract from an open slot. A lock starts at the greater of what he earned last season and his salary.</div>
        <PlayerList>
          {lockable.map((p) => {
            const acts: RowAction[] = p.years.length
              ? p.years.map((y: number): RowAction => ({ label: saving(p, `lock${y}`) ? "Saving" : `Lock ${y}`, kind: "out", disabled: lockOff, onClick: () => lock(p, y), ariaLabel: p.lines.find((x: any) => x.years === y)?.line }))
              : [{ label: "Lock", kind: "off", disabled: true, ariaLabel: "Your contract slots are all in use." }];
            return (
              <div key={p.playerId}>
                <HostedPlayerRow name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={p.positions.join(", ")} meta={[ageText(p.age), "Floating"].filter((x): x is string => !!x)} right={fmtMoney(p.price, unit)}
                  detail={`Salary ${money(p.salary)} · Earned ${money(p.earned)}`} />
                <div className="pacts hp-moreacts">{acts.map((a) => <button key={a.label} type="button" className={a.kind === "off" ? "btn gray pa" : "btn out pa"} disabled={a.disabled} onClick={a.onClick} aria-label={a.ariaLabel}>{a.label}</button>)}</div>
              </div>
            );
          })}
        </PlayerList>
        {!data.canLock && data.window?.line && <div className="onl">{data.window.line}</div>}
      </>)}

      {players.length === 0 && data.line && <div className="onl">{data.line}</div>}

      {data.window?.rolled && (<>
        <SectionHead level={3} title="Who Still Owes" meta={owedHead(data.owedTeams, data.owedDecisions) ?? undefined} />
        {owed.length > 0 && (
          <HostedCard>
            {owedShown.map((o: any) => (
              <div key={o.teamId ?? o.teamName} className={o.teamId && o.teamId === ctx.myFranchiseId ? "td me" : "td"} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                <span className="hp-wrap">{o.teamName}</span><b>{o.count}</b>
              </div>
            ))}
            {owed.length > OWED_SHOWN && <MoreRow open={allOwed} total={owed.length} noun="Teams" onToggle={() => setAllOwed((v) => !v)} />}
          </HostedCard>
        )}
      </>)}
    </div>
  );
}

type Show = KeptShow;
const SHOWS = KEPT_SHOWS.map((s) => ({ id: s.key, label: s.label }));
const SHOWN = KEPT_SHOWN;

/** A kept-model league's Contracts panel, below the roster as today. Nothing outside the kept model. */
export function HostedKeptContracts({ ctx, franchiseId }: { ctx: PanelCtx; franchiseId: string | null }) {
  const on = !!franchiseId && keptModel(ctx.settings);
  const key = `/api/hosted/leagues/${ctx.leagueId}/contracts/roster?team=${franchiseId ?? ""}`;
  const { data } = useQuery<any>({ queryKey: [key], enabled: on });
  const [show, setShow] = useState<Show>("all");
  if (!on || !data?.on) return null;
  const unit: string = data.unit ?? "$";
  const rows: any[] = (data.rows ?? []).filter((r: any) => SHOWN[show](r.kind));
  return (
    <HostedRoot testId="kept-contracts">
      <SectionHead title="Contracts" meta={data.season ? `${data.season} Season` : undefined} />
      <div className="pad"><Seg items={SHOWS} active={show} onChange={(id) => setShow(id as Show)} /></div>
      <Kpis n={2} items={(data.kpis ?? []).map((k: any) => ({ value: k.value, label: k.label }))} />
      <SectionHead level={3} title="Roster" meta="Salary" />
      <PlayerList>
        {rows.map((r) => (
          <HostedPlayerRow key={r.playerId} name={r.name} playerId={r.playerId} club={r.mlbTeam} pos={r.positions.join(", ")} meta={[ageText(r.age), r.label].filter((x): x is string => !!x)} right={fmtMoney(r.salary, unit)}
            detail={(() => { const k = keptDetail(r); return <>{k.next} · {k.free ? k.cut : <span className="dn">{k.cut}</span>}</>; })()} />
        ))}
      </PlayerList>
      {(data.legend ?? []).length > 0 && (
        <div className="onl" style={{ paddingBottom: 6 }}>
          {data.legend.map((l: any) => <div key={l.kind}><b>{l.label}</b> {l.line}</div>)}
        </div>
      )}
    </HostedRoot>
  );
}

/**
 * The registered `contracts` part (screens/h1.ts): what the Team tab draws above the day for the viewer's own team.
 * Today's keepers panel and Assign Contracts card stay today's (outside the kit's roots); the offseason is the spec's.
 */
export function ContractsScreen({ ctx }: HostedScreenProps) {
  const pc: PanelCtx = ctx.d.ctx;
  return (
    <>
      {/* The Keepers line in the offseason only. */}
      {ctx.offseason && <HostedKeepersLine ctx={pc} />}
      <ContractYearsPanel ctx={pc} compact />
      <HostedRoot><HostedContractOffseason ctx={pc} /></HostedRoot>
    </>
  );
}
