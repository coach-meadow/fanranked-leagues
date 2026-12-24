/**
 * The League tab's Keeper Market card: what the
 * league keeps for next season (Salary Kept or the Round Value of the rounds kept, Value Kept), the money left for the
 * auction and the inflation it makes, then each team's cap room (cap leagues) or rounds used (pick leagues), What
 * Inflation Means and the Best Keeper on Each Team. While the league hides other teams' keepers it shows league totals
 * only. Every number and word comes from GET /keeper-outlook?view=market (shared/hosted/keeperBoards.ts
 * keeperMarket); this file lays it out. The desktop card is Best Keeper Bars: the league's
 * figures beside every team's best keeper as a bar, best first, with what the figures mean behind the head's "i".
 * `compact` is the phone's section.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MARKET_BEST_ROWS, type KeeperMarket, type KeeperMarketPayload } from "@shared/hosted/keeperBoards";
import { posList } from "@shared/hosted/playerPositions";
import { TeamBadge } from "@/components/ui/team-badge";
import { CardRowsSkeleton } from "./Skeletons";
import { Card, CardHead } from "./DesktopShell";
import { useFramePad } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { titleWords } from "../phone/screens/league/format";
import { RowBand, RowBar, TeamPic, TeamRow, TeamTag, type TeamLinks } from "./teamRows";
import { KeeperTeamBars } from "./KeeperTeamBars";
import { toneText } from "./keeperTone";

export const keeperMarketKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/keeper-outlook?view=market`;

function Tiles({ m }: { m: KeeperMarket }) {
  return (
    <div className="grid grid-cols-2 gap-3 px-4 py-3" data-testid="keeper-market-tiles">
      {m.tiles.map((t) => (
        <div key={t.key} className="rounded-[10px] border border-border bg-card px-3.5 py-3">
          <div className="text-[12px] font-semibold text-muted-foreground">{t.label}</div>
          <div className="mt-1.5 font-display text-[28px] leading-none">{t.value}</div>
          <div className="mt-1 text-[12px] leading-snug text-muted-foreground">{t.sub}</div>
        </div>
      ))}
    </div>
  );
}

/** Cap Room by Team: one bar a team, high to low, the viewer's in the series color and the rest behind it in gray. */
function CapRoomChart({ c }: { c: NonNullable<KeeperMarket["capRoom"]> }) {
  return (
    <div>
      <div className="font-display text-[20px] leading-none text-secondary">{c.title}</div>
      <div className="mt-1 text-[12px] text-muted-foreground">{c.sub}</div>
      <KeeperTeamBars className="mt-2.5" bars={c.bars} summary={c.summary} rowH={34} labelW={104} right={46} testId="keeper-market-cap"
        domain={[c.min, c.max]} ticks={c.min < 0 ? [c.min, 0, c.max] : [0, Math.round(c.max / 2), c.max]} nameOf={(b) => b.name}
        tip={(b) => <div><b className="tabular-nums text-foreground">{b.label}</b> <span className="text-muted-foreground">cap room after keepers</span></div>} />
    </div>
  );
}

/** Rounds Used by Team (pick leagues): each team's keeper rounds, seated the way the draft seats them. */
function RoundsUsed({ r }: { r: NonNullable<KeeperMarket["rounds"]> }) {
  return (
    <div>
      <div className="font-display text-[20px] leading-none text-secondary">{r.title}</div>
      <div className="mt-1 text-[12px] text-muted-foreground">{r.sub}</div>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-[13px]" data-testid="keeper-market-rounds">
        {r.rows.map((x) => (
          <div key={x.franchiseId} className="contents">
            <span className={`border-t border-border/60 py-1.5 [overflow-wrap:anywhere] ${x.mine ? "font-bold" : ""}`}>{x.name}{x.moved && <span className="block text-[11.5px] font-normal text-muted-foreground">{x.moved}</span>}</span>
            <span className="border-t border-border/60 py-1.5 text-right tabular-nums">{x.rounds}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SideCards({ m }: { m: KeeperMarket }) {
  const [all, setAll] = useState(false);
  const best = m.best;
  const rows = best ? (all ? best.rows : best.rows.slice(0, MARKET_BEST_ROWS)) : [];
  const box = "border-t border-border px-4 py-3";
  return (
    <>
      {m.inflation && (
        <div className={box}>
          <div className="font-display text-[20px] leading-none text-secondary">{m.inflation.title}</div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{m.inflation.body}</p>
        </div>
      )}
      {best && (
        <div className={box} data-testid="keeper-market-best">
          <div className="font-display text-[20px] leading-none text-secondary">{best.title}</div>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5 text-[13px]">
            {rows.map((r) => (
              <div key={r.franchiseId} className="contents">
                <span className="[overflow-wrap:anywhere]"><span className={r.mine ? "font-bold" : ""}>{r.team}</span>{r.player ? <span> · <span className="whitespace-nowrap">{r.player}</span></span> : <span className="text-muted-foreground"> · No keepers</span>}</span>
                <b className={`text-right tabular-nums ${toneText(r.tone, "text-muted-foreground")}`}>{r.amount}</b>
              </div>
            ))}
          </div>
          {best.more && <button type="button" onClick={() => setAll((v) => !v)} className="mt-2.5 text-[13px] font-bold text-primary hover:underline">{all ? "Show fewer" : best.more}</button>}
        </div>
      )}
    </>
  );
}

/** The league's figures: down the left of the best keepers, or across the top where there is no room or no list. */
function Figures({ m, beside, phone }: { m: KeeperMarket; beside: boolean; phone: boolean }) {
  const pad = useFramePad();
  const figures = [...m.tiles, ...(m.average ? [{ key: "average", ...m.average }] : [])];
  return (
    <div className={`flex flex-wrap content-start ${phone ? "gap-x-6" : "gap-x-10"} gap-y-4 border-b border-border py-3.5 ${pad} ${beside ? "@4xl:flex-col @4xl:gap-y-[18px] @4xl:border-b-0 @4xl:border-r" : ""}`} data-testid="keeper-market-figures">
      {figures.map((t) => (
        <div key={t.key}>
          <div className="font-display text-[34px] leading-none text-secondary dark:text-foreground">{t.value}</div>
          <div className="mt-1 text-[12px] text-muted-foreground">{t.label}</div>
        </div>
      ))}
    </div>
  );
}

/** Every team's best keeper as a bar, best first, the viewer's in its place. */
function BestKeepers({ best, logoOf, onTeam }: TeamLinks & { best: NonNullable<KeeperMarket["best"]> }) {
  const top = Math.max(0, ...best.byValue.map((r) => r.worth ?? 0));
  return (
    <div className="min-w-0" data-testid="keeper-market-best">
      <RowBand right={best.amountHead}>{best.title}</RowBand>
      {best.byValue.map((r) => (
        <TeamRow key={r.franchiseId} mine={r.mine} className="flex-wrap !py-1.5 @2xl:flex-nowrap">
          <TeamTag id={r.franchiseId} name={r.team} size={22} logoOf={logoOf} onTeam={onTeam} className="flex-1 @2xl:w-[160px] @2xl:flex-none" />
          {r.player && r.playerId ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap @2xl:w-[224px]">
              <PlayerName id={r.playerId} name={r.fullName ?? r.player} noTouchTarget className="font-semibold text-primary" />
              <span className="text-[11.5px] font-normal text-muted-foreground">{posList(r.positions).join(", ")}</span>
              {r.club && <TeamBadge team={r.club} />}
            </span>
          ) : <span className="shrink-0 font-normal text-muted-foreground @2xl:w-[224px]">No keepers</span>}
          <span className="order-last basis-full @2xl:order-none @2xl:min-w-0 @2xl:flex-1 @2xl:basis-0">{r.worth != null && top > 0 && <RowBar share={r.worth / top} mine={r.mine} />}</span>
          <b className="font-bold w-[52px] shrink-0 text-right tabular-nums">{r.amount || "-"}</b>
        </TeamRow>
      ))}
    </div>
  );
}

/** The phone's list: the team's picture, then its best keeper with his bar under his name. */
function PhoneBestKeepers({ best, logoOf, onTeam }: TeamLinks & { best: NonNullable<KeeperMarket["best"]> }) {
  const top = Math.max(0, ...best.byValue.map((r) => r.worth ?? 0));
  return (
    <div data-testid="keeper-market-best">
      <RowBand right={best.amountHead}>{best.title}</RowBand>
      {best.byValue.map((r) => (
        <TeamRow key={r.franchiseId} mine={r.mine}>
          <TeamPic id={r.franchiseId} name={r.team} size={30} logoOf={logoOf} onTeam={onTeam} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              {r.player && r.playerId ? (
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <PlayerName id={r.playerId} name={r.fullName ?? r.player} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
                  <span className="text-[12px] font-normal text-muted-foreground">{posList(r.positions).join(", ")}</span>
                  {r.club && <TeamBadge team={r.club} />}
                </span>
              ) : <span className="font-normal text-muted-foreground">No keepers</span>}
              <b className="shrink-0 font-bold tabular-nums">{r.amount || "-"}</b>
            </div>
            {r.worth != null && top > 0 && <div className="mt-1.5"><RowBar share={r.worth / top} mine={r.mine} /></div>}
          </div>
        </TeamRow>
      ))}
    </div>
  );
}

/** Cap leagues: each team's room after its keepers, high to low, on the scale of the largest cap. */
function CapRoom({ c, logoOf, onTeam }: TeamLinks & { c: NonNullable<KeeperMarket["capRoom"]> }) {
  return (
    <div className="border-t border-border" role="group" aria-label={c.summary} data-testid="keeper-market-cap">
      <RowBand>{c.title}</RowBand>
      {c.bars.map((b) => (
        <TeamRow key={b.franchiseId} mine={b.mine} className="!py-1.5">
          <TeamTag id={b.franchiseId} name={b.name} size={22} logoOf={logoOf} onTeam={onTeam} className="w-[160px]" />
          <span className="min-w-0 flex-1"><RowBar share={c.max > 0 ? b.amount / c.max : 0} mine={b.mine} /></span>
          <b className="font-bold w-[60px] shrink-0 text-right tabular-nums">{b.label}</b>
        </TeamRow>
      ))}
    </div>
  );
}

/** Pick leagues: the rounds each team's keepers take, in draft seating. */
function Rounds({ r, logoOf, onTeam }: TeamLinks & { r: NonNullable<KeeperMarket["rounds"]> }) {
  return (
    <div className="border-t border-border" data-testid="keeper-market-rounds">
      <RowBand>{r.title}</RowBand>
      {r.rows.map((x) => (
        <TeamRow key={x.franchiseId} mine={x.mine} className="!py-1.5">
          <TeamTag id={x.franchiseId} name={x.name} size={22} logoOf={logoOf} onTeam={onTeam} className="w-[160px] shrink-0" />
          {x.moved && <span className="min-w-0 text-[12px] font-normal text-muted-foreground">{x.moved}</span>}
          <span className="ml-auto text-right tabular-nums">{x.rounds}</span>
        </TeamRow>
      ))}
    </div>
  );
}

/** What each figure and section means, behind the head's "i". */
function MarketInfo({ m }: { m: KeeperMarket }) {
  return (<>
    {m.tiles.map((t) => <span key={t.key}><b>{t.label}:</b> {t.sub}</span>)}
    {m.inflation && <span><b>{m.inflation.title}:</b> {m.inflation.body}</span>}
    {m.capRoom?.basis && <span><b>{m.capRoom.title}:</b> {m.capRoom.basis}</span>}
    {m.rounds && <span><b>{m.rounds.title}:</b> {m.rounds.sub}</span>}
  </>);
}

export function KeeperMarketCard({ leagueId, compact = false, phone = false, logoOf, onTeam }: TeamLinks & { leagueId: string; compact?: boolean; /** The phone League tab's rows. */ phone?: boolean }) {
  const q = useQuery<KeeperMarketPayload>({ queryKey: [keeperMarketKey(leagueId)], staleTime: 5 * 60_000 });
  const pad = useFramePad();
  if (q.isLoading) return compact ? <CardRowsSkeleton pad="px-4" rows={3} rowH={60} label="Loading the keeper market." /> : <Card><CardHead title="Keeper Market" /><CardRowsSkeleton pad={pad} rows={6} rowH={36} label="Loading the keeper market." /></Card>;
  if (!q.data || !q.data.available) return null;
  const m = q.data.market;
  if (compact) {
    const chart = m.capRoom ? <CapRoomChart c={m.capRoom} /> : m.rounds ? <RoundsUsed r={m.rounds} /> : null;
    return (
      <section aria-label="Keeper Market" data-testid="keeper-market">
        <div className="border-t border-border bg-card px-4 pb-1 pt-3"><span className="font-display text-[20px] leading-none">Keeper Market</span></div>
        <div className="px-4 text-[12px] text-muted-foreground">{m.head}</div>
        <Tiles m={m} />
        {m.note && <div className="px-4 pb-3 text-[12.5px] text-muted-foreground" data-testid="keeper-market-note">{m.note}</div>}
        {chart && <div className="border-t border-border px-4 py-3">{chart}</div>}
        <SideCards m={m} />
      </section>
    );
  }
  return (
    <Card>
      <CardHead title="Keeper Market" info={<MarketInfo m={m} />} right={<span className="text-[12px] text-muted-foreground">{titleWords(m.head)}</span>} />
      <section aria-label="Keeper Market" className="@container" data-testid="keeper-market">
        <div className={m.best ? "@4xl:grid @4xl:grid-cols-[240px_minmax(0,1fr)]" : ""}>
          <Figures m={m} beside={!!m.best} phone={phone} />
          {m.best && phone && <PhoneBestKeepers best={m.best} logoOf={logoOf} onTeam={onTeam} />}
          {m.best && !phone && <BestKeepers best={m.best} logoOf={logoOf} onTeam={onTeam} />}
        </div>
        {m.note && <div className={`${pad} py-3 text-[13px] text-muted-foreground`} data-testid="keeper-market-note">{m.note}</div>}
        {m.capRoom && <CapRoom c={m.capRoom} logoOf={logoOf} onTeam={onTeam} />}
        {m.rounds && <Rounds r={m.rounds} logoOf={logoOf} onTeam={onTeam} />}
      </section>
    </Card>
  );
}
