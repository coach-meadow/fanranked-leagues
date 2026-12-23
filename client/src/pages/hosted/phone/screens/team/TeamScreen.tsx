/**
 * The hosted phone's Team tab (spec block `team`, tools/s1.mjs teamBody). The same
 * sections in the same order with the same contents, only the phone feel changes. Every part reads what today's Team tab
 * reads (fun/DynastyLeague.tsx DynastyPhone, tab "team") and runs today's handlers; the day itself is today's DayView,
 * which hands its values to HostedDay to draw (fun/PlayoffDraft.tsx, its `hosted` prop).
 *
 * Today's components that stay as they are (Pending Moves, the pre-draft team, Arbitration, the trade builder, the
 * matchup sheet, the Keeper Value and Outlook bodies) render between the kit's roots, never inside one (CODEMAP.md 4).
 */
import { useState, type ReactNode } from "react";
import { useReigningChampion } from "../../../fun/reigningChampion";
import { useQuery } from "@tanstack/react-query";
import { coManagersLine } from "@shared/hosted/coManagers";
import { leagueTypeLabelOf } from "@shared/hosted/leagueType";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import { fmtRecord } from "../../../fun/AppShell";
import { teamColorStyle } from "../../../fun/teamColorStyle";
import { DayView } from "../../../fun/DayView";
import { useTradeWindow, weekLineFacts } from "../../../fun/DynastyLeague";
import { LeagueStrip } from "../../../fun/LeagueStrip";
import { legalityNoticeLines } from "../../../fun/LegalityPanel";
import { PendingMoves } from "../../../fun/PendingMoves";
import { PreDraftTeam, PreDraftWait, preDraftHead, usePreDraft } from "../../../fun/PreDraftTeam";
import { useKeeperMarks } from "../../../fun/KeepersPanel";
import { ContractYearsPanel } from "../../../fun/ContractYearsPanel";
import { ContractOffseasonPanel } from "../../../fun/ContractOffseasonPanel";
import { ArbitrationPanel } from "../../../fun/ArbitrationPanel";
import { KeeperValuePhoneList } from "../../../fun/KeeperValue";
import { tableInit } from "../../../fun/tradeInit";
import type { TradeInit } from "../../../fun/TradeTable";
import { MatchupSheet, TradeTable, WindowCard, TargetsPanel } from "../../../fun/lazyParts";
import { openHistory } from "../../../fun/useHistoryRoute";
import { useFranchiseHistoryIntent } from "../../../fun/historyQueries";
import { useHostedBar } from "../../shell/barContext";
import { useHostedLook } from "../../hostedLookContext";
import { HostedRoot } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import { HostedKeptContracts } from "../contracts/ContractsPanels";
import type { HostedScreenProps } from "../../types";
import { HostedDay, HostedKeeperMarks } from "./HostedDay";
import { HostedKeepersLine } from "./KeepersLine";
import { InfoTap } from "../../primitives/InfoTap";
import "./team.css";
import { teamInitials } from "../../../fun/teamInitials";

/** The team summary (spec .tmblk): the badge, the name over the team switcher, the record and place, Franchise History. */
function TeamSummary({ ctx, line }: { ctx: HostedScreenProps["ctx"]; line: { value: string; sub: string } | undefined }) {
  const { d, myFranchiseId, franchises, league, leagueId } = ctx;
  const fid: string = d.viewFid;
  const name = myFranchiseId ? d.fname(fid) : "Your Team";
  const intent = useFranchiseHistoryIntent(leagueId, fid || null);
  const logo: string | null = d.flogo(fid);
  const champion = useReigningChampion();
  const tint = teamColorStyle(d.fcolor(fid));
  const sub = [`${league.seasonYear} ${leagueTypeLabelOf(league).toLowerCase()} · ${franchises.length} teams`, coManagersLine((franchises as any[]).find((f) => f.id === fid)?.coManagers)].filter(Boolean).join(" · ");
  const history = myFranchiseId && fid ? <button type="button" className="link" {...intent} onClick={() => openHistory({ view: "teams", team: fid })}>Franchise History ›</button> : null;
  return (
    <div className={tint ? "tmblk hp-tc" : "tmblk"} style={tint ?? undefined}>
      <span className={fid && fid === champion ? "av champ" : "av"}>{logo ? <img src={logo} alt="" /> : teamInitials(d.fname(fid))}</span>
      <span className="tmb-m">
        {myFranchiseId ? (
          <span className="tmb-n hp-sw">{name} <HostedIcon name="down" size="s" />
            <select value={fid} onChange={(e) => d.setViewFid(e.target.value)} aria-label="Team in view">
              {(franchises as any[]).map((f) => <option key={f.id} value={f.id}>{d.fname(f.id)}</option>)}
            </select>
          </span>
        ) : <span className="tmb-n">{name}</span>}
        <span className="tmb-r">
          {line ? <><b>{line.value}</b><span>{line.sub}</span></> : <span>{sub}</span>}
          {history}
        </span>
      </span>
    </div>
  );
}

/** This week's matchup under the summary (today's WeekStrip as the spec's .wkrow): tap opens the matchup sheet. */
function WeekRow({ d, fid }: { d: any; fid: string }) {
  const [open, setOpen] = useState(false);
  const { s, multi, oppName, label } = weekLineFacts(d, fid);
  if (!s) return null;
  const tally = multi && s.record ? (s.record.games > 0 ? fmtRecord(s.record) : "-") : s.kind === "points" ? `${s.mine || "-"} to ${s.theirs || "-"}` : (s.mine || "-");
  return (
    <>
      <HostedRoot>
        {s.state === "bye" ? (
          <div className="wkrow"><span><b>Week {s.week}</b> Bye</span></div>
        ) : (
          <button type="button" className="wkrow" onClick={() => setOpen(true)}>
            <span><b>Week {s.week}</b> {multi ? `Against ${oppName}` : `vs ${oppName}`}</span>
            <span className="wkr"><b>{tally}</b>{label && <span className={s.state === "live" ? "wkfin hp-live" : "wkfin"}>{label}</span>}<HostedIcon name="chev" size="s" /></span>
          </button>
        )}
      </HostedRoot>
      {open && <MatchupSheet leagueId={d.ctx.leagueId} matchup={s.matchup} onClose={() => setOpen(false)} />}
    </>
  );
}

const OFFSEASON_HIDDEN = (leagueId: string) => `fr:hostedOffseasonHidden:${leagueId}`;

/** The offseason's one line with its X: hidden for the league until its season mode changes (a new
 *  offseason is a new stamp), the way the commissioner's note's X holds until a new note.
 */
function OffseasonLine({ leagueId, head, more, stamp }: { leagueId: string; head: string; more: string; stamp: string }) {
  const [hidden, setHidden] = useState<string | null>(() => {
    try { return localStorage.getItem(OFFSEASON_HIDDEN(leagueId)); } catch { return null; }
  });
  if (hidden === stamp) return null;
  const hide = () => {
    setHidden(stamp);
    try { localStorage.setItem(OFFSEASON_HIDDEN(leagueId), stamp); } catch { /* private window: hidden until reload */ }
  };
  return (
    <div className="alertrow hp-gray hp-x">
      <span><b>{head}</b></span>
      <InfoTap title="Offseason" text={more} />
      <button type="button" className="ib al-x" aria-label="Hide this line" onClick={hide}><HostedIcon name="close" size="s" /></button>
    </div>
  );
}

/** The roster legality notice (today's LegalityNotice, same read and words) as one-line alerts: the
 *  bold head only, the rest behind its (i); then the moves line.
 */
function LegalityRows({ leagueId, myFranchiseId }: { leagueId: string; myFranchiseId: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/legality`], enabled: !!myFranchiseId, staleTime: 60_000 });
  const n = legalityNoticeLines(data, myFranchiseId);
  if (!n) return null;
  if (n.offseasonAlert) return <OffseasonLine leagueId={leagueId} head={n.offseasonAlert.head} more={n.offseasonAlert.more} stamp={`${data?.season?.mode}:${data?.season?.seasonYear ?? ""}`} />;
  return (
    <>
      {n.reserve?.lines.map((l) => (
        <div key={l.key} role="alert" className={n.reserve!.blocks ? "alertrow hp-block" : "alertrow"}>
          <span><b>{l.head}</b></span>
          <InfoTap title={l.title} text={`${l.text} ${n.reserve!.fix}`} />
        </div>
      ))}
      {n.fix && (
        <div className="alertrow">
          <span><b>Your roster needs a fix.</b></span>
          <InfoTap title="Your Roster Needs a Fix" text={`${n.fix.issues} ${n.fix.consequence}`} />
        </div>
      )}
      {n.budgetLine && <div className="onl" style={{ paddingBottom: 2 }}>{n.budgetLine}</div>}
    </>
  );
}

/** A closed section under the roster (Keeper Value, Outlook): the spec's .lrow; today's body opens under it. */
function Fold({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HostedRoot>
        <button type="button" className="lrow nodot" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span>{title}<span className="d">{sub}</span></span>
          <span className="chv"><HostedIcon name="chev" size="s" /></span>
        </button>
      </HostedRoot>
      {open && children}
    </>
  );
}

export function TeamScreen({ ctx }: HostedScreenProps) {
  const { meta, league, leagueId, myFranchiseId, isCommissioner, d } = ctx;
  const fid: string = d.viewFid;
  const own = !!myFranchiseId && fid === myFranchiseId;
  const visiting = !!myFranchiseId && fid !== myFranchiseId;
  // The bar names the league, as today (spec: the title is the league, no second line).
  useHostedBar({ title: league.name, sub: "" });
  const pre = usePreDraft(meta, fid);
  const tradeWin = useTradeWindow(league, myFranchiseId);
  const [review, setReview] = useState<TradeInit | null>(null);
  const picksQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000, enabled: !!review });
  const Contracts = useHostedLook()?.screens.contracts;
  // The add from the team page ends (done or cancelled): today's setAdding(null), reached through addViaTeam, which on
  // the viewer's own Team tab only clears it (ctx has no clear of its own).
  const endAdd = () => { if (ctx.adding) ctx.addViaTeam?.(null); };
  // A keeper's K on the roster rows: my own team's, from my /keepers read.
  const keeperMarks = useKeeperMarks(d.ctx);
  // Today's panels above the day, own team only, in today's order; the contract ones in the spec's look when registered.
  // The Keepers line in the offseason only.
  const todayPanels = (<>
    {ctx.offseason && <HostedKeepersLine ctx={d.ctx} />}
    <ContractYearsPanel ctx={d.ctx} compact />
    <ContractOffseasonPanel ctx={d.ctx} compact />
  </>);
  return (
    <>
      {/* Today's strip top: the loading bar, the pick nudge and the live line (the note is the shell's). */}
      <LeagueStrip meta={meta} tab="team" part="top" hideNote />
      <HostedRoot><TeamSummary ctx={ctx} line={pre.on ? preDraftHead(meta) : d.teamLine(fid)} /></HostedRoot>
      {!pre.on && <WeekRow d={d} fid={fid} />}
      {visiting && (
        <HostedRoot>
          <div className="onl hp-visit">
            {tradeWin.open
              ? <button type="button" className="btn navy sm" onClick={() => setReview(tableInit({ me: myFranchiseId, partner: fid }))}>Propose Trade</button>
              : <span>{tradeWin.message}</span>}
          </div>
        </HostedRoot>
      )}
      {own && !pre.on && <HostedRoot><LegalityRows leagueId={leagueId} myFranchiseId={myFranchiseId!} /></HostedRoot>}
      {own && <PendingMoves leagueId={leagueId} franchiseId={myFranchiseId!} compact />}
      {pre.on && fid ? <PreDraftTeam meta={meta} franchiseId={fid} own={own} read={pre.read} compact isCommissioner={isCommissioner} onInvite={ctx.openInvite} />
        : pre.loading ? <PreDraftWait compact /> : (<>
          {own && (Contracts ? <Contracts ctx={ctx} today={todayPanels} /> : todayPanels)}
          {own && <ArbitrationPanel ctx={d.ctx} compact />}
          <HostedKeeperMarks.Provider value={own ? keeperMarks : null}>
            <DayView leagueId={leagueId} compact hosted={HostedDay} date={ctx.day} onDate={ctx.setDay} franchiseId={fid} adding={own ? ctx.adding : null}
              onAddDone={endAdd} onAddCancel={endAdd}
              onAutoStart={ctx.onAutoStart} offseason={ctx.offseason} onTeamLog={ctx.openTeamLog} />
          </HostedKeeperMarks.Provider>
          <HostedKeptContracts ctx={d.ctx} franchiseId={fid ?? null} />
        </>)}
      {review && <TradeTable ctx={d.ctx} init={review} picks={picksQ.data?.picks ?? []} onClose={() => setReview(null)} />}
      {!pre.on && fid && keeperOutlookKind(league) != null && (
        <Fold title="Keeper Value" sub="Cost, Value and Surplus Next Season"><KeeperValuePhoneList leagueId={leagueId} franchiseId={fid} /></Fold>
      )}
      {!pre.on && (
        <Fold title="Outlook" sub="Window and Category Targets">
          <WindowCard leagueId={leagueId} franchiseId={fid} compact />
          <TargetsPanel leagueId={leagueId} franchiseId={fid} compact />
        </Fold>
      )}
      <HostedRoot><div style={{ height: 10 }} /></HostedRoot>
    </>
  );
}

