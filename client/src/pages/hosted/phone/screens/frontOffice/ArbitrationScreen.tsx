/**
 * The Arbitration panel on Team in arbitration season (spec block `arbitration`, tools/s5.mjs): three tiles (dollars
 * left, the per-team rule, what is still owed), the team picker as one menu that shows what you still owe that team,
 * then that team's players as standard player rows (the deal under the name, "Final Year, 2027" when it is the season
 * raised; salary in Bebas; a 76 by 40 Set button that opens a sheet with a stepper and a typed amount). Once the
 * window closes, the raises as rows.
 *
 * Not a place: today's ArbitrationPanel draws it through the hosted look (useHostedLook().screens.arbitration) with its
 * own props, so slice H1's Team screen is unchanged. Data and the write: today's hook (useArbitration: GET and POST
 * L/contracts/arbitration), unchanged.
 */
import { useState } from "react";
import { arbitrationSettingsOf, owedTotal, OWED_AT_CLOSE } from "@shared/hosted/arbitration";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { posList } from "@shared/hosted/playerPositions";
import type { PanelCtx } from "../../../fun/TradesPanel";
import { arbitrationActLabel, useArbitration } from "../../../fun/ArbitrationPanel";
import { ageText } from "../player/cardModel";
import { HostedPlayerRow, HostedRoot, Kpis, PlayerList, QuietLine, SectionHead, usd } from "../../primitives/HostedKit";
import { HostedSheet } from "../../shell/HostedSheet";
import { Stepper, TeamPicker } from "./FoParts";
import { arbitrationTerm } from "./foWords";
import "./fo.css";
import { plural } from "@shared/hosted/ordinal";

const PLAYERS_SHOWN = 4;

export function ArbitrationScreen({ ctx }: { ctx: PanelCtx; compact?: boolean }) {
  const a = useArbitration(ctx);
  const [all, setAll] = useState(false);
  const [setting, setSetting] = useState<any | null>(null);
  const { data, teams, viewing, setTeam, shown, unit, busy } = a;
  if (!data) return null;
  const rules = arbitrationSettingsOf(ctx.settings);
  const owing = teams.filter((t) => t.owed > 0);
  const owed = owedTotal(owing);
  const w = data.window ?? {};
  const head = data.applied ? "Raises Landed" : w.open && w.closesOn ? `Open Through ${fmtIsoMonthDay(w.closesOn)} · ${plural(w.daysLeft ?? 0, "Day")}` : undefined;
  const budget = !data.applied && data.mode !== "commissioner" && data.teamId && data.budget;
  const players: any[] = shown?.players ?? [];
  const tiles = budget ? [
    { value: usd(data.budget.left, unit), label: `Left of ${usd(data.budget.total, unit)}` },
    ...(data.mode === "allocation" ? [{ value: `${usd(rules.minPerTeam, unit)} to ${usd(rules.maxPerTeam, unit)}`, label: "On Each Team" }] : []),
    { value: usd(owed, unit), label: owing.length ? `Still Owed, ${plural(owing.length, "Team")}` : "Still Owed" },
  ] : [];
  return (
    <HostedRoot testId="arbitration">
      <SectionHead title="Arbitration" meta={head} />
      {tiles.length > 0 && <Kpis items={tiles} n={tiles.length} />}
      {budget && owed > 0 && <div className="onl" style={{ paddingTop: 0 }}>{OWED_AT_CLOSE}</div>}
      {(!budget || data.mode === "commissioner") && <div className="onl" style={{ paddingTop: 0 }}>{data.line}</div>}
      {data.applied && data.results.length > 0 && (<>
        <SectionHead title="Raises" meta="Salary" level={3} />
        <PlayerList>
          {data.results.map((x: any) => (
            <HostedPlayerRow key={x.playerId} name={x.name} playerId={x.playerId} club={x.mlbTeam} pos={x.positions ? posList(x.positions).join(", ") : null}
              meta={[ageText(x.age), x.teamName]} right={usd(x.salary, unit)} detail={`${usd(x.from, unit)} plus ${usd(x.raise, unit)}`} />
          ))}
        </PlayerList>
      </>)}
      {!data.applied && teams.length > 0 && (<>
        <TeamPicker label={shown?.teamName ?? "Pick a team"} sub={shown && shown.owed > 0 ? `${usd(shown.owed, unit)} still owed` : undefined} value={viewing}
          options={teams.map((t) => ({ value: t.teamId, label: t.owed > 0 ? `${t.teamName} (${usd(t.owed, unit)} still owed)` : t.teamName }))}
          onPick={(id) => { setTeam(id); setAll(false); }} ariaLabel="Team" />
        <SectionHead title="Their Players" meta="Salary" level={3} />
        {players.length === 0 ? <QuietLine>No contracts on that roster.</QuietLine> : (
          <PlayerList more={players.length > PLAYERS_SHOWN ? (all ? "Show Fewer" : `All ${plural(players.length, "Player")}`) : undefined} onMore={() => setAll(!all)}>
            {(all ? players : players.slice(0, PLAYERS_SHOWN)).map((p) => (
              <HostedPlayerRow key={p.playerId} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions ?? []).join(", ")}
                meta={[ageText(p.age), arbitrationTerm(p.term, data.season)]} right={usd(p.salary, unit)}
                detail={p.total != null ? `${usd(p.total, unit)} put on him so far` : !data.canAllocate && p.mine ? `Yours: ${usd(p.mine, unit)}` : undefined}
                act={data.canAllocate ? (p.mine
                  ? { label: usd(p.mine, unit), kind: "done", disabled: busy, onClick: () => setSetting(p), ariaLabel: `Change the ${usd(p.mine, unit)} on ${p.name}` }
                  : { label: arbitrationActLabel(data.mode), kind: "out", disabled: busy, onClick: () => setSetting(p), ariaLabel: `${arbitrationActLabel(data.mode)} on ${p.name}` }) : undefined} />
            ))}
          </PlayerList>
        )}
      </>)}
      {data.help && <div className="onl" style={{ paddingBottom: 10 }}>{data.help}</div>}
      {setting && <SetSheet a={a} p={setting} label={arbitrationActLabel(data.mode)} hint={data.mode !== "commissioner" && data.teamId ? data.budgetLine || null : data.line || null} onClose={() => setSetting(null)} />}
    </HostedRoot>
  );
}

/**
 * The dollars on one player: a stepper and a typed amount (0 takes them off), and Save. The sheet makes no eligibility
 * call: the server checks each amount (the per-team rule, the budget, a bid over his salary) and a refusal shows as
 * today's toast. A bid is his new salary and must top it, so it opens $1 over his salary; the hint is the read's own line.
 */
function SetSheet({ a, p, label, hint, onClose }: { a: ReturnType<typeof useArbitration>; p: any; label: string; hint: string | null; onClose: () => void }) {
  const [text, setText] = useState<string>(String(p.mine || (a.data?.mode === "bid" ? p.salary + 1 : 1)));
  const amount = Math.max(0, Math.floor(Number(text) || 0));
  const step = (n: number) => setText(String(Math.max(0, n)));
  return (
    <HostedRoot className="hp-layer">
      <HostedSheet title={`${label}: ${p.name}`} onClose={onClose}>
        <Stepper label={<input className="hp5-amt" type="number" inputMode="numeric" min={0} step={1} aria-label={`Dollars on ${p.name}`} value={text} onChange={(e) => setText(e.target.value)} data-testid="arb-amount" />}
          onPrev={() => step(amount - 1)} onNext={() => step(amount + 1)} prevLabel="Fewer dollars" nextLabel="More dollars" />
        <div className="onl">{hint ? `${hint} ` : ""}Salary {usd(p.salary, a.unit)}.</div>
        <div className="pad" style={{ marginTop: 10, paddingBottom: 12 }}>
          <button type="button" className="btn full" disabled={a.busy} onClick={async () => { if (await a.put(p.playerId, p.mine, amount)) onClose(); }}>{a.busy ? "Saving" : `Save ${usd(amount, a.unit)}`}</button>
        </div>
      </HostedSheet>
    </HostedRoot>
  );
}
