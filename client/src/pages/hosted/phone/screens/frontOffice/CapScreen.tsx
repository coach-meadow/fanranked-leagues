/**
 * Cap Sheet (spec block `cap`, tools/s5.mjs): the season stepper, one row per team (room in Bebas, payroll under the
 * name, a bar to scale against the cap), then the team picked's players as standard player rows: what counts against
 * the cap once on the right, his age on the second line, and on the detail line his salary (only when it differs from what
 * counts), Frank $ to the tenth and the signed gap. A contract league keeps today's One Season / Five Seasons choice (Five Seasons is today's CapBooks). The commissioner's tools (Edit on each row, Import Rosters,
 * Generate and Convert Salaries) open today's sheets, unchanged.
 *
 * Data: GET L/cap-sheet?season= through today's CapSheet hook (useCapSeason), whose playersById now carries each player's age
 * (an added field). No new reads.
 */
import { useState } from "react";
import { capSheetEmptyLine, capSurplus, capUnderFloorLine, luxuryTaxLine, teamCapLine, CAP_DRAFTED_PAST, CAP_OVER_AFTER_DRAFT, CAP_PROJECTED_LABEL } from "@shared/hosted/contracts";
import { contractModeOn, salaryLine } from "@shared/hosted/keeperSalaryCap";
import { posList } from "@shared/hosted/playerPositions";
import type { PanelCtx } from "../../../fun/TradesPanel";
import { CapSheetLayers, useCapSeason } from "../../../fun/CapSheet";
import { CapBooks } from "../../../fun/ContractBooks";
import { barWidth } from "../league/format";
import { firstWithMine } from "../contracts/contractWords";
import { ageText } from "../player/cardModel";
import { Chg, HostedPlayerRow, HostedRoot, PlayerList, QuietLine, SectionHead, Seg, usd, val } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { AllButton, MenuButton, Stepper, TeamBarRow } from "./FoParts";
import { MenuRow, MenuSheet } from "../../primitives/MenuSheet";
import "./fo.css";

const TEAMS_SHOWN = 6;
const PLAYERS_SHOWN = 4;

export function CapScreen({ ctx }: HostedScreenProps) {
  const pctx: PanelCtx = ctx.d.ctx;
  const contracts = contractModeOn(pctx.settings);
  const [five, setFive] = useState(false);
  const views = contracts && (
    <HostedRoot>
      <div className="ctl"><div><Seg items={[{ id: "one", label: "One Season" }, { id: "five", label: "Five Seasons" }]} active={five ? "five" : "one"} onChange={(id) => setFive(id === "five")} /></div></div>
    </HostedRoot>
  );
  if (contracts && five) return <>{views}<CapBooks ctx={pctx} compact /></>;
  return <>{views}<CapSeason ctx={pctx} /></>;
}

function CapSeason({ ctx }: { ctx: PanelCtx }) {
  const cap = useCapSeason(ctx);
  const { season, setSeason, data, isLoading, unit, sheets, leagueCap } = cap;
  const [all, setAll] = useState(false);
  const [tools, setTools] = useState(false);
  const [teamPick, setTeam] = useState<string | null>(null);
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team";
  const shown = all ? sheets : firstWithMine(sheets.map((s) => ({ teamId: s.franchiseId as string, s })), ctx.myFranchiseId, TEAMS_SHOWN).map((x) => x.s);
  const team = sheets.find((s) => s.franchiseId === (teamPick ?? ctx.myFranchiseId)) ?? null;
  return (
    <>
      <HostedRoot>
        <Stepper label={`${season} Cap · ${usd(leagueCap, unit)}`} onPrev={() => setSeason(season - 1)} onNext={() => setSeason(season + 1)} prevLabel="Previous season" nextLabel="Next season" />
        {ctx.isCommissioner && (
          <div className="ctl"><div className="xs">Commissioner</div><MenuButton onClick={() => setTools(true)} testId="cap-tools">Tools</MenuButton></div>
        )}
        <div style={{ height: 8 }} />
        {isLoading ? <QuietLine>Loading the cap sheet.</QuietLine> : (<>
          {data?.projectedNote && <div className="onl" style={{ paddingTop: 0, paddingBottom: 8 }}>{data.projectedNote}</div>}
          {shown.map((s) => (
            <TeamBarRow key={s.franchiseId} me={s.franchiseId === ctx.myFranchiseId} on={teamPick != null && s.franchiseId === team?.franchiseId} bar={84} name={fname(s.franchiseId)}
              sub={[`Payroll ${usd(s.used, unit)}`, s.floorShortfall > 0 ? capUnderFloorLine(s.floorShortfall, unit) : null, data?.draftFlags?.[s.franchiseId] ? CAP_OVER_AFTER_DRAFT : null, s.capTotal !== leagueCap ? teamCapLine(s.capTotal, unit) : null, s.luxuryTax > 0 ? luxuryTaxLine(s.luxuryTax, unit) : null].filter(Boolean).join(" · ")}
              width={barWidth(s.used, s.capTotal)} big={<span className={s.room < 0 ? "hp5-bad" : undefined}>{usd(s.room, unit)}</span>}
              onClick={() => setTeam(s.franchiseId)} testId={`cap-team-${s.franchiseId}`} />
          ))}
          {sheets.length > TEAMS_SHOWN && <AllButton n={sheets.length} word="Teams" open={all} onClick={() => setAll(!all)} />}
          {team ? <TeamPlayers ctx={ctx} cap={cap} sheet={team} name={fname(team.franchiseId)} /> : sheets.length > 0 && <QuietLine>Tap a team for its players.</QuietLine>}
          <div style={{ height: 10 }} />
        </>)}
        {tools && (
          <MenuSheet title="Commissioner Tools" value="" options={[]} onPick={() => {}} onClose={() => setTools(false)}
            after={<>
              <MenuRow label="Import Rosters" onClick={() => { setTools(false); cap.setImportingRosters(true); }} />
              <MenuRow label="Generate Salaries" onClick={() => { setTools(false); cap.setGenerating(true); }} />
              <MenuRow label="Convert Salaries" onClick={() => { setTools(false); cap.setConverting(true); }} />
            </>} />
        )}
      </HostedRoot>
      <CapSheetLayers ctx={ctx} cap={cap} />
    </>
  );
}

/** One team's players on the sheet: four, then All N Players. */
function TeamPlayers({ ctx, cap, sheet, name }: { ctx: PanelCtx; cap: ReturnType<typeof useCapSeason>; sheet: any; name: string }) {
  const { season, data, unit, values, projectedIds, setEditing } = cap;
  const [all, setAll] = useState(false);
  const list: any[] = sheet.contracts ?? [];
  const anyValue = list.some((c) => values[c.playerId]?.dollars != null);
  const flagged = new Set<string>(data?.draftFlags?.[sheet.franchiseId]?.playerIds ?? []);
  const row = (c: any) => {
    const p = data?.playersById?.[c.playerId];
    const v = values[c.playerId]?.dollars;
    const sur = capSurplus(v, c.salary);
    return (
      <HostedPlayerRow key={c.playerId} name={p?.name ?? c.playerId} playerId={c.playerId} club={p?.team} pos={p?.positions ? posList(p.positions).join(", ") : null}
        meta={[ageText(p?.age), c.slot === "il" ? "IL" : c.slot === "minors" ? "Minors" : null, projectedIds.has(c.playerId) ? CAP_PROJECTED_LABEL : null, flagged.has(c.playerId) ? CAP_DRAFTED_PAST : null]}
        right={usd(c.hit, unit)}
        detail={v != null || c.hit !== c.salary ? <>
          {/* What counts differs from his salary (IL relief, a split): the salary too, so the Frank gap adds up. */}
          {c.hit !== c.salary && salaryLine(c.salary, 0)}{c.hit !== c.salary && v != null && " · "}
          {v != null && <>Projected {val(v, unit)}{sur != null && <> · <Chg n={sur} unit={unit} /></>}</>}
        </> : undefined}
        act={ctx.isCommissioner ? { label: "Edit", kind: "out", ariaLabel: `Edit ${p?.name ?? "salary"}`, onClick: () => setEditing({ ...c, franchiseId: sheet.franchiseId, name: p?.name ?? c.playerId }) } : undefined} />
    );
  };
  return (
    <>
      <SectionHead title={name} meta={anyValue ? "Salary, Proj $ Under" : "Salary"} level={3} />
      {list.length === 0 ? <QuietLine>{capSheetEmptyLine(season)}</QuietLine> : (
        <PlayerList more={list.length > PLAYERS_SHOWN ? (all ? "Show Fewer" : `All ${list.length} Players`) : undefined} onMore={() => setAll(!all)}>
          {(all ? list : list.slice(0, PLAYERS_SHOWN)).map(row)}
        </PlayerList>
      )}
    </>
  );
}
