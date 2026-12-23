/**
 * The hosted phone's player card (spec block `player`, tools/s1.mjs pcBody): tap any name inside a league and this glass
 * sheet rises. The header is the name in Bebas, the club chip and one line in the player-row order (positions, age,
 * status, owner); four stat tiles (Gross $, Net $, rank, rostered); green underline tabs (Overview, Stats, Game Log,
 * News, and Contract or Keeper Outlook where the league has them); the Overview is the website card's own
 * (fun/cardOverview/CardOverview.tsx, Dec 11 2026) in one column; the moves in the sheet's footer as full 44px buttons.
 *
 * Same read as today's card (fun/PlayerProfile.tsx: useProfileSource().profileUrl, L/fun/player/:id/profile), the same
 * facts (profileFacts), the same columns and cells, and the same moves (Add, Propose Trade, Drop through useCardDrop,
 * Park). fun/PlayerCard.tsx PlayerCardProvider draws it in place of today's card inside the hosted phone shell only.
 */
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { errMsg } from "@/lib/errMsg";
import { useModal } from "@/components/leagues/phone/kit/useModal";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { scoringContext } from "@shared/hosted/scoringFormats";
import { posList, ordinal, etToday } from "../../../fun/AppShell";
import { invalidateLeague } from "../../../fun/leagueKeys";
import { useCardDrop } from "../../../fun/useCardDrop";
import { columns, money, overrideNoteLine, parkOptions, profileFacts, profileTabs, ProfileMoreTab, usePark } from "../../../fun/PlayerProfile";
import { useProfileSource } from "../../../fun/profileSource";
import type { CardActions, CardPlayer } from "../../../fun/PlayerCard";
import { ClubChip, HostedRoot, Kpis, QuietLine, ViewTabs } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import { cardHeadLine, cardTabs, LATER_TABS, type CardTab, type LaterTab } from "./cardModel";
import { CardGameLogTab, CardStatsTab } from "../../../fun/cardTabs";
import { CardOverview } from "../../../fun/cardOverview/CardOverview";
import { hostedSevenYearUrl } from "../../../fun/profileSource";
import { NewsTab } from "../../../fun/cardTabs/NewsTab";
import "./player.css";

const ContractCardPanel = lazy(() => import("../../../fun/ContractBooks").then((m) => ({ default: m.ContractCardPanel })));
const KeeperOutlookPanel = lazy(() => import("../../../fun/KeeperOutlook").then((m) => ({ default: m.KeeperOutlookPanel })));

/** What PlayerCardProvider hands the card (the props of today's PlayerProfile). */
export interface HostedPlayerCardProps { leagueId: string; myFranchiseId: string | null; playerId: string; name?: string; actions?: CardActions; onClose: () => void }

type Col = { key: string; label: string; from: "box" | "stat" };

export function PlayerCardScreen({ leagueId, myFranchiseId, playerId, name, actions, onClose }: HostedPlayerCardProps) {
  const qc = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  useModal(true, ref, onClose);
  const source = useProfileSource();
  const key = source.profileUrl(leagueId, playerId);
  const q = useQuery<any>({ queryKey: [key], staleTime: 60_000 });
  const d = q.data;
  const [tab, setTab] = useState<CardTab>("overview");
  const p: CardPlayer = { id: playerId, name: d?.player?.name ?? name ?? "Player", team: d?.player?.team, club: d?.player?.club, positions: d?.player?.positions ?? [] };
  const f = profileFacts(d, { myFranchiseId, source });
  const pitcher = !!d?.player?.pitcher;
  const cats: string[] = d?.cats ?? [];
  const allCols: Col[] = columns(pitcher, cats, scoringContext(d?.scoring ?? {}));
  const done = () => { invalidateLeague(qc, leagueId); qc.invalidateQueries({ queryKey: [key] }); };
  const { park, busy } = usePark(leagueId, playerId, p.name, done);
  const cardDrop = useCardDrop({ leagueId, player: p, myRoster: d?.myRoster, onDone: () => { done(); onClose(); } });
  const tabs = cardTabs(d, profileTabs(d, source));
  const ti = Math.max(0, tabs.findIndex((t) => t.key === tab));
  const moves = !f.drafting && !!myFranchiseId;
  const footer: ReactNode[] = [
    ...(HAS_PLAYER_PAGES ? [<Link key="page" href={`/player/${playerId}`} className="btn out" data-testid="link-full-player-page">Full Player Page</Link>] : []),
    ...(moves && f.free && actions?.add ? [<button key="add" type="button" className="btn" onClick={() => { onClose(); actions.add!(p); }}>Add to My Team</button>] : []),
    ...(moves && d?.owner && !f.mine && actions?.trade ? [<button key="trade" type="button" className="btn" onClick={() => { onClose(); actions.trade!(p, d.owner.franchiseId); }}>Propose Trade</button>] : []),
    ...(moves && f.mine && !f.holdOnly ? [<button key="drop" type="button" className="btn hp-drop" disabled={busy} onClick={cardDrop.open}>Drop</button>] : []),
    ...(moves ? parkOptions(d, f).map((o) => <button key={o.slot} type="button" className="btn out" disabled={busy} onClick={() => park(o.slot)}>{o.label}</button>) : []),
  ];
  const closedNote = moves && d?.owner && !f.mine && !actions?.trade && actions?.tradeClosed ? actions.tradeClosed : null;

  return (
    <>
      <HostedRoot className="hp-layer">
        <div className="scrim smp-fixed on hp-card-scrim" onClick={onClose} aria-hidden="true" />
        <div ref={ref} className="sheet smp-fixed on hp-card" role="dialog" aria-modal="true" aria-label={p.name} tabIndex={-1}>
          <span className="sh-g" />
          <div className="sh-h">
            <span>
              <span className="h2">{p.name}</span>
              <span className="row xs" style={{ gap: 5, marginTop: 4 }}>
                {p.team && <ClubChip team={p.team} />}
                <span className={f.healthy ? undefined : "hp-hurt"}>{cardHeadLine({ positions: posList(p.positions), age: d?.player?.age, status: f.inMinors ? "In the Minors" : f.statusLine, owner: d ? f.ownerValue : null })}</span>
              </span>
              {d?.override && <span className="xs hp-override" data-testid="text-player-override-note">{overrideNoteLine(d.override)}</span>}
            </span>
            <button type="button" className="tb-b" aria-label="Close" onClick={onClose}><HostedIcon name="close" size="s" /></button>
          </div>
          {tabs.length > 4 ? <ViewTabs items={tabs.map((t) => ({ id: t.key, label: t.label }))} active={tab} onChange={(id) => setTab(id as CardTab)} /> : (
            <div className="ut" role="tablist" style={{ gridTemplateColumns: `repeat(${tabs.length},1fr)` }}>
              {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={t.key === tab} className={t.key === tab ? "on" : undefined} onClick={() => setTab(t.key)}>{t.label}</button>)}
              <span className="ti" style={{ width: `${100 / tabs.length}%`, transform: `translateX(${ti * 100}%)` }} />
            </div>
          )}
          <div className="sh-b">
            {q.isLoading && <QuietLine>Loading</QuietLine>}
            {q.error && <QuietLine>{errMsg(q.error)} <button type="button" className="link" onClick={() => q.refetch()}>Try Again</button></QuietLine>}
            {d && tab === "overview" && (<>
              <Kpis n={4} items={[
                { value: d.values ? money(d.values.dollars) : "-", label: d.values?.rank ? `Gross $ · ${ordinal(d.values.rank)}` : "Gross $" },
                { value: d.values?.net != null ? money(d.values.net) : "-", label: "Net $" },
                { value: d.posRank ? `${d.posRank.rank}/${d.values?.rank ?? "-"}` : d.values?.rank ? String(d.values.rank) : "-", label: d.posRank ? `Rank ${d.posRank.pos} / All` : "Rank" },
                { value: f.rostered?.value ?? "-", label: f.rostered?.label ?? "Rostered" },
              ]} />
              {/* The website card's Overview, in one column on the phone. */}
              <div className="hp-pad hp-todaybody">
                <CardOverview d={d} leagueId={leagueId} playerId={playerId} sevenYearUrl={hostedSevenYearUrl(leagueId, playerId)} today={etToday()} status={f.ownerValue} ownerText={d.owner ? f.ownerValue : null} rostered={f.rostered} tabs={tabs.map((t) => t.key)} onTab={(t) => setTab(t as CardTab)} />
              </div>
            </>)}
            {/* The website card's Stats and Game Log tabs (the player page's tables, which scroll sideways with the first
                column pinned), as the later tabs are. */}
            {d && tab === "stats" && <div className="hp-pad hp-todaybody"><CardStatsTab d={d} playerId={playerId} /></div>}
            {d && tab === "log" && <div className="hp-pad hp-todaybody"><CardGameLogTab d={d} playerId={playerId} /></div>}
            {/* The desktop card's News tab, the whole feed. */}
            {d && tab === "news" && <div className="hp-pad hp-todaybody"><NewsTab playerId={playerId} /></div>}
            {d && tab === "contract" && d.contract && <div className="hp-pad hp-todaybody"><Suspense fallback={<QuietLine>Loading</QuietLine>}><ContractCardPanel leagueId={leagueId} playerId={playerId} /></Suspense></div>}
            {d && (LATER_TABS as readonly string[]).includes(tab) && <div className="hp-pad hp-todaybody"><ProfileMoreTab tab={tab as LaterTab} d={d} cols={allCols} source={source} leagueId={leagueId} playerId={playerId} commissioner={!!d?.viewer?.commissioner} /></div>}
            {d && tab === "keeper" && <div className="hp-pad hp-todaybody"><Suspense fallback={<QuietLine>Loading</QuietLine>}><KeeperOutlookPanel leagueId={leagueId} playerId={playerId} /></Suspense></div>}
          </div>
          <div className="sh-f hp-card-f">
            {closedNote && <span className="xs hp-closed">{closedNote}</span>}
            {footer}
          </div>
        </div>
      </HostedRoot>
      {/* Today's drop confirm (a today Sheet), outside the kit's root. */}
      {cardDrop.sheet}
    </>
  );
}
