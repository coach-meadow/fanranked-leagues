/**
 * The Matchups tab's Playoffs view: the bracket as a tree that ends at its champion, each
 * team's chance of a spot as a bar split by seed, and the playoffs' dates down a line. A finished bracket stands alone.
 */
import type { CSSProperties, ReactNode } from "react";
import { bySeedOdds, chanceText } from "@shared/hosted/playoffOdds";
import { playoffDates } from "@shared/hosted/bracketTree";
import { calendarOptsOf, resolveCalendar } from "@shared/hosted/calendar";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { keyDateUses } from "@shared/hosted/leagueType";
import { ordinal } from "@shared/hosted/ordinal";
import { Avatar, FOCUS } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import { KeyMark, LeagueFrameProvider } from "../leagueFrame";
import { usePlayoffOdds } from "../leagueHooks";
import { teamInitials } from "../teamInitials";
import type { MatchupsPage } from "./parts";

export function PlayoffsView({ p, data, bracket }: { p: MatchupsPage; /** GET /playoffs. */ data: any; bracket: ReactNode }) {
  if (data?.champion) return <>{bracket}</>;
  return (
    <>
      {bracket}
      <div className="grid items-start gap-6" style={{ gridTemplateColumns: "minmax(0,1fr) 360px" }}>
        <div className="min-w-0"><OddsBars p={p} /></div>
        <div className="min-w-0"><LeagueFrameProvider value="open"><DatesLine p={p} data={data} /></LeagueFrameProvider></div>
      </div>
    </>
  );
}

/** Seed 1 navy, then green, lighter a seed at a time. */
const seedStyle = (i: number, n: number): CSSProperties => (i === 0
  ? { background: "hsl(var(--secondary))", color: "hsl(var(--secondary-foreground))" }
  : { background: `hsl(var(--primary) / ${(1 - ((i - 1) / Math.max(1, n - 1)) * 0.95).toFixed(2)})`, ...(i === 1 ? { color: "hsl(var(--primary-foreground))" } : {}) });
/** The least a seed's part of the bar can be and still hold its number. */
const LABEL_FROM = 9;

function OddsBars({ p }: { p: MatchupsPage }) {
  const { ready, teams, spots, basis, afterWeek } = usePlayoffOdds(p.league.id);
  if (!ready) return null;
  const at = new Map<string, number>(p.d.rows.map((r: any, i: number) => [r.franchiseId, i]));
  const list = [...teams].sort((x, y) => (at.get(x.franchiseId) ?? 99) - (at.get(y.franchiseId) ?? 99) || bySeedOdds(x, y));
  const seeds = Math.max(0, ...list.map((t) => t.seeds?.length ?? 0));
  const info = (<>
    <span>The bar is the chance of making the playoffs{seeds ? ", split by seed" : ""}. The green line is under the last playoff spot.</span>
    {Array.from({ length: seeds }, (_, i) => <KeyMark key={i} style={seedStyle(i, seeds)}>{ordinal(i + 1)} seed</KeyMark>)}
    <span>{spots} teams make it. Odds come from simulating the rest of the season on {basis}.</span>
  </>);
  return (
    <Card>
      <CardHead title="Playoff Odds" info={info} right={afterWeek ? <span className="text-[12px] text-muted-foreground">After Week {afterWeek}</span> : undefined} />
      {list.map((t, i) => (
        <div key={t.franchiseId} className={`grid items-center gap-2.5 px-5 py-[7px] text-[13px] ${t.franchiseId === p.me ? "bg-primary/10" : ""} ${i + 1 === spots ? "border-b-2 border-primary" : "border-b border-border/70 last:border-b-0"}`} style={{ gridTemplateColumns: "20px 28px 150px minmax(0,1fr) 52px" }}>
          <span className="font-display text-[20px] leading-none tabular-nums text-primary">{i + 1}</span>
          <Avatar text={teamInitials(p.d.fname(t.franchiseId))} src={p.d.flogo(t.franchiseId)} size={28} textSize={11} title={p.d.fname(t.franchiseId)} teamId={t.franchiseId} />
          <button type="button" data-no-touch-target onClick={() => p.onTeam(t.franchiseId)} className={`text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere] ${FOCUS}`}>{p.d.fname(t.franchiseId)}</button>
          <span className="flex h-[18px] overflow-hidden rounded-[3px] bg-muted text-[11px] font-semibold">
            {t.seeds?.length
              ? t.seeds.map((v, s) => v > 0 && <span key={s} className="flex items-center justify-center" style={{ width: `${v}%`, ...seedStyle(s, seeds) }}>{v >= LABEL_FROM ? `${chanceText(v)}%` : ""}</span>)
              : <span className="bg-primary" style={{ width: `${t.odds}%` }} />}
          </span>
          <b className="text-right tabular-nums">{chanceText(t.odds)}%</b>
        </div>
      ))}
    </Card>
  );
}

function DatesLine({ p, data }: { p: MatchupsPage; data: any }) {
  const regular = p.d.matchups.filter((m: any) => !m.playoffRound && m.endsOn);
  const last = regular.reduce((best: any, m: any) => (!best || m.endsOn > best.endsOn ? m : best), null);
  const cal = resolveCalendar(p.league.settings?.calendar, Number(p.league.seasonYear), p.league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(keyDateUses(p.league)));
  const dates = playoffDates({ config: data?.config ?? {}, startsOn: data?.startsOn, rounds: data?.rounds ?? [], lastWeek: last ? { label: p.weekLabel(last.week), endsOn: String(last.endsOn).slice(0, 10) } : null, seasonEnd: cal.seasonEnd });
  if (!dates.length) return null;
  return (
    <Card>
      <CardHead title="Playoff Dates" />
      <ol className="ml-2 mt-3 grid gap-4 border-l-[3px] border-secondary pl-5 dark:border-muted-foreground">
        {dates.map((x) => <li key={x.label}><span className="block font-display text-[26px] leading-none text-secondary dark:text-foreground">{fmtIsoMonthDay(x.date)}</span><b className="block pt-1 text-[13px]">{x.label}</b><span className="block text-[12.5px] text-muted-foreground">{x.sub}</span></li>)}
      </ol>
    </Card>
  );
}
